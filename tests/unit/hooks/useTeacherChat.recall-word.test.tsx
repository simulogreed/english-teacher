import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";
import { useProfileSync } from "@/hooks/useProfileSync";

/**
 * F7, AC-12 целиком: возврат due-слова в речь ученика обновляет прогресс
 * повторения. Связка настоящая, как в ChatCard: useTeacherChat (детектор
 * detectRecall по learner-контексту и тексту реплики) → useProfileSync.
 * touchRecall → touchRecalledWord, где «каталог» — пара (word, cefrLevel).
 *
 * Ожидания фичи: слово из каталога, возвращённое в речь, получает обновление;
 * слова вне vocabulary_entries — не получает (и запроса на запись не было);
 * слово, не являющееся текущим recallWord, — не получает.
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

vi.mock("@/lib/llm/client", () => ({ llmGenerateObject: vi.fn() }));

/** Каталог: пара (word, cefrLevel) → word_id; прогресс пишется только для найденной записи. */
const db = vi.hoisted(() => ({
  catalog: new Map<string, string>(),
  /** Каждое обновление прогресса: [word_id, rating]. */
  progressUpserts: [] as unknown[][],
  touch: vi.fn(),
  stats: vi.fn(async () => []),
}));

vi.mock("@/lib/db/queries", () => ({
  touchRecalledWord: async (word: string, cefrLevel: string, rating: string) => {
    db.touch(word, cefrLevel, rating);
    const id = db.catalog.get(`${word}::${cefrLevel}`);
    if (!id) return false; // слова нет в vocabulary_entries — записи не будет
    db.progressUpserts.push([id, rating]);
    return true;
  },
  saveErrorEvents: vi.fn(async () => undefined),
  getRecentErrorCategoryStats: () => db.stats(),
  // due-слово текущего learner-контекста: слово + уровень его записи каталога.
  getDueVocabWords: vi.fn(async () => [{ word: "commit", cefrLevel: "B1", mastery: 1 }]),
}));

const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger }));

function message(id: string, role: "user" | "assistant", text: string) {
  return { id, role, parts: [{ type: "text", text }] };
}

type Correction = { category: string; wrong: string; correct: string };

/**
 * Прогоняет ход: отправка истории + разбор реплики (correctionSchema).
 * `history` — полная история до разбора; по умолчанию одна реплика ученика.
 */
async function turn(
  studentText: string,
  events: Correction[] = [],
  history: Array<{ id: string; role: "user" | "assistant"; text: string }> = [
    { id: "m1", role: "user", text: studentText },
  ],
) {
  await h.useChatConfig?.transport?.sendMessages({
    messages: history.map((m) => message(m.id, m.role, m.text)),
    abortSignal: new AbortController().signal,
  });
  const callbacks = h.agentCallbacks.find((c) => typeof c?.onCorrections === "function");
  expect(callbacks).toBeTruthy();
  callbacks!.onCorrections?.(events);
  await new Promise((r) => setTimeout(r, 0));
}

/**
 * Связка как в ChatCard: реальный touchRecall из профиля в колбэк чата.
 * spy видит выданный хуком удар (слово + уровень + оценка).
 */
function renderTurn(onRecall?: (hit: unknown) => unknown) {
  const profile = {} as Parameters<typeof useProfileSync>[0]["profile"];
  const { result } = renderHook(() =>
    useProfileSync({ profile, updateProfile: vi.fn(), modelId: "local" }),
  );
  const touchRecall = result.current.touchRecall;
  const spy = vi.fn((hit: never) => touchRecall(hit));
  renderHook(() =>
    useTeacherChat({
      modelId: "local",
      chatId: "chat-1",
      onRecallWord: onRecall ?? ((hit) => spy(hit)),
    }),
  );
  return spy;
}

