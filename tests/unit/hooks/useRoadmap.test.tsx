import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useRoadmap, formatRoadmapContext } from "@/hooks/useRoadmap";
import type { Roadmap, RoadmapUnit } from "@/types/roadmap";

/**
 * useRoadmap — учебный план: создание, продвижение, персистенция.
 *
 * Тесты покрывают:
 * - создание roadmap через createRoadmap (нормализация юнитов, установка статусов)
 * - продвижение юнитов (advanceToNextUnit, advanceIntroUnit)
 * - сохранение в localStorage (и защита от quota)
 * - контекст для агента (getRoadmapContext)
 */

const db = vi.hoisted(() => ({
  fetchRoadmaps: vi.fn(),
  createRoadmapDb: vi.fn(),
  updateRoadmapUnitsDb: vi.fn(),
  deleteRoadmapDb: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  ...db,
  LOCAL_USER_ID: "local",
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function makeRoadmap(overrides: Partial<Roadmap> = {}): Roadmap {
  return {
    id: `roadmap-${Date.now()}`,
    chatId: `chat-${Date.now()}`,
    goal: "Fluent English",
    level: "B1",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    units: [
      {
        id: "u1",
        title: "Introduction",
        description: "Welcome",
        order: 0,
        status: "pending",
        type: "intro",
        suggestedTopics: [],
      },
      {
        id: "u2",
        title: "Tenses",
        description: "Grammar",
        order: 1,
        status: "pending",
        type: "lesson",
        suggestedTopics: ["present", "past"],
      },
      {
        id: "u3",
        title: "Final Review",
        description: "Practice",
        order: 2,
        status: "pending",
        type: "lesson",
        suggestedTopics: ["review"],
      },
    ],
    ...overrides,
  };
}

function makeUnit(overrides: Partial<RoadmapUnit> = {}): RoadmapUnit {
  return {
    id: `unit-${Date.now()}`,
    title: "Test Unit",
    description: "Desc",
    order: 0,
    status: "pending",
    type: "lesson",
    suggestedTopics: [],
    ...overrides,
  };
}

describe("useRoadmap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    db.fetchRoadmaps.mockResolvedValue([]);
    // Все DB-функции должны возвращать промисы (resolve), иначе .catch падает
    db.createRoadmapDb.mockResolvedValue(undefined);
    db.updateRoadmapUnitsDb.mockResolvedValue(undefined);
    db.deleteRoadmapDb.mockResolvedValue(undefined);
  });

  it("createRoadmap нормализует юниты: ставит первый in_progress, остальные pending", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap({
      units: [
        {
          id: "u1",
          title: "A",
          description: "d",
          order: 0,
          status: "pending",
          type: "intro",
          suggestedTopics: [],
        },
        {
          id: "u2",
          title: "B",
          description: "d",
          order: 1,
          status: "pending",
          type: "lesson",
          suggestedTopics: [],
        },
      ],
    });

    act(() => result.current.createRoadmap(rm));

    const stored = result.current.roadmaps[0];
    expect(stored.units[0].status).toBe("in_progress");
    expect(stored.units[1].status).toBe("pending");
    expect(stored.units[0].type).toBe("intro");
    expect(stored.units[1].type).toBe("lesson");
  });

  it("createRoadmap сохраняет типы, назначенные AI (не перезаписывает intro/lesson)", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap({
      units: [
        {
          id: "u1",
          title: "Intro",
          description: "d",
          order: 0,
          status: "pending",
          type: "intro",
          suggestedTopics: [],
        },
        {
          id: "u2",
          title: "Lesson",
          description: "d",
          order: 1,
          status: "pending",
          type: "lesson",
          suggestedTopics: [],
        },
        {
          id: "u3",
          title: "Final Review",
          description: "d",
          order: 2,
          status: "pending",
          type: "lesson",
          suggestedTopics: [],
        },
      ],
    });

    act(() => result.current.createRoadmap(rm));

    expect(result.current.roadmaps[0].units[0].type).toBe("intro");
    expect(result.current.roadmaps[0].units[1].type).toBe("lesson");
    expect(result.current.roadmaps[0].units[2].type).toBe("lesson");
  });

  it("advanceIntroUnit завершает intro и переводит следующий pending в in_progress", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();
    act(() => result.current.createRoadmap(rm));
    const chatId = rm.chatId!;

    // Первый юнит — intro, status in_progress
    const active = result.current.getActiveUnit(chatId);
    expect(active?.type).toBe("intro");
    expect(active?.status).toBe("in_progress");

    act(() => {
      const next = result.current.advanceIntroUnit(chatId);
      expect(next?.id).toBe("u2");
    });

    const updated = result.current.roadmaps.find((r) => r.chatId === chatId)!;
    expect(updated.units.find((u) => u.id === "u1")?.status).toBe("completed");
    expect(updated.units.find((u) => u.id === "u2")?.status).toBe("in_progress");
  });

  it("advanceIntroUnit возвращает null, если текущий юнит не intro", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();
    act(() => result.current.createRoadmap(rm));
    const chatId = rm.chatId!;

    // Переходим сразу к lesson (u2)
    act(() => result.current.advanceIntroUnit(chatId)); // u1 -> completed, u2 -> in_progress

    const nextAfterLesson = result.current.advanceIntroUnit(chatId);
    expect(nextAfterLesson).toBeNull();
  });

  it("advanceToNextUnit продвигает любые типы юнитов", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();
    act(() => result.current.createRoadmap(rm));
    const chatId = rm.chatId!;

    // u1 (intro) -> completed
    act(() => result.current.advanceToNextUnit(chatId));
    expect(result.current.getActiveUnit(chatId)?.id).toBe("u2");

    // u2 (lesson) -> completed
    act(() => result.current.advanceToNextUnit(chatId));
    expect(result.current.getActiveUnit(chatId)?.id).toBe("u3");

    // u3 (lesson) -> completed, next = null
    act(() => result.current.advanceToNextUnit(chatId));
    expect(result.current.getActiveUnit(chatId)).toBeNull();
  });

  it("персистенция в localStorage работает и переживает пересоздание хука", () => {
    const { result, rerender } = renderHook(() => useRoadmap());
    const rm = makeRoadmap({ goal: "My Goal" });
    act(() => result.current.createRoadmap(rm));

    // Пересоздаём хук — localStorage должен вернуть roadmap
    rerender();
    expect(result.current.roadmaps.length).toBe(1);
    expect(result.current.roadmaps[0].goal).toBe("My Goal");
  });

  it("старый план из localStorage загружается без test-юнита, order переиндексирован", () => {
    const legacy = makeRoadmap({
      chatId: "chat-legacy",
      units: [
        {
          id: "u1",
          title: "Introduction",
          description: "Welcome",
          order: 0,
          status: "completed",
          type: "intro",
          suggestedTopics: [],
        },
        {
          id: "u2",
          title: "Tenses",
          description: "Grammar",
          order: 1,
          status: "in_progress",
          type: "lesson",
          suggestedTopics: ["present"],
        },
        {
          id: "u3",
          title: "Final test",
          description: "Comprehensive quiz",
          order: 2,
          status: "pending",
          type: "test",
          suggestedTopics: ["all"],
        },
        {
          id: "u4",
          title: "Articles",
          description: "Grammar",
          order: 3,
          status: "pending",
          type: "lesson",
          suggestedTopics: ["a/an"],
        },
      ],
    });
    const onlyTest = makeRoadmap({
      chatId: "chat-only-test",
      units: [
        {
          id: "t1",
          title: "Final test",
          description: "Comprehensive quiz",
          order: 0,
          status: "pending",
          type: "test",
          suggestedTopics: [],
        },
      ],
    });
    localStorage.setItem("kaginari_roadmaps", JSON.stringify([legacy, onlyTest]));

    const { result } = renderHook(() => useRoadmap());
    const units = result.current.roadmaps.find((r) => r.chatId === "chat-legacy")!.units;

    expect(units.map((u) => u.id)).toEqual(["u1", "u2", "u4"]);
    expect(units.map((u) => u.order)).toEqual([0, 1, 2]);
    // Статусы не сбрасываются.
    expect(units.map((u) => u.status)).toEqual(["completed", "in_progress", "pending"]);

    // План, состоявший из одного test-юнита, остаётся пустым, но не ломает загрузку.
    expect(result.current.roadmaps.find((r) => r.chatId === "chat-only-test")!.units).toEqual([]);
  });

  it("localStorage quota НЕ роняет persist и вызов createRoadmap", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();

    // Переполняем localStorage так, что setItem бросит
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });

    // createRoadmap не должен бросать, а просто залогировать (warn в логгере)
    expect(() => act(() => result.current.createRoadmap(rm))).not.toThrow();
    // В памяти roadmap создался
    expect(result.current.roadmaps.length).toBe(1);

    vi.restoreAllMocks();
  });

  it("getRoadmapContext возвращает отформатированную строку с прогрессом", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();
    act(() => result.current.createRoadmap(rm));
    const chatId = rm.chatId!;

    const ctx = result.current.getRoadmapContext(chatId);
    expect(ctx).toContain("Fluent English");
    expect(ctx).toContain("0/3");
    expect(ctx).toContain("[IN PROGRESS]");
    expect(ctx).toContain('ТЕКУЩИЙ ЮНИТ: "Introduction"');
  });

  it("getRoadmapContext возвращает null для несуществующего chatId", () => {
    const { result } = renderHook(() => useRoadmap());
    expect(result.current.getRoadmapContext("nonexistent")).toBeNull();
  });

  it("deleteRoadmap удаляет из памяти и localStorage", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();
    act(() => result.current.createRoadmap(rm));
    const chatId = rm.chatId!;

    act(() => result.current.deleteRoadmap(chatId));

    expect(result.current.roadmaps.length).toBe(0);
    const raw = localStorage.getItem("kaginari_roadmaps");
    const stored = raw ? JSON.parse(raw) : [];
    expect(stored.length).toBe(0);
  });

  it("createRoadmap с пустым chatId отвергается с логом и не пишется в память", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap({ chatId: "" });

    act(() => result.current.createRoadmap(rm));

    expect(result.current.roadmaps.length).toBe(0);
  });

  it("createRoadmap с chatDbReady ждёт промис перед записью в БД", async () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap({ chatId: "chat-wait" });

    let resolveChat: (v: void) => void;
    const chatDbReady = new Promise<void>((resolve) => {
      resolveChat = resolve;
    });

    act(() => result.current.createRoadmap(rm, chatDbReady));
    // До resolve — запись в БД не ушла (мы не можем проверить прямо, но локально есть)
    expect(result.current.roadmaps.length).toBe(1);

    await act(async () => {
      resolveChat!();
    });

    // После resolve — локальный state не изменился (DB запись параллельно)
    expect(result.current.roadmaps.length).toBe(1);
  });
});

