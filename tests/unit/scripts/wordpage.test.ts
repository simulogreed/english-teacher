// @vitest-environment node
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, describe, expect, it } from "vitest";
// Чистый .mjs-модуль без side effects — импортируется напрямую (.ts-обёртка,
// потому что vitest не подбирает *.mjs как тесты). F6: страница слова langeek
// (AC-9). Сеть инжектируется, кеш — только во временных каталогах.
import { loadCheckpoint } from "../../../scripts/lib/qwen.mjs";
import {
  WordPageError,
  assertAllowedWordPageUrl,
  createWordPageTransport,
  fetchWordPage,
  formatPhonetic,
  parseWordPage,
  wordPageCacheKey,
  wordPageUrl,
} from "../../../scripts/lib/wordpage.mjs";
import {
  HAS_LANGEEK_FIXTURES,
  LANGEEK_FIXTURE_CACHE,
  applyAppMigrations,
  makeTempDir,
  runSeed,
} from "./seed-harness";

/* ─── Временные каталоги ────────────────────────────────────── */

const TEMP_DIRS: string[] = [];

function tempDir(): string {
  const dir = makeTempDir();
  TEMP_DIRS.push(dir);
  return dir;
}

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

/* ─── Синтетические страницы слов (структура реального ответа) ─ */

