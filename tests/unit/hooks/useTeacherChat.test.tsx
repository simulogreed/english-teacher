import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import type { QuizQuestion } from "@/types/quiz";

/**
 * Поведенческие контракты useTeacherChat: колбэки получают реальные события
 * стрима (onLessonStart/onRoadmapCreated), квиз извлекается из сообщений,
 * история чистится при восстановлении.
 *
 * useChat мокается на уровне конфига (см. useTeacherChat.rollback.test.tsx):
 * h.useChatConfig ловит onError/onFinish/transport, h.chatApi — стабильный api
 * между рендерами.
 */

interface ChatConfig {
  onError?: (error: Error) => void;
  onFinish?: (event: {
    message: { id: string; role: string; parts: unknown[] };
    isAbort?: boolean;
    isError?: boolean;
  }) => void;
  transport?: {
    sendMessages: (args: { messages: unknown[]; abortSignal: AbortSignal }) => Promise<unknown>;
  };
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
  return {
    useChatConfig: null as ChatConfig | null,
    chatApi,
    streamCalls: [] as Array<{
      uiMessages: Array<{ role: string; parts: Array<{ type: string }> }>;
    }>,
  };
});

vi.mock("@ai-sdk/react", () => ({
  useChat: vi.fn((config: (typeof h)["useChatConfig"]) => {
    h.useChatConfig = config;
    return h.chatApi;
  }),
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    createAgentUIStream: vi.fn(async (args: (typeof h)["streamCalls"][number]) => {
      h.streamCalls.push(args);
      return new ReadableStream({
        start(controller) {
          controller.close();
        },
      });
    }),
  };
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const QUESTIONS: QuizQuestion[] = [
  { question: "2+2?", options: ["4", "5"], correctIndex: 0, explanation: "Четыре." },
  { question: "3+3?", options: ["6", "7"], correctIndex: 0, explanation: "Шесть." },
];

function onFinish() {
  const cb = h.useChatConfig?.onFinish;
  expect(cb, "useChat должен получить onFinish").toBeTruthy();
  return cb as NonNullable<ChatConfig["onFinish"]>;
}

/** Сообщение ассистента с завершённым tool-part, как его отдаёт стрим. */
function finishWithParts(parts: unknown[]) {
  act(() => {
    onFinish()({
      message: { id: "m1", role: "assistant", parts },
      isAbort: false,
      isError: false,
    });
  });
}

describe("useTeacherChat: базовое состояние", () => {
  beforeEach(() => {
    h.useChatConfig = null;
    h.chatApi.messages = [];
    h.streamCalls.length = 0;
    vi.clearAllMocks();
  });

  it("стартует с пустым вводом и без активного квиза", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    expect(result.current.input).toBe("");
    expect(result.current.activeQuiz).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it("sendMessage отправляет текст part-ом и очищает ввод", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() => result.current.setInput("Hello, teacher"));
    act(() => result.current.sendMessage());

    expect(h.chatApi.sendMessage).toHaveBeenCalledTimes(1);
    const arg = h.chatApi.sendMessage.mock.calls[0][0] as {
      parts: Array<{ type: string; text?: string }>;
    };
    expect(arg.parts).toEqual([{ type: "text", text: "Hello, teacher" }]);
    expect(result.current.input).toBe("");
  });

  it("пустой ввод без вложений — отправки нет (guard)", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() => result.current.sendMessage());

    expect(h.chatApi.sendMessage).not.toHaveBeenCalled();
  });

  it("clear снимает активный квиз и очищает историю", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() =>
      result.current.setMessages([
        {
          id: "quiz-1",
          role: "assistant",
          parts: [
            { type: "tool-startQuiz", state: "output-available", output: { questions: QUESTIONS } },
          ],
        },
      ] as ChoreographerMessage[]),
    );
    expect(result.current.activeQuiz).not.toBeNull();

    act(() => result.current.clear());

    expect(result.current.activeQuiz).toBeNull();
    expect(h.chatApi.setMessages).toHaveBeenCalledWith([]);
  });
});

