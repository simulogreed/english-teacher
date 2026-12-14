import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import type { StudentContext } from "@/agents/choreographer/prompts";

/**
 * [live LLM] Переработка reader'а на живой модели: ученик B2 без явного
 * level получает книгу B2 (а не A2), а темы в работе/освоенные попадают в
 * план книги и сохраняются в learningFocus. DB замокана — проверяем только
 * генерацию и итоговый output.
 *
 * Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/reader-adaptive-live.test.ts
 * Без флага/без llama-server тест пропускается.
 */

const createReaderDbMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db/queries", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, createReaderDb: createReaderDbMock };
});

const live =
  process.env.LIVE_LLM === "1" &&
  (await fetch("http://127.0.0.1:8081/health")
    .then((response) => response.ok)
    .catch(() => false));

const PROFILE: Omit<StudentContext, "learner"> = {
  cefrLevel: "B2",
  gender: "unspecified",
  weakAreas: ["Present Perfect"],
  currentTopicsInProgress: ["Present Perfect", "Past Simple", "Conditionals"],
  completedTopics: ["Present Simple", "Articles"],
  goals: ["travel"],
};

interface Part {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
}

beforeEach(() => {
  createReaderDbMock.mockReset();
  createReaderDbMock.mockResolvedValue("reader-live");
});

describe.skipIf(!live)("startReader: adaptive level/focus (local LLM)", () => {
  it(
    "B2 из профиля + фокус в плане + валидная глава 1",
    async () => {
      const tools = makeChoreographerTools(
        "local",
        undefined,
        () => PROFILE,
      );
      const execute = tools.startReader.execute as unknown as (
        args: { topic: string; level?: string },
        options: unknown,
      ) => AsyncGenerator<{ parts: Part[] }>;

      const chunks: { parts: Part[] }[] = [];
      for await (const chunk of execute(
        { topic: "detective story" },
        { toolCallId: "live", messages: [] },
      )) {
        chunks.push(chunk);
      }
      const output =
        chunks.flatMap((chunk) => chunk.parts).find((part) => part.type === "tool-startReader")
          ?.output ?? {};

      // Диагностика качества — видна в выводе живого прогона.
      console.warn("[reader-live] output", {
        level: output.level,
        levelSource: output.levelSource,
        warnings: output.qualityWarnings,
      });

      expect(output.failed).toBeUndefined();
      expect(output.readerId).toBe("reader-live");
      expect(output.level).toBe("B2");
      expect(output.levelSource).toBe("profile");
      expect(output.learningFocus).toMatchObject({
        activeTargets: ["Present Perfect", "Past Simple"],
        masteredTopics: ["Present Simple", "Articles"],
      });

      const dbInput = createReaderDbMock.mock.calls[0][0] as {
        level: string;
        chapters: Array<{ number: number; text: string; glossary: unknown[] }>;
        plan: { learningFocus?: unknown };
      };
      expect(dbInput.level).toBe("B2");
      expect(dbInput.plan.learningFocus).toBeDefined();
      expect(dbInput.chapters).toHaveLength(1);
      expect(dbInput.chapters[0].text.split(/\s+/).length).toBeGreaterThan(300);
      expect(dbInput.chapters[0].glossary.length).toBeGreaterThanOrEqual(8);
    },
    600_000,
  );
});
