import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useTeacherChat, extractQuizFromMessage } from "@/hooks/useTeacherChat";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import type { QuizQuestion } from "@/types/quiz";

/**
 * Независимая проверка P0-B (run-7), уровень хука:
 *  1. настоящий ответ startQuiz (вложенный tool-generateQuiz, как его отдаёт
 *     tools.ts) → activeQuiz с прогрессом 0/N, без ложного результата;
 *  2. discardQuiz закрывает квиз БЕЗ onQuizComplete (результат не пишется в
 *     профиль) и НЕ даёт восстановлению истории поднять его снова.
 */

interface ChatConfig {
  onError?: (error: Error) => void;
  onFinish?: (event: {
    message: { id: string; role: string; parts: unknown[] };
    isAbort?: boolean;
    isError?: boolean;
  }) => void;
}

const h = vi.hoisted(() => {
  const api = {
    messages: [] as unknown[],
    input: "",
    setInput: vi.fn(),
    sendMessage: vi.fn(),
    setMessages: vi.fn(),
    status: "streaming",
    stop: vi.fn(),
  };
  return { useChatConfig: null as ChatConfig | null, chatApi: api };
});

vi.mock("@ai-sdk/react", () => ({
  useChat: vi.fn((config: ChatConfig) => {
    h.useChatConfig = config;
    return h.chatApi;
  }),
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, createAgentUIStream: vi.fn() };
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const Q1: QuizQuestion = {
  question: "Q1",
  options: ["a", "b", "c", "d"],
  correctIndex: 0,
  explanation: "…",
};
const Q2: QuizQuestion = { ...Q1, question: "Q2" };
const Q3: QuizQuestion = { ...Q1, question: "Q3" };

/** Ответ ровно в той форме, в которой его yield-ит tools.ts:startQuiz. */
function startQuizMessage(): ChoreographerMessage {
  return {
    id: "m-final",
    role: "assistant",
    parts: [
      {
        type: "tool-startQuiz",
        state: "output-available",
        input: { topic: "Past Simple" },
        output: {
          parts: [
            {
              type: "tool-generateQuiz",
              state: "output-available",
              output: {
                _agent: "lesson-agent",
                _tool: "generateQuiz",
                topic: "Past Simple",
                questions: [Q1, Q2, Q3],
              },
            },
            { type: "hidden-summary", text: "[LESSON: type=quiz, generated=true]" },
          ],
        },
      },
    ],
  } as unknown as ChoreographerMessage;
}

function finishWith(message: ChoreographerMessage) {
  act(() => {
    h.useChatConfig?.onFinish?.({ message, isAbort: false, isError: false });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.useChatConfig = null;
  h.chatApi.messages = [];
});

describe("useTeacherChat / итоговый тест: настоящий ответ startQuiz", () => {
  it("вложенный tool-generateQuiz → activeQuiz 0/N, ответы пустые", () => {
    const onQuizComplete = vi.fn(async () => {});
    const onChatError = vi.fn();
    const { result } = renderHook(() =>
      useTeacherChat({ modelId: "local", onQuizComplete, onChatError, chatId: "chat-1" }),
    );

    act(() => {
      result.current.sendDirectMessage("Дай квиз по теме Past Simple.");
    });
    const message = startQuizMessage();
    finishWith(message);

    expect(result.current.activeQuiz).toMatchObject({
      messageId: "m-final",
      currentQuestion: 0,
      score: 0,
      isCompleted: false,
      isPassed: false,
      answeredCurrent: false,
    });
    expect(result.current.activeQuiz?.questions).toHaveLength(3);
    expect(result.current.activeQuiz?.userAnswers).toEqual([null, null, null]);
    expect(onChatError).not.toHaveBeenCalled();
    expect(onQuizComplete).not.toHaveBeenCalled();
  });

  it("discardQuiz не пишет результат и не даёт истории восстановить квиз", () => {
    const onQuizComplete = vi.fn(async () => {});
    const onQuizStateChange = vi.fn();
    const { result } = renderHook(() =>
      useTeacherChat({
        modelId: "local",
        onQuizComplete,
        onQuizStateChange,
        chatId: "chat-1",
      }),
    );

    act(() => {
      result.current.sendDirectMessage("Дай квиз по теме Past Simple.");
    });
    const message = startQuizMessage();
    finishWith(message);
    expect(result.current.activeQuiz?.messageId).toBe("m-final");

    // Переход к следующему юниту при незавершённом квизе → discardQuiz.
    act(() => {
      result.current.discardQuiz();
    });

    expect(result.current.activeQuiz).toBeNull();
    expect(onQuizComplete).not.toHaveBeenCalled();

    // Восстановление истории того же чата не должно вернуть брошенный квиз
    // (quiz-lock по messageId): иначе composer снова заблокируется.
    act(() => {
      result.current.setMessages([message], { chatId: "chat-1" });
    });

    expect(result.current.activeQuiz).toBeNull();
  });
});

describe("extractQuizFromMessage: вложенный startQuiz", () => {
  it("достаёт вопросы из tool-startQuiz.output.parts[tool-generateQuiz]", () => {
    expect(extractQuizFromMessage(startQuizMessage())).toEqual([Q1, Q2, Q3]);
  });
});
