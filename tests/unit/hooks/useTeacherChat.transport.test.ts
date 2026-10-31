import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";
import { estimateHistoryTokens } from "@/lib/llm/contextBudget";

/**
 * Контракт транспорта: в модель не уезжает история, отравленная
 * текстовыми имитациями tool call («chat({ language: "english" })»).
 * Такой текст однажды попадает в чат — и модель начинает отвечать им
 * на каждое следующее сообщение.
 */

const h = vi.hoisted(() => ({
  streamCalls: [] as Array<{
    uiMessages: Array<{ role: string; parts: Array<{ type: string; text?: string }> }>;
  }>,
  useChatConfig: null as {
    transport?: { sendMessages: (args: Record<string, unknown>) => Promise<unknown> };
  } | null,
  chatApi: null as { setMessages: ReturnType<typeof vi.fn> } | null,
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    createAgentUIStream: vi.fn(async (args: { uiMessages: never }) => {
      h.streamCalls.push(args as never);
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
    const api = {
      messages: [],
      input: "",
      setInput: vi.fn(),
      sendMessage: vi.fn(),
      setMessages: vi.fn(),
      status: "ready",
      stop: vi.fn(),
    };
    h.chatApi = api;
    return api;
  }),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const PSEUDO = 'chat({ language: "english" })';

describe("useTeacherChat transport", () => {
  beforeEach(() => {
    h.streamCalls.length = 0;
    h.useChatConfig = null;
    h.chatApi = null;
    vi.clearAllMocks();
  });

  it("вычищает псевдо-вызовы из истории перед отправкой модели", async () => {
    renderHook(() => useTeacherChat({ modelId: "local" }));
    const transport = h.useChatConfig?.transport;
    expect(transport).toBeTruthy();

    const poisoned = [
      { id: "m1", role: "user", parts: [{ type: "text", text: "Учавay" }] },
      { id: "a1", role: "assistant", parts: [{ type: "text", text: PSEUDO }] },
      { id: "m2", role: "user", parts: [{ type: "text", text: "Hello" }] },
    ];

    await transport!.sendMessages({
      messages: poisoned,
      abortSignal: new AbortController().signal,
    });

    // Пустая попытка проваливается → повтор с nudge, обе без модели (mock)
    expect(h.streamCalls.length).toBeGreaterThan(0);

    const firstAttempt = h.streamCalls[0].uiMessages;
    const texts = firstAttempt.flatMap((m) => m.parts.map((p) => p.text ?? ""));
    expect(texts.some((t) => t.includes(PSEUDO))).toBe(false);
    expect(firstAttempt.map((m) => m.role)).toEqual(["user", "user"]);
  });

  it("nudge-повтор добавляется отдельным пользовательским сообщением", async () => {
    renderHook(() => useTeacherChat({ modelId: "local" }));
    const transport = h.useChatConfig?.transport;

    await transport!.sendMessages({
      messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "Hello" }] }],
      abortSignal: new AbortController().signal,
    });

    expect(h.streamCalls.length).toBe(2);
    const nudge = h.streamCalls[1].uiMessages.at(-1);
    expect(nudge?.role).toBe("user");
    expect(nudge?.parts[0].text).toMatch(/формат/i);
  });

  it("восстановленная история очищается от псевдо-вызовов при setMessages", () => {
    const { result } = renderHook(() => useTeacherChat({ modelId: "local" }));

    result.current.setMessages([
      { id: "m1", role: "user", parts: [{ type: "text", text: "Учавay" }] },
      { id: "a1", role: "assistant", parts: [{ type: "text", text: PSEUDO }] },
    ] as never);

    const passed = h.chatApi?.setMessages.mock.calls.at(-1)?.[0] as Array<{
      role: string;
      parts: Array<{ text?: string }>;
    }>;
    expect(passed).toHaveLength(1);
    expect(passed[0].role).toBe("user");
  });

  it("вложение доходит до агента: data-часть + заглушка для маршрутизатора", async () => {
    renderHook(() => useTeacherChat({ modelId: "local" }));
    const transport = h.useChatConfig?.transport;

    await transport!.sendMessages({
      messages: [
        {
          id: "m1",
          role: "user",
          parts: [
            {
              type: "data-attachment",
              data: { filename: "essay.md", kind: "md", size: 10, text: "Body", truncated: false },
            },
          ],
        },
      ],
      abortSignal: new AbortController().signal,
    });

    expect(h.streamCalls.length).toBeGreaterThan(0);
    const parts = h.streamCalls[0].uiMessages[0].parts;
    // data-часть сохранена (её читает toChatMessages в инструменте chat)…
    expect(parts.some((p) => p.type === "data-attachment")).toBe(true);
    // …а маршрутизатор получает текстовую подсказку с именем файла
    expect(parts.some((p) => p.type === "text" && (p.text ?? "").includes("essay.md"))).toBe(true);
  });

  it("длинная история усекается до бюджета контекста перед моделью", async () => {
    renderHook(() => useTeacherChat({ modelId: "local" }));
    const transport = h.useChatConfig?.transport;

    // 40 реплик по ~160 токенов — заметно больше fallback-бюджета (4096).
    const long = Array.from({ length: 40 }, (_, i) => ({
      id: `m${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      parts: [{ type: "text", text: "The student practises English every day. ".repeat(16) }],
    }));

    await transport!.sendMessages({
      messages: long,
      abortSignal: new AbortController().signal,
    });

    const sent = h.streamCalls[0].uiMessages as unknown as Array<{
      id: string;
      role: string;
      parts: Array<{ type: string; text?: string }>;
    }>;
    expect(sent.length).toBeLessThan(long.length);
    // Якорь диалога (первое user-сообщение) остался.
    expect(sent[0].id).toBe("m0");
    expect(estimateHistoryTokens(sent)).toBeLessThanOrEqual(4096);
  });
});
