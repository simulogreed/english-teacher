import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import { logger } from "@/lib/logger";

/**
 * F3 / AC-F3-2..AC-F3-7: инструмент `startReader`.
 *
 * Поток: план (llmGenerateObject) → текст главы (generateText, plain) → JSON
 * главы (llmGenerateObject, один retry с тем же текстом) → level gate F1 →
 * ровно один repair → createReaderDb → один yield. Delivery-first: нарушения
 * gate после repair не блокируют выдачу — книга сохраняется, нарушения в
 * `qualityWarnings` + `logger.warn`. Настоящий провал (план, JSON, таймаут) —
 * failed output без записи в БД.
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

const createReaderDbMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/queries", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, createReaderDb: createReaderDbMock };
});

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

/**
 * 60 предложений по 9 известных слов (540) + 16 предложений с off-list словами
 * по 5 слов (80) = 620 слов. Coverage ~95%+, новых лемм 8, max 9, avg ~8.5.
 */
const VALID_A2_TEXT = [...Array(60).fill(KNOWN_SENTENCE), ...OFF_LIST_SENTENCES].join(" ");
const VALID_A2_WORDS = 611;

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
  title: "The Missing Letter",
  summary: "Anna finds a letter and asks Marta for help.",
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
    example: "The old man read the book in the park.",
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

const INVALID_TEXT = "The detective read books.";

interface ToolPart {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
}

async function runStartReader(input: { topic: string; level?: "A2" | "B1" }) {
  const tools = makeChoreographerTools("local");
  const execute = tools.startReader.execute as unknown as (
    args: { topic: string; level?: "A2" | "B1" },
    options: unknown,
  ) => AsyncGenerator<{ parts: ToolPart[] }>;

  const chunks: { parts: ToolPart[] }[] = [];
  for await (const chunk of execute(input, { toolCallId: "test", messages: [] })) {
    chunks.push(chunk);
  }
  return chunks;
}

function toolOutput(chunks: { parts: ToolPart[] }[]): Record<string, unknown> {
  const part = chunks
    .flatMap((chunk) => chunk.parts)
    .find((item) => item.type === "tool-startReader");
  expect(part).toBeDefined();
  return part?.output ?? {};
}

function textOf(chunks: { parts: ToolPart[] }[]): string {
  return chunks
    .flatMap((chunk) => chunk.parts)
    .filter((item) => item.type === "text")
    .map((item) => item.text ?? "")
    .join("\n");
}