describe("useTeacherChat: колбэки стрима", () => {
  beforeEach(() => {
    h.useChatConfig = null;
    h.chatApi.messages = [];
    h.streamCalls.length = 0;
    vi.clearAllMocks();
  });

  it("onLessonStart получает тему урока из tool-startLesson", () => {
    const onLessonStart = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onLessonStart }));

    finishWithParts([
      {
        type: "tool-startLesson",
        state: "output-available",
        input: { topic: "Past Simple" },
        output: {},
      },
    ]);

    expect(onLessonStart).toHaveBeenCalledTimes(1);
    expect(onLessonStart).toHaveBeenCalledWith("Past Simple");
  });

  it("onLessonStart получает тему и из tool-startGrammar", () => {
    const onLessonStart = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onLessonStart }));

    finishWithParts([
      {
        type: "tool-startGrammar",
        state: "output-available",
        input: { topic: "Articles" },
        output: {},
      },
    ]);

    expect(onLessonStart).toHaveBeenCalledWith("Articles");
  });

  it("onRoadmapCreated получает построенный план: первый юнит in_progress, типы назначены", () => {
    const onRoadmapCreated = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onRoadmapCreated }));

    finishWithParts([
      {
        type: "tool-createRoadmap",
        state: "output-available",
        output: {
          goal: "Свободный английский",
          level: "intermediate",
          units: [
            { title: "Введение", description: "Зачем нужен план", suggestedTopics: [] },
            { title: "Tenses", description: "Времена", suggestedTopics: ["present perfect"] },
            { title: "Итоговый тест", description: "Проверка", suggestedTopics: [], type: "test" },
          ],
        },
      },
    ]);

    expect(onRoadmapCreated).toHaveBeenCalledTimes(1);
    const roadmap = onRoadmapCreated.mock.calls[0][0];
    expect(roadmap).toMatchObject({
      goal: "Свободный английский",
      level: "intermediate",
      units: [
        { title: "Введение", order: 0, status: "in_progress", type: "intro" },
        { title: "Tenses", order: 1, status: "pending", type: "lesson" },
      ],
    });
    expect(roadmap.units.some((u: { type: string }) => u.type === "test")).toBe(false);
    expect(roadmap.id).toBeTruthy();
    expect(() => new Date(roadmap.createdAt).toISOString()).not.toThrow();
  });

  it("ответ со startQuiz поднимает активный квиз с вопросами", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    finishWithParts([
      {
        type: "tool-startQuiz",
        state: "output-available",
        output: { questions: QUESTIONS },
      },
    ]);

    expect(result.current.activeQuiz).toMatchObject({
      messageId: "m1",
      questions: QUESTIONS,
      currentQuestion: 0,
      score: 0,
      isCompleted: false,
    });
    expect(result.current.activeQuiz?.userAnswers).toEqual([null, null]);
  });

  it("getProfileContext консультируется при построении агента для отправки", async () => {
    const getProfileContext = vi.fn(() => ({
      cefrLevel: "B1",
      weakAreas: ["grammar"],
      currentTopicsInProgress: ["present-perfect"],
      goals: ["fluency"],
    }));
    renderHook(() => useTeacherChat({ modelId: "local", getProfileContext }));

    const transport = h.useChatConfig?.transport;
    expect(transport, "useChat должен получить transport").toBeTruthy();
    await transport!.sendMessages({
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "Hi" }] }],
      abortSignal: new AbortController().signal,
    });

    expect(getProfileContext).toHaveBeenCalled();
  });
});

describe("useTeacherChat: извлечение квиза из истории (setMessages)", () => {
  beforeEach(() => {
    h.useChatConfig = null;
    h.chatApi.messages = [];
    h.streamCalls.length = 0;
    vi.clearAllMocks();
  });

  it("квиз со startQuiz (плоский output) восстанавливается из истории", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() =>
      result.current.setMessages([
        {
          id: "quiz-1",
          role: "assistant",
          parts: [
            { type: "tool-startQuiz", state: "output-available", output: { questions: QUESTIONS } },
          ],
        },
      ] as ChoreographerMessage[]),
    );

    expect(result.current.activeQuiz).toMatchObject({
      messageId: "quiz-1",
      questions: QUESTIONS,
      currentQuestion: 0,
    });
  });

  it("квиз, вложенный в startLesson (nested generateQuiz), восстанавливается из истории", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() =>
      result.current.setMessages([
        {
          id: "lesson-1",
          role: "assistant",
          parts: [
            {
              type: "tool-startLesson",
              state: "output-available",
              output: {
                parts: [
                  {
                    type: "tool-generateQuiz",
                    state: "output-available",
                    output: { questions: QUESTIONS },
                  },
                ],
              },
            },
          ],
        },
      ] as ChoreographerMessage[]),
    );

    expect(result.current.activeQuiz).toMatchObject({
      messageId: "lesson-1",
      questions: QUESTIONS,
    });
  });

  it("история без квиза не поднимает активный квиз", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() =>
      result.current.setMessages([
        { id: "u1", role: "user", parts: [{ type: "text", text: "Hello" }] },
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "Hi!" }] },
      ] as ChoreographerMessage[]),
    );

    expect(result.current.activeQuiz).toBeNull();
  });

  it("hidden-summary сообщения вычищаются при восстановлении истории", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() =>
      result.current.setMessages([
        { id: "u1", role: "user", parts: [{ type: "text", text: "Привет" }] },
        {
          id: "a1",
          role: "assistant",
          parts: [
            { type: "text", text: "Видимый текст" },
            { type: "hidden-summary", text: "[LESSON: topic=grammar]" },
          ],
        },
      ] as ChoreographerMessage[]),
    );

    const passed = h.chatApi.setMessages.mock.calls.at(-1)?.[0] as Array<{
      id: string;
      parts: unknown[];
    }>;
    expect(passed).toHaveLength(1);
    expect(passed[0].id).toBe("u1");
    expect(result.current.activeQuiz).toBeNull();
  });
});

