import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import {
  buildIntroPrompt,
  buildRouterPrompt,
  TOOL_DOCS,
  toolDoc,
} from "@/agents/choreographer/prompts";
import { logger } from "@/lib/logger";

/**
 * F: `startIntro` — аутентичное введение в тему/план (roadmap-юнит intro).
 * Инструмент должен вернуть ТЕКСТ ВВЕДЕНИЯ (выполнение просьбы планировщика),
 * а не ответ на неё; при сбое модели — дружелюбный фолбэк без проброса.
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

const introOutput = {
  text: "Привет! Сегодня мы начинаем время Present Simple — оно как основа дома. Ты научишься рассказывать о своих привычках и фактах. Дальше будет только интереснее!",
};

async function runStartIntro(input: {
  topic: string;
  level?: string;
  unitDescription?: string;
  goal?: string;
}) {
  const tools = makeChoreographerTools("local");
  const execute = tools.startIntro.execute as unknown as (
    args: typeof input,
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

describe("startIntro: регистрация и вход", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
  });

  it("инструмент зарегистрирован в наборе хореографа", () => {
    const tools = makeChoreographerTools("local");
    expect(tools.startIntro).toBeDefined();
    expect(typeof tools.startIntro.execute).toBe("function");
  });

  it("вход — topic обязателен, остальное опционально", () => {
    const tools = makeChoreographerTools("local");
    const schema = tools.startIntro.inputSchema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };

    expect(schema.safeParse({ topic: "Present Perfect" }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ topic: 42 }).success).toBe(false);
  });
});

describe("startIntro: успешный путь", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
    generateTextMock.mockResolvedValue({ output: introOutput });
  });

  it("возвращает текст введения как текст учителя + скрытую пометку intro", async () => {
    const chunks = await runStartIntro({ topic: "Present Perfect" });

    expect(chunks).toHaveLength(1);
    expect(textOf(chunks[0])).toContain(introOutput.text);
    const summary = chunks[0].parts.find((p) => p.type === "hidden-summary");
    expect(typeof (summary as { text?: string } | undefined)?.text).toBe("string");
    expect((summary as { text: string }).text).toContain("type=intro");
    expect((summary as { text: string }).text).toContain("topic=Present Perfect");
  });

  it("roadmap-intro строится детерминированно без вызова модели", async () => {
    const chunks = await runStartIntro({
      topic: "Глагол to be (Present Simple)",
      unitDescription: "Зачем нужна тема и как она поможет в речи.",
    });
    expect(generateTextMock).not.toHaveBeenCalled();
    expect(textOf(chunks[0])).toContain("Глагол to be (Present Simple)");
    const summary = chunks[0].parts.find((p) => p.type === "hidden-summary");
    expect((summary as { text?: string } | undefined)?.text).toContain("deterministic=true");
  });

  it("генерация идёт на локальной модели с temperature 0.2 и темой/целью в промпте", async () => {
    await runStartIntro({
      topic: "Present Simple vs Present Continuous",
      level: "beginner",
      goal: "подготовиться к B2",
    });

    expect(generateTextMock).toHaveBeenCalledTimes(1);
    const [options] = generateTextMock.mock.calls[0] as [
      { temperature: number; prompt: string; model: unknown },
    ];
    expect(options.temperature).toBe(0.2);
    expect(options.prompt).toContain("Present Simple vs Present Continuous");
    expect(options.prompt).toContain("подготовиться к B2");
    expect(options.model).toBeDefined();
  });
});

describe("startIntro: сбой модели", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
  });

  it("возвращает дружелюбный фолбэк и НЕ пробрасывает исключение", async () => {
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    generateTextMock.mockRejectedValue(new Error("connection refused 127.0.0.1:8081"));

    try {
      const chunks = await runStartIntro({ topic: "Present Perfect" });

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
});

describe("startIntro: промпт и документация", () => {
  it("buildIntroPrompt требует 3-4 предложения, запрет примеров/правил, русский язык", () => {
    const prompt = buildIntroPrompt({
      topic: "Present Perfect",
      level: "intermediate",
      unitTitle: "Первые шаги",
      unitDescription: "Рассказ о привычках",
      goal: "подготовиться к B2",
    });

    expect(prompt).toContain("3-4 предложения");
    expect(prompt).toContain("БЕЗ примеров");
    expect(prompt).toContain("Русский язык");
    expect(prompt).toContain("ученику 5 лет");
    expect(prompt).toContain("Первые шаги");
    // Запрос не обсуждается — промпт обязан запрещать пересказ формулировки
    expect(prompt).toContain("БЕЗ обсуждения самой просьбы");
  });

  it("роутер направляет просьбы о введении в startIntro, а не в chat", () => {
    const router = buildRouterPrompt();

    expect(router).toContain("startIntro");
    expect(router).toContain("напиши краткое введение");
    expect(router).toContain("НЕ chat");
  });

  it("toolDocs содержит startIntro с триггером «напиши краткое введение»", () => {
    const doc = toolDoc("startIntro");
    expect(doc.name).toBe("startIntro");
    expect(doc.description.length).toBeGreaterThan(0);
    expect(TOOL_DOCS.some((d) => d.name === "startIntro")).toBe(true);
    expect(doc.triggers).toContain("напиши краткое введение");
  });
});
