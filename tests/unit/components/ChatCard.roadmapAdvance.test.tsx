import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * F-roadmap (e5b5f78) на уровне ChatCard: кнопка «Следующий юнит →» у
 * lesson-юнита (handleAdvanceFromLesson):
 *
 *   (в) при активном НЕЗАВЕРШЁННОМ квизе ручной переход продвигает юнит
 *       ровно один раз: квиз закрывается через discardQuiz БЕЗ результата
 *       (никаких «0/N» в профиль, авто-прод-эффект не увидит
 *       completed+passed квиза позже) и без пометок темы в профиле;
 *   (г) следующий lesson-юнит получает авто-промпт урока (buildLessonPrompt).
 *
 * Contract-first: тест написан против желаемого наблюдаемого поведения
 * ChatCard, а не против устройства моков. Двойное продвижение — главная
 * регрессия, которую здесь ловим.
 */

// ── состояние, общее для тестов ──────────────────────────────────────────────

interface UnitLite {
  id: string;
  title: string;
  description: string;
  suggestedTopics: string[];
  order: number;
  status: "completed" | "in_progress" | "pending" | "failed";
  type: "intro" | "lesson";
}

type ActiveQuizLite = {
  messageId: string;
  isCompleted: boolean;
  isPassed: boolean;
} & Record<string, unknown>;

const h = vi.hoisted(() => {
  const tcListeners = new Set<() => void>();
  const tcEmit = () => tcListeners.forEach((l) => l());

  const tc = {
    activeQuiz: null as ActiveQuizLite | null,
    isLoading: false,
    /** Аргументы вызовов handleQuizComplete: [skipClear?] */
    handleQuizCalls: [] as Array<boolean | undefined>,
    /** Вызовы discardQuiz (закрытие квиза без результата). */
    dismissCalls: [] as string[],
    /** Отправленные скрытые команды (sendDirectMessage). */
    sendCalls: [] as string[],
    sendDirectMessage: function (text: string) {
      tc.sendCalls.push(text);
      tcEmit();
    },
    /** Последний onReplySettled, переданный ChatCard в useTeacherChat (F2). */
    onReplySettled: null as ((result: { ok: boolean; aborted: boolean }) => void) | null,
  };

  const store = {
    advanceCalls: 0,
    /** markUnitFailed / resumeUnit (F2): id юнитов в порядке вызовов. */
    markFailedCalls: [] as string[],
    resumeCalls: [] as string[],
    roadmap: null as {
      id: string;
      chatId: string;
      goal: string;
      level: string;
      createdAt: string;
      updatedAt: string;
      units: UnitLite[];
    } | null,
    /** Пометки тем в профиле — сигнатура авто-прод-эффекта ChatCard. */
    profileMarkCalls: [] as string[],
  };

  const tcSnapshot = () =>
    `${tc.isLoading}|${tc.activeQuiz ? `${tc.activeQuiz.messageId}:${tc.activeQuiz.isCompleted}:${tc.activeQuiz.isPassed}` : "none"}|${tc.sendCalls.length}`;

  const units = (): UnitLite[] => store.roadmap?.units ?? [];

  const unitById = (id: string): UnitLite | undefined => units().find((u) => u.id === id);

  return { tc, tcListeners, tcEmit, tcSubscribe: tcListeners, tcSnapshot, store, unitById };
});

function makeUnit(patch: Partial<UnitLite> & { id: string; order: number }): UnitLite {
  return {
    title: `Юнит ${patch.order + 1}`,
    description: `Описание ${patch.order + 1}`,
    suggestedTopics: [`topic-${patch.order + 1}`],
    status: "pending",
    type: "lesson",
    ...patch,
  } as UnitLite;
}

/** План по умолчанию: intro (закрыт) → lesson (активен) → lesson. */
function seedRoadmap() {
  h.store.roadmap = {
    id: "rm-1",
    chatId: "chat-adv",
    goal: "Свободный английский",
    level: "intermediate",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    units: [
      makeUnit({ id: "u1", order: 0, type: "intro", status: "completed" }),
      makeUnit({
        id: "u2",
        order: 1,
        type: "lesson",
        title: "Времена глагола",
        status: "in_progress",
      }),
      makeUnit({
        id: "u3",
        order: 2,
        type: "lesson",
        title: "Авто-урок 3",
        suggestedTopics: ["present perfect"],
      }),
    ],
  };
  h.store.advanceCalls = 0;
  h.store.markFailedCalls = [];
  h.store.resumeCalls = [];
  h.store.profileMarkCalls = [];
}

// ── моки Контекстов и дочерних представлений ────────────────────────────────