function nextDataHtml(data: unknown): string {
  return (
    `<html><head><title>word</title></head><body>` +
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>` +
    `</body></html>`
  );
}

interface TranslationSpec {
  synonyms?: string[];
  cluster?: string[] | null;
}

interface WordPageSpec {
  word: string;
  pronunciation?: string | null;
  secondPronunciation?: string | null;
  translations?: TranslationSpec[];
  /** Убрать words[0].word — для проверки запасного selfWord парсера. */
  omitWordField?: boolean;
}

/** Данные __NEXT_DATA__ страницы слова — путь props.pageProps.initialState.static.wordEntry. */
function wordPageData(spec: WordPageSpec): unknown {
  const word: Record<string, unknown> = {
    pronunciation: spec.pronunciation ?? undefined,
    secondPronunciation: spec.secondPronunciation ?? undefined,
    translations: (spec.translations ?? []).map((translation, index) => ({
      id: index,
      synonyms: (translation.synonyms ?? []).map((text) => ({ word: text })),
      synonymCluster: translation.cluster
        ? { translations: translation.cluster.map((text) => ({ wordEntry: text, word: text })) }
        : null,
    })),
  };
  if (!spec.omitWordField) word.word = spec.word;
  return {
    props: {
      pageProps: {
        initialState: {
          static: {
            wordEntry: { id: 1, entry: spec.word, words: [word] },
          },
        },
      },
    },
  };
}

const HELLO_PAGE = nextDataHtml(
  wordPageData({
    word: "hello",
    pronunciation: "həˈloʊ",
    secondPronunciation: "həˈləʊ",
    translations: [
      { synonyms: ["hi", "howdy"], cluster: ["hello", "greetings", "HI"] },
      { synonyms: [], cluster: null },
    ],
  }),
);

/* ─── parseWordPage: позитив (AC-9) ─────────────────────────── */

describe("parseWordPage — произношение и синонимы (AC-9)", () => {
  it("union прямых и cluster-синонимов, само слово исключено, дубли схлопываются", () => {
    const parsed = parseWordPage(HELLO_PAGE);

    expect(parsed).not.toBeNull();
    expect(parsed!.phonetic).toBe("/həˈloʊ/ or /həˈləʊ/");
    // hello — само слово (case-insensitive), HI — дубль hi из synonyms
    expect(parsed!.synonyms).toEqual(["hi", "howdy", "greetings"]);
  });

  it("cluster-only синонимы: translations[].synonyms пуст, члены кластера есть", () => {
    const html = nextDataHtml(
      wordPageData({
        word: "goodbye",
        pronunciation: "ɡʊdˈbaɪ",
        translations: [{ synonyms: [], cluster: ["bye", "goodbye", "later"] }],
      }),
    );
    const parsed = parseWordPage(html);

    expect(parsed!.phonetic).toBe("/ɡʊdˈbaɪ/");
    expect(parsed!.synonyms).toEqual(["bye", "later"]); // goodbye — само
  });

  it("второй вариант: дубликат не добавляется, пустой — запасной, оба пустые — ''", () => {
    const same = wordPageData({ word: "w", pronunciation: "ˈw", secondPronunciation: "ˈw" });
    expect(parseWordPage(nextDataHtml(same))!.phonetic).toBe("/ˈw/");

    const fallback = wordPageData({ word: "w", pronunciation: "", secondPronunciation: "ˈw" });
    expect(parseWordPage(nextDataHtml(fallback))!.phonetic).toBe("/ˈw/");

    const none = wordPageData({ word: "w", translations: [] });
    expect(parseWordPage(nextDataHtml(none))!.phonetic).toBe("");
  });

  it("уже обёрнутое в слэши произношение не двоится", () => {
    const html = nextDataHtml(wordPageData({ word: "w", pronunciation: "/ˈw/" }));
    expect(parseWordPage(html)!.phonetic).toBe("/ˈw/");
  });

  it("пустые синонимы разрешены (AC-5 смягчён) — массив [], phonetic сохранён", () => {
    const html = nextDataHtml(
      wordPageData({ word: "yes", pronunciation: "jes", translations: [{ synonyms: [] }] }),
    );
    const parsed = parseWordPage(html)!;

    expect(parsed.phonetic).toBe("/jes/");
    expect(parsed.synonyms).toEqual([]);
  });

  it("selfWord вторым аргументом — запасное «само слово» без word на странице", () => {
    const html = nextDataHtml(
      wordPageData({
        word: "hello",
        omitWordField: true,
        translations: [{ cluster: ["hello", "greetings"] }],
      }),
    );
    expect(parseWordPage(html, "Hello")!.synonyms).toEqual(["greetings"]);
  });
});

/* ─── parseWordPage: битая/пустая страница → null (не крашит) ─ */

describe("parseWordPage — битая или пустая структура → null", () => {
  it("нет блока __NEXT_DATA__ → null", () => {
    expect(parseWordPage("<html><body>loading…</body></html>")).toBeNull();
  });

  it("битый JSON внутри __NEXT_DATA__ → null", () => {
    expect(
      parseWordPage(`<script id="__NEXT_DATA__" type="application/json">{oops</script>`),
    ).toBeNull();
  });

  it("нет wordEntry или words пуст → null", () => {
    expect(parseWordPage(nextDataHtml({ props: { pageProps: {} } }))).toBeNull();
    expect(
      parseWordPage(
        nextDataHtml({
          props: { pageProps: { initialState: { static: { wordEntry: { words: [] } } } } },
        }),
      ),
    ).toBeNull();
  });

  it("пустой или не-строковый ввод → null", () => {
    expect(parseWordPage("")).toBeNull();
    expect(parseWordPage(null as unknown as string)).toBeNull();
  });
});

describe("formatPhonetic — нормализация в слэши", () => {
  it("обёртывает, отбрасывает дубликат и пустые значения", () => {
    expect(formatPhonetic("həˈloʊ", "həˈləʊ")).toBe("/həˈloʊ/ or /həˈləʊ/");
    expect(formatPhonetic("həˈloʊ", "həˈloʊ")).toBe("/həˈloʊ/");
    expect(formatPhonetic(null, "həˈləʊ")).toBe("/həˈləʊ/");
    expect(formatPhonetic(undefined, undefined)).toBe("");
    expect(formatPhonetic("/x/", "y")).toBe("/x/ or /y/");
  });
});

/* ─── fetchWordPage: инжектируемый transport ────────────────── */

describe("fetchWordPage — инжектируемый transport, без сети", () => {
  it("ok:true — URL из wordEntryId + entry, результат как в parseWordPage", async () => {
    const urls: string[] = [];
    const result = await fetchWordPage({
      wordEntryId: 88038,
      word: "hello",
      cache: false,
      fetchHtml: async (url) => {
        urls.push(url);
        return HELLO_PAGE;
      },
    });

    expect(urls).toEqual(["https://dictionary.langeek.co/en/word/88038?entry=hello"]);
    expect(result).toEqual({
      ok: true,
      word: "hello",
      wordEntryId: 88038,
      phonetic: "/həˈloʊ/ or /həˈləʊ/",
      synonyms: ["hi", "howdy", "greetings"],
    });
  });

  it("entry кодируется (пробелы и кавычки в слове)", () => {
    expect(wordPageUrl(42, "ice cream")).toBe(
      "https://dictionary.langeek.co/en/word/42?entry=ice%20cream",
    );
    expect(wordPageUrl(42, "what's up")).toContain("entry=what's%20up");
  });

  it("битая страница → ok:false с причиной, без исключения (AC-9)", async () => {
    let calls = 0;
    const result = await fetchWordPage({
      wordEntryId: 1,
      word: "broken",
      cache: false,
      fetchHtml: async () => {
        calls += 1;
        return "<html><body>error page</body></html>";
      },
    });

    expect(calls).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain("wordEntry.words[0]");
  });

  it("сбой сети → ok:false, ошибка содержит URL, прогон не роняется (AC-9)", async () => {
    const result = await fetchWordPage({
      wordEntryId: 7,
      word: "net-down",
      cache: false,
      fetchHtml: async () => {
        throw new Error("connection refused");
      },
    });

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain("/en/word/7?entry=net-down");
    expect(result.ok === false && result.error).toContain("connection refused");
  });

  it("некорректный wordEntryId → ok:false без единого запроса", async () => {
    let calls = 0;
    for (const bad of [null, 0, -1, "abc"] as const) {
      const result = await fetchWordPage({
        wordEntryId: bad as unknown as number,
        word: "x",
        cache: false,
        fetchHtml: async () => {
          calls += 1;
          return HELLO_PAGE;
        },
      });
      expect(result.ok).toBe(false);
    }
    expect(calls).toBe(0);
  });
});

/* ─── Транспорт: кеш по wordEntryId, офлайн, guard, backoff ─── */

describe("createWordPageTransport: кеш по wordEntryId", () => {
  it("первый запрос пишет кеш, повторный идёт без сети", async () => {
    const dir = tempDir();
    const url = wordPageUrl(88038, "hello");
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      return HELLO_PAGE;
    };

    const first = await createWordPageTransport({ fetchHtml, cacheDir: dir }).get(url);
    expect(first).toBe(HELLO_PAGE);
    expect(calls).toBe(1);
    expect(existsSync(path.join(dir, wordPageCacheKey(88038)))).toBe(true);

    const second = await createWordPageTransport({
      cacheDir: dir,
      fetchHtml: async () => {
        throw new Error("сеть не должна вызываться");
      },
    }).get(url);
    expect(second).toBe(HELLO_PAGE);
    expect(calls).toBe(1);
  });

  it("один wordEntryId — один файл кеша: разный entry не плодит дублей", async () => {
    const dir = tempDir();
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      return HELLO_PAGE;
    };
    const transport = createWordPageTransport({ fetchHtml, cacheDir: dir });

    await transport.get(wordPageUrl(88038, "hello"));
    await transport.get(wordPageUrl(88038, "hell0")); // тот же id, другой entry

    expect(calls).toBe(1);
    expect(readdirSync(dir).filter((name) => name.endsWith(".html"))).toEqual([
      wordPageCacheKey(88038),
    ]);
  });

  it("SEED_VOCAB_OFFLINE=1 → промах кеша ошибка вместо сети", async () => {
    const dir = tempDir();
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      return HELLO_PAGE;
    };
    const url = wordPageUrl(5, "offline-word");

    await expect(
      createWordPageTransport({ fetchHtml, cacheDir: dir, offline: true }).get(url),
    ).rejects.toThrow(WordPageError);
    await expect(
      createWordPageTransport({ fetchHtml, cacheDir: dir, offline: true }).get(url),
    ).rejects.toThrow(/офлайн-режим/);
    expect(calls).toBe(0);

    // и на уровне fetchWordPage — ok:false, без исключения наружу
    const result = await fetchWordPage({
      wordEntryId: 5,
      word: "offline-word",
      cacheDir: dir,
      offline: true,
      fetchHtml,
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain("офлайн-режим");
    expect(calls).toBe(0);
  });

  it("cache:false — кеш не читается и не пишется", async () => {
    const dir = tempDir();
    const transport = createWordPageTransport({
      cacheDir: dir,
      cache: false,
      fetchHtml: async () => HELLO_PAGE,
    });

    await transport.get(wordPageUrl(1, "a"));
    await transport.get(wordPageUrl(1, "a"));
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("createWordPageTransport: guard URL (до сети)", () => {
  it("белый список — только dictionary.langeek.co/en/word/{digits}", () => {
    expect(() => assertAllowedWordPageUrl(wordPageUrl(88038, "hello"))).not.toThrow();
    expect(() =>
      assertAllowedWordPageUrl("https://dictionary.langeek.co/en/word/1?entry=x"),
    ).not.toThrow();
    expect(() => assertAllowedWordPageUrl("https://langeek.co/en/word/1")).toThrow(WordPageError);
    expect(() => assertAllowedWordPageUrl("https://evil.example/en/word/1")).toThrow(/хост/);
    expect(() => assertAllowedWordPageUrl("https://dictionary.langeek.co/en/word/abc")).toThrow(
      /форма пути/,
    );
    expect(() => assertAllowedWordPageUrl("https://dictionary.langeek.co/learn/x")).toThrow(
      /форма пути/,
    );
    expect(() => assertAllowedWordPageUrl("не-url")).toThrow(/некорректный URL/);
  });

  it("transport отклоняет чужой URL до вызова fetchHtml", async () => {
    let calls = 0;
    const transport = createWordPageTransport({
      cacheDir: tempDir(),
      fetchHtml: async () => {
        calls += 1;
        return HELLO_PAGE;
      },
    });

    await expect(transport.get("https://evil.example/en/word/1")).rejects.toThrow(WordPageError);
    expect(calls).toBe(0);
  });
});

describe("createWordPageTransport: backoff и пул", () => {
  it("429 → экспоненциальный backoff 500/1000, затем успех", async () => {
    const dir = tempDir();
    const delays: number[] = [];
    const sleep = async (ms: number): Promise<void> => {
      delays.push(ms);
    };
    let failures = 2;
    const fetchHtml = async (): Promise<string> => {
      if (failures > 0) {
        failures -= 1;
        const err = new Error("HTTP 429");
        (err as Error & { status?: number }).status = 429;
        throw err;
      }
      return HELLO_PAGE;
    };

    const out = await createWordPageTransport({
      fetchHtml,
      cacheDir: dir,
      spacingMs: 0,
      sleep,
      backoffMs: 500,
    }).get(wordPageUrl(3, "w"));

    expect(out).toBe(HELLO_PAGE);
    expect(delays).toEqual([500, 1000]);
  });

  it("все попытки 429 → WordPageError с числом попыток", async () => {
    const fetchHtml = async (): Promise<never> => {
      const err = new Error("HTTP 429");
      (err as Error & { status?: number }).status = 429;
      throw err;
    };

    await expect(
      createWordPageTransport({
        fetchHtml,
        cacheDir: tempDir(),
        spacingMs: 0,
        sleep: async () => {},
      }).get(wordPageUrl(3, "w")),
    ).rejects.toThrow(/HTTP 429 .*попытка 3 из 3/);
  });

  it("пул держит ≤2 параллельных запроса", async () => {
    let active = 0;
    let maxActive = 0;
    const fetchHtml = async (): Promise<string> => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return "<html></html>";
    };
    const transport = createWordPageTransport({
      fetchHtml,
      cache: false,
      cacheDir: tempDir(),
      spacingMs: 0,
    });

    await Promise.all(
      Array.from({ length: 6 }, (_, i) => transport.get(wordPageUrl(100 + i, `w${i}`))),
    );

    expect(maxActive).toBeLessThanOrEqual(2);
    expect(maxActive).toBeGreaterThan(1);
  });
});

/* ─── Дочерний процесс: обогащение страницами без LLM ──────── */

/** Word-list урока 1 A1 (записанный ответ langeek — источник карточек). */
const LESSON1_FIXTURE = path.join(
  LANGEEK_FIXTURE_CACHE,
  "fabbe8efd8588ea1b08e59fb73f79064b774a1ac125f8c43961eef630f5fc1f1.html",
);

interface LessonCard {
  word: string;
  wordEntryId: number;
}

function createMigratedDb(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  applyAppMigrations(db);
  db.close();
}

/** Карточки урока 1 A1: {word, wordEntryId} — как их собирает collectLevel. */
function lesson1Cards(): LessonCard[] {
  const html = readFileSync(LESSON1_FIXTURE, "utf8");
  const match = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) throw new Error("в фикстуре word-list нет __NEXT_DATA__");
  const data = JSON.parse(match[1]);
  const cards: Array<{ mainTranslation: { title: string; word: { wordEntry: { id: number } } } }> =
    data.props.pageProps.initialState.static.subcategory.cards;
  return cards.map((card) => ({
    word: card.mainTranslation.title,
    wordEntryId: card.mainTranslation.word.wordEntry.id,
  }));
}

/** Синтетическая страница слова: phonetic + синонимы; у «hi» синонимов нет. */
function syntheticWordPage(card: LessonCard): string {
  const empty = card.word === "hi";
  return nextDataHtml(
    wordPageData({
      word: card.word,
      pronunciation: card.word === "hello" ? "həˈloʊ" : `ˈ${wordIp(card.word)}`,
      secondPronunciation: card.word === "hello" ? "həˈləʊ" : null,
      translations: [
        {
          synonyms: empty ? [] : [`${card.word}-syn`],
          cluster: empty ? null : [card.word, `${card.word}-cluster`],
        },
      ],
    }),
  );
}

const wordIp = (word: string) => word.replace(/[^a-z]/g, "");

/**
 * Каталог кеша для прогона: записанные ответы langeek (сбор) + синтетические
 * страницы всех карточек урока 1 (обогащение) — прогон идёт полностью офлайново.
 */
function makeOfflineCacheDir(): string {
  const dir = tempDir();
  cpSync(LANGEEK_FIXTURE_CACHE, dir, { recursive: true });
  for (const card of lesson1Cards()) {
    writeFileSync(path.join(dir, wordPageCacheKey(card.wordEntryId)), syntheticWordPage(card));
  }
  return dir;
}

describe.skipIf(!HAS_LANGEEK_FIXTURES)(
  "seed-vocab.mjs: обогащение страницами слова вместо Qwen (AC-9/AC-10)",
  () => {
    it("без --llm: phonetic/synonyms со страниц, сервер не упоминается, повтор — из кеша", () => {
      const dir = tempDir();
      const dbPath = path.join(dir, "test.db");
      createMigratedDb(dbPath);
      const cacheDir = makeOfflineCacheDir();
      const ckptDir = path.join(dir, "ckpt");
      const args = ["--level", "A1", "--limit", "4", "--db", dbPath];
      const env = {
        SEED_VOCAB_CACHE_DIR: cacheDir,
        SEED_VOCAB_CHECKPOINT_DIR: ckptDir,
      };

      // Первый прогон: 4 слова обогащены страницами (кеш-хиты), Qwen не спрашивался.
      const first = runSeed(args, { wordpage: true, env });

      expect(first.status).toBe(0);
      expect(first.stderr).toBe("");
      expect(first.stdout).toContain("обогащение (страница слова): со страниц 4");
      expect(first.stdout).toContain("без синонимов 1"); // у «hi» синонимов нет (AC-5)
      expect(first.stdout).toContain("обогащение (страница слова): пример 1:");
      expect(first.stdout).not.toContain("обогащение Qwen");
      // hermetic: ни одного сетевого GET и никаких упоминаний llama-server (AC-10)
      expect(first.stdout).not.toContain("GET ");
      expect(first.stdout).not.toContain("llama-server");
      expect(first.stdout).not.toContain("127.0.0.1:8081");
      expect(first.stdout).toContain("запись: группы +1");
      expect(first.stdout).toContain("записи +4");

      // Данные в БД: phonetic в слэшах (второй вариант через «or»), синонимы есть;
      // пустые синонимы допустимы и не ломают запись.
      const db = new DatabaseSync(dbPath);
      const rows = db
        .prepare("SELECT word, phonetic, synonyms FROM vocabulary_entries WHERE cefr_level = 'A1'")
        .all() as Array<{ word: string; phonetic: string; synonyms: string | null }>;
      db.close();
      expect(rows).toHaveLength(4);
      const hello = rows.find((row) => row.word === "hello");
      expect(hello?.phonetic).toBe("/həˈloʊ/ or /həˈləʊ/");
      expect(JSON.parse(String(hello?.synonyms))).toEqual(["hello-syn", "hello-cluster"]);
      const hi = rows.find((row) => row.word === "hi");
      expect(hi?.phonetic).toBe("/ˈhi/");
      expect(hi?.synonyms).toBeNull();

      // Checkpoint: 3 записи прошли схему, «hi» (без синонимов) не попал (AC-8-совместимость).
      const { entries } = loadCheckpoint(path.join(ckptDir, "qwen-A1.json"));
      expect(entries.size).toBe(3);
      expect(entries.has("hello")).toBe(true);
      expect(entries.has("hi")).toBe(false);

      // Повторный прогон: 3 слова из checkpoint, «hi» переспрашен из кеша страниц
      // (0 сетевых GET), счётчики записи не изменились (AC-4).
      const second = runSeed(args, { wordpage: true, env });

      expect(second.status).toBe(0);
      expect(second.stderr).toBe("");
      expect(second.stdout).toContain("к обработке 1 сл., из checkpoint 3");
      expect(second.stdout).not.toContain("GET ");
      expect(second.stdout).not.toContain("llama-server");
      expect(second.stdout).not.toContain("не обогащены");
      expect(second.stdout).toContain("записи +0");
      expect(second.stdout).toContain("без изменений 4");
    }, 60_000);

    it("битая и отсутствующая страница → exit 0, слово не записано, повтор их же переспрашивает (AC-9)", () => {
      const dir = tempDir();
      const dbPath = path.join(dir, "test.db");
      createMigratedDb(dbPath);
      const cacheDir = makeOfflineCacheDir();
      const ckptDir = path.join(dir, "ckpt");

      // goodbye — битая разметка (нет __NEXT_DATA__); bye — файла кеша нет вовсе
      // (офлайн-промах): оба варианта «сломанной страницы» из AC-9.
      const cards = lesson1Cards().slice(0, 4);
      const broken = cards[1];
      const missing = cards[3];
      writeFileSync(path.join(cacheDir, wordPageCacheKey(broken.wordEntryId)), "<html></html>");
      rmSync(path.join(cacheDir, wordPageCacheKey(missing.wordEntryId)));

      const args = ["--level", "A1", "--limit", "4", "--db", dbPath];
      const env = {
        SEED_VOCAB_CACHE_DIR: cacheDir,
        SEED_VOCAB_CHECKPOINT_DIR: ckptDir,
      };
      const run = runSeed(args, { wordpage: true, env });

      expect(run.status).toBe(0); // AC-9: сбой страницы не роняет прогон
      expect(run.stderr).toBe("");
      expect(run.stdout).toContain(`страница слова недоступна: ${broken.word} —`);
      expect(run.stdout).toContain(`страница слова недоступна: ${missing.word} —`);
      expect(run.stdout).toContain("страницы без данных (2)");
      expect(run.stdout).toContain("повторный запуск переспросит только их страницы");
      expect(run.stdout).not.toContain("llama-server"); // AC-10
      expect(run.stdout).not.toContain("обогащение Qwen");

      // В БД только обогащённые карточки (AC-8): 2 из 4, битые слова не записаны.
      const db = new DatabaseSync(dbPath);
      const rows = db
        .prepare("SELECT word FROM vocabulary_entries WHERE cefr_level = 'A1'")
        .all() as Array<{ word: string }>;
      db.close();
      expect(rows.map((row) => row.word).sort()).toEqual(["hello", "hi"]);

      // Checkpoint — только валидные результаты: уцелели hello и hi, но у hi
      // synonyms пустые → он в checkpoint не попал.
      const { entries } = loadCheckpoint(path.join(ckptDir, "qwen-A1.json"));
      expect(entries.has(broken.word)).toBe(false);
      expect(entries.has(missing.word)).toBe(false);
      expect(entries.size).toBe(1);

      // Повторный прогон переспрашивает только эти две страницы (плюс hi без
      // синонимов — в checkpoint он не попадает), exit 0, счётчики не изменились.
      const second = runSeed(args, { wordpage: true, env });
      expect(second.status).toBe(0);
      expect(second.stdout).toContain("к обработке 3 сл., из checkpoint 1");
      expect(second.stdout).toContain("страницы без данных (2)"); // их же переспросили
      expect(second.stdout).toContain("без изменений 2");
    }, 60_000);
  },
);
