import { describe, it, expect, vi, beforeEach } from "vitest";
import { generateChapter, ReaderGenerationError } from "@/lib/reader/generateChapter";
import type { Reader, ReaderChapter } from "@/types/reader";

/**
 * F5 / AC-F5-3: следующая глава учитывает план, summary предыдущей,
 * накопительный глоссарий и разрешённый список; carry-over ≥3 проверяет F1.
 * Текст и JSON — отдельные вызовы, JSON retry не перегенерирует текст,
 * repair ровно один; провал gate после repair не блокирует главу (F8b
 * delivery-first) — нарушения идут в qualityWarnings. Настоящие провалы
 * (план, JSON) — ReaderGenerationError.
 */

const generateTextMock = vi.hoisted(() => vi.fn());
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, generateText: generateTextMock };
});

const llmGenerateObjectMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/llm/client", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, llmGenerateObject: llmGenerateObjectMock };
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const KNOWN_SENTENCE = "The old man read the book in the park.";
const OFF_LIST_SENTENCES = [
  "The detective read old books. The detective left soon.",
  "Footage was in the room. Footage showed much.",
  "The surveillance was very quiet. Surveillance ran all day.",
  "A mysterious man walked in. The mysterious case grew.",
  "The puzzled woman asked why. A puzzled look came.",
  "A frantic friend called Marta. Frantic calls came late.",
  "The brave man stayed home. A brave act followed.",
  "The old book vanished today. The book vanished again.",
];

/** 60 × 9 известных слов (540) + 16 off-list предложений по 5 (80) = 620 слов. */
const VALID_TEXT = [...Array(60).fill(KNOWN_SENTENCE), ...OFF_LIST_SENTENCES].join(" ");
const VALID_WORDS = 611;

const PLAN = {
  title: "The Missing Letter",
  blurb: "A quiet town, a lost letter, and one curious neighbour.",
  people: [
    { name: "Anna", role: "retired teacher" },
    { name: "Marta", role: "librarian" },
  ],
  chapters: Array.from({ length: 8 }, (_, index) => ({
    number: index + 1,
    title: `Chapter ${index + 1}`,
    summary: `Anna follows clue number ${index + 1}.`,
  })),
};

const CHAPTER_JSON = {
  title: "The Second Clue",
  summary: "Anna finds a second letter and asks Marta for help.",
  glossary: [
    "detective",
    "footage",
    "surveillance",
    "mysterious",
    "puzzled",
    "frantic",
    "brave",
    "vanish",
  ].map((word, index) => ({
    word,
    translation: `перевод ${index + 1}`,
    definition: `simple definition of ${word}`,
    example: "The detective read old books.",
  })),
  questions: [
    {
      question: "What did the detective read?",
      answer: "Books.",
      acceptIf: ["Some books."],
      evidence: "The detective read old books.",
    },
    {
      question: "Where was the footage?",
      answer: "In the room.",
      evidence: "Footage was in the room.",
    },
  ],
};

function makeReader(overrides: Partial<Reader> = {}): Reader {
  return {
    id: "r1",
    chatId: null,
    title: PLAN.title,
    level: "A2",
    blurb: PLAN.blurb,
    people: PLAN.people,
    plan: { chapters: PLAN.chapters, people: PLAN.people },
    glossary: [
      { word: "detective", translation: "детектив" },
      { word: "footage", translation: "запись" },
      { word: "surveillance", translation: "слежка" },
      { word: "mysterious", translation: "таинственный" },
    ],
    chapterCount: 8,
    currentChapter: 1,
    status: "active",
    createdAt: "2026-10-24T00:00:00.000Z",
    updatedAt: "2026-10-24T00:00:00.000Z",
    ...overrides,
  };
}

const PREVIOUS_CHAPTER: ReaderChapter = {
  id: "c1",
  readerId: "r1",
  number: 1,
  title: "The First Letter",
  text: "Anna sat by the window. She read a letter.",
  summary: "Anna finds a letter in the old house.",
  glossary: [],
  questions: [],
  wordCount: 9,
  createdAt: "2026-10-24T00:00:00.000Z",
};

const INVALID_TEXT = "The detective read books.";

function promptOf(callIndex: number): string {
  return (generateTextMock.mock.calls[callIndex]?.[0] as { prompt: string }).prompt;
}

beforeEach(() => {
  generateTextMock.mockReset();
  llmGenerateObjectMock.mockReset();
  generateTextMock.mockResolvedValue({ text: VALID_TEXT });
  llmGenerateObjectMock.mockResolvedValue(CHAPTER_JSON);
});