describe("useTeacherChat + touchRecall: возвращённое в речь due-слово (AC-12)", () => {
  beforeEach(() => {
    h.agentCallbacks.length = 0;
    h.useChatConfig = null;
    db.catalog.clear();
    db.catalog.set("commit::B1", "word-1");
    db.progressUpserts.length = 0;
    db.touch.mockReset();
    db.stats.mockReset();
    logger.error.mockReset();
  });

  it("слово есть в каталоге и возвращено в речь — прогресс обновлён", async () => {
    const spy = renderTurn();

    await turn("I will commit to this plan");

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ word: "commit", cefrLevel: "B1", rating: "good" });
    expect(db.progressUpserts).toEqual([["word-1", "good"]]);
  });

  it("слово возвращено с ошибкой — качество again", async () => {
    const spy = renderTurn();

    await turn("I commit to this plan", [
      { category: "Tenses", wrong: "I commit", correct: "I committed" },
    ]);

    expect(spy).toHaveBeenCalledWith({ word: "commit", cefrLevel: "B1", rating: "again" });
    expect(db.progressUpserts).toEqual([["word-1", "again"]]);
  });

  it("слова нет в каталоге словаря — обновления прогресса не происходит", async () => {
    db.catalog.clear();
    renderTurn();

    await turn("I will commit to this plan");

    // Слово возвращено в речь (запрос к каталогу ушёл), но записи прогресса нет:
    // touchRecalledWord вернул false — upsert в user_vocabulary_progress не был.
    expect(db.touch).toHaveBeenCalledWith("commit", "B1", "good");
    expect(db.progressUpserts).toHaveLength(0);
  });

  it("слово не текущий recallWord — прогресс не начисляется", async () => {
    const spy = renderTurn();

    // В реплике другое слово: due-слона в ней нет.
    await turn("That sounds interesting");

    expect(spy).not.toHaveBeenCalled();
    expect(db.touch).not.toHaveBeenCalled();
    expect(db.progressUpserts).toHaveLength(0);
  });

  it("слово прозвучало только в реплике тьютора — прогресс не начисляется", async () => {
    const spy = renderTurn();

    // Детектор смотрит на последнюю реплику УЧЕНИКА: цитата/подсказка тьютора
    // возвращённым в речь словом не считается.
    await turn(
      "That sounds interesting",
      [],
      [
        { id: "m1", role: "user", text: "I do not know what to do" },
        { id: "m2", role: "assistant", text: "Try to commit to a small plan." },
      ],
    );

    expect(spy).not.toHaveBeenCalled();
    expect(db.touch).not.toHaveBeenCalled();
    expect(db.progressUpserts).toHaveLength(0);
  });

  it("слово было в прошлой реплике ученика, в последней его нет — не начисляется", async () => {
    const spy = renderTurn();

    await turn(
      "That sounds interesting",
      [],
      [
        { id: "m1", role: "user", text: "I will commit to this plan" },
        { id: "m2", role: "assistant", text: "Nice." },
        { id: "m3", role: "user", text: "Thanks, what next?" },
      ],
    );

    expect(spy).not.toHaveBeenCalled();
    expect(db.progressUpserts).toHaveLength(0);
  });

  it("словоформы -ing и начало реплики с заглавной — употребление засчитывается", async () => {
    const spy = renderTurn();

    await turn("Committing to a plan is hard");

    expect(spy).toHaveBeenCalledWith({ word: "commit", cefrLevel: "B1", rating: "good" });
    expect(db.progressUpserts).toEqual([["word-1", "good"]]);
  });

  it("сбой БД не роняет ход: ошибка в лог, чат идёт дальше", async () => {
    db.touch.mockImplementation(() => {
      throw new Error("db down");
    });
    const onErrorTurn = vi.fn();
    const profile = {} as Parameters<typeof useProfileSync>[0]["profile"];
    const { result } = renderHook(() =>
      useProfileSync({ profile, updateProfile: vi.fn(), modelId: "local" }),
    );
    renderHook(() =>
      useTeacherChat({
        modelId: "local",
        chatId: "chat-1",
        onErrorTurn,
        onRecallWord: (hit) => result.current.touchRecall(hit),
      }),
    );

    await turn("I will commit to this plan");

    // Ход дошёл до фокуса (трек ошибок не задет) и не упал.
    expect(onErrorTurn).toHaveBeenCalledTimes(1);
    expect(db.progressUpserts).toHaveLength(0);
    expect(logger.error).toHaveBeenCalledWith(
      "[useProfileSync]",
      "srs-bridge: прогресс слова не обновлён",
      expect.any(Error),
    );
  });
});
