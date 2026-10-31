import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import { buildRouterPrompt, toolDoc } from "@/agents/choreographer/prompts";
import { logger } from "@/lib/logger";

/**
 * F4 / AC-8: `startDrill` — error-triggered микро-задание.
 * Инструмент должен вернуть текст с ОДНИМ заданием и подсказкой, а при сбое
 * модели — дружелюбный фолбэк без проброса исключения.
 */

const generateTextMock = vi.hoisted(() => vi.fn());
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, generateText: generateTextMock };
});

const saveVocabularyWordsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/queries", () => ({
  saveVocabularyWords: saveVocabularyWordsMock,
}));

interface ToolPart {
  type: string;
  text?: string;
}

const drillOutput = {
  question: "Tell me about something you have done this week — use the perfect tense.",
  modelAnswer: "I have finished the report already.",
  hint: "Вспомни маркер, который показывает результат к моменту разговора.",
};

async function runStartDrill(input: { construct: string }) {
  const tools = makeChoreographerTools("local");
  const execute = tools.startDrill.execute as unknown as (
    args: { construct: string },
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

describe("startDrill: регистрация и вход", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
  });

  it("инструмент зарегистрирован в наборе хореографа", () => {
    const tools = makeChoreographerTools("local");
    expect(tools.startDrill).toBeDefined();
    expect(typeof tools.startDrill.execute).toBe("function");
  });

  it("вход — одна строка construct, без него валидация не проходит", () => {
    const tools = makeChoreographerTools("local");
    const schema = tools.startDrill.inputSchema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };

    expect(schema.safeParse({ construct: "Present Perfect" }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ construct: 42 }).success).toBe(false);
    expect(schema.safeParse({ construct: "Present Perfect", topic: "extra" }).success).toBe(true);
  });
});

describe("startDrill: успешный путь", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
    generateTextMock.mockResolvedValue({ output: drillOutput });
  });

  it("возвращает текст с одним заданием и подсказкой", async () => {
    const chunks = await runStartDrill({ construct: "Present Perfect" });

    expect(chunks).toHaveLength(1);
    const text = textOf(chunks[0]);
    expect(text).toContain(drillOutput.question);
    expect(text.toLowerCase()).toContain("подсказка");
    expect(text).toContain(drillOutput.hint);
    // одно задание — эталонный ответ в текст ученика не попадает
    expect(text).not.toContain(drillOutput.modelAnswer);
    expect(chunks[0].parts.some((p) => p.type === "hidden-summary")).toBe(true);
  });

  it("генерация идёт на локальной модели с temperature 0.2 и конструкцией в промпте", async () => {
    await runStartDrill({ construct: "stative verbs" });

    expect(generateTextMock).toHaveBeenCalledTimes(1);
    const [options] = generateTextMock.mock.calls[0] as [
      { temperature: number; prompt: string; model: unknown },
    ];
    expect(options.temperature).toBe(0.2);
    expect(options.prompt).toContain("stative verbs");
    expect(options.model).toBeDefined();
  });
});

describe("startDrill: сбой модели", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
  });

  it("возвращает дружелюбный фолбэк и НЕ пробрасывает исключение", async () => {
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    generateTextMock.mockRejectedValue(new Error("connection refused 127.0.0.1:8081"));

    try {
      const chunks = await runStartDrill({ construct: "Present Perfect" });

      expect(chunks).toHaveLength(1);
      const text = textOf(chunks[0]);
      expect(text.trim().length).toBeGreaterThan(0);
      expect(text).not.toMatch(/произошла ошибка/i);
      expect(text).not.toContain("connection refused");
      expect(text).not.toContain("127.0.0.1");
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("падение невалидного вывода модели (нарушенная схема) — тоже фолбэк, не throw", async () => {
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    generateTextMock.mockRejectedValue(
      Object.assign(new Error("schema validation failed"), { name: "AI_InvalidOutput" }),
    );

    try {
      const chunks = await runStartDrill({ construct: "Passive Voice" });
      expect(chunks).toHaveLength(1);
      expect(textOf(chunks[0]).trim().length).toBeGreaterThan(0);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("startDrill: документация инструмента", () => {
  it("toolDocs описывает назначение, вход и выход", () => {
    const doc = toolDoc("startDrill");
    expect(doc.name).toBe("startDrill");
    expect(doc.description.length).toBeGreaterThan(0);
    expect(doc.inputs).toContain("construct: string");
    expect(doc.when.toLowerCase()).toContain("ошиб");
  });

  it("роутер содержит пример формата tool call для startDrill", () => {
    const router = buildRouterPrompt();
    expect(router).toContain("### startDrill");
    expect(router).toContain("tool call: startDrill");
    expect(router).toContain('arguments: {"construct":');
  });
});
