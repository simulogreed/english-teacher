import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F7, AC-12: touchRecall переносит возвращённое в речь слово в прогресс
 * повторения. Хук ничего не решает: пара (word, cefrLevel) и оценка приходят
 * из detectRecall, решение по каталогу — в touchRecalledWord. Сбой БД не
 * роняет чат (ошибка уходит в лог, промисс резолвится).
 */

const queries = vi.hoisted(() => ({
  touchRecalledWord: vi.fn(),
  getRecentErrorCategoryStats: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => queries);
vi.mock("@/lib/llm/client", () => ({ llmGenerateObject: vi.fn() }));
const logger = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger }));

import { useProfileSync } from "@/hooks/useProfileSync";
import type { StudentProfile } from "@/types/student-profile";
import type { RecallHit } from "@/lib/learnerTrack";

const updateProfile = vi.fn();
const profile = { cefr: { current: "B1" } } as unknown as StudentProfile;

function hit(overrides: Partial<RecallHit> = {}): RecallHit {
  return { word: "commit", cefrLevel: "B1", rating: "good", ...overrides };
}

describe("useProfileSync: touchRecall", () => {
  beforeEach(() => {
    queries.touchRecalledWord.mockReset();
    queries.touchRecalledWord.mockResolvedValue(true);
    logger.error.mockReset();
  });

  it("слово из каталога: пара (word, cefrLevel) и оценка уходят в БД", async () => {
    const { result } = renderHook(() =>
      useProfileSync({ profile, updateProfile, modelId: "local" }),
    );

    await result.current.touchRecall(hit());

    expect(queries.touchRecalledWord).toHaveBeenCalledTimes(1);
    expect(queries.touchRecalledWord).toHaveBeenCalledWith("commit", "B1", "good");
  });

  it("исправленное слово: качество again доезжает до БД", async () => {
    const { result } = renderHook(() =>
      useProfileSync({ profile, updateProfile, modelId: "local" }),
    );

    await result.current.touchRecall(hit({ rating: "again" }));

    expect(queries.touchRecalledWord).toHaveBeenCalledWith("commit", "B1", "again");
  });

  it("слово вне каталога: запрос вернул false — тихий пропуск", async () => {
    queries.touchRecalledWord.mockResolvedValue(false);
    const { result } = renderHook(() =>
      useProfileSync({ profile, updateProfile, modelId: "local" }),
    );

    await expect(result.current.touchRecall(hit({ word: "commitment" }))).resolves.toBeUndefined();

    expect(queries.touchRecalledWord).toHaveBeenCalledWith("commitment", "B1", "good");
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("сбой БД не роняет ход: ошибка в лог, промисс резолвится", async () => {
    queries.touchRecalledWord.mockRejectedValue(new Error("db down"));
    const { result } = renderHook(() =>
      useProfileSync({ profile, updateProfile, modelId: "local" }),
    );

    await expect(result.current.touchRecall(hit())).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
