import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";

/**
 * Инвариант отката отправки в useTeacherChat:
 *
 *   ЛЮБОЙ откат (onError, Stop до первого tool-part, провал квиза)
 *   возвращает пользователю его текст.
 *
 * Регрессия: раньше lastInputRef очищался в НАЧАЛЕ onFinish, а история
 * откатывалась в конце. Если Stop приходил до первого tool-part, сообщение
 * уходило из чата (история откатилась), а поле ввода оставалось пустым —
 * текст терялся навсегда.
 */

interface ChatConfig {
  onError?: (error: Error) => void;
  onChatError?: (message: string) => void;
  onFinish?: (event: {
    message: { id: string; role: string; parts: unknown[] };
    isAbort?: boolean;
    isError?: boolean;
  }) => void;
}

/**
 * api создаётся ОДИН раз в vi.hoisted и возвращается тем же объектом:
 * ссылки на функции стабильны между рендерами, поэтому ассерты ниже проверяют
 * именно поведение хука, а не «новый» vi.fn() с прошлого рендера.
 */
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
  useChat: vi.fn((config: (typeof h)["useChatConfig"]) => {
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

const SENT = "Моё сообщение, которое нельзя потерять";

function onFinish() {
  const cb = h.useChatConfig?.onFinish;
  expect(cb, "useChat должен получить onFinish").toBeTruthy();
  return cb as NonNullable<ChatConfig["onFinish"]>;
}

/** Даёт отложенному (setTimeout 0) восстановлению истории выполниться. */
async function flushDeferred() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Stop до первого tool-part: пустое сообщение ассистента + isAbort. */
function stopBeforeFirstPart() {
  act(() => {
    onFinish()({
      message: { id: "m1", role: "assistant", parts: [] },
      isAbort: true,
      isError: false,
    });
  });
}

describe("useTeacherChat: откат возвращает пользователю текст", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.useChatConfig = null;
    // h.chatApi НЕ обнуляем: он создаётся один раз в vi.hoisted и мок его не
    // переприсваивает — обнуление сломало бы рендер (chat === null).
    h.chatApi.messages = [];
  });

  it("Stop до первого tool-part возвращает текст в поле ввода", async () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() => {
      result.current.sendDirectMessage(SENT);
    });
    expect(result.current.input).toBe("");

    stopBeforeFirstPart();
    await flushDeferred();

    expect(result.current.input).toBe(SENT);
  });

  it("Stop до первого tool-part восстанавливает историю до отправки", async () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() => {
      result.current.sendDirectMessage(SENT);
    });
    h.chatApi.setMessages.mockClear();

    stopBeforeFirstPart();
    await flushDeferred();

    expect(h.chatApi.setMessages).toHaveBeenCalledWith([]);
  });

  it("onError возвращает текст в поле ввода", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() => {
      result.current.sendDirectMessage(SENT);
    });

    act(() => {
      h.useChatConfig?.onError?.(new Error("fetch failed"));
    });

    expect(result.current.input).toBe(SENT);
  });

  it("после УСПЕШНОГО ответа следующий откат не возвращает старый текст", async () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() => {
      result.current.sendDirectMessage(SENT);
    });

    // Отправка удалась: непустой ассистентский ответ, без abort/error.
    act(() => {
      onFinish()({
        message: {
          id: "m1",
          role: "assistant",
          parts: [{ type: "text", text: "Готово" }],
        },
        isAbort: false,
        isError: false,
      });
    });
    expect(result.current.input).toBe("");

    // Поздний откат уже не должен возвращать старый текст: снимок очищен
    // на пути успеха.
    stopBeforeFirstPart();
    await flushDeferred();

    expect(result.current.input).not.toBe(SENT);
  });

  it("повторный откат после неудачи восстанавливает текст снова", async () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    act(() => {
      result.current.sendDirectMessage(SENT);
    });

    stopBeforeFirstPart();
    await flushDeferred();
    expect(result.current.input).toBe(SENT);

    // Снимок не очищен неудачным откатом — второй откат тоже восстановит текст.
    stopBeforeFirstPart();
    await flushDeferred();
    expect(result.current.input).toBe(SENT);
  });

  /**
   * «Мёртвое» сообщение (parts есть, рендеримого контента нет, tool-part
   * незамкнут) — раньше оставалось в чате НАВСЕГДА красным fallback-пузырём
   * (MessageBubble NO_RENDERABLE_REPLY_TEXT). Теперь onFinish откатывает
   * отправку и показывается тост через onChatError.
   */
  describe("мёртвое сообщение с незамкнутым tool-part откатывается", () => {
    function deadMessage(state: string) {
      return {
        message: {
          id: "m1",
          role: "assistant",
          parts: [
            { type: "step-start" },
            { type: "tool-createRoadmap", state, input: { goal: "B2" } },
          ],
        },
        isAbort: false,
        isError: false,
      };
    }

    async function finishAndExpectRollback(state: string, withToast: boolean) {
      const onChatError = vi.fn();
      const { result } = renderHook(() => useTeacherChat({ modelId: "local", onChatError }));

      act(() => {
        result.current.sendDirectMessage(SENT);
      });
      h.chatApi.setMessages.mockClear();

      act(() => {
        onFinish()(deadMessage(state));
      });
      await flushDeferred();

      // История откатилась, текст вернулся пользователю.
      expect(h.chatApi.setMessages).toHaveBeenCalledWith([]);
      expect(result.current.input).toBe(SENT);
      if (withToast) {
        expect(onChatError).toHaveBeenCalledWith("Модель не ответила вовремя. Попробуйте ещё раз.");
      } else {
        expect(onChatError).not.toHaveBeenCalled();
      }
    }

    it("оборванный дедлайном tool-part (input-available) откатывается + тост", async () => {
      await finishAndExpectRollback("input-available", true);
    });

    it("output-error (инструмент не отдал результата) откатывается + тост", async () => {
      await finishAndExpectRollback("output-error", true);
    });

    // run-8: причина сбоя инструмента (LessonQualityError) не теряется —
    // тост показывает errorText инструмента, а не generic «модель не ответила».
    // run-8: причина сбоя инструмента (LessonQualityError) не теряется —
    // тост показывает errorText инструмента, а не generic «модель не ответила».
    it("output-error с errorText откатывает + тост с текстом ошибки инструмента", async () => {
      const onChatError = vi.fn();
      const { result } = renderHook(() => useTeacherChat({ modelId: "local", onChatError }));

      act(() => {
        result.current.sendDirectMessage(SENT);
      });
      h.chatApi.setMessages.mockClear();

      act(() => {
        onFinish()({
          message: {
            id: "m1",
            role: "assistant",
            parts: [
              { type: "step-start" },
              {
                type: "tool-startLesson",
                state: "output-error",
                input: { topic: "airport" },
                errorText:
                  "Не удалось собрать корректный урок: ruleSummary: после чистки поле пустое",
              },
            ],
          },
          isAbort: false,
          isError: false,
        });
      });
      await flushDeferred();

      expect(h.chatApi.setMessages).toHaveBeenCalledWith([]);
      expect(result.current.input).toBe(SENT);
      expect(onChatError).toHaveBeenCalledWith(
        "Не удалось собрать корректный урок: ruleSummary: после чистки поле пустое",
      );
    });
  });

  describe("run-10: откат гарантированно пишет снапшот в persist", () => {
    const deadMessage = {
      message: {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "step-start" },
          { type: "tool-startLesson", state: "input-available", input: { topic: "airport" } },
        ],
      },
      isAbort: false,
      isError: false,
    };

    function expectPersistSnapshotWithoutDead(onRollbackPersist: ReturnType<typeof vi.fn>) {
      for (const call of onRollbackPersist.mock.calls) {
        expect(call[0]).toBe("chat-1");
        // В persist не попало ни мёртвого сообщения, ни «незамкнутого»
        // tool-part: после reload fallback-пузыря не будет (run-10, step 99).
        const msgs = call[1] as { id?: string; parts?: { state?: string }[] }[];
        expect(msgs).toEqual([]);
      }
    }

    it("dead-path: onRollbackPersist получает историю без мёртвого сообщения", async () => {
      const onRollbackPersist = vi.fn();
      const { result } = renderHook(() =>
        useTeacherChat({ modelId: "local", chatId: "chat-1", onRollbackPersist }),
      );

      act(() => {
        result.current.sendDirectMessage(SENT);
      });
      h.chatApi.setMessages.mockClear();

      act(() => {
        onFinish()(deadMessage);
      });
      await flushDeferred();

      expect(h.chatApi.setMessages).toHaveBeenCalledWith([]);
      expect(onRollbackPersist).toHaveBeenCalledTimes(1);
      expectPersistSnapshotWithoutDead(onRollbackPersist);
      expect(result.current.input).toBe(SENT);
    });

    it("onError: onRollbackPersist вызывается синхронно с чистым снапшотом", () => {
      const onRollbackPersist = vi.fn();
      const { result } = renderHook(() =>
        useTeacherChat({ modelId: "local", chatId: "chat-1", onRollbackPersist }),
      );

      act(() => {
        result.current.sendDirectMessage(SENT);
      });

      act(() => {
        h.useChatConfig?.onError?.(new Error("fetch failed"));
      });

      expect(onRollbackPersist).toHaveBeenCalledTimes(1);
      expectPersistSnapshotWithoutDead(onRollbackPersist);
      expect(result.current.input).toBe(SENT);
    });
  });

  describe("валидные сообщения с output-available НЕ откатываются", () => {
    async function finishAndExpectKeep(parts: unknown[]) {
      const onChatError = vi.fn();
      const { result } = renderHook(() => useTeacherChat({ modelId: "local", onChatError }));

      act(() => {
        result.current.sendDirectMessage(SENT);
      });
      h.chatApi.setMessages.mockClear();

      act(() => {
        onFinish()({
          message: { id: "m1", role: "assistant", parts },
          isAbort: false,
          isError: false,
        });
      });
      await flushDeferred();

      // Успех lastInputRef очищает: поздний откат уже не вернёт текст.
      expect(h.chatApi.setMessages).not.toHaveBeenCalled();
      expect(result.current.input).toBe("");
      expect(onChatError).not.toHaveBeenCalled();
    }

    it("tool-chat с текстовым ответом в output.parts (обычная реплика)", async () => {
      await finishAndExpectKeep([
        {
          type: "tool-chat",
          state: "output-available",
          input: { language: "english" },
          output: {
            parts: [
              { type: "text", text: "Hello! Let's practice." },
              { type: "hidden-summary", text: "[CHAT: corrections=0, score=N/A]" },
            ],
          },
        },
      ]);
    });

    it("валидный, но не рендеримый декомпозицией вывод (startDrill вне DELEGATION_TOOL_TYPES)", async () => {
      // Откатывать нельзя: инструмент ЗАВЕРШИЛСЯ с результатом; откат только
      // при незамкнутом tool-part (state !== "output-available").
      await finishAndExpectKeep([
        {
          type: "tool-startDrill",
          state: "output-available",
          input: { construct: "Present Perfect" },
          output: {
            parts: [
              { type: "text", text: "Вопрос + подсказка" },
              { type: "hidden-summary", text: "[DRILL: ...]" },
            ],
          },
        },
      ]);
    });

    it("карточка грамматики в output.parts (startGrammar) не откатывается", async () => {
      await finishAndExpectKeep([
        {
          type: "tool-startGrammar",
          state: "output-available",
          input: { topic: "Past Simple" },
          output: {
            parts: [
              {
                type: "tool-generateGrammarLesson",
                state: "output-available",
                output: {
                  _agent: "lesson-agent",
                  _tool: "generateGrammarLesson",
                  title: "Past Simple",
                },
              },
              { type: "hidden-summary", text: "[GRAMMAR: ...]" },
            ],
          },
        },
      ]);
    });
  });
});
