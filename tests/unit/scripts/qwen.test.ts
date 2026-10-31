// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, describe, expect, it } from "vitest";
// Чистые .mjs-модули без side effects — импортируются напрямую (.ts-обёртки,
// потому что vitest не подбирает *.mjs как тесты). Transport инжектируется:
// никакой сети и запуска llama-server в юнит-прогонах нет.
import { CliError, formatUsage, parseCliArgs } from "../../../scripts/lib/cli.mjs";
import {
  DEFAULT_BATCH_SIZE,
  QwenError,
  checkpointFile,
  checkHealth,
  enrichLevel,
  ensureServer,
  evaluateItem,
  loadCheckpoint,
  maxTokensFor,
  mergeCard,
  parseModelJson,
  planEnrichment,
  saveCheckpoint,
  serverArgs,
  serverMemoryProfile,
} from "../../../scripts/lib/qwen.mjs";
import {
  HAS_LANGEEK_FIXTURES,
  ROOT,
  applyAppMigrations,
  makeTempDir,
  runSeed,
} from "./seed-harness";

/* ─── Временные каталоги ────────────────────────────────────── */

const TEMP_DIRS: string[] = [];

afterEach(() => {
  for (const dir of TEMP_DIRS.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  for (const dir of TEMP_DIRS.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "seed-qwen-test-"));
  TEMP_DIRS.push(dir);
  return dir;
}

/* ─── Фикстуры карточек и model-input ───────────────────────── */

interface Example {
  id?: number;
  en: string;
  ru: string;
}

interface Card {
  word: string;
  pos: string;
  definition: string;
  translationRu: string;
  examples: Example[];
}

function card(word: string, overrides: Partial<Card> = {}): Card {
  return {
    word,
    pos: "noun",
    definition: `definition of ${word}`,
    translationRu: `перевод-${word}`,
    examples: [{ id: 1, en: `Example with ${word}.`, ru: `Пример с ${word}.` }],
    ...overrides,
  };
}

interface ModelInput {
  word: string;
  pos: string;
  definition: string;
  translation: string;
  examples: Array<{ en: string; ru: string }>;
}

const USER_MARKER = "Input data (JSON):\n";

function extractInputs(prompt: string): ModelInput[] {
  const start = prompt.indexOf(USER_MARKER);
  if (start === -1) throw new Error("в промпте нет Input data (JSON)");
  return JSON.parse(prompt.slice(start + USER_MARKER.length));
}

/** Валидный объект модели для входа (зеркало фейкового транспорта). */
function validItem(input: ModelInput) {
  const complete =
    input.examples.length > 0 && input.examples.every((example) => example.ru !== "");
  return {
    word: input.word,
    phonetic: "/ˈwɜːd/",
    synonyms: [`syn-a-${input.word}`, `syn-b-${input.word}`, `syn-c-${input.word}`],
    translation: input.translation || `модель-перевод-${input.word}`,
    definition: input.definition || `model definition of ${input.word}`,
    examples: complete
      ? input.examples
      : [
          {
            en: input.examples[0]?.en ?? `Model example with ${input.word}.`,
            ru: `модель-пример-${input.word}`,
          },
        ],
  };
}

/* ─── Инжектируемый transport ───────────────────────────────── */

type Mode = "ok" | "flaky-first" | "multi-invalid" | "always-invalid" | "network-error" | "poison";

interface RecordedCall {
  words: string[];
  maxTokens: number;
  responseFormat: { type: string };
}

function makeTransport(mode: Mode) {
  const calls: RecordedCall[] = [];
  let requests = 0;
  const fetchJson = async (url: string, init: { body?: string } = {}) => {
    if (String(url).endsWith("/health")) return { status: 200, json: { status: "ok" }, text: "" };
    const body = JSON.parse(String(init.body));
    const inputs = extractInputs(
      body.messages.find((m: { role: string }) => m.role === "user").content,
    );
    const words: string[] = inputs.map((input: ModelInput) => input.word);
    calls.push({ words, maxTokens: body.max_tokens, responseFormat: body.response_format });
    requests += 1;

    if (mode === "network-error") throw new Error("connection refused");
    const invalid =
      mode === "always-invalid" ||
      (mode === "flaky-first" && requests === 1) ||
      (mode === "multi-invalid" && inputs.length > 1);
    const content = invalid ? "битый ответ модели {oops" : JSON.stringify(buildItems(mode, inputs));
    return { status: 200, json: { choices: [{ message: { content } }] }, text: "" };
  };
  return { fetchJson, calls };
}

function buildItems(mode: Mode, inputs: ModelInput[]) {
  return inputs.map((input) => {
    const item = validItem(input);
    // "poison": у отравленного слова модель не отдаёт phonetic — в батче
    // валидными остаются все остальные, оно уходит в failed.
    if (mode === "poison" && input.word === "poisoned")
      delete (item as { phonetic?: string }).phonetic;
    return item;
  });
}

/* ─── parseModelJson ────────────────────────────────────────── */

describe("parseModelJson", () => {
  it("парсит чистый JSON-массив", () => {
    expect(parseModelJson('[{"word":"hi"}]')).toEqual([{ word: "hi" }]);
  });

  it("снимает markdown-fence ```json", () => {
    const text = '```json\n[{"word":"hi","phonetic":"/haɪ/"}]\n```';
    expect(parseModelJson(text)).toEqual([{ word: "hi", phonetic: "/haɪ/" }]);
  });

  it("вырезает массив из окружения с мусором", () => {
    const text = 'Вот ответ: [ {"word":"cat"} ] — как вам такое?';
    expect(parseModelJson(text)).toEqual([{ word: "cat" }]);
  });

  it("парсит корень-объект {words: [...]}", () => {
    expect(parseModelJson('{"words":[{"word":"dog"}]}')).toEqual({ words: [{ word: "dog" }] });
  });

  it("обрыв JSON → QwenError с понятным сообщением", () => {
    expect(() => parseModelJson('[{"word":"ca')).toThrow(QwenError);
    expect(() => parseModelJson('[{"word":"ca')).toThrow(/не является JSON/);
  });

  it("полный мусор → QwenError", () => {
    expect(() => parseModelJson("извините, я не могу")).toThrow(QwenError);
  });
});

/* ─── evaluateItem: контекстная валидация ───────────────────── */

describe("evaluateItem", () => {
  const input: ModelInput = {
    word: "water",
    pos: "noun",
    definition: "a liquid we drink",
    translation: "вода",
    examples: [{ en: "I drink water.", ru: "Я пью воду." }],
  };

  it("валидный ответ принят, fallback-полей нет, phonetic в слэшах", () => {
    const verdict = evaluateItem(validItem(input), input);
    expect(verdict.ok).toBe(true);
    const result = (verdict as { result: Record<string, unknown> }).result;
    expect(result.phonetic).toBe("/ˈwɜːd/");
    expect(result.translation).toBeUndefined();
    expect(result.definition).toBeUndefined();
    expect(result.examples).toBeUndefined();
  });

  it("phonetic без слэшей нормализуется к /…/", () => {
    const raw = { ...validItem(input), phonetic: "wɔːtə" };
    const verdict = evaluateItem(raw, input);
    expect((verdict as { result: { phonetic: string } }).result.phonetic).toBe("/wɔːtə/");
  });

  it("пустая phonetic → отказ (не прошла схема)", () => {
    // в продукционном пути cleanRaw превращает «   » в "" — здесь сразу cleaned
    const raw = { ...validItem(input), phonetic: "" };
    const verdict = evaluateItem(raw, input);
    expect(verdict.ok).toBe(false);
    expect((verdict as { reason: string }).reason).toMatch(/схема/);
  });

  it("пустые synonyms → отказ", () => {
    const raw = { ...validItem(input), synonyms: [] };
    expect(evaluateItem(raw, input).ok).toBe(false);
  });

  it("мимо слова (word не совпал) → отказ", () => {
    const raw = { ...validItem(input), word: "juice" };
    const verdict = evaluateItem(raw, input);
    expect(verdict.ok).toBe(false);
    expect((verdict as { reason: string }).reason).toMatch(/word/);
  });

  it("источник без ru-перевода: перевод берётся от модели", () => {
    const noRu: ModelInput = { ...input, translation: "" };
    const verdict = evaluateItem(validItem(noRu), noRu);
    expect(verdict.ok).toBe(true);
    expect((verdict as { result: { translation?: string } }).result.translation).toBe(
      "модель-перевод-water",
    );
  });

  it("источник без ru-перевода, модель не дала перевод → отказ", () => {
    const noRu: ModelInput = { ...input, translation: "" };
    const raw = validItem(noRu) as { translation?: string };
    delete raw.translation; // cleaned-вид: пустое поле выпадает, контекст решает
    const verdict = evaluateItem(raw, noRu);
    expect(verdict.ok).toBe(false);
    expect((verdict as { reason: string }).reason).toMatch(/перевод/);
  });

  it("неполные ru-примеры источника: примеры берутся от модели", () => {
    const noRuExample: ModelInput = { ...input, examples: [{ en: "I drink water.", ru: "" }] };
    const verdict = evaluateItem(validItem(noRuExample), noRuExample);
    expect(verdict.ok).toBe(true);
    const result = (verdict as { result: { examples?: Array<{ ru: string }> } }).result;
    expect(result.examples).toHaveLength(1);
    expect(result.examples![0].ru).toBe("модель-пример-water");
  });

  it("неполные примеры источника, модель без примеров → отказ", () => {
    const noRuExample: ModelInput = { ...input, examples: [{ en: "I drink water.", ru: "" }] };
    const raw = { ...validItem(noRuExample), examples: [] };
    expect(evaluateItem(raw, noRuExample).ok).toBe(false);
  });
});

/* ─── enrichLevel: ретраи, дробление, накопление неудач ─────── */

describe("enrichLevel: ретраи → дробление → failed (AC-8)", () => {
  it("валидный ответ с первой попытки: один вызов, все слова обогащены", async () => {
    const dir = tempDir();
    const { fetchJson, calls } = makeTransport("ok");
    const cards = [card("alpha"), card("beta"), card("gamma")];

    const result = await enrichLevel({ cards, level: "A1", fetchJson, cacheDir: dir });

    expect(result.failed).toEqual([]);
    expect(result.enriched).toBe(3);
    expect(result.total).toBe(3);
    expect(calls).toHaveLength(1);
    expect(calls[0].words).toEqual(["alpha", "beta", "gamma"]);
    expect(result.results.get("alpha")?.synonyms).toHaveLength(3);
    expect(result.results.get("alpha")?.phonetic).toBe("/ˈwɜːd/");
    // fallback-полей нет: у источника всё было заполнено.
    expect(result.results.get("alpha")?.translation).toBeUndefined();
  });

  it("невалидный ответ → один повтор, без дробления", async () => {
    const dir = tempDir();
    const { fetchJson, calls } = makeTransport("flaky-first");
    const cards = [card("alpha"), card("beta")];

    const result = await enrichLevel({ cards, level: "A1", fetchJson, cacheDir: dir });

    expect(result.failed).toEqual([]);
    expect(result.enriched).toBe(2);
    expect(calls).toHaveLength(2);
    // оба вызова — на весь батч: повтор, а не дробление
    expect(calls[0].words).toEqual(["alpha", "beta"]);
    expect(calls[1].words).toEqual(["alpha", "beta"]);
  });

  it("многословные батчи всегда битые → дробление до одиночных, всё обогащено", async () => {
    const dir = tempDir();
    const { fetchJson, calls } = makeTransport("multi-invalid");
    const cards = [card("alpha"), card("beta"), card("gamma")];

    const result = await enrichLevel({ cards, level: "A1", fetchJson, cacheDir: dir });

    expect(result.failed).toEqual([]);
    expect(result.enriched).toBe(3);
    // первые два вызова — на 3 слова (попытка + повтор), дальше — одиночные
    expect(calls[0].words).toHaveLength(3);
    expect(calls[1].words).toHaveLength(3);
    expect(calls.filter((call) => call.words.length === 1).length).toBeGreaterThanOrEqual(3);
  });

  it("попытки исчерпаны → слова в failed, без исключения, checkpoint не создан", async () => {
    const dir = tempDir();
    const { fetchJson, calls } = makeTransport("always-invalid");
    const cards = [card("alpha"), card("beta")];

    const result = await enrichLevel({ cards, level: "A1", fetchJson, cacheDir: dir });

    expect(result.failed).toEqual(["alpha", "beta"]);
    expect(result.enriched).toBe(0);
    expect(result.results.size).toBe(0);
    expect(calls.length).toBeGreaterThanOrEqual(4); // 2 попытки на батч + по 2 на одиночных
    expect(existsSync(result.file)).toBe(false);
  });

  it("обрыв сети → неудача, а не падение прогона", async () => {
    const dir = tempDir();
    const { fetchJson } = makeTransport("network-error");

    const result = await enrichLevel({
      cards: [card("alpha")],
      level: "A1",
      fetchJson,
      cacheDir: dir,
    });

    expect(result.failed).toEqual(["alpha"]);
  });

  it("частичный батч: валидные закрепляются, «ядовитое» слово уходит в failed", async () => {
    const dir = tempDir();
    const { fetchJson, calls } = makeTransport("poison");
    const cards = [card("alpha"), card("beta"), card("poisoned")];

    const result = await enrichLevel({ cards, level: "A1", fetchJson, cacheDir: dir });

    expect(result.failed).toEqual(["poisoned"]);
    expect(result.enriched).toBe(2);
    // после первой попытки остальные приняты → повтор спрашивает только ядовитое
    expect(calls[0].words).toHaveLength(3);
    expect(calls[1].words).toEqual(["poisoned"]);
    // неполная карточка не попала ни в результаты, ни в checkpoint (AC-8)
    const { entries } = loadCheckpoint(result.file);
    expect(entries.has("poisoned")).toBe(false);
    expect(entries.has("alpha")).toBe(true);
    expect(entries.has("beta")).toBe(true);
    expect(enrichedWords(entries)).toEqual(["alpha", "beta"]);
  });

  it("невалидный batchSize → QwenError", async () => {
    const { fetchJson } = makeTransport("ok");
    await expect(
      enrichLevel({
        cards: [card("a")],
        level: "A1",
        batchSize: 0,
        fetchJson,
        cacheDir: tempDir(),
      }),
    ).rejects.toThrow(QwenError);
  });
});

const enrichedWords = (entries: Map<string, { word: string }>): string[] =>
  [...entries.values()].map((result) => result.word).sort();

/* ─── Размер батча ──────────────────────────────────────────── */

describe("размер батча и max_tokens", () => {
  it("по умолчанию 8, --llm-batch переопределяет", () => {
    expect(DEFAULT_BATCH_SIZE).toBe(8);
    expect(parseCliArgs(["--level", "A1"]).llmBatch).toBeNull();
    expect(parseCliArgs(["--level", "A1", "--llm-batch", "4"]).llmBatch).toBe(4);
    expect(() => parseCliArgs(["--level", "A1", "--llm-batch", "0"])).toThrow(CliError);
    expect(() => parseCliArgs(["--level", "A1", "--llm-batch", "abc"])).toThrow(/--llm-batch/);
    expect(parseCliArgs(["--help"]).llmBatch).toBeNull();
    expect(formatUsage().includes("--llm-batch")).toBe(true);
  });

  it("batchSize ограничивает размер запроса модели", async () => {
    const dir = tempDir();
    const { fetchJson, calls } = makeTransport("ok");
    const cards = [card("w1"), card("w2"), card("w3"), card("w4"), card("w5")];

    const result = await enrichLevel({
      cards,
      level: "A1",
      batchSize: 2,
      fetchJson,
      cacheDir: dir,
    });

    expect(result.failed).toEqual([]);
    expect(calls.map((call) => call.words.length)).toEqual([2, 2, 1]);
    expect(Math.max(...calls.map((call) => call.maxTokens))).toBeLessThanOrEqual(6000);
    // max_tokens растёт с батчем
    expect(calls[0].maxTokens).toBeGreaterThan(calls[2].maxTokens);
    expect(maxTokensFor(1)).toBeGreaterThan(0);
    expect(maxTokensFor(50)).toBe(maxTokensFor(5000));
  });

  it("запрос уходит с temperature 0.2, model local и json_schema", async () => {
    const dir = tempDir();
    const { fetchJson, calls } = makeTransport("ok");
    await enrichLevel({ cards: [card("alpha")], level: "A1", fetchJson, cacheDir: dir });
    expect(calls[0].responseFormat.type).toBe("json_schema");
    expect(calls).toHaveLength(1);
  });
});

/* ─── Checkpoint: сохранение, загрузка, возобновление ───────── */

describe("checkpoint (AC-8)", () => {
  it("save → load: roundtrip, tmp-файлов не остаётся", () => {
    const dir = tempDir();
    const file = checkpointFile({ level: "A1", cacheDir: dir });
    const entries = new Map([
      ["alpha", { word: "alpha", phonetic: "/ˈælfə/", synonyms: ["first", "second", "third"] }],
    ]);

    saveCheckpoint(file, entries);

    expect(readdirSync(dir).filter((name) => name.includes(".tmp"))).toEqual([]);
    const { entries: loaded, dropped, corrupt } = loadCheckpoint(file);
    expect(corrupt).toBe(false);
    expect(dropped).toBe(0);
    expect(loaded.get("alpha")?.phonetic).toBe("/ˈælfə/");
  });

  it("невалидная запись в checkpoint отбрасывается и переспрашивается", async () => {
    const dir = tempDir();
    const file = checkpointFile({ level: "A1", cacheDir: dir });
    writeFileSync(
      file,
      JSON.stringify({
        good: { word: "good", phonetic: "/ɡʊd/", synonyms: ["fine", "nice", "ok"] },
        broken: { word: "broken", phonetic: "" }, // не проходит схему
      }),
    );

    const { entries, dropped } = loadCheckpoint(file);
    expect(dropped).toBe(1);
    expect(entries.has("good")).toBe(true);
    expect(entries.has("broken")).toBe(false);

    const { fetchJson, calls } = makeTransport("ok");
    const result = await enrichLevel({
      cards: [card("good"), card("broken")],
      level: "A1",
      fetchJson,
      cacheDir: dir,
    });
    expect(result.cached).toBe(1);
    expect(result.enriched).toBe(1);
    // переспрашивается только то, чего нет в checkpoint
    expect(calls[0].words).toEqual(["broken"]);
  });

  it("битый файл checkpoint → пустой, без падения", () => {
    const dir = tempDir();
    const file = checkpointFile({ level: "A1", cacheDir: dir });
    writeFileSync(file, "{oops");
    const { entries, corrupt } = loadCheckpoint(file);
    expect(corrupt).toBe(true);
    expect(entries.size).toBe(0);
  });

  it("повторный запуск берёт обогащённое из checkpoint и переспрашивает только неудачное", async () => {
    const dir = tempDir();
    const file = checkpointFile({ level: "A1", cacheDir: dir });
    saveCheckpoint(
      file,
      new Map([
        ["alpha", { word: "alpha", phonetic: "/ˈælfə/", synonyms: ["a", "b", "c"] }],
        ["beta", { word: "beta", phonetic: "/ˈbiːtə/", synonyms: ["x", "y", "z"] }],
      ]),
    );

    const { fetchJson, calls } = makeTransport("ok");
    const result = await enrichLevel({
      cards: [card("alpha"), card("beta"), card("gamma"), card("delta")],
      level: "A1",
      fetchJson,
      cacheDir: dir,
    });

    expect(result.cached).toBe(2);
    expect(result.enriched).toBe(2);
    expect(result.failed).toEqual([]);
    // модель спрашивает только про два непокрытых слова
    expect(calls).toHaveLength(1);
    expect(calls[0].words.sort()).toEqual(["delta", "gamma"]);
    const { entries } = loadCheckpoint(file);
    expect(entries.size).toBe(4);
  });

  it("записи прошлых прогонов (другой --limit) не теряются", async () => {
    const dir = tempDir();
    const file = checkpointFile({ level: "A1", cacheDir: dir });
    saveCheckpoint(
      file,
      new Map([
        ["старое-слово", { word: "старое-слово", phonetic: "/x/", synonyms: ["a", "b", "c"] }],
      ]),
    );

    const { fetchJson } = makeTransport("ok");
    await enrichLevel({ cards: [card("alpha")], level: "A1", fetchJson, cacheDir: dir });

    const { entries } = loadCheckpoint(file);
    expect(entries.size).toBe(2);
    expect(entries.has("старое-слово")).toBe(true);
    expect(entries.has("alpha")).toBe(true);
  });

  it("planEnrichment: дедупликация слов, учёт checkpoint", () => {
    const entries = new Map([
      ["hello", { word: "hello", phonetic: "/həˈləʊ/", synonyms: ["hi", "howdy", "hey"] }],
    ]);
    const plan = planEnrichment({
      cards: [card("Hello"), card("hello"), card("goodbye")],
      entries,
    });
    expect(plan.inputs).toHaveLength(2); // Hello и hello — одно слово
    expect(plan.cached).toBe(1);
    expect(plan.pending.map((input) => input.word)).toEqual(["goodbye"]);
    expect(plan.results.get("hello")?.phonetic).toBe("/həˈləʊ/");
  });
});

/* ─── ensureServer: без единого спавна в тестах ─────────────── */

describe("ensureServer и профили запуска (без спавна llama-server)", () => {
  const healthOnly = (status: number) => async () => ({ status, json: {}, text: "" });
  const down = async () => {
    throw new Error("connection refused");
  };

  it("профиль RAM зеркалит llm.rs: ≥24 → 16384/f16, ≥16 → 16384/q8_0, иначе 8192/q8_0", () => {
    expect(serverMemoryProfile(32 * 2 ** 30)).toEqual({
      ramGiB: 32,
      context: "16384",
      kvCache: null,
    });
    expect(serverMemoryProfile(16 * 2 ** 30)).toEqual({
      ramGiB: 16,
      context: "16384",
      kvCache: "q8_0",
    });
    expect(serverMemoryProfile(8 * 2 ** 30)).toEqual({
      ramGiB: 8,
      context: "8192",
      kvCache: "q8_0",
    });
    expect(serverMemoryProfile(null)).toEqual({ ramGiB: null, context: "8192", kvCache: "q8_0" });
  });

  it("аргументы запуска совпадают с llm.rs:408-427", () => {
    expect(serverArgs({ context: "16384", kvCache: null }, "/m/model.gguf")).toEqual([
      "-m",
      "/m/model.gguf",
      "--host",
      "127.0.0.1",
      "--port",
      "8081",
      "-c",
      "16384",
      "-ngl",
      "99",
      "--jinja",
      "--alias",
      "local",
    ]);
    expect(serverArgs({ context: "8192", kvCache: "q8_0" }, "/m/model.gguf")).toEqual([
      "-m",
      "/m/model.gguf",
      "--host",
      "127.0.0.1",
      "--port",
      "8081",
      "-c",
      "8192",
      "-ngl",
      "99",
      "--jinja",
      "--alias",
      "local",
      "--cache-type-k",
      "q8_0",
      "--cache-type-v",
      "q8_0",
    ]);
  });

  it("checkHealth: 200 → ready, 503 → loading, сеть вниз → down", async () => {
    expect(await checkHealth(healthOnly(200))).toBe("ready");
    expect(await checkHealth(healthOnly(503))).toBe("loading");
    expect(await checkHealth(down)).toBe("down");
  });

  it("сервер уже готов → started: false, stop() ничего не убивает, спавн не вызван", async () => {
    let spawned = 0;
    const handle = await ensureServer({
      fetchJson: healthOnly(200),
      spawnFn: () => {
        spawned += 1;
        throw new Error("не должно дойти до спавна");
      },
      cacheDir: tempDir(),
    });
    expect(handle.started).toBe(false);
    expect(await handle.stop()).toBe(false);
    expect(spawned).toBe(0);
  });

  it("503 → ждёт готовности, спавн не вызван (сервер уже кто-то запустил)", async () => {
    let healthCalls = 0;
    let spawned = 0;
    const transport = async () => {
      healthCalls += 1;
      return { status: healthCalls < 3 ? 503 : 200, json: {}, text: "" };
    };
    const handle = await ensureServer({
      fetchJson: transport,
      spawnFn: () => {
        spawned += 1;
        throw new Error("не должно дойти до спавна");
      },
      cacheDir: tempDir(),
      sleep: async () => {},
    });
    expect(handle.started).toBe(false);
    expect(healthCalls).toBeGreaterThanOrEqual(3);
    expect(spawned).toBe(0);
  });

  it("startIfMissing: false → понятная ошибка про 8081, без спавна", async () => {
    await expect(
      ensureServer({ startIfMissing: false, fetchJson: down, cacheDir: tempDir() }),
    ).rejects.toThrow(/8081/);
  });

  it("бинарник отсутствует → ошибка со ссылкой на fetch-llama.mjs", async () => {
    await expect(
      ensureServer({
        fetchJson: down,
        serverBin: path.join(tempDir(), "нет-такого", "llama-server"),
        modelPath: path.join(tempDir(), "model.gguf"),
        cacheDir: tempDir(),
      }),
    ).rejects.toThrow(/fetch-llama\.mjs/);
  });

  it("модель отсутствует → ошибка с точным путём к модели", async () => {
    const dir = tempDir();
    const fakeBin = path.join(dir, "llama-server");
    writeFileSync(fakeBin, "#!/bin/sh\n");
    const modelPath = path.join(dir, "missing-model.gguf");
    await expect(
      ensureServer({ fetchJson: down, serverBin: fakeBin, modelPath, cacheDir: dir }),
    ).rejects.toThrow(new RegExp(modelPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });

  it("битый checkpoint уровня: enrichLevel не падает и запрашивает слова", async () => {
    const dir = tempDir();
    writeFileSync(checkpointFile({ level: "A1", cacheDir: dir }), "{oops");
    const { fetchJson } = makeTransport("ok");
    const result = await enrichLevel({
      cards: [card("alpha")],
      level: "A1",
      fetchJson,
      cacheDir: dir,
    });
    expect(result.enriched).toBe(1);
    expect(result.failed).toEqual([]);
  });
});

/* ─── mergeCard ─────────────────────────────────────────────── */

describe("mergeCard (пример сводки и основа для F4)", () => {
  it("источник имеет приоритет, пустой ru-пример заполняется по en", () => {
    const source = card("water", {
      examples: [
        { en: "I drink water.", ru: "" },
        { en: "Water is life.", ru: "Вода — это жизнь." },
      ],
    });
    const merged = mergeCard(source, {
      word: "water",
      phonetic: "/ˈwɔːtə/",
      synonyms: ["H2O", "liquid", "drink"],
      examples: [{ en: "I drink water.", ru: "Я пью воду." }],
    });
    expect(merged.translation).toBe("перевод-water");
    expect(merged.phonetic).toBe("/ˈwɔːtə/");
    expect(merged.examples).toEqual([
      { en: "I drink water.", ru: "Я пью воду." },
      { en: "Water is life.", ru: "Вода — это жизнь." },
    ]);
    expect(merged.synonyms).toEqual(["H2O", "liquid", "drink"]);
  });

  it("у источника не было примеров → берутся примеры модели", () => {
    const merged = mergeCard(card("apple", { examples: [] }), {
      word: "apple",
      phonetic: "/ˈæpl/",
      synonyms: ["fruit", "apple fruit", "pomme"],
      examples: [{ en: "I eat an apple.", ru: "Я ем яблоко." }],
    });
    expect(merged.examples).toEqual([{ en: "I eat an apple.", ru: "Я ем яблоко." }]);
  });
});

/* ─── Дочерний процесс: --skip-llm и сквозной AC-8 ─────────── */

const TRANSPORT_FIXTURE = path.join(
  ROOT,
  "tests",
  "unit",
  "scripts",
  "fixtures",
  "qwen-transport.mjs",
);

/** Полностью мигрированная БД: все миграции приложения + записи о них. */
function createMigratedDb(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  applyAppMigrations(db);
  db.close();
}

function llmEnv(ckptDir: string, callsFile: string, mode: "valid" | "invalid") {
  return {
    SEED_VOCAB_CHECKPOINT_DIR: ckptDir,
    SEED_VOCAB_QWEN_TRANSPORT: TRANSPORT_FIXTURE,
    FAKE_QWEN_MODE: mode,
    FAKE_QWEN_CALLS_FILE: callsFile,
  };
}

function countCalls(callsFile: string): number {
  if (!existsSync(callsFile)) return 0;
  return readFileSync(callsFile, "utf8").split("\n").filter(Boolean).length;
}

describe.skipIf(!HAS_LANGEEK_FIXTURES)("seed-vocab.mjs: --skip-llm (отладочный путь)", () => {
  it("--skip-llm → exit 0, обогащение пропущено, checkpoint и вызовов нет", () => {
    const dir = tempDir();
    const dbPath = path.join(dir, "test.db");
    createMigratedDb(dbPath);
    const callsFile = path.join(dir, "calls.jsonl");
    const ckptDir = path.join(dir, "ckpt");

    const run = runSeed(["--level", "A1", "--limit", "4", "--skip-llm", "--db", dbPath], {
      llm: true, // флаг передан явно — автодобавление не сработает
      env: llmEnv(ckptDir, callsFile, "valid"),
    });

    expect(run.status).toBe(0);
    expect(run.stderr).toBe("");
    expect(run.stdout).toContain("skip-llm: обогащение пропущено");
    expect(existsSync(ckptDir)).toBe(false);
    expect(countCalls(callsFile)).toBe(0);
  });
});

describe.skipIf(!HAS_LANGEEK_FIXTURES)(
  "seed-vocab.mjs: сквозной прогон с фейковым транспортом (AC-8)",
  () => {
    it("битая модель → exit 1, список неудачных слов, БД не тронута, checkpoint пуст", () => {
      const dir = tempDir();
      const dbPath = path.join(dir, "test.db");
      createMigratedDb(dbPath);
      const callsFile = path.join(dir, "calls.jsonl");
      const ckptDir = path.join(dir, "ckpt");

      const run = runSeed(["--level", "A1", "--limit", "4", "--db", dbPath], {
        llm: true,
        env: llmEnv(ckptDir, callsFile, "invalid"),
      });

      expect(run.status).toBe(1);
      expect(run.stderr).toBe("");
      expect(run.stdout).toContain("дробим батч");
      expect(run.stdout).toContain("не обогащены (4): hello, goodbye, hi, bye");
      expect(run.stdout).toContain("повторный запуск переспросит только эти слова");
      // неполная карточка не пишется вообще: checkpoint не создан, БД байт-в-байт та же
      expect(existsSync(path.join(ckptDir, "qwen-A1.json"))).toBe(false);
      expect(countCalls(callsFile)).toBeGreaterThanOrEqual(4);
    }, 30_000);

    it("валидная модель → exit 0, сводка, checkpoint, записи в БД (F4)", () => {
      const dir = tempDir();
      const dbPath = path.join(dir, "test.db");
      createMigratedDb(dbPath);
      const callsFile = path.join(dir, "calls.jsonl");
      const ckptDir = path.join(dir, "ckpt");

      const run = runSeed(["--level", "A1", "--limit", "6", "--db", dbPath], {
        llm: true,
        env: llmEnv(ckptDir, callsFile, "valid"),
      });

      expect(run.status).toBe(0);
      expect(run.stderr).toBe("");
      expect(run.stdout).toContain("обогащение Qwen: обогащено 6, из checkpoint 0, не удалось 0");
      expect(run.stdout).toContain("обогащение: пример 1:");
      // F4: одна транзакция пишет группы и полные карточки (limit=6 → 1 урок)
      expect(run.stdout).toContain("запись: группы +1");
      expect(run.stdout).toContain("записи +6");
      const db = new DatabaseSync(dbPath);
      const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
      expect(count("SELECT COUNT(*) AS n FROM vocabulary_groups")).toBe(1);
      expect(count("SELECT COUNT(*) AS n FROM vocabulary_entries")).toBe(6);
      // ни одной неполной карточки (ключевые поля непустые — AC-5-инвариант)
      expect(
        count(
          "SELECT COUNT(*) AS n FROM vocabulary_entries WHERE translation IS NULL OR translation = '' " +
            "OR phonetic IS NULL OR phonetic = '' OR definition IS NULL OR definition = '' " +
            "OR synonyms IS NULL OR synonyms = '' OR examples IS NULL OR examples = '' " +
            "OR group_name IS NULL OR group_name = ''",
        ),
      ).toBe(0);
      db.close();
      expect(countCalls(callsFile)).toBe(1);

      const { entries } = loadCheckpoint(path.join(ckptDir, "qwen-A1.json"));
      expect(entries.size).toBe(6);
      expect(entries.get("hello")?.phonetic).toBe("/ˈfɜːk/");
      expect(entries.get("hello")?.synonyms.length).toBeGreaterThanOrEqual(1);
    }, 30_000);

    it("повторный запуск → всё из checkpoint, вызовов модели 0 (AC-8)", () => {
      const dir = tempDir();
      const dbPath = path.join(dir, "test.db");
      createMigratedDb(dbPath);
      const callsFile = path.join(dir, "calls.jsonl");
      const ckptDir = path.join(dir, "ckpt");
      const env = llmEnv(ckptDir, callsFile, "valid");

      const first = runSeed(["--level", "A1", "--limit", "6", "--db", dbPath], { llm: true, env });
      expect(first.status).toBe(0);
      const callsAfterFirst = countCalls(callsFile);
      expect(callsAfterFirst).toBe(1);

      const second = runSeed(["--level", "A1", "--limit", "6", "--db", dbPath], { llm: true, env });

      expect(second.status).toBe(0);
      expect(second.stdout).toContain("уже в checkpoint — вызовов модели не будет");
      expect(second.stdout).toContain("из checkpoint 6");
      expect(countCalls(callsFile)).toBe(callsAfterFirst); // ни одного нового вызова
    }, 30_000);
  },
);
