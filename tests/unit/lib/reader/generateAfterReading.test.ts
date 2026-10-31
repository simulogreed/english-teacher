import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  generateAfterReading,
  AfterReadingGenerationError,
} from "@/lib/reader/generateAfterReading";
import type { Reader, ReaderChapter } from "@/types/reader";

/**
 * F6 / AC-F6-1, AC-F6-3: after-reading генерирует gap-fill, matching и
 * discussion по полному тексту книги, проверяет evidence и делает ровно один
 * repair. Payload не содержит ответов/evidence — они в answerKey.
 */

const llmGenerateObjectMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/llm/client", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, llmGenerateObject: llmGenerateObjectMock };
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const READER: Reader = {
  id: "r1",
  chatId: null,
  title: "The Missing Letter",
  level: "A2",
  blurb: "A quiet town and a lost letter.",
  people: [
    { name: "Anna", role: "retired teacher" },
    { name: "Marta", role: "librarian" },
  ],
  plan: {
    chapters: [
      { number: 1, title: "The Letter", summary: "Anna follows clue number 1." },
      { number: 2, title: "The Garden", summary: "Marta finds an old key." },
    ],
    people: [
      { name: "Anna", role: "retired teacher" },
      { name: "Marta", role: "librarian" },
    ],
  },
  glossary: [],
  chapterCount: 2,
  currentChapter: 2,
  status: "completed",
  createdAt: "2026-10-24T00:00:00.000Z",
  updatedAt: "2026-10-24T00:00:00.000Z",
};

const CHAPTERS: ReaderChapter[] = [
  {
    id: "c1",
    readerId: "r1",
    number: 1,
    title: "The Letter",
    text: "Anna read the letter in the kitchen. She smiled at Marta.",
    summary: "Anna reads the letter.",
    glossary: [],
    questions: [],
    wordCount: 11,
    createdAt: "2026-10-24T00:00:00.000Z",
  },
  {
    id: "c2",
    readerId: "r1",
    number: 2,
    title: "The Garden",
    text: "Marta worked in the garden. The old key was under the stone.",
    summary: "Marta finds the key.",
    glossary: [],
    questions: [],
    wordCount: 11,
    createdAt: "2026-10-24T00:00:00.000Z",
  },
];

const AFTER_READING_JSON = {
  gapFill: [
    {
      sentence: "Anna read the ___ in the kitchen.",
      answer: "letter",
      acceptIf: ["note"],
      evidence: "Anna read the letter",
    },
    {
      sentence: "She ___ at Marta.",
      answer: "smiled",
      evidence: "She smiled at Marta",
    },
    {
      sentence: "Marta worked in the ___.",
      answer: "garden",
      evidence: "worked in the garden",
    },
    {
      sentence: "The old ___ was under the stone.",
      answer: "key",
      evidence: "The old key was under the stone",
    },
  ],
  matching: [
    { left: "Anna", right: "retired teacher", evidence: "Anna read" },
    { left: "Marta", right: "librarian", evidence: "worked in the garden" },
    { left: "key", right: "stone", evidence: "key was under the stone" },
    { left: "kitchen", right: "room", evidence: "in the kitchen" },
  ],
  discussion: [
    {
      question: "Why did Anna read the letter twice?",
      answer: "She was surprised.",
      evidence: "Anna read the letter",
    },
    {
      question: "What does the key open?",
      answer: "The old door.",
      evidence: "The old key",
    },
  ],
};

function promptOf(callIndex: number): string {
  return llmGenerateObjectMock.mock.calls[callIndex]?.[2] as string;
}

beforeEach(() => {
  llmGenerateObjectMock.mockReset();
  llmGenerateObjectMock.mockResolvedValue(AFTER_READING_JSON);
});