beforeEach(() => {
  generateTextMock.mockReset();
  llmGenerateObjectMock.mockReset();
  createReaderDbMock.mockReset();
  createReaderDbMock.mockResolvedValue("reader-1");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("startReader: регистрация и вход", () => {
  it("зарегистрирован и принимает topic + необязательный level", () => {
    const tools = makeChoreographerTools("local");
    expect(tools.startReader).toBeDefined();
    expect(typeof tools.startReader.execute).toBe("function");

    const schema = tools.startReader.inputSchema as unknown as {
      safeParse: (value: unknown) => { success: boolean };
    };
    expect(schema.safeParse({ topic: "detective story" }).success).toBe(true);
    expect(schema.safeParse({ topic: "detective story", level: "B1" }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ topic: "x", level: "C1" }).success).toBe(false);
  });
});

describe("startReader: happy path (AC-F3-2, AC-F3-5)", () => {
  beforeEach(() => {
    llmGenerateObjectMock.mockResolvedValueOnce(PLAN).mockResolvedValueOnce(CHAPTER_JSON);
    generateTextMock.mockResolvedValue({ text: VALID_A2_TEXT });
  });

  it("даёт ровно один tool-output и сохраняет книгу с главой 1", async () => {
    const chunks = await runStartReader({ topic: "detective story" });

    expect(chunks).toHaveLength(1);
    expect(chunks[0].parts.filter((item) => item.type === "tool-startReader")).toHaveLength(1);
    expect(chunks[0].parts.some((item) => item.type === "hidden-summary")).toBe(true);

    const output = toolOutput(chunks);
    expect(output.readerId).toBe("reader-1");
    expect(output.title).toBe(PLAN.title);
    expect(output.level).toBe("A2");
    expect(output.chapterCount).toBe(8);
    expect(output.firstChapterNumber).toBe(1);
    expect(output.failed).toBeUndefined();
    // F8b: gate прошёл — предупреждений нет.
    expect(output.qualityWarnings).toEqual([]);
    expect(output.questions).toEqual(CHAPTER_JSON.questions);
    expect(output.glossary).toEqual(CHAPTER_JSON.glossary);
    // JSON главы не требует paragraphs[] (AC-F3-5).
    expect(output).not.toHaveProperty("paragraphs");

    expect(createReaderDbMock).toHaveBeenCalledTimes(1);
    const dbInput = createReaderDbMock.mock.calls[0][0] as {
      level: string;
      chapterCount: number;
      chapters: Array<Record<string, unknown>>;
      glossary: unknown;
      exercises: unknown;
    };
    expect(dbInput.level).toBe("A2");
    expect(dbInput.chapterCount).toBe(8);
    expect(dbInput.chapters).toHaveLength(1);
    expect(dbInput.chapters[0]).toMatchObject({
      number: 1,
      title: CHAPTER_JSON.title,
      text: VALID_A2_TEXT,
      summary: CHAPTER_JSON.summary,
      glossary: CHAPTER_JSON.glossary,
      questions: CHAPTER_JSON.questions,
      wordCount: VALID_A2_WORDS,
    });
    expect(dbInput.glossary).toEqual(CHAPTER_JSON.glossary);
    expect(dbInput.exercises).toEqual([]);
  });

  it("текст и JSON главы — отдельные вызовы, текст без JSON-обёртки", async () => {
    await runStartReader({ topic: "detective story" });

    expect(generateTextMock).toHaveBeenCalledTimes(1);
    const [textOptions] = generateTextMock.mock.calls[0] as [
      {
        temperature: number;
        maxRetries: number;
        maxOutputTokens?: number;
        frequencyPenalty?: number;
        output?: unknown;
        prompt: string;
      },
    ];
    expect(textOptions.temperature).toBe(0.2);
    expect(textOptions.maxRetries).toBe(0);
    // Без EOS-стопа Qwen3-4B зацикливается и генерит до контекста (>6 мин) —
    // вызов текста главы обязан иметь кап и разрыватель повторов (2026-10-26;
    // кап поднят до 2000 токенов — live 4B писал главы по ~991 слово).
    expect(textOptions.maxOutputTokens).toBe(2000);
    expect(textOptions.frequencyPenalty).toBe(0.3);
    expect(textOptions.output).toBeUndefined();
    expect(textOptions.prompt).toContain("PLAIN ENGLISH PROSE");

    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(2);
    expect(llmGenerateObjectMock.mock.calls[0][1]).toBe("readerPlanSchema");
    expect(llmGenerateObjectMock.mock.calls[1][1]).toBe("readerChapterJsonSchema");
    // JSON-вызов получает уже готовый текст, а не генерирует его заново.
    expect(llmGenerateObjectMock.mock.calls[1][2] as string).toContain(VALID_A2_TEXT);
  });

  it("B1 передаётся в промпт и в БД", async () => {
    await runStartReader({ topic: "adventure", level: "B1" });

    const dbInput = createReaderDbMock.mock.calls[0][0] as { level: string };
    expect(dbInput.level).toBe("B1");
    const [textOptions] = generateTextMock.mock.calls[0] as [{ prompt: string }];
    expect(textOptions.prompt).toContain("B1");
  });

  it("AC-F3-7: внешний fetch не вызывается", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await runStartReader({ topic: "detective story" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-F3-7: все LLM-вызовы идут на локальный base URL 127.0.0.1:8081", async () => {
    await runStartReader({ topic: "detective story" });

    // llmGenerateObject получает только id модели каталога.
    expect(llmGenerateObjectMock.mock.calls.map((call) => call[0])).toEqual(["local", "local"]);

    // generateText получает реальный объект модели из createModel("local");
    // его URL — локальный llama-server, а не облачный провайдер.
    const [textOptions] = generateTextMock.mock.calls[0] as [
      {
        model: {
          modelId: string;
          config: { url: (options: { modelId: string; path: string }) => string };
        };
      },
    ];
    expect(textOptions.model.modelId).toBe("local");
    expect(textOptions.model.config.url({ modelId: "local", path: "/chat/completions" })).toBe(
      "http://127.0.0.1:8081/v1/chat/completions",
    );
  });
});

describe("startReader: repair (AC-F3-3)", () => {
  it("провал level gate — ровно один repair, сохраняется исправленный текст", async () => {
    llmGenerateObjectMock
      .mockResolvedValueOnce(PLAN)
      .mockResolvedValueOnce(CHAPTER_JSON)
      .mockResolvedValueOnce(CHAPTER_JSON);
    generateTextMock
      .mockResolvedValueOnce({ text: INVALID_TEXT })
      .mockResolvedValueOnce({ text: VALID_A2_TEXT });

    const chunks = await runStartReader({ topic: "detective story" });

    // initial + один repair = 2 вызова текста, не больше.
    expect(generateTextMock).toHaveBeenCalledTimes(2);
    const repairPrompt = (generateTextMock.mock.calls[1][0] as { prompt: string }).prompt;
    expect(repairPrompt).toContain("REPAIR");
    expect(repairPrompt).toContain("chapter words 4 < 450");

    expect(createReaderDbMock).toHaveBeenCalledTimes(1);
    const dbInput = createReaderDbMock.mock.calls[0][0] as {
      chapters: Array<{ text: string }>;
    };
    expect(dbInput.chapters[0].text).toBe(VALID_A2_TEXT);
    expect(toolOutput(chunks).failed).toBeUndefined();
  });

  it("evidence-only провал — repair только JSON вопросов, текст не перегенерируется", async () => {
    const badEvidenceJson = {
      ...CHAPTER_JSON,
      questions: [
        CHAPTER_JSON.questions[0],
        { ...CHAPTER_JSON.questions[1], evidence: "This line is not in the chapter." },
      ],
    };
    llmGenerateObjectMock
      .mockResolvedValueOnce(PLAN)
      .mockResolvedValueOnce(badEvidenceJson)
      .mockResolvedValueOnce(CHAPTER_JSON);
    generateTextMock.mockResolvedValue({ text: VALID_A2_TEXT });

    const chunks = await runStartReader({ topic: "detective story" });

    // Текст прошёл gate — перегенерируем только вопросы по тому же тексту.
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(3);
    const repairPrompt = llmGenerateObjectMock.mock.calls[2][2] as string;
    expect(repairPrompt).toContain("REPAIR");
    expect(repairPrompt).toContain("evidence not found for Q2");
    expect(repairPrompt).toContain(VALID_A2_TEXT);
    expect(createReaderDbMock).toHaveBeenCalledTimes(1);
    expect(toolOutput(chunks).failed).toBeUndefined();
  });
});

describe("startReader: repair не прошёл (AC-F3-4 delivery-first)", () => {
  it("глава и книга сохраняются, failed нет, нарушения в qualityWarnings + warn", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    llmGenerateObjectMock.mockResolvedValueOnce(PLAN).mockResolvedValue(CHAPTER_JSON);
    generateTextMock.mockResolvedValue({ text: INVALID_TEXT });

    try {
      const chunks = await runStartReader({ topic: "detective story" });

      // Repair ровно один (AC-F3-3).
      expect(generateTextMock).toHaveBeenCalledTimes(2);

      // Delivery-first: книга и глава сохранены (атомарно, один вызов БД).
      expect(createReaderDbMock).toHaveBeenCalledTimes(1);
      const dbInput = createReaderDbMock.mock.calls[0][0] as {
        chapters: Array<{ text: string }>;
      };
      expect(dbInput.chapters).toHaveLength(1);
      expect(dbInput.chapters[0].text).toBe(INVALID_TEXT);

      // Output без failed, с непустыми qualityWarnings.
      const output = toolOutput(chunks);
      expect(output.failed).toBeUndefined();
      expect(output.readerId).toBe("reader-1");
      const qualityWarnings = output.qualityWarnings as string[];
      expect(qualityWarnings.length).toBeGreaterThan(0);
      expect(qualityWarnings.join(" ")).toContain("chapter words 4 < 450");

      // Нарушения — сигнал качества (warn), не ошибка.
      const qualityCalls = warnSpy.mock.calls.filter(
        ([tag]) => tag === "[CHOREOGRAPHER] startReader:quality",
      );
      expect(qualityCalls.length).toBeGreaterThan(0);
      expect(String(qualityCalls[0][1])).toContain("chapter words 4 < 450");
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("startReader: JSON главы (AC-F3-5)", () => {
  beforeEach(() => {
    generateTextMock.mockResolvedValue({ text: VALID_A2_TEXT });
  });

  it("сбой JSON — один retry с тем же текстом, текст не перегенерируется", async () => {
    llmGenerateObjectMock
      .mockResolvedValueOnce(PLAN)
      .mockRejectedValueOnce(new Error("truncated JSON"))
      .mockResolvedValueOnce(CHAPTER_JSON);

    const chunks = await runStartReader({ topic: "detective story" });

    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(3);
    const retryPrompt = llmGenerateObjectMock.mock.calls[2][2] as string;
    expect(retryPrompt).toContain(VALID_A2_TEXT);
    expect(createReaderDbMock).toHaveBeenCalledTimes(1);
    expect(toolOutput(chunks).failed).toBeUndefined();
  });

  it("невалидный JSON-объект — тоже один retry и сохранение", async () => {
    llmGenerateObjectMock
      .mockResolvedValueOnce(PLAN)
      .mockResolvedValueOnce({ title: "no glossary", questions: [] })
      .mockResolvedValueOnce(CHAPTER_JSON);

    const chunks = await runStartReader({ topic: "detective story" });

    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(3);
    expect(createReaderDbMock).toHaveBeenCalledTimes(1);
    expect(toolOutput(chunks).failed).toBeUndefined();
  });

  it("JSON не восстановился после retry — failed output без БД", async () => {
    llmGenerateObjectMock
      .mockResolvedValueOnce(PLAN)
      .mockRejectedValue(new Error("JSON is not valid"));

    const chunks = await runStartReader({ topic: "detective story" });

    expect(llmGenerateObjectMock).toHaveBeenCalledTimes(3);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(createReaderDbMock).not.toHaveBeenCalled();
    expect(toolOutput(chunks).failed).toBe(true);
  });
});

describe("startReader: таймаут стадии (AC-F3-6)", () => {
  it("failed output + logger.error, без необработанного исключения", async () => {
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    llmGenerateObjectMock.mockResolvedValueOnce(PLAN);
    generateTextMock.mockRejectedValue(
      new Error("reader chapter text: generation timed out after 120000 ms"),
    );

    try {
      const chunks = await runStartReader({ topic: "detective story" });

      expect(chunks).toHaveLength(1);
      expect(toolOutput(chunks).failed).toBe(true);
      expect(String(toolOutput(chunks).error)).toContain("timed out");
      expect(textOf(chunks)).toContain("Не удалось создать книгу");
      expect(createReaderDbMock).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(
        "[CHOREOGRAPHER] startReader:error",
        expect.any(String),
        expect.anything(),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("startReader: битый план", () => {
  it("невалидный план — failed output без генерации текста и без БД", async () => {
    llmGenerateObjectMock.mockResolvedValueOnce({ title: "no chapters" });

    const chunks = await runStartReader({ topic: "detective story" });

    expect(generateTextMock).not.toHaveBeenCalled();
    expect(createReaderDbMock).not.toHaveBeenCalled();
    expect(toolOutput(chunks).failed).toBe(true);
  });
});
