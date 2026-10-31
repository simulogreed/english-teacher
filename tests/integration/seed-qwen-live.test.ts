// @vitest-environment node
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// Чистый .mjs-модуль без side effects — импортируется напрямую.
// Этот тест намеренно ходит в НАСТОЯЩИЙ llama-server (127.0.0.1:8081).
import {
  checkpointFile,
  ensureServer,
  enrichLevel,
  loadCheckpoint,
} from "../../scripts/lib/qwen.mjs";

/**
 * Живое обогащение Qwen (AC-3): запуск
 *   LIVE_LLM=1 npx vitest run tests/integration/seed-qwen-live.test.ts
 * Без LIVE_LLM=1 тесты пропускаются. Если сервер не работает — ensureServer
 * поднимает его сам (бинарник + модель), в конце останавливает только если
 * запустил именно он.
 */

const live = process.env.LIVE_LLM === "1";

const log = (msg: string) => process.stdout.write(`[seed-qwen-live] ${msg}\n`);

interface Card {
  word: string;
  pos: string;
  definition: string;
  translationRu: string;
  examples: Array<{ id?: number; en: string; ru: string }>;
}

const card = (overrides: Partial<Card> & { word: string }): Card => ({
  pos: "noun",
  definition: "",
  translationRu: "",
  examples: [],
  ...overrides,
});

describe.runIf(live)("обогащение против живого llama-server (AC-3)", () => {
  let stop: (() => Promise<boolean>) | null = null;
  let cacheDir = "";

  beforeAll(async () => {
    cacheDir = mkdtempSync(path.join(os.tmpdir(), "seed-qwen-live-"));
    const server = await ensureServer({ startIfMissing: true, log });
    stop = server.stop;
  }, 240_000);

  afterAll(async () => {
    await stop?.();
    if (cacheDir) rmSync(cacheDir, { recursive: true, force: true });
  });

  it("phonetic и synonyms валидны для выборки слов A1", async () => {
    const cards: Card[] = [
      card({
        word: "hello",
        pos: "interjection",
        translationRu: "привет",
        definition: "a greeting",
        examples: [{ en: "Hello, nice to meet you.", ru: "Привет, приятно познакомиться." }],
      }),
      card({
        word: "water",
        translationRu: "вода",
        definition: "a liquid we drink",
        examples: [{ en: "I drink water every day.", ru: "Я пью воду каждый день." }],
      }),
      card({
        word: "book",
        translationRu: "книга",
        definition: "pages bound together",
        examples: [{ en: "This book is interesting.", ru: "Эта книга интересная." }],
      }),
      card({
        word: "friend",
        translationRu: "друг",
        definition: "a person you like",
        examples: [{ en: "She is my best friend.", ru: "Она моя лучшая подруга." }],
      }),
    ];

    const result = await enrichLevel({
      cards,
      level: "LIVE1",
      cacheDir,
      batchSize: 4,
      log,
    });

    expect(result.failed).toEqual([]);
    expect(result.enriched).toBe(4);
    for (const input of ["hello", "water", "book", "friend"]) {
      const enriched = result.results.get(input);
      expect(enriched, `слово "${input}" не обогащено`).toBeDefined();
      expect(enriched!.phonetic).toMatch(/^\/.+\/$/);
      expect(enriched!.phonetic.length).toBeGreaterThan(3);
      expect(enriched!.synonyms.length).toBeGreaterThanOrEqual(1);
      for (const synonym of enriched!.synonyms) expect(synonym.length).toBeGreaterThan(0);
      // источник дал перевод/определение/примеры → Qwen их не подменяет
      expect(enriched!.translation).toBeUndefined();
      expect(enriched!.definition).toBeUndefined();
      expect(enriched!.examples).toBeUndefined();
    }
    // checkpoint пережил батч (атомарная запись после успеха)
    expect(existsSync(checkpointFile({ level: "LIVE1", cacheDir }))).toBe(true);
    const { entries } = loadCheckpoint(checkpointFile({ level: "LIVE1", cacheDir }));
    expect(entries.size).toBe(4);
  }, 300_000);

  it("fallback: там, где en-RU не дал ru-перевод/ru-пример, они приходят от Qwen", async () => {
    const cards: Card[] = [
      card({
        // en-RU не дал ни перевода, ни русского примера, ни определения
        word: "rainbow",
        pos: "noun",
        translationRu: "",
        definition: "",
        examples: [{ en: "We saw a rainbow after the rain.", ru: "" }],
      }),
    ];

    const result = await enrichLevel({
      cards,
      level: "LIVE2",
      cacheDir,
      batchSize: 1,
      log,
    });

    expect(result.failed).toEqual([]);
    const enriched = result.results.get("rainbow");
    expect(enriched, "rainbow не обогащено").toBeDefined();
    // ru-перевод от Qwen
    expect(enriched!.translation).toBeTruthy();
    expect(enriched!.translation).toMatch(/[а-яё]/i);
    // ru-пример от Qwen, en-скопирован из источника
    expect(enriched!.examples).toBeDefined();
    expect(enriched!.examples!.length).toBeGreaterThanOrEqual(1);
    expect(enriched!.examples![0].ru).toMatch(/[а-яё]/i);
    expect(enriched!.examples![0].en).toBe("We saw a rainbow after the rain.");
    // определение от Qwen (en-RU его не дал)
    expect(enriched!.definition).toBeTruthy();
    expect(enriched!.phonetic).toMatch(/^\/.+\/$/);
    expect(enriched!.synonyms.length).toBeGreaterThanOrEqual(1);
  }, 300_000);
});