vi.mock("@/contexts/ModelContext", () => ({
  useModelContext: () => ({
    selectedModelId: "local",
    health: { ready: true, busyRestarting: false, restartMessage: null },
    restartLlm: vi.fn(async () => {}),
  }),
}));

vi.mock("@/contexts/StudentProfileContext", () => ({
  useStudentProfile: () => ({
    profile: {
      name: "Тест Тестов",
      initials: "ТТ",
      cefr: { current: "B1" },
      onboardingCompleted: true,
      grammarPath: [],
    },
    isProfileVisible: false,
    showProfile: vi.fn(),
    hideProfile: vi.fn(),
    updateProfile: vi.fn(),
  }),
}));

vi.mock("@/contexts/RoleplayContext", () => ({
  RoleplayProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useRoleplay: () => ({ isRoleplayActive: false }),
}));

vi.mock("@/hooks/useChats", () => ({
  useChats: () => ({
    chats: [
      {
        id: "chat-adv",
        title: "Roadmap chat",
        createdAt: new Date(),
        updatedAt: new Date(),
        projectId: null,
        messages: [{ id: "m-quiz", role: "assistant" }],
        quizState: null,
      },
    ],
    activeChatId: "chat-adv",
    setActiveChatId: vi.fn(),
    createChat: vi.fn(() => "chat-new"),
    updateChatMessages: vi.fn(),
    renameChat: vi.fn(),
    deleteChat: vi.fn(),
    isLoaded: true,
    getDraft: vi.fn(() => ""),
    setDraft: vi.fn(),
    setProjectForChat: vi.fn(),
    waitForChatDb: vi.fn(async () => {}),
  }),
}));

vi.mock("@/hooks/useRoadmap", () => ({
  useRoadmap: () => ({
    getRoadmapForChat: () => h.store.roadmap,
    createRoadmap: vi.fn(),
    // failed-юнит тоже «текущий» — как в настоящем хуке (F2).
    getActiveUnit: () =>
      h.store.roadmap?.units.find((u) => u.status === "in_progress") ??
      h.store.roadmap?.units.find((u) => u.status === "failed") ??
      null,
    markUnitFailed: (_chatId: string, unitId: string) => {
      h.store.markFailedCalls.push(unitId);
      const unit = h.unitById(unitId);
      if (unit && unit.status !== "completed") unit.status = "failed";
    },
    resumeUnit: (_chatId: string, unitId: string) => {
      h.store.resumeCalls.push(unitId);
      const unit = h.unitById(unitId);
      if (unit?.status === "failed") unit.status = "in_progress";
    },
    advanceToNextUnit: () => {
      const rm = h.store.roadmap;
      if (!rm) return null;
      const current = rm.units.find((u) => u.status === "in_progress");
      if (!current) return null;
      h.store.advanceCalls += 1;
      current.status = "completed";
      const next = rm.units.find((u) => u.order === current.order + 1);
      if (next) next.status = "in_progress";
      return next ?? null;
    },
    advanceIntroUnit: vi.fn(() => null),
    deleteRoadmap: vi.fn(),
    getRoadmapContext: () => null,
  }),
}));

/**
 * useTeacherChat: состояния квиза и отправки управляются из теста,
 * handleQuizComplete имитирует настоящий — без skipClear квиз закрывается
 * (setActiveQuiz(null)), со skipClear=true остаётся «завершённым» в стейте.
 */
vi.mock("@/hooks/useTeacherChat", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useTeacherChat: (options?: {
      onReplySettled?: (result: { ok: boolean; aborted: boolean }) => void;
    }) => {
      // ChatCard передаёт сюда судьбу скрытой генерации юнита (F2).
      h.tc.onReplySettled = options?.onReplySettled ?? null;
      useSyncExternalStore((cb) => {
        h.tcListeners.add(cb);
        return () => h.tcListeners.delete(cb);
      }, h.tcSnapshot);
      return {
        messages: [],
        input: "",
        setInput: () => {},
        sendMessage: () => {},
        sendDirectMessage: (text: string) => h.tc.sendDirectMessage(text),
        attachments: [],
        attachmentError: null,
        attachmentsBusy: false,
        addAttachments: vi.fn(),
        removeLastAttachment: vi.fn(),
        clearAttachments: vi.fn(),
        isLoading: h.tc.isLoading,
        stop: vi.fn(),
        clear: vi.fn(),
        setMessages: vi.fn(),
        activeQuiz: h.tc.activeQuiz,
        completedQuizStates: [],
        handleQuizComplete: (skipClear?: boolean) => {
          h.tc.handleQuizCalls.push(skipClear);
          if (!skipClear) h.tc.activeQuiz = null;
          h.tcEmit();
        },
        discardQuiz: () => {
          h.tc.dismissCalls.push("discard");
          h.tc.activeQuiz = null;
          h.tcEmit();
        },
        submitQuizAnswer: vi.fn(),
        advanceQuizQuestion: vi.fn(),
        restartQuiz: vi.fn(),
        flushQuizState: vi.fn(),
      };
    },
  };
});