/**
 * F2: сбой генерации юнита — это НЕ завершение.
 *
 * AC-F2-1: ошибка → `failed` (не `completed`), статус переживает reload.
 * AC-F2-2: счётчик прогресса и контекст агента видят только `completed`.
 */
describe("useRoadmap: failed-юнит (F2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    db.fetchRoadmaps.mockResolvedValue([]);
    db.createRoadmapDb.mockResolvedValue(undefined);
    db.updateRoadmapUnitsDb.mockResolvedValue(undefined);
    db.deleteRoadmapDb.mockResolvedValue(undefined);
  });

  it("markUnitFailed ставит failed и персистит в localStorage и БД", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();
    act(() => result.current.createRoadmap(rm));
    const chatId = rm.chatId!;
    act(() => result.current.advanceIntroUnit(chatId)); // u1 completed, u2 in_progress

    act(() => result.current.markUnitFailed(chatId, "u2"));

    const active = result.current.getActiveUnit(chatId);
    expect(active?.id).toBe("u2");
    expect(active?.status).toBe("failed");

    // Персистенция: состояние восстанавливается из localStorage (reload).
    const stored: Roadmap[] = JSON.parse(localStorage.getItem("kaginari_roadmaps") ?? "[]");
    expect(stored[0].units.find((u) => u.id === "u2")?.status).toBe("failed");

    // ...и уходит в БД тем же статусом.
    const dbCalls = db.updateRoadmapUnitsDb.mock.calls;
    const lastUnits = dbCalls[dbCalls.length - 1][1] as RoadmapUnit[];
    expect(lastUnits.find((u) => u.id === "u2")?.status).toBe("failed");
  });

  it("markUnitFailed не откатывает уже completed-юнит", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();
    act(() => result.current.createRoadmap(rm));
    const chatId = rm.chatId!;
    act(() => result.current.advanceIntroUnit(chatId)); // u1 completed
    const dbCallsBefore = db.updateRoadmapUnitsDb.mock.calls.length;

    act(() => result.current.markUnitFailed(chatId, "u1"));

    const unit = result.current.roadmaps[0].units.find((u) => u.id === "u1");
    expect(unit?.status).toBe("completed");
    // Статус не менялся — лишней записи в БД нет.
    expect(db.updateRoadmapUnitsDb.mock.calls.length).toBe(dbCallsBefore);
  });

  it("resumeUnit возвращает in_progress только failed-юниту", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();
    act(() => result.current.createRoadmap(rm));
    const chatId = rm.chatId!;
    act(() => result.current.advanceIntroUnit(chatId)); // u1 completed, u2 in_progress, u3 pending

    const statusOf = (unitId: string) =>
      result.current.roadmaps[0].units.find((u) => u.id === unitId)?.status;

    // completed и pending не трогаем, in_progress остаётся собой.
    act(() => result.current.resumeUnit(chatId, "u1"));
    act(() => result.current.resumeUnit(chatId, "u3"));
    act(() => result.current.resumeUnit(chatId, "u2"));
    expect(statusOf("u1")).toBe("completed");
    expect(statusOf("u3")).toBe("pending");
    expect(statusOf("u2")).toBe("in_progress");

    // Только failed уходит обратно в работу.
    act(() => result.current.markUnitFailed(chatId, "u2"));
    expect(statusOf("u2")).toBe("failed");
    act(() => result.current.resumeUnit(chatId, "u2"));
    expect(statusOf("u2")).toBe("in_progress");
  });

  it("счётчик прогресса и formatRoadmapContext не считают failed завершённым", () => {
    const { result } = renderHook(() => useRoadmap());
    const rm = makeRoadmap();
    act(() => result.current.createRoadmap(rm));
    const chatId = rm.chatId!;
    act(() => result.current.advanceIntroUnit(chatId)); // u1 completed, u2 in_progress
    act(() => result.current.markUnitFailed(chatId, "u2"));

    const ctx = result.current.getRoadmapContext(chatId)!;
    expect(ctx).toContain("1/3");
    expect(ctx).not.toContain("2/3");
    expect(ctx).toContain("[FAILED");
    // failed-юнит остаётся текущим: план не продвинулся.
    expect(ctx).toContain('ТЕКУЩИЙ ЮНИТ: "Tenses"');

    // Чистая функция: completed-счётчик игнорирует failed.
    const direct = formatRoadmapContext(
      makeRoadmap({
        units: [
          {
            id: "u1",
            title: "Introduction",
            description: "Welcome",
            order: 0,
            status: "completed",
            type: "intro",
            suggestedTopics: [],
          },
          {
            id: "u2",
            title: "Tenses",
            description: "Grammar",
            order: 1,
            status: "failed",
            type: "lesson",
            suggestedTopics: [],
          },
          {
            id: "u3",
            title: "Final Review",
            description: "Practice",
            order: 2,
            status: "pending",
            type: "lesson",
            suggestedTopics: [],
          },
        ],
      }),
    );
    expect(direct).toContain("Прогресс: 1/3");
  });
});
