import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * F2, регресс run-7: сбой генерации урока приходит не ошибкой, а текстом-
 * заглушкой внутри tool-startLesson (`Извините, произошла ошибка при
 * генерации урока: No output generated.`). Поток завершается «успешно», и
 * раньше pending-юнит закрывался как completed, а панель сдвигалась.
 *
 * Здесь ChatCard собран с НАСТОЯЩИМ useTeacherChat (useChat мокается только
 * ради доступа к onFinish): проверяется вся цепочка «финальное сообщение →
 * onReplySettled(false) → юнит failed, план не продвинут».
 */

interface UnitLite {
  id: string;
  title: string;
  description: string;
  suggestedTopics: string[];
  order: number;
  status: "completed" | "in_progress" | "pending" | "failed";
  type: "intro" | "lesson";
}

interface ChatConfig {
  onFinish?: (event: {
    message: { id: string; role: string; parts: unknown[] };
    isAbort?: boolean;
    isError?: boolean;
  }) => void;
}

const h = vi.hoisted(() => {
  const chatApi = {
    messages: [] as unknown[],
    input: "",
    setInput: vi.fn(),
    sendMessage: vi.fn(),
    setMessages: vi.fn(),
    status: "ready",
    stop: vi.fn(),
  };

  const store = {
    advanceCalls: 0,
    markFailedCalls: [] as string[],
    roadmap: null as {
      id: string;
      chatId: string;
      goal: string;
      level: string;
      createdAt: string;
      updatedAt: string;
      units: UnitLite[];
    } | null,
  };

  return {
    useChatConfig: null as ChatConfig | null,
    chatApi,
    store,
    unitById: (id: string) => store.roadmap?.units.find((u) => u.id === id),
  };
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

/** План: intro закрыт → lesson в работе (u2) → lesson (u3). */
function seedRoadmap() {
  h.store.roadmap = {
    id: "rm-1",
    chatId: "chat-gen",
    goal: "Свободный английский",
    level: "intermediate",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    units: [
      makeUnit({ id: "u1", order: 0, type: "intro", status: "completed" }),
      makeUnit({ id: "u2", order: 1, type: "lesson", status: "in_progress" }),
      makeUnit({ id: "u3", order: 2, type: "lesson", title: "At the airport: check-in" }),
    ],
  };
  h.store.advanceCalls = 0;
  h.store.markFailedCalls = [];
}

// ── моки (как в ChatCard.roadmapAdvance.test.tsx) ────────────────────────────

vi.mock("@ai-sdk/react", () => ({
  useChat: vi.fn((config: ChatConfig) => {
    h.useChatConfig = config;
    return h.chatApi;
  }),
}));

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
        id: "chat-gen",
        title: "Generation chat",
        createdAt: new Date(),
        updatedAt: new Date(),
        projectId: null,
        messages: [],
        quizState: null,
      },
    ],
    activeChatId: "chat-gen",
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
    getActiveUnit: () =>
      h.store.roadmap?.units.find((u) => u.status === "in_progress") ??
      h.store.roadmap?.units.find((u) => u.status === "failed") ??
      null,
    markUnitFailed: (_chatId: string, unitId: string) => {
      h.store.markFailedCalls.push(unitId);
      const unit = h.unitById(unitId);
      if (unit && unit.status !== "completed") unit.status = "failed";
    },
    resumeUnit: vi.fn(),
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
    markTopicCompletedFromRoadmap: vi.fn(),
    markDayActive: vi.fn(),
    recordErrorTurn: vi.fn(),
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

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@/components/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/ChatHeader", () => ({ ChatHeader: () => null }));
vi.mock("@/components/ChatMessages", () => ({ ChatMessages: () => null }));
vi.mock("@/components/ChatInput", () => ({ ChatInput: () => null }));
vi.mock("@/components/EmptyState", () => ({ EmptyState: () => null }));

import { ChatCard } from "@/components/ChatCard";

/** Финальное сообщение ассистента ровно как в run-7: заглушка startLesson. */
function failedLessonMessage() {
  return {
    id: "m-run-7",
    role: "assistant",
    parts: [
      {
        type: "tool-startLesson",
        state: "output-available",
        input: { topic: "At the airport: check-in" },
        output: {
          parts: [
            {
              type: "text",
              text: "Извините, произошла ошибка при генерации урока: No output generated.",
            },
          ],
        },
      },
    ],
  };
}

function finishWith(message: ReturnType<typeof failedLessonMessage>) {
  const onFinish = h.useChatConfig?.onFinish;
  expect(onFinish, "useChat должен получить onFinish").toBeTruthy();
  act(() => onFinish!({ message, isAbort: false, isError: false }));
}

async function startNextLesson() {
  const user = userEvent.setup();
  render(<ChatCard />);
  await user.click(await screen.findByRole("button", { name: "Следующий юнит →" }));
  // Клик продвинул план и отправил скрытый промпт: pending-юнит = u3.
  expect(h.store.advanceCalls).toBe(1);
  expect(h.unitById("u3")?.status).toBe("in_progress");
}

beforeEach(() => {
  vi.clearAllMocks();
  seedRoadmap();
  h.useChatConfig = null;
  h.chatApi.messages = [];
  h.chatApi.sendMessage.mockClear();
});

describe("ChatCard: сбой генерации урока не закрывает юнит (F2, run-7)", () => {
  it("заглушка «No output generated» → pending-юнит failed, план не продвигается", async () => {
    await startNextLesson();

    finishWith(failedLessonMessage());

    expect(h.store.markFailedCalls).toEqual(["u3"]);
    expect(h.unitById("u3")?.status).toBe("failed");
    expect(h.unitById("u3")?.status).not.toBe("completed");
    // Продвижение осталось одно — то, что сделал клик.
    expect(h.store.advanceCalls).toBe(1);
  });

  it("повторный settle не дублирует эффект (pending-юнит уже снят)", async () => {
    await startNextLesson();

    const msg = failedLessonMessage();
    finishWith(msg);
    finishWith(msg);

    expect(h.store.markFailedCalls).toEqual(["u3"]);
    expect(h.store.advanceCalls).toBe(1);
    expect(h.unitById("u3")?.status).toBe("failed");
  });

  it("валидный урок → юнит остаётся в работе, markUnitFailed не вызывается", async () => {
    await startNextLesson();

    finishWith({
      id: "m-ok",
      role: "assistant",
      parts: [
        {
          type: "tool-startLesson",
          state: "output-available",
          input: { topic: "At the airport: check-in" },
          output: {
            parts: [{ type: "text", text: "Отлично! Урок готов! Начнём!" }],
          },
        },
      ],
    });

    expect(h.store.markFailedCalls).toEqual([]);
    expect(h.unitById("u3")?.status).toBe("in_progress");
  });
});
