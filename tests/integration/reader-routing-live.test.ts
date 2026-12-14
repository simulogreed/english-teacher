import { describe, it, expect } from "vitest";
import { generateText, stepCountIs, tool } from "ai";
import { z } from "zod";
import { createModel, LOCAL_LLM_TEMPERATURE } from "@/agents/shared/model";
import { buildRouterPrompt, TOOL_NAMES, toolDoc } from "@/agents/choreographer/prompts";

/**
 * AC-F3-1 [live LLM]: реальный роутер (buildRouterPrompt) выбирает startReader
 * для книг/историй/глав и не выбирает его для уроков/грамматики/лексики.
 *
 * Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/reader-routing-live.test.ts
 * Без флага или без llama-server на :8081 тест пропускается — пропуск НЕ
 * закрывает AC-F3-1.
 */

const live =
  process.env.LIVE_LLM === "1" &&
  (await fetch("http://127.0.0.1:8081/health")
    .then((response) => response.ok)
    .catch(() => false));

// Stub-инструменты: роутер должен выбрать имя, полная генерация книги не нужна.
const stubTools = Object.fromEntries(
  TOOL_NAMES.map((name) => [
    name,
    tool({
      description: toolDoc(name).description,
      inputSchema: z.object({}),
      execute: async () => ({ ok: true }),
    }),
  ]),
);

async function route(message: string): Promise<{ toolName?: string; text: string }> {
  const result = await generateText({
    model: createModel("local"),
    system: buildRouterPrompt(),
    prompt: message,
    tools: stubTools as never,
    temperature: LOCAL_LLM_TEMPERATURE,
    maxRetries: 0,
    stopWhen: stepCountIs(1),
  });
  return { toolName: result.toolCalls[0]?.toolName, text: result.text };
}

describe.skipIf(!live)("startReader routing (локальная LLM)", () => {
  it.each([
    "прочитай книгу про детектива",
    "хочу graded reader про путешествие",
  ])(
    "%s → startReader",
    async (message) => {
      expect((await route(message)).toolName).toBe("startReader");
    },
    180_000,
  );

  it.each(["продолжи книгу", "следующая глава", "new story chapter", "next chapter"])(
    "%s → continueReader, не startReader",
    async (message) => {
      expect((await route(message)).toolName).toBe("continueReader");
    },
    180_000,
  );

  it.each(["сделай урок по грамматике", "vocabulary practice"])(
    "%s → не startReader",
    async (message) => {
      const { toolName, text } = await route(message);
      // Роутер принял решение (инструмент или ответ), а не промолчал: иначе
      // «не startReader» проходил бы и на пустом ответе модели.
      expect(
        toolName ?? text.trim(),
        "роутер не выбрал ни инструмента, ни ответа — проверка «не startReader» ничего не доказывает",
      ).toBeTruthy();
      expect(toolName).not.toBe("startReader");
      expect(toolName).not.toBe("continueReader");
    },
    180_000,
  );
});