vi.mock("@/hooks/useProjects", () => ({
  useProjects: () => ({
    projects: [],
    createProject: vi.fn(),
    renameProject: vi.fn(),
    deleteProject: vi.fn(),
    updateProjectPrompt: vi.fn(),
    getProject: () => undefined,
  }),
}));

vi.mock("@/hooks/useProfileSync", () => ({
  useProfileSync: () => ({
    markTopicStarted: vi.fn(),
    markQuizResult: vi.fn(async () => {}),
    markTopicCompletedFromRoadmap: (topic: string) => {
      h.store.profileMarkCalls.push(topic);
    },
    markDayActive: vi.fn(),
    getProfileContext: vi.fn(async () => ""),
    touchRecall: vi.fn(),
  }),
}));

vi.mock("@/hooks/useProactiveInitiation", () => ({
  useProactiveInitiation: () => null,
}));

vi.mock("@/lib/llm/client", () => ({
  llmGenerateObject: vi.fn(async () => ({})),
}));

vi.mock("@/lib/db", () => ({
  updateQuizStateDb: vi.fn(async () => {}),
}));

// Дочерние представления — маркеры; RoadmapPanel ОСТАЁТСЯ НАСТОЯЩИМ:
// тест проверяет клик по его кнопке и мост в handleAdvanceFromLesson.
vi.mock("@/components/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/ChatHeader", () => ({ ChatHeader: () => null }));
vi.mock("@/components/ChatMessages", () => ({
  ChatMessages: ({ messages }: { messages: unknown[] }) => (
    <div data-testid="chat-messages">{messages.length}</div>
  ),
}));
vi.mock("@/components/ChatInput", () => ({ ChatInput: () => null }));
vi.mock("@/components/EmptyState", () => ({ EmptyState: () => null }));

import { ChatCard } from "@/components/ChatCard";

function passedQuiz(): ActiveQuizLite {
  return {
    ...unfinishedQuiz(),
    score: 1,
    userAnswers: [0],
    isCompleted: true,
    isPassed: true,
    answeredCurrent: false,
  };
}

function unfinishedQuiz(): ActiveQuizLite {
  return {
    messageId: "m-quiz",
    questions: [{ question: "?", options: ["a", "b"], correctIndex: 0, explanation: "…" }],
    currentQuestion: 0,
    score: 0,
    userAnswers: [null],
    retryCount: 0,
    isCompleted: false,
    isPassed: false,
    answeredCurrent: false,
  };
}

