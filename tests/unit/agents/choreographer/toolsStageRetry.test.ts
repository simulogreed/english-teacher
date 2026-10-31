import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import { logger } from "@/lib/logger";

// P0-D: этап генерации урока = один retry + per-stage timeout (120 s).
// Поведение проверяется на startVocabulary — самом коротком одиночном
// инструменте с одним вызовом LLM; helper generateStage общий для
// startLesson (grammar/vocabulary/quiz), startGrammar и startQuiz.

const generateTextMock = vi.hoisted(() => vi.fn());
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, generateText: generateTextMock };
});

const saveVocabularyWordsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/queries", () => ({
  saveVocabularyWords: saveVocabularyWordsMock,
}));

const NO_OUTPUT = new Error("No output generated");
const CONTEXT_OVERFLOW = new Error(
  "prompt is too long: 12034 tokens > 8192 available context size",
);

const vocabWords = [
  {
    word: "already",
    partOfSpeech: "adverb",
    translation: "уже",
    example: "I have already finished the task.",
  },
  {
    word: "just",
    partOfSpeech: "adverb",
    translation: "только что",
    example: "She has just called me.",
  },
  {
    word: "ever",
    partOfSpeech: "adverb",
    translation: "когда-либо",
    example: "Have you ever visited London?",
  },
  {
    word: "never",
    partOfSpeech: "adverb",
    translation: "никогда",
    example: "They have never seen the sea.",
  },
  {
    word: "yet",
    partOfSpeech: "adverb",
    translation: "ещё",
    example: "Has he finished yet?",
  },
  {
    word: "present",
    partOfSpeech: "noun",
    translation: "настоящее",
    example: "The present moment matters.",
  },
  {
    word: "perfect",
    partOfSpeech: "adjective",
    translation: "идеальный",
    example: "The plan seems perfect.",
  },
  {
    word: "past",
    partOfSpeech: "noun",
    translation: "прошлое",
    example: "The past cannot change.",
  },
];

interface ToolPart {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
}

async function runStartVocabulary(input: { topic: string; level?: string }) {
  const tools = makeChoreographerTools("local");
  const execute = tools.startVocabulary.execute as unknown as (
    args: { topic: string; level?: string },
    options: unknown,
  ) => AsyncGenerator<{ parts: ToolPart[] }>;
  const chunks: { parts: ToolPart[] }[] = [];
  for await (const chunk of execute(input, { toolCallId: "test", messages: [] })) {
    chunks.push(chunk);
  }
  return chunks;
}

function textOf(chunk: { parts: ToolPart[] }): string {
  return chunk.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text ?? "")
    .join("\n");
}

describe("generateStage: один retry на этап генерации (P0-D)", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
    saveVocabularyWordsMock.mockResolvedValue([]);
    warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    vi.spyOn(logger, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it("первая попытка «No output generated», вторая успешна → ровно 2 вызова, результат отдан", async () => {
    generateTextMock
      .mockRejectedValueOnce(NO_OUTPUT)
      .mockResolvedValueOnce({ output: { words: vocabWords } });

    const chunks = await runStartVocabulary({ topic: "Present Perfect" });

    expect(generateTextMock).toHaveBeenCalledTimes(2);
    const card = chunks[0].parts.find((p) => p.type === "tool-generateVocabulary");
    expect(card?.output?.words).toEqual(vocabWords);
    // урок не скатился в текст-заглушку об ошибке
    expect(textOf(chunks[0])).not.toMatch(/ошибка при генерации/);
    // сбой первой попытки записан в лог ровно один раз
    expect(warnSpy).toHaveBeenCalledTimes(1);
    // обе попытки получают abortSignal (per-stage timeout прокинут в SDK)
    for (const [options] of generateTextMock.mock.calls) {
      expect((options as Record<string, unknown>).abortSignal).toBeInstanceOf(AbortSignal);
    }
  });

  it("обе попытки падают → ровно 2 вызова (не больше), текст-заглушка", async () => {
    generateTextMock.mockRejectedValue(NO_OUTPUT);

    const chunks = await runStartVocabulary({ topic: "Present Perfect" });

    expect(generateTextMock).toHaveBeenCalledTimes(2);
    expect(chunks[0].parts.some((p) => p.type === "tool-generateVocabulary")).toBe(false);
    expect(textOf(chunks[0])).toMatch(/ошибка при генерации лексики/);
    expect(saveVocabularyWordsMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("переполнение контекста не повторяется: ровно 1 вызов", async () => {
    generateTextMock.mockRejectedValue(CONTEXT_OVERFLOW);

    const chunks = await runStartVocabulary({ topic: "Present Perfect" });

    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(chunks[0].parts.some((p) => p.type === "tool-generateVocabulary")).toBe(false);
    expect(textOf(chunks[0])).toMatch(/ошибка при генерации лексики/);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("зависшая генерация: per-stage timeout, ровно один повтор, затем заглушка", async () => {
    vi.useFakeTimers();
    try {
      // «Вечный» промис: транспорт не отвечает и не реагирует на abort.
      generateTextMock.mockImplementation(() => new Promise(() => {}));

      const done = runStartVocabulary({ topic: "Present Perfect" });
      await vi.advanceTimersByTimeAsync(300_000); // первый этап: 300 s таймаут
      await vi.advanceTimersByTimeAsync(300_000); // повтор: ещё 300 s и падение
      const chunks = await done;

      expect(generateTextMock).toHaveBeenCalledTimes(2);
      expect(chunks[0].parts.some((p) => p.type === "tool-generateVocabulary")).toBe(false);
      expect(textOf(chunks[0])).toMatch(/timed out/);
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
