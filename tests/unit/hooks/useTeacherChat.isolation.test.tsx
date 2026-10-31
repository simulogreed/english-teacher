import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";

/**
 * Изоляция чатов: снимок истории «до отправки» привязан к чату-владельцу.
 * Раньше onError/пустой onFinish восстанавливали снимок БЕЗ проверки — после
 * переключения чата это стирало сообщения чужого чата (в e2e выглядело как
 * «новые ответы ассистента: −3»). Квиз восстанавливаем один раз на чат.
 */

const h = vi.hoisted(() => ({
  config: null as {
    onError?: (e: { name?: string; message: string }) => void;
    onFinish?: (r: { message: ChoreographerMessage }) => void;
  } | null,
  chatState: null as { messages: ChoreographerMessage[] } | null,
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: vi.fn((config: (typeof h)["config"]) => {
    h.config = config;
    return {
      messages: h.chatState!.messages,
      input: "",
      setInput: vi.fn(),
      sendMessage: vi.fn(),
      setMessages: vi.fn((m: ChoreographerMessage[]) => {
        h.chatState!.messages = m;
      }),
      status: "ready",
      stop: vi.fn(),
    };
  }),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function msg(id: string, text: string): ChoreographerMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

/** Мок useChat отдаёт messages рендера — после мутации нужен rerender. */
function loadMessages(
  rerender: (props: { chatId?: string }) => void,
  props: { chatId?: string },
  messages: ChoreographerMessage[],
): void {
  h.chatState!.messages = messages;
  act(() => rerender(props));
}

describe("useTeacherChat: изоляция чатов при переключении", () => {
  beforeEach(() => {
    h.config = null;
    h.chatState = { messages: [] };
    vi.clearAllMocks();
  });

  it("onError откатывает историю до отправки, когда владелец совпал", () => {
    const { result, rerender } = renderHook(
      (p: { chatId?: string }) => useTeacherChat({ modelId: "local", ...p }),
      { initialProps: { chatId: "chat-a" } },
    );
    loadMessages(rerender, { chatId: "chat-a" }, [msg("u1", "привет")]);

    act(() => result.current.sendDirectMessage("новый вопрос"));
    // Стрим что-то дописал поверх снимка.
    loadMessages(rerender, { chatId: "chat-a" }, [
      msg("u1", "привет"),
      msg("u2", "новый вопрос"),
      msg("a1", "частичный ответ"),
    ]);

    act(() => h.config!.onError!({ message: "boom" }));

    expect(h.chatState!.messages).toEqual([msg("u1", "привет")]);
  });

  it("onError НЕ подменяет сообщения, если снимок принадлежит другому чату", () => {
    const { result, rerender } = renderHook(
      (p: { chatId?: string }) => useTeacherChat({ modelId: "local", ...p }),
      { initialProps: { chatId: "chat-a" as string | undefined } },
    );
    loadMessages(rerender, { chatId: "chat-a" }, [msg("u1", "привет")]);
    act(() => result.current.sendDirectMessage("вопрос чата A"));

    // Пользователь переключился: useChat теперь загружен чатом B, стрим A
    // ошибся в фоне — откатывать историю A поверх B нельзя.
    rerender({ chatId: "chat-b" });
    const chatBMessages = [msg("b1", "история чата B")];
    h.chatState!.messages = chatBMessages;

    act(() => h.config!.onError!({ message: "boom" }));

    expect(h.chatState!.messages).toBe(chatBMessages);
  });

  it("пустой ответ не вычищает сообщения другого чата", async () => {
    const { result, rerender } = renderHook(
      (p: { chatId?: string }) => useTeacherChat({ modelId: "local", ...p }),
      { initialProps: { chatId: "chat-a" as string | undefined } },
    );
    loadMessages(rerender, { chatId: "chat-a" }, [msg("u1", "привет")]);
    act(() => result.current.sendDirectMessage("вопрос чата A"));

    rerender({ chatId: "chat-b" });
    const chatBMessages = [msg("b1", "история чата B")];
    h.chatState!.messages = chatBMessages;

    const emptyAssistant = { id: "a1", role: "assistant", parts: [] } as ChoreographerMessage;
    act(() => h.config!.onFinish!({ message: emptyAssistant }));
    // setTimeout(0) внутри onFinish — даём таймеру отработать.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(h.chatState!.messages).toBe(chatBMessages);
  });

  it("сохранённый квиз восстанавливается по контексту чата (по одному разу)", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    const quizMessage = {
      id: "quiz-msg",
      role: "assistant",
      parts: [
        {
          type: "tool-startQuiz",
          state: "output-available",
          output: {
            questions: [
              { question: "2+2?", options: ["4", "5"], correctIndex: 0, explanation: "" },
            ],
          },
        },
      ],
    } as unknown as ChoreographerMessage;

    const saved = {
      activeQuiz: {
        messageId: "quiz-msg",
        questions: [],
        currentQuestion: 0,
        score: 1,
        userAnswers: [0],
        retryCount: 0,
        isCompleted: false,
        isPassed: false,
        answeredCurrent: true,
      },
      completedQuizIds: [],
      completedQuizStates: [],
    };

    act(() => {
      result.current.setMessages([quizMessage], { chatId: "chat-b", savedQuizState: saved });
    });
    expect(result.current.activeQuiz?.messageId).toBe("quiz-msg");
    expect(result.current.activeQuiz?.score).toBe(1);

    // Повторная загрузка того же чата не должна сбрасывать прогресс квиза
    // (раньше «restoredQuizRef» был один на хук, но контекст приходил stale).
    act(() => {
      result.current.setMessages([quizMessage], { chatId: "chat-b", savedQuizState: saved });
    });
    expect(result.current.activeQuiz?.score).toBe(1);
  });
});
