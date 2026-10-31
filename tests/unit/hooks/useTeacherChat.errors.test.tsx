import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";
import { LlmRequestTimeoutError } from "@/lib/llm/requestTimeout";

/**
 * useTeacherChat.onError: пользователю уходит понятное сообщение о причине
 * сбоя (см. failureMessage.ts), а не сырая строка транспорта. Строковый
 * поиск «429»/«402» удалён — он бессмысленен для локального llama-server.
 */

const h = vi.hoisted(() => ({
  useChatConfig: null as {
    onError?: (error: Error) => void;
  } | null,
}));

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

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    createAgentUIStream: vi.fn(),
  };
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe("useTeacherChat: onChatError получает понятное сообщение", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.useChatConfig = null;
  });

  function lastError(): (error: Error) => void {
    const onError = h.useChatConfig?.onError;
    expect(onError, "useChat должен получить onError").toBeTruthy();
    return onError as (error: Error) => void;
  }

  it("сетевой сбой → сообщение про модель, без сырой строки «fetch failed»", () => {
    const onChatError = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onChatError }));

    act(() => {
      lastError()(new TypeError("fetch failed"));
    });

    expect(onChatError).toHaveBeenCalledTimes(1);
    const message = onChatError.mock.calls[0][0] as string;
    expect(message).toMatch(/моделью/i);
    expect(message).not.toContain("fetch failed");
  });

  it("нечитаемый ответ модели → сообщение про нечитаемый ответ", () => {
    const onChatError = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onChatError }));

    act(() => {
      lastError()(new Error("LLM response is not valid JSON. Raw start: {oops"));
    });

    const message = onChatError.mock.calls[0][0] as string;
    expect(message).toMatch(/нечитаемый ответ/i);
  });

  it("сырые детали сбоя уходят в logger, а не пользователю", async () => {
    const onChatError = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onChatError }));

    act(() => {
      lastError()(new TypeError("fetch failed"));
    });

    // logger.error вызван (сырьё сохранено), но вторым аргументом — kind, не «429».
    const { logger } = await import("@/lib/logger");
    expect(logger.error).toHaveBeenCalledWith(
      "[useTeacherChat] onError",
      "chat error",
      expect.objectContaining({ message: "fetch failed", kind: "unreachable" }),
    );
  });

  it("таймаут запроса → сообщение «не ответила вовремя» и kind timeout", async () => {
    const onChatError = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", onChatError }));

    act(() => {
      lastError()(new LlmRequestTimeoutError());
    });

    expect(onChatError).toHaveBeenCalledTimes(1);
    const message = onChatError.mock.calls[0][0] as string;
    expect(message).toMatch(/не ответила вовремя/i);
    // Ошибка дедлайна распознаётся СУЩЕСТВУЮЩЕЙ классификацией, не новой.
    const { logger } = await import("@/lib/logger");
    expect(logger.error).toHaveBeenCalledWith(
      "[useTeacherChat] onError",
      "chat error",
      expect.objectContaining({ kind: "timeout" }),
    );
  });
});