describe("generateChapter: happy path", () => {
  it("генерирует главу 2 по плану, summary и накопительному глоссарию", async () => {
    const result = await generateChapter({
      reader: makeReader(),
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });

    expect(result.number).toBe(2);
    expect(result.title).toBe("The Second Clue");
    expect(result.text).toBe(VALID_TEXT);
    expect(result.summary).toBe(CHAPTER_JSON.summary);
    expect(result.glossary).toHaveLength(8);
    expect(result.questions).toHaveLength(2);
    expect(result.wordCount).toBe(VALID_WORDS);

    // Текст и JSON — отдельные вызовы.
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    // Вызов текста ограничен по токенам и penalized по повторам: здесь нет
    // stage-таймаута, без капа зацикленная 4B повесила бы ReaderView навсегда.
    const textOptions = generateTextMock.mock.calls[0]?.[0] as {
      maxOutputTokens?: number;
      frequencyPenalty?: number;
    };
    expect(textOptions.maxOutputTokens).toBe(1350);
    expect(textOptions.frequencyPenalty).toBe(0.3);
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(1);
    expect(llmGenerateObjectMock.mock.calls[0][0]).toBe("local");
    expect(llmGenerateObjectMock.mock.calls[0][1]).toBe("readerChapterJsonSchema");

    const textPrompt = promptOf(0);
    expect(textPrompt).toContain("The Missing Letter");
    expect(textPrompt).toContain("Chapter 2");
    expect(textPrompt).toContain("Anna follows clue number 2.");
    expect(textPrompt).toContain("## PREVIOUS CHAPTER SUMMARY");
    expect(textPrompt).toContain("Anna finds a letter in the old house.");
    expect(textPrompt).toContain("WORDS FROM PREVIOUS CHAPTERS");
    expect(textPrompt).toContain("detective, footage, surveillance, mysterious");
    expect(textPrompt).toContain("## KNOWN WORDS");

    // JSON-промпт получает уже готовый текст, а не план целиком.
    expect(llmGenerateObjectMock.mock.calls[0][2]).toContain(VALID_TEXT);
  });

  it("учебный фокус из плана книги сохраняется в следующей главе", async () => {
    const learningFocus = {
      currentTopics: ["Present Perfect"],
      masteredTopics: ["Past Simple"],
      weakAreas: ["Present Perfect"],
      goals: ["travel"],
      activeTargets: ["Present Perfect"],
      omittedCurrentTopics: 0,
      omittedMasteredTopics: 0,
      hasProfile: true,
    };
    await generateChapter({
      reader: makeReader({
        plan: { chapters: PLAN.chapters, people: PLAN.people, learningFocus },
      }),
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });
    const textPrompt = promptOf(0);
    expect(textPrompt).toContain("## LEARNER CONTEXT");
    expect(textPrompt).toContain("Present Perfect");
    expect(textPrompt).toContain("Past Simple");
  });

  it("книга без learningFocus (legacy) генерируется без блока и не падает", async () => {
    const result = await generateChapter({
      reader: makeReader(),
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });
    expect(result.number).toBe(2);
    expect(promptOf(0)).not.toContain("## LEARNER CONTEXT");
  });

  it("carry-over ≥3 из предыдущего глоссария проходит без repair", async () => {
    const result = await generateChapter({
      reader: makeReader(),
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });

    expect(result.text).toBe(VALID_TEXT);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
  });
});

describe("generateChapter: JSON retry", () => {
  it("повторяет только JSON с тем же текстом", async () => {
    llmGenerateObjectMock.mockResolvedValueOnce({ title: "" }).mockResolvedValueOnce(CHAPTER_JSON);

    const result = await generateChapter({
      reader: makeReader(),
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });

    expect(result.text).toBe(VALID_TEXT);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(2);
    expect(llmGenerateObjectMock.mock.calls[0][2]).toBe(llmGenerateObjectMock.mock.calls[1][2]);
  });
});

