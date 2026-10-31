import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F7, AC-12: возвращённое в речь due-слово. detectRecall — чистая функция:
 * решает по learner-контексту отправки, по тексту реплики ученика и по
 * разбору реплики (correctionSchema), без БД и без вызовов модели.
 *
 * buildLearnerContext кладёт уровень записи каталога рядом со словом:
 * прогресс обновляется по паре (word, cefrLevel).
 */

const queries = vi.hoisted(() => ({
  getRecentErrorCategoryStats: vi.fn(),
  getDueVocabWords: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => queries);
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { buildLearnerContext, detectRecall } from "@/lib/learnerTrack";

const CONTEXT = { recallWord: "commit", recallWordLevel: "B1" };

describe("detectRecall: слово возвращено в речь (AC-12)", () => {
  it("due-слово, упомреблённое в реплике, даёт прогресс с оценкой good", () => {
    expect(detectRecall(CONTEXT, "I want to commit to this plan", [])).toEqual({
      word: "commit",
      cefrLevel: "B1",
      rating: "good",
    });
  });

  it("регистр не важен, простейшие окончания допускаются", () => {
    expect(detectRecall(CONTEXT, "I COMMITTED myself to it", [])?.rating).toBe("good");
    expect(detectRecall(CONTEXT, "he commits to it", [])?.rating).toBe("good");
  });

  it("слово было исправлено разбором реплики — низкое качество again", () => {
    const hit = detectRecall(CONTEXT, "I commit to this plan", [
      { category: "Tenses", wrong: "I commit to this plan", correct: "I committed to this plan" },
    ]);
    expect(hit).toEqual({ word: "commit", cefrLevel: "B1", rating: "again" });
  });

  it("исправление ЧУЖОЙ ошибки не портит оценку возвращённого слова", () => {
    const hit = detectRecall(CONTEXT, "I will commit to this plan", [
      { category: "Articles", wrong: "the plan", correct: "a plan" },
    ]);
    expect(hit?.rating).toBe("good");
  });

  it("слово не текущий recallWord — прогресс не начисляется", () => {
    expect(detectRecall(undefined, "I commit to this plan", [])).toBeNull();
    expect(detectRecall(null, "I commit to this plan", [])).toBeNull();
    // В контексте есть только фокус конструкции — слова нет.
    expect(detectRecall({}, "I commit to this plan", [])).toBeNull();
  });

  it("слово есть в контексте, но в реплике не употреблено — null", () => {
    expect(detectRecall(CONTEXT, "That sounds interesting", [])).toBeNull();
  });

  it("похожее слово внутри другого не считается употреблением", () => {
    expect(detectRecall(CONTEXT, "the commitment is huge", [])).toBeNull();
  });

  it("без уровня записи каталога засчитывать нечего", () => {
    expect(detectRecall({ recallWord: "commit" }, "I commit to this plan", [])).toBeNull();
  });

  it("пустая реплика ученика — null", () => {
    expect(detectRecall(CONTEXT, "   ", [])).toBeNull();
  });
});

describe("buildLearnerContext: уровень due-слова", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queries.getRecentErrorCategoryStats.mockResolvedValue([]);
  });

  it("due-слово едет в контекст вместе с уровнем записи каталога", async () => {
    queries.getDueVocabWords.mockResolvedValue([{ word: "commit", cefrLevel: "B1" }]);
    expect(await buildLearnerContext(null)).toEqual({
      recentErrorCategories: [],
      recallWord: "commit",
      recallWordLevel: "B1",
    });
  });

  it("слова нет — уровня тоже нет", async () => {
    queries.getDueVocabWords.mockResolvedValue([]);
    expect(await buildLearnerContext(null)).toBeNull();
  });
});