describe("generateAfterReading: happy path", () => {
  it("строит промпт по всей книге и отдаёт три упражнения без ответов в payload", async () => {
    const result = await generateAfterReading({ reader: READER, chapters: CHAPTERS });

    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(1);
    expect(llmGenerateObjectMock.mock.calls[0][0]).toBe("local");
    expect(llmGenerateObjectMock.mock.calls[0][1]).toBe("readerAfterReadingSchema");

    const prompt = promptOf(0);
    expect(prompt).toContain("The Missing Letter");
    expect(prompt).toContain("Anna follows clue number 1.");
    expect(prompt).toContain("## The Letter");
    expect(prompt).toContain("Anna read the letter in the kitchen.");
    expect(prompt).toContain("Marta worked in the garden.");

    expect(result).toHaveLength(3);
    expect(result.map((exercise) => exercise.type)).toEqual(["gap-fill", "matching", "discussion"]);
    expect(result.every((exercise) => exercise.chapterNumber === null)).toBe(true);

    for (const exercise of result) {
      const payload = JSON.stringify(exercise.payload);
      expect(payload).not.toContain("answer");
      expect(payload).not.toContain("evidence");
      expect(payload).not.toContain("acceptIf");
    }

    const gapFill = result[0];
    expect(gapFill.payload).toEqual({
      items: [
        { sentence: "Anna read the ___ in the kitchen." },
        { sentence: "She ___ at Marta." },
        { sentence: "Marta worked in the ___." },
        { sentence: "The old ___ was under the stone." },
      ],
    });
    expect(gapFill.answerKey).toEqual({
      items: [
        { answer: "letter", acceptIf: ["note"], evidence: "Anna read the letter" },
        { answer: "smiled", acceptIf: undefined, evidence: "She smiled at Marta" },
        { answer: "garden", acceptIf: undefined, evidence: "worked in the garden" },
        { answer: "key", acceptIf: undefined, evidence: "The old key was under the stone" },
      ],
    });

    const matching = result[1];
    expect(matching.payload).toEqual({
      left: ["Anna", "Marta", "key", "kitchen"],
      right: ["room", "stone", "librarian", "retired teacher"],
    });
    expect(matching.answerKey).toEqual({ pairs: AFTER_READING_JSON.matching });

    const discussion = result[2];
    expect(discussion.payload).toEqual({
      prompts: [
        { question: "Why did Anna read the letter twice?" },
        { question: "What does the key open?" },
      ],
    });
    expect(discussion.answerKey).toEqual({
      samples: [
        { answer: "She was surprised.", evidence: "Anna read the letter" },
        { answer: "The old door.", evidence: "The old key" },
      ],
    });
  });

  it("matching right не совпадает по порядку с left", async () => {
    const result = await generateAfterReading({ reader: READER, chapters: CHAPTERS });
    const matching = result[1].payload as { left: string[]; right: string[] };
    const leftOrder = (AFTER_READING_JSON.matching as { right: string }[]).map(
      (pair) => pair.right,
    );
    expect(matching.right).not.toEqual(leftOrder);
  });
});

describe("generateAfterReading: evidence repair", () => {
  it("невалидный evidence вызывает ровно один repair и сохраняет исправленный результат", async () => {
    llmGenerateObjectMock
      .mockResolvedValueOnce({
        ...AFTER_READING_JSON,
        gapFill: [
          { ...AFTER_READING_JSON.gapFill[0], evidence: "text that is not in the book" },
          ...AFTER_READING_JSON.gapFill.slice(1),
        ],
      })
      .mockResolvedValueOnce(AFTER_READING_JSON);

    const result = await generateAfterReading({ reader: READER, chapters: CHAPTERS });

    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(2);
    expect(promptOf(1)).toContain("## REPAIR");
    expect(promptOf(1)).toContain("Rewrite ALL exercises");
    expect(result).toHaveLength(3);
  });

  it("провал repair бросает AfterReadingGenerationError с нарушениями", async () => {
    llmGenerateObjectMock.mockResolvedValue({
      ...AFTER_READING_JSON,
      matching: [
        { ...AFTER_READING_JSON.matching[0], evidence: "not in the book" },
        ...AFTER_READING_JSON.matching.slice(1),
      ],
    });

    const error = await generateAfterReading({ reader: READER, chapters: CHAPTERS }).catch(
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(AfterReadingGenerationError);
    expect((error as AfterReadingGenerationError).violations.join(" ")).toContain(
      "evidence not found",
    );
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(2);
  });

  it("Zod-сбой — ошибка без repair и без сохранения", async () => {
    llmGenerateObjectMock.mockResolvedValue({ gapFill: [], matching: [], discussion: [] });

    await expect(
      generateAfterReading({ reader: READER, chapters: CHAPTERS }),
    ).rejects.toBeInstanceOf(AfterReadingGenerationError);
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(1);
  });
});
