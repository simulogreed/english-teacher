import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";

/**
 * Порядок «запись событий хода → расчёт фокуса» (validation-1, finding 2).
 * Раньше onErrorTurn запускался параллельно с fire-and-forget записью в БД,
 * и статистика категорий могла прочитаться БЕЗ событий текущего хода —
 * фокус ставился ходом позже, а гистерезис снятия фиксировал неполный count.
 *
 * Имитация error_events: saveErrorEvents пишет в хранилище при резолве,
 * getRecentErrorCategoryStats читает его. onErrorTurn изучает статистику
 * ровно так же, как useProfileSync.recordErrorTurn.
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

/** Эмуляция error_events: saveErrorEvents пишет строку, stats её читает. */
const db = vi.hoisted(() => ({
  rows: [] as Array<{ category: string }>,
  save: vi.fn(),
  stats: vi.fn(),
}));

vi.mock("@/lib/db/queries", () => ({
  saveErrorEvents: (...args: unknown[]) => db.save(...(args as [never])),
  getRecentErrorCategoryStats: (...args: unknown[]) => db.stats(...(args as [never])),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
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

describe("useTeacherChat: порядок запись событий → расчёт фокуса", () => {
  beforeEach(() => {
    h.agentCallbacks.length = 0;
    h.useChatConfig = null;
    db.rows.length = 0;
    db.stats.mockReset();
    db.stats.mockImplementation(async () => [...db.rows]);
    db.save.mockReset();
  });

  it("событие текущего хода уже в БД, когда onErrorTurn читает статистику", async () => {
    let resolveSave: (() => void) | null = null;
    // Запись «долго»: события попадают в хранилище только при резолве.
    db.save.mockImplementation(
      (rows: Array<{ category: string }>) =>
        new Promise<void>((resolve) => {
          resolveSave = () => {
            db.rows.push(...rows);
            resolve();
          };
        }),
    );

    // Читатель(statsAtTurn) захватывает то, что увидел recordErrorTurn.
    let statsAtTurn: string[] | null = null;
    const onErrorTurn = vi.fn(async () => {
      statsAtTurn = (await db.stats()).map((r) => r.category);
    });
    renderHook(() => useTeacherChat({ modelId: "local", chatId: "chat-1", onErrorTurn }));
    await sendHistory([message("m1", "user", "I goed to school yesterday")]);

    const callbacks = h.agentCallbacks.find((c) => typeof c?.onCorrections === "function");
    expect(callbacks).toBeTruthy();

    callbacks!.onCorrections?.([
      { category: "Irregular verb", wrong: "I goed", correct: "I went" },
    ]);

    // Запись ещё не завершилась → расчёт фокуса должен ждать её, не стартовать.
    await Promise.resolve();
    await Promise.resolve();
    expect(onErrorTurn).not.toHaveBeenCalled();
    expect(statsAtTurn).toBeNull();

    // Завершаем запись: событие хода попадает в таблицу, и только теперь
    // расчёт фокуса получает статистику.
    resolveSave?.();
    await new Promise((r) => setTimeout(r, 0));

    expect(onErrorTurn).toHaveBeenCalledTimes(1);
    expect(onErrorTurn.mock.calls[0][0]).toEqual([
      { category: "Irregular verb", wrong: "I goed", correct: "I went" },
    ]);
    // Статистика хода включает только что записанное на этом ходу событие.
    expect(statsAtTurn).toEqual(["Irregular verb"]);
  });

  it("пустой список ошибок (чистая реплика) тоже доезжает до onErrorTurn", async () => {
    db.save.mockResolvedValue(undefined);
    const onErrorTurn = vi.fn();
    renderHook(() => useTeacherChat({ modelId: "local", chatId: "chat-1", onErrorTurn }));
    await sendHistory([message("m1", "user", "I went to school yesterday")]);

    const callbacks = h.agentCallbacks.find((c) => typeof c?.onCorrections === "function");
    callbacks!.onCorrections?.([]);
    await new Promise((r) => setTimeout(r, 0));

    expect(onErrorTurn).toHaveBeenCalledWith([]);
  });
});
