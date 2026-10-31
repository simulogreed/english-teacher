import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";

/**
 * Wiring трека ошибок (AC-1, уровень хука): колбэки агента получают
 * onCorrections из ChatCallbacks, хук мапит события в строки БД
 * (chatId текущего чата + messageId последней user-реплики) и пишет их
 * через saveErrorEvents. Ошибка БД не пробрасывается в чат.
 */

const h = vi.hoisted(() => ({
  agentCallbacks: [] as Array<
    | {
        getRecentMessages: () => unknown;
        onCorrections?: (
          events: Array<{ category: string; wrong: string; correct: string }>,
        ) => void;
      }
    | undefined
  >,
  useChatConfig: null as {
    transport?: { sendMessages: (args: Record<string, unknown>) => Promise<unknown> };
  } | null,
}));

vi.mock("@/agents/choreographer/agent", () => ({
  createChoreographerAgent: vi.fn(
    (
      _modelId: unknown,
      _customPrompt: unknown,
      _roadmapContext: unknown,
      _profileContextFn: unknown,
      callbacks: (typeof h)["agentCallbacks"][number],
    ) => {
      h.agentCallbacks.push(callbacks);
      return {};
    },
  ),
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createAgentUIStream: vi.fn(async () => {
      return new ReadableStream({
        start(controller) {
          controller.close();
        },
      });
    }),
  };
});

vi.mock("@ai-sdk/react", () => ({
  useChat: vi.fn((config: (typeof h)["useChatConfig"]) => {
    h.useChatConfig = config;
    return {
      messages: [],
      input: "",
      setInput: vi.fn(),
      sendMessage: vi.fn(),
      setMessages: vi.fn(),
      status: "ready",
      stop: vi.fn(),
    };
  }),
}));

const saveErrorEventsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/queries", () => ({
  saveErrorEvents: saveErrorEventsMock,
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function message(id: string, role: "user" | "assistant", text: string) {
  return { id, role, parts: [{ type: "text", text }] };
}

/** sendMessages запускает makeAttempt → buildAgent: колбэки агента захватываются. */
async function sendHistory(messages: unknown[]) {
  await h.useChatConfig?.transport?.sendMessages({
    messages,
    abortSignal: new AbortController().signal,
  });
}

describe("useTeacherChat: wiring трека ошибок", () => {
  beforeEach(() => {
    h.agentCallbacks.length = 0;
    h.useChatConfig = null;
    saveErrorEventsMock.mockReset();
    saveErrorEventsMock.mockResolvedValue(undefined);
    vi.clearAllMocks();
  });

  it("onCorrections мапит события: chatId чата + messageId последней user-реплики", async () => {
    renderHook(() => useTeacherChat({ modelId: "local", chatId: "chat-abc" }));
    await sendHistory([
      message("m1", "user", "Hi"),
      message("a1", "assistant", "Hello!"),
      message("m2", "user", "I goed to school yesterday"),
    ]);

    const callbacks = h.agentCallbacks.find((c) => typeof c?.onCorrections === "function");
    expect(callbacks, "агент должен получить onCorrections").toBeTruthy();

    callbacks!.onCorrections?.([
      { category: "Irregular verb", wrong: "I goed", correct: "I went" },
    ]);
    await Promise.resolve();

    expect(saveErrorEventsMock).toHaveBeenCalledTimes(1);
    expect(saveErrorEventsMock.mock.calls[0][0]).toEqual([
      {
        chatId: "chat-abc",
        // именно последняя user-реплика, а не первая в истории
        messageId: "m2",
        category: "Irregular verb",
        wrong: "I goed",
        correct: "I went",
      },
    ]);
  });

  it("реплика БЕЗ ошибок: в хранилище не пишется ничего (AC-1)", async () => {
    // F2 изменил семантику колбэка: onCorrections вызывается КАЖДЫЙ разобранный
    // ход, в т.ч. с пустым списком («чистая реплика» — сигнал снятия фокуса).
    // Инвариант AC-1 («хранилище не меняется») держится на уровне хука:
    // пустой список событий не должен приводить к записи строки error_events.
    const onErrorTurn = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", chatId: "chat-abc", onErrorTurn }));
    await sendHistory([message("m1", "user", "I went to school yesterday")]);

    const callbacks = h.agentCallbacks.find((c) => typeof c?.onCorrections === "function");
    expect(callbacks, "агент должен получить onCorrections").toBeTruthy();

    callbacks!.onCorrections?.([]);
    await Promise.resolve();

    // Ни одной строки в error_events: saveErrorEvents даже не вызывается.
    expect(saveErrorEventsMock).not.toHaveBeenCalled();
    // Ход при этом всё равно доезжает до learner-трека (счётчик чистых реплик).
    expect(onErrorTurn).toHaveBeenCalledTimes(1);
    expect(onErrorTurn).toHaveBeenCalledWith([]);
  });

  it("ошибка записи БД не пробрасывается наружу", async () => {
    saveErrorEventsMock.mockRejectedValue(new Error("db unavailable"));
    const { result } = renderHook(() => useTeacherChat({ modelId: "local", chatId: "chat-1" }));
    expect(result.current.isLoading).toBe(false);

    await sendHistory([message("m1", "user", "Hi")]);
    const callbacks = h.agentCallbacks.find((c) => typeof c?.onCorrections === "function");
    expect(() =>
      callbacks!.onCorrections?.([{ category: "c", wrong: "w", correct: "r" }]),
    ).not.toThrow();
    await Promise.allSettled(saveErrorEventsMock.mock.results.map((r) => r.value));
  });

  it("getRecentMessages по-прежнему отдаёт агенту историю чата", async () => {
    renderHook(() => useTeacherChat({ modelId: "local" }));
    await sendHistory([message("m1", "user", "Hi"), message("a1", "assistant", "Hello!")]);

    const callbacks = h.agentCallbacks.at(-1);
    const recent = callbacks?.getRecentMessages() as Array<{ role: string }>;
    expect(recent.map((m) => m.role)).toEqual(["user", "assistant"]);
  });
});
