import { describe, it, expect, vi } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import { logger } from "@/lib/logger";

/**
 * Живое микро-задание startDrill против настоящей локальной LLM (AC-8, [live]).
 * Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/start-drill-live.test.ts
 * Без поднятого llama-server или без флага — тест пропускается (пропуск не считается
 * закрытием AC-8).
 */

const live =
  process.env.LIVE_LLM === "1" &&
  (await fetch("http://127.0.0.1:8081/health")
    .then((r) => r.ok)
    .catch(() => false));

interface ToolPart {
  type: string;
  text?: string;
}

async function runDrill(construct: string): Promise<string> {
  const tools = makeChoreographerTools("local");
  const execute = tools.startDrill.execute as unknown as (
    args: { construct: string },
    options: unknown,
  ) => AsyncGenerator<{ parts: ToolPart[] }>;

  const chunks: { parts: ToolPart[] }[] = [];
  for await (const chunk of execute({ construct }, { toolCallId: "test", messages: [] })) {
    chunks.push(chunk);
  }
  return chunks
    .flatMap((c) => c.parts)
    .filter((p) => p.type === "text")
    .map((p) => p.text ?? "")
    .join("\n");
}

describe.runIf(live)("startDrill (локальная LLM)", () => {
  // Две разные конструкции: текст не зашит и приходит из модели.
  it.each(["Present Perfect", "conditionals"])(
    "%s: одно задание и подсказка, ошибок в логе нет",
    async (construct) => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      const text = await runDrill(construct);

      const lines = text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      // Подсказка — отдельная строка, задание — ровно одно и ровно один вопрос.
      const hintLines = lines.filter((l) => /подсказка/i.test(l));
      const taskLines = lines.filter((l) => !/подсказка/i.test(l));
      expect(hintLines).toHaveLength(1);
      expect(taskLines).toHaveLength(1);
      // Задание — одна инструкция (вопрос или просьба), не список заданий.
      expect(taskLines[0].split(/\s+/).length).toBeGreaterThanOrEqual(4);
      expect(taskLines[0].split("?").length - 1).toBeLessThanOrEqual(1);
      expect(text).not.toMatch(/произошла ошибка/i);
      expect(text).not.toMatch(/извините, я не смог подготовить задание/i);
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    },
    180_000,
  );
});
