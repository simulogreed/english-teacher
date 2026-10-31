import { describe, it, expect } from "vitest";
import { generateWordCard } from "@/lib/llm/generateWordCard";

/**
 * Живая генерация карточки слова локальной LLM (глобальный поиск вокабуляра).
 * Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/vocab-wordcard-live.test.ts
 * Без сервера/флага — тесты пропускаются.
 */

const live =
  process.env.LIVE_LLM === "1" &&
  (await fetch("http://127.0.0.1:8081/health")
    .then((r) => r.ok)
    .catch(() => false));

describe.runIf(live)("generateWordCard (локальная LLM)", () => {
  it("возвращает полную карточку по wordCardSchema", async () => {
    const card = await generateWordCard("serendipity");

    expect(card.word.toLowerCase()).toContain("serendipity");
    expect(card.translation.length).toBeGreaterThan(0);
    expect(card.phonetic.length).toBeGreaterThan(0);
    expect(card.definition.length).toBeGreaterThan(0);
    expect(card.examples.length).toBeGreaterThanOrEqual(3);
    expect(card.examples.length).toBeLessThanOrEqual(5);
    for (const ex of card.examples) {
      expect(ex.en.toLowerCase()).toContain("serendipity");
      expect(ex.ru.length).toBeGreaterThan(0);
    }
    expect(["A1", "A2", "B1", "B2", "C1", "C2"]).toContain(card.cefrLevel);
  }, 120_000);
});