async function flushTimers(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

beforeEach(() => {
  vi.clearAllMocks();
  seedRoadmap();
  h.tc.activeQuiz = null;
  h.tc.isLoading = false;
  h.tc.handleQuizCalls = [];
  h.tc.dismissCalls = [];
  h.tc.sendCalls = [];
  h.tc.onReplySettled = null;
});

describe("ChatCard: кнопка «Следующий юнит →» у lesson-юнита (F-roadmap e5b5f78)", () => {
  it("сданный квиз сам не перескакивает юнит: переход только по кнопке", async () => {
    const user = userEvent.setup();
    h.tc.activeQuiz = passedQuiz();

    render(<ChatCard />);
    await flushTimers(600);

    // После результата план остаётся на текущем юните: никакого фонового
    // перехода и никакой генерации следующего урока.
    expect(h.store.advanceCalls).toBe(0);
    expect(h.unitById("u2")?.status).toBe("in_progress");
    expect(h.tc.sendCalls).toEqual([]);

    const button = await screen.findByRole("button", { name: "Следующий юнит →" });
    await user.click(button);

    expect(h.store.advanceCalls).toBe(1);
    expect(h.unitById("u2")?.status).toBe("completed");
    expect(h.unitById("u3")?.status).toBe("in_progress");
    expect(h.store.profileMarkCalls.length).toBeGreaterThan(0);
    expect(h.tc.sendCalls).toHaveLength(1);
  });

  it("(в) ручной переход при незавершённом квизе: discardQuiz без результата, ровно один переход", async () => {
    const user = userEvent.setup();
    h.tc.activeQuiz = unfinishedQuiz();

    render(<ChatCard />);
    const button = await screen.findByRole("button", { name: "Следующий юнит →" });
    await user.click(button);

    // P1-2e: недоделанный квиз закрывается discardQuiz-путём —
    // РЕЗУЛЬТАТА нет: ученик не отвечал, «0/9» не репортится.
    expect(h.tc.dismissCalls).toEqual(["discard"]);
    expect(h.tc.handleQuizCalls).toEqual([]);
    expect(h.tc.activeQuiz).toBeNull();
    // Продвижение ровно одно: u2 завершён, u3 в работе.
    expect(h.store.advanceCalls).toBe(1);
    expect(h.unitById("u2")?.status).toBe("completed");
    expect(h.unitById("u3")?.status).toBe("in_progress");

    // Даём отложенным веткам (setTimeout 300/500) досыгать — второй роли нет.
    await flushTimers(600);
    expect(h.store.advanceCalls).toBe(1);
    // Сигнатуры авто-прод-эффекта не появлялись: план не помечал темы в профиле.
    expect(h.store.profileMarkCalls).toEqual([]);
    // И авто-команда следующего юнита отправлена ровно одна.
    expect(h.tc.sendCalls).toHaveLength(1);
  });

  it("(г) следующий lesson-юнит получает авто-промпт урока (buildLessonPrompt)", async () => {
    const user = userEvent.setup();

    render(<ChatCard />);
    const button = await screen.findByRole("button", { name: "Следующий юнит →" });
    await user.click(button);

    await flushTimers(600);
    expect(h.tc.sendCalls).toHaveLength(1);
    const prompt = h.tc.sendCalls[0];
    expect(prompt).toContain("Проведи полный урок");
    expect(prompt).toContain("Авто-урок 3");
    expect(prompt).toContain("present perfect");
    expect(prompt).toContain("intermediate");
  });

  it("(г) следующий practical-юнит получает промпт практического урока, не грамматики", async () => {
    const user = userEvent.setup();
    h.store.roadmap = {
      ...h.store.roadmap!,
      units: h.store.roadmap!.units.map((unit) =>
        unit.id === "u3" ? { ...unit, lessonKind: "practical" as const } : unit,
      ),
    };

    render(<ChatCard />);
    await user.click(await screen.findByRole("button", { name: "Следующий юнит →" }));
    await flushTimers(600);

    expect(h.tc.sendCalls).toHaveLength(1);
    expect(h.tc.sendCalls[0]).toContain("Проведи практический урок");
    expect(h.tc.sendCalls[0]).toContain("Авто-урок 3");
    expect(h.tc.sendCalls[0]).not.toContain("Проведи полный урок");
  });

  it("(г) следующий intro-юнит получает авто-промпт введения (маршрут в startIntro, не в chat)", async () => {
    const user = userEvent.setup();
    h.store.roadmap = {
      ...h.store.roadmap!,
      units: [
        makeUnit({ id: "u1", order: 0, type: "lesson", status: "in_progress", title: "Tenses" }),
        makeUnit({
          id: "u2",
          order: 1,
          type: "intro",
          title: "Введение: Articles",
          status: "pending",
        }),
        makeUnit({ id: "u3", order: 2, type: "lesson" }),
      ],
    };

    render(<ChatCard />);
    const button = await screen.findByRole("button", { name: "Следующий юнит →" });
    await user.click(button);

    await flushTimers(600);
    expect(h.tc.sendCalls).toHaveLength(1);
    // Формулировка «Напиши краткое введение» — точный триггер startIntro
    // в роутере (ЖЁСТКИЙ ПРИОРИТЕТ РОУТИНГА: введение НЕ chat).
    expect(h.tc.sendCalls[0]).toContain("Напиши краткое введение");
    expect(h.tc.sendCalls[0]).toContain("Введение: Articles");
  });

  it("guard: клик во время активной генерации (isLoading) ничего не делает", async () => {
    const user = userEvent.setup();
    h.tc.isLoading = true;

    render(<ChatCard />);
    const button = await screen.findByRole("button", { name: "Следующий юнит →" });
    fireEvent.click(button);

    await flushTimers(600);
    expect(h.store.advanceCalls).toBe(0);
    expect(h.tc.handleQuizCalls).toEqual([]);
    expect(h.tc.sendCalls).toEqual([]);
  });
});

/**
 * F2: сбой генерации юнита не закрывает его. ChatCard связывает скрытую
 * генерацию с юнитом через pendingHiddenUnitRef и по onReplySettled решает,
 * пометить юнит failed (без продвижения) или оставить как есть.
 */
describe("ChatCard: failed-юнит и «Повторить» (F2)", () => {
  it("ошибка скрытой генерации следующего юнита → markUnitFailed, юнит не completed", async () => {
    const user = userEvent.setup();

    render(<ChatCard />);
    await user.click(await screen.findByRole("button", { name: "Следующий юнит →" }));
    await flushTimers(600); // скрытый промпт ушёл, pending-юнит = u3

    act(() => h.tc.onReplySettled?.({ ok: false, aborted: false }));

    expect(h.store.markFailedCalls).toEqual(["u3"]);
    expect(h.unitById("u3")?.status).toBe("failed");
    expect(h.unitById("u3")?.status).not.toBe("completed");
  });

  it("успешный ответ модели → markUnitFailed не вызывается, юнит остаётся в работе", async () => {
    const user = userEvent.setup();

    render(<ChatCard />);
    await user.click(await screen.findByRole("button", { name: "Следующий юнит →" }));
    await flushTimers(600);

    act(() => h.tc.onReplySettled?.({ ok: true, aborted: false }));

    expect(h.store.markFailedCalls).toEqual([]);
    expect(h.unitById("u3")?.status).toBe("in_progress");
  });

  it("«Повторить» у failed lesson-юнита: resumeUnit + повторный промпт, без продвижения плана", async () => {
    const user = userEvent.setup();
    h.unitById("u2")!.status = "failed";

    render(<ChatCard />);
    await user.click(await screen.findByRole("button", { name: "Повторить" }));

    expect(h.store.resumeCalls).toEqual(["u2"]);
    expect(h.store.advanceCalls).toBe(0);
    expect(h.unitById("u2")?.status).toBe("in_progress");
    expect(h.tc.sendCalls).toHaveLength(1);
    expect(h.tc.sendCalls[0]).toContain("Проведи полный урок");
    expect(h.tc.sendCalls[0]).toContain("Времена глагола");
  });
});

/**
 * F8 (регресс run-6): скрытая генерация юнита не должна теряться.
 *
 * Симптомы live-прогона: клик «Следующий юнит» двигал панель, но запроса в
 * модель не было (0 символов, t_first_token = —), юнит навсегда оставался
 * in_progress. Причина — отправка жила в `setTimeout`, а isLoading-ветка
 * делала `return`.
 */
describe("ChatCard: скрытая отправка юнита не теряется (F8)", () => {
  it("«Следующий юнит» отправляет промпт сразу, без ожидания таймера", async () => {
    const user = userEvent.setup();

    render(<ChatCard />);
    await user.click(await screen.findByRole("button", { name: "Следующий юнит →" }));

    // Никаких flushTimers: отправка должна случиться в том же клике.
    expect(h.store.advanceCalls).toBe(1);
    expect(h.tc.sendCalls).toHaveLength(1);
    expect(h.tc.sendCalls[0]).toContain("Авто-урок 3");
  });

  it("двойной клик «Следующий юнит» не двигает план дважды и не шлёт второй prompt", async () => {
    const user = userEvent.setup();

    render(<ChatCard />);
    const button = await screen.findByRole("button", { name: "Следующий юнит →" });
    await user.click(button);
    // После первого клика кнопка принадлежит уже следующему юниту (u3),
    // но повторное нажатие — всё ещё одно намерение пользователя.
    const again = screen.queryByRole("button", { name: "Следующий юнит →" });
    if (again) await user.click(again);

    expect(h.store.advanceCalls).toBe(1);
    expect(h.tc.sendCalls).toHaveLength(1);
    expect(h.unitById("u3")?.status).toBe("in_progress");
  });

  it("Stop во время скрытой генерации не помечает юнит failed", async () => {
    const user = userEvent.setup();

    render(<ChatCard />);
    await user.click(await screen.findByRole("button", { name: "Следующий юнит →" }));

    act(() => h.tc.onReplySettled?.({ ok: false, aborted: true }));

    expect(h.store.markFailedCalls).toEqual([]);
    expect(h.unitById("u3")?.status).toBe("in_progress");
  });

  it("reload: failed-юнит остаётся failed, «Повторить» доступна", async () => {
    h.unitById("u2")!.status = "failed";
    const user = userEvent.setup();

    const first = render(<ChatCard />);
    await screen.findByRole("button", { name: "Повторить" });
    first.unmount();

    render(<ChatCard />);
    await user.click(await screen.findByRole("button", { name: "Повторить" }));

    expect(h.store.advanceCalls).toBe(0);
    expect(h.store.resumeCalls).toEqual(["u2"]);
    expect(h.tc.sendCalls).toHaveLength(1);
  });
});
