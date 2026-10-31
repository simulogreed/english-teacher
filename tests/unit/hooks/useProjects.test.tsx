import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useProjects } from "@/hooks/useProjects";

/**
 * Проваленная запись в БД не должна уезжать в unhandled rejection.
 * Раньше createProjectDb/renameProjectDb/updateProjectPromptDb/deleteProjectDb
 * вызывались как `.finally(...)` без `.catch`: отказ БД давал unhandled
 * rejection, а оптимистичное локальное обновление терялось молча — без лога
 * и без повтора.
 */

const db = vi.hoisted(() => ({
  fetchProjects: vi.fn(),
  createProjectDb: vi.fn(),
  renameProjectDb: vi.fn(),
  updateProjectPromptDb: vi.fn(),
  deleteProjectDb: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  ...db,
  LOCAL_USER_ID: "local",
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { logger } from "@/lib/logger";

/** Ловим unhandled rejection на уровне процесса, пока течёт тестируемый код. */
function trackUnhandledRejections() {
  const captured: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    captured.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  return {
    captured,
    stop: () => process.off("unhandledRejection", onUnhandled),
  };
}

/** Даёт отработать микротаскам и событию unhandledRejection (следующий тик). */
async function flushRejections(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("useProjects: отказ записи в БД", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    db.fetchProjects.mockResolvedValue([]);
    db.createProjectDb.mockResolvedValue(undefined);
    db.renameProjectDb.mockResolvedValue(undefined);
    db.updateProjectPromptDb.mockResolvedValue(undefined);
    db.deleteProjectDb.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("отклонённый createProjectDb логируется и не становится unhandled rejection", async () => {
    const failure = new Error("db is locked");
    db.createProjectDb.mockRejectedValue(failure);
    const tracker = trackUnhandledRejections();

    try {
      const { result } = renderHook(() => useProjects());
      await waitFor(() => expect(result.current.isLoaded).toBe(true));

      act(() => {
        result.current.createProject("Мой проект");
      });
      await flushRejections();

      expect(tracker.captured).toHaveLength(0);
      expect(logger.warn).toHaveBeenCalledWith(
        "useProjects",
        expect.stringContaining("createProjectDb failed"),
        failure,
      );
      // Оптимистичное локальное обновление не теряется.
      expect(result.current.projects).toHaveLength(1);
      expect(result.current.projects[0].name).toBe("Мой проект");
    } finally {
      tracker.stop();
    }
  });

  it("отклонённые rename/updatePrompt/delete логируются, а не падают как unhandled rejection", async () => {
    const failures = {
      rename: new Error("rename failed"),
      prompt: new Error("prompt failed"),
      del: new Error("delete failed"),
    };
    db.renameProjectDb.mockRejectedValue(failures.rename);
    db.updateProjectPromptDb.mockRejectedValue(failures.prompt);
    db.deleteProjectDb.mockRejectedValue(failures.del);
    const tracker = trackUnhandledRejections();

    try {
      const { result } = renderHook(() => useProjects());
      await waitFor(() => expect(result.current.isLoaded).toBe(true));

      act(() => {
        result.current.createProject("Проект");
      });
      const projectId = result.current.projects[0].id;

      act(() => {
        result.current.renameProject(projectId, "Новое имя");
        result.current.updateProjectPrompt(projectId, "Промпт");
        result.current.deleteProject(projectId);
      });
      await flushRejections();

      expect(tracker.captured).toHaveLength(0);
      expect(logger.warn).toHaveBeenCalledWith(
        "useProjects",
        expect.stringContaining("renameProjectDb failed"),
        failures.rename,
      );
      expect(logger.warn).toHaveBeenCalledWith(
        "useProjects",
        expect.stringContaining("updateProjectPromptDb failed"),
        failures.prompt,
      );
      expect(logger.warn).toHaveBeenCalledWith(
        "useProjects",
        expect.stringContaining("deleteProjectDb failed"),
        failures.del,
      );
      // Оптимистичное состояние переживает отказ БД.
      expect(result.current.projects).toHaveLength(0);
    } finally {
      tracker.stop();
    }
  });
});