describe("useTeacherChat: состояние квиза для чата", () => {
  beforeEach(() => {
    h.useChatConfig = null;
    h.chatApi.messages = [];
    h.streamCalls.length = 0;
    vi.clearAllMocks();
  });

  it("onQuizStateChange получает снимок состояния (дебаунс 500 мс)", async () => {
    const onQuizStateChange = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", chatId: "chat-1", onQuizStateChange }));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });

    expect(onQuizStateChange).toHaveBeenCalled();
    expect(onQuizStateChange.mock.calls.at(-1)?.[0]).toEqual({
      activeQuiz: null,
      completedQuizIds: [],
      completedQuizStates: [],
    });
  });

  it("flushQuizState немедленно отдаёт текущий снимок", () => {
    const onQuizStateChange = vi.fn();
    const { result } = renderHook(() =>
      useTeacherChat({ modelId: "local", chatId: "chat-1", onQuizStateChange }),
    );

    act(() => result.current.flushQuizState());

    expect(onQuizStateChange).toHaveBeenCalledTimes(1);
    expect(onQuizStateChange.mock.calls[0][0]).toMatchObject({
      activeQuiz: null,
      completedQuizIds: [],
    });
  });

  it("квиз больше не блокирует ввод: isInputBlocked удалён, поле живёт своей жизнью", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));
    // Гейт ввода убран по требованию пользователя: никакого isInputBlocked.
    expect("isInputBlocked" in result.current).toBe(false);

    act(() =>
      result.current.setMessages([
        {
          id: "quiz-1",
          role: "assistant",
          parts: [
            { type: "tool-startQuiz", state: "output-available", output: { questions: QUESTIONS } },
          ],
        },
      ] as ChoreographerMessage[]),
    );
    // Квиз стал активным — но хук не отдаёт никакого флага блокировки.
    expect(result.current.activeQuiz?.messageId).toBe("quiz-1");
    expect("isInputBlocked" in result.current).toBe(false);
  });
});

/**
 * F2 (регресс run-7): сбой генерации урока приходит текстом-заглушкой
 * `startLesson` (tools.ts ловит ошибку и `yield`-ит текст), поток при этом
 * завершается «успешно». Итог ответа обязан быть `ok:false`, иначе
 * `handleReplySettled` в ChatCard закроет pending-юнит как completed.
 */
describe("useTeacherChat: сбой генерации урока (F2, run-7)", () => {
  const FAILURE = "Извините, произошла ошибка при генерации урока: No output generated.";

  beforeEach(() => {
    h.useChatConfig = null;
    h.chatApi.messages = [];
    h.streamCalls.length = 0;
    vi.clearAllMocks();
  });

  it("заглушка внутри tool-startLesson → onReplySettled({ok:false}) ровно один раз", () => {
    const onReplySettled = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onReplySettled }));

    finishWithParts([
      {
        type: "tool-startLesson",
        state: "output-available",
        input: { topic: "At the airport: check-in" },
        output: { parts: [{ type: "text", text: FAILURE }] },
      },
    ]);

    expect(onReplySettled).toHaveBeenCalledTimes(1);
    expect(onReplySettled).toHaveBeenCalledWith({ ok: false, aborted: false });
  });

  it("заглушка верхнего уровня тоже сбой", () => {
    const onReplySettled = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onReplySettled }));

    finishWithParts([{ type: "text", text: FAILURE }]);

    expect(onReplySettled).toHaveBeenCalledTimes(1);
    expect(onReplySettled).toHaveBeenCalledWith({ ok: false, aborted: false });
  });

  it("отозванный квиз («Не удалось собрать корректный квиз…») не считается сбоем юнита", () => {
    const onReplySettled = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onReplySettled }));

    finishWithParts([
      {
        type: "text",
        text: "Не удалось собрать корректный квиз по уроку — нажмите «Пройти тест», чтобы попробовать ещё раз.",
      },
      { type: "tool-generateGrammarLesson", state: "output-available", output: { rules: [] } },
      { type: "tool-generateVocabulary", state: "output-available", output: { words: [] } },
    ]);

    expect(onReplySettled).toHaveBeenCalledTimes(1);
    expect(onReplySettled).toHaveBeenCalledWith({ ok: true, aborted: false });
  });
});