describe("generateChapter: настоящий провал (F8b)", () => {
  it("главы нет в плане — ReaderGenerationError, без вызовов модели", async () => {
    const reader = makeReader({ currentChapter: 8 });

    await expect(
      generateChapter({
        reader,
        previousChapter: PREVIOUS_CHAPTER,
        chapters: [PREVIOUS_CHAPTER],
      }),
    ).rejects.toBeInstanceOf(ReaderGenerationError);

    expect(generateTextMock).not.toHaveBeenCalled();
    expect(llmGenerateObjectMock).not.toHaveBeenCalled();
  });

  it("JSON главы не разобрался после retry — ReaderGenerationError, глава нет", async () => {
    llmGenerateObjectMock.mockRejectedValue(new Error("JSON is not valid"));

    await expect(
      generateChapter({
        reader: makeReader(),
        previousChapter: PREVIOUS_CHAPTER,
        chapters: [PREVIOUS_CHAPTER],
      }),
    ).rejects.toBeInstanceOf(ReaderGenerationError);
  });
});

describe("generateChapter: repair", () => {
  it("делает ровно один repair и сохраняет исправленный текст", async () => {
    generateTextMock.mockResolvedValueOnce({ text: INVALID_TEXT }).mockResolvedValue({
      text: VALID_TEXT,
    });

    const result = await generateChapter({
      reader: makeReader(),
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });

    expect(result.text).toBe(VALID_TEXT);
    expect(generateTextMock).toHaveBeenCalledTimes(2);
    expect(promptOf(1)).toContain("## REPAIR");
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(2);
  });

  it("провал repair — глава возвращается с qualityWarnings (F8b delivery-first)", async () => {
    generateTextMock.mockResolvedValue({ text: INVALID_TEXT });

    const result = await generateChapter({
      reader: makeReader(),
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });

    expect(result.text).toBe(INVALID_TEXT);
    expect(result.qualityWarnings?.length).toBeGreaterThan(0);
    // Repair выполнен ровно один раз: текст перегенерирован, JSON — тоже.
    expect(generateTextMock).toHaveBeenCalledTimes(2);
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(2);
  });

  it("carry-over <3 — не блокирует главу: нарушение попадает в qualityWarnings", async () => {
    const reader = makeReader({
      glossary: [
        { word: "zebra", translation: "зебра" },
        { word: "yak", translation: "як" },
        { word: "xylophone", translation: "ксилофон" },
      ],
    });
    generateTextMock.mockResolvedValue({ text: INVALID_TEXT });

    const result = await generateChapter({
      reader,
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });

    expect(result.text).toBe(INVALID_TEXT);
    expect(result.qualityWarnings?.join(" ")).toContain("повторов");
    // repair выполнен ровно один раз.
    expect(generateTextMock).toHaveBeenCalledTimes(2);
  });

  it("glossary-only провал — repair только JSON, текст не перегенерируется", async () => {
    const badGlossary = {
      ...CHAPTER_JSON,
      glossary: CHAPTER_JSON.glossary.map((entry, index) =>
        index === 0 ? { ...entry, word: "banana" } : entry,
      ),
    };
    generateTextMock.mockResolvedValue({ text: VALID_TEXT });
    llmGenerateObjectMock
      .mockResolvedValueOnce(badGlossary)
      .mockResolvedValueOnce(CHAPTER_JSON);

    const result = await generateChapter({
      reader: makeReader(),
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });

    expect(result.text).toBe(VALID_TEXT);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(2);
    const repairPrompt = llmGenerateObjectMock.mock.calls[1][2] as string;
    expect(repairPrompt).toContain("REPAIR");
    expect(repairPrompt).toContain("глоссарий");
    expect(repairPrompt).toContain("banana");
  });

  it("evidence-only провал — repair только JSON, текст не перегенерируется", async () => {
    const badEvidenceJson = {
      ...CHAPTER_JSON,
      questions: [
        CHAPTER_JSON.questions[0],
        { ...CHAPTER_JSON.questions[1], evidence: "Not in the chapter text." },
      ],
    };
    generateTextMock.mockResolvedValue({ text: VALID_TEXT });
    llmGenerateObjectMock
      .mockResolvedValueOnce(badEvidenceJson)
      .mockResolvedValueOnce(CHAPTER_JSON);

    const result = await generateChapter({
      reader: makeReader(),
      previousChapter: PREVIOUS_CHAPTER,
      chapters: [PREVIOUS_CHAPTER],
    });

    expect(result.text).toBe(VALID_TEXT);
    expect(result.questions).toEqual(CHAPTER_JSON.questions);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(2);
    const repairPrompt = llmGenerateObjectMock.mock.calls[1][2] as string;
    expect(repairPrompt).toContain("REPAIR");
    expect(repairPrompt).toContain(VALID_TEXT);
  });
});
