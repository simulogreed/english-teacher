import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";

/**
 * Ветка отказа записи (validation-2, finding 4): если saveErrorEvents
 * отвергнут, onErrorTurn не считается по устаревшей статистике — фокус и
 * гистерезис снимаются по неполным данным. Ждём: ход пропускается, ошибка
 * уходит в logger.error, наружу не пробрасывается.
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
    createAgentUIStream: vi.fn(
      async () =>
        new ReadableStream({
          start(controller) {
            controller.close();
          },
        }),
    ),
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

const db = vi.hoisted(() => ({
  saveErrorEvents: vi.fn(),
}));

vi.mock("@/lib/db/queries", () => ({
  saveErrorEvents: db.saveErrorEvents,
}));

const loggerMock = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: loggerMock.error },
}));

function message(id: string, role: "user" | "assistant", text: string) {
  return { id, role, parts: [{ type: "text", text }] };
}

async function sendHistory(messages: unknown[]) {
  await h.useChatConfig?.transport?.sendMessages({
    messages,
    abortSignal: new AbortController().signal,
  });
}

describe("useTeacherChat: отказ записи ошибок пропускает ход learner-трека", () => {
  beforeEach(() => {
    h.agentCallbacks.length = 0;
    h.useChatConfig = null;
    db.saveErrorEvents.mockReset();
    loggerMock.error.mockClear();
  });

  it("saveErrorEvents отклонена → onErrorTurn не вызывается, ошибка в логе", async () => {
    db.saveErrorEvents.mockRejectedValue(new Error("db unavailable"));
    const onErrorTurn = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", chatId: "chat-1", onErrorTurn }));
    await sendHistory([message("m1", "user", "I goed to school yesterday")]);

    const callbacks = h.agentCallbacks.find((c) => typeof c?.onCorrections === "function");
    expect(callbacks).toBeTruthy();

    expect(() =>
      callbacks!.onCorrections?.([
        { category: "Irregular verb", wrong: "I goed", correct: "I went" },
      ]),
    ).not.toThrow();

    // Прогон микротасков: не вызывается даже после резолва записи.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));

    expect(onErrorTurn).not.toHaveBeenCalled();
    // Отказ записи зафиксирован в логе (не молча).
    expect(loggerMock.error).toHaveBeenCalled();
  });

  it("успешная запись (в т.ч. пустой список) по-прежнему доезжает до onErrorTurn", async () => {
    db.saveErrorEvents.mockResolvedValue(undefined);
    const onErrorTurn = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", chatId: "chat-1", onErrorTurn }));
    await sendHistory([message("m1", "user", "I went to school yesterday")]);

    h.agentCallbacks.find((c) => typeof c?.onCorrections === "function")?.onCorrections?.([]);
    await new Promise((r) => setTimeout(r, 0));

    expect(onErrorTurn).toHaveBeenCalledTimes(1);
    expect(onErrorTurn).toHaveBeenCalledWith([]);
  });
});
