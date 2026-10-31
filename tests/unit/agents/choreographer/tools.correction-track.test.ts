import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import type { CorrectionEvent } from "@/agents/choreographer/tools";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";

/**
 * Трек ошибок разговора (AC-1, уровень tool): chat уже запускает распарсенный
 * correctionSchema параллельно с ответом — найденные ошибки реплики ученика
 * должны уходить в колбэк ChatCallbacks.onCorrections (запись в БД делает
 * хук, агент в БД не ходит). Модель мокается на уровне модуля "ai": первый
 * вызов — ответ тьютора (есть system), второй — разбор ошибок (prompt).
 */

const generateTextMock = vi.hoisted(() => vi.fn());
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, generateText: generateTextMock };
});

const saveErrorEventsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/queries", () => ({
  saveVocabularyWords: vi.fn(),
  saveErrorEvents: saveErrorEventsMock,
}));

interface ToolPart {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
}

interface ChatArgs {
  context?: string;
  language?: "english" | "russian";
}

function msg(id: string, role: "user" | "assistant", text: string): ChoreographerMessage {
  return { id, role, parts: [{ type: "text", text }] };
}

const USER_REPLY = "I goed to school yesterday";

interface ToolCallConfig {
  reply?: string;
  /** null — разбор ошибок падает (модель вернула ошибку). */
  correctionOutput?: Record<string, unknown> | null;
}

/** chat вызывает generateText дважды: ответ (system) + разбор ошибок (prompt). */
function stubChatCalls({ reply = "Nice try!", correctionOutput = null }: ToolCallConfig) {
  generateTextMock.mockImplementation((options: Record<string, unknown>) => {
    if (typeof options.system === "string") {
      return Promise.resolve({ text: reply });
    }
    if (correctionOutput === null) {
      return Promise.reject(new Error("model busy"));
    }
    return Promise.resolve({ output: correctionOutput });
  });
}

async function runChat(
  input: ChatArgs,
  history: () => ChoreographerMessage[],
  onCorrections?: (events: CorrectionEvent[]) => void,
): Promise<{ parts: ToolPart[] }[]> {
  const tools = makeChoreographerTools("local", {
    getRecentMessages: history,
    onCorrections,
  });
  const execute = tools.chat.execute as unknown as (
    args: ChatArgs,
    options: unknown,
  ) => AsyncGenerator<{ parts: ToolPart[] }>;
  const chunks: { parts: ToolPart[] }[] = [];
  for await (const chunk of execute(input, { toolCallId: "test", messages: [] })) {
    chunks.push(chunk);
  }
  return chunks;
}

describe("chat: ошибки реплики уходят в колбэк трека", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveErrorEventsMock.mockReset();
  });

  it("реплика с ошибками: onCorrections получает пары wrong/correct с категорией", async () => {
    stubChatCalls({
      correctionOutput: {
        hasErrors: true,
        errors: [
          {
            category: "Irregular verb",
            wrong: "I goed to school",
            correct: "I went to school",
            explanation: "Неправильная форма глагола",
          },
          {
            category: "Subject-verb agreement",
            wrong: "he go",
            correct: "he goes",
            explanation: "Третье лицо",
          },
        ],
        correctedSentence: "I went to school yesterday",
        score: 4,
        scoreComment: "Хорошо, продолжаем!",
      },
    });

    const onCorrections = vi.fn();
    await runChat({}, () => [msg("m1", "user", USER_REPLY)], onCorrections);

    // Разбор состоялся (2 вызова модели — как раньше), трек получил категории.
    expect(generateTextMock).toHaveBeenCalledTimes(2);
    expect(onCorrections).toHaveBeenCalledTimes(1);
    // Один колбэк-вызов на реплику: батч делает хук, не агент.
    expect(onCorrections.mock.calls[0][0]).toEqual([
      { category: "Irregular verb", wrong: "I goed to school", correct: "I went to school" },
      { category: "Subject-verb agreement", wrong: "he go", correct: "he goes" },
    ]);
    // Сам агент в БД не ходит — запись делает хук по колбэку.
    expect(saveErrorEventsMock).not.toHaveBeenCalled();
  });

  it("реплика без ошибок: onCorrections — пустой список, БД не пишется (AC-1)", async () => {
    stubChatCalls({
      correctionOutput: {
        hasErrors: false,
        errors: [],
        correctedSentence: "I went to school yesterday",
        score: 5,
        scoreComment: "ok",
      },
    });

    const onCorrections = vi.fn();
    await runChat({}, () => [msg("m1", "user", "I went to school yesterday")], onCorrections);

    expect(generateTextMock).toHaveBeenCalledTimes(2);
    // F2: разбор состоялся → ход всегда докладывается (пустой список — сигнал
    // «чистая реплика» для фокуса learner-трека), но в БД пустой список не пишется.
    expect(onCorrections).toHaveBeenCalledTimes(1);
    expect(onCorrections.mock.calls[0][0]).toEqual([]);
  });

  it("onCorrections получает только category/wrong/correct", async () => {
    stubChatCalls({
      correctionOutput: {
        hasErrors: true,
        errors: [
          {
            category: "Irregular verb",
            wrong: "I goed",
            correct: "I went",
            explanation: "секретное объяснение",
          },
        ],
        correctedSentence: "I went",
        score: 3,
        scoreComment: "ok",
      },
    });

    const onCorrections = vi.fn();
    await runChat({}, () => [msg("m1", "user", USER_REPLY)], onCorrections);

    expect(onCorrections).toHaveBeenCalledTimes(1);
    expect(onCorrections.mock.calls[0][0]).toEqual([
      { category: "Irregular verb", wrong: "I goed", correct: "I went" },
    ]);
  });

  it("ошибка без категории не попадает в трек", async () => {
    stubChatCalls({
      correctionOutput: {
        hasErrors: true,
        errors: [
          { category: "   ", wrong: "x", correct: "y", explanation: "e" },
          { category: "Articles", wrong: "a apple", correct: "an apple", explanation: "e" },
        ],
        correctedSentence: "an apple",
        score: 3,
        scoreComment: "ok",
      },
    });

    const onCorrections = vi.fn();
    await runChat({}, () => [msg("m1", "user", USER_REPLY)], onCorrections);

    expect(onCorrections.mock.calls[0][0]).toEqual([
      { category: "Articles", wrong: "a apple", correct: "an apple" },
    ]);
  });

  it("разбор ошибок упал — ответ тьютора не роняется, трек не пишется", async () => {
    stubChatCalls({ correctionOutput: null });

    const onCorrections = vi.fn();
    const chunks = await runChat({}, () => [msg("m1", "user", USER_REPLY)], onCorrections);

    expect(chunks).toHaveLength(1);
    expect(chunks[0].parts.some((p) => p.type === "text")).toBe(true);
    expect(onCorrections).not.toHaveBeenCalled();
  });
});
