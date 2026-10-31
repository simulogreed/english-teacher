// @vitest-environment node
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeAll, afterAll, describe, expect, it } from "vitest";
// Чистый .mjs-модуль без side effects — импортируется напрямую (.ts-обёртка,
// потому что vitest не подбирает *.mjs как тесты).
import {
  CANONICAL_POS,
  LangeekError,
  assertAllowedUrl,
  canonicalPos,
  collectLevel,
  createTransport,
  fetchLevelIndex,
  fetchLesson,
  isKnownPos,
} from "../../../scripts/lib/langeek.mjs";
import { HAS_LANGEEK_FIXTURES, applyAppMigrations, makeTempDir, runSeed } from "./seed-harness";

const TEMP_DIRS: string[] = [];

/**
 * Тесты не должны трогать репозиторный .seed-cache/: свой временный каталог
 * кеша на весь файл, чистится между кейсами — иначе кейсы с одинаковым URL
 * чужие ответы друг другу.
 */
beforeAll(() => {
  process.env.SEED_VOCAB_CACHE_DIR = tempDir();
});

afterEach(() => {
  for (const dir of TEMP_DIRS.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  process.env.SEED_VOCAB_CACHE_DIR = tempDir();
});

afterAll(() => {
  const dir = process.env.SEED_VOCAB_CACHE_DIR;
  delete process.env.SEED_VOCAB_CACHE_DIR;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = makeTempDir();
  TEMP_DIRS.push(dir);
  return dir;
}

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

const A1_INDEX_URL = "https://langeek.co/en/vocab/category/1/a1-level";
const wordListUrl = (subId: number): string =>
  `https://langeek.co/en-RU/vocab/subcategory/${subId}/word-list`;

/* ------------------------------------------------------------------ *
 * Синтетические фикстуры __NEXT_DATA__ (структура как у реальных ответов).
 * ------------------------------------------------------------------ */

function page(payload: unknown): string {
  return (
    `<!DOCTYPE html><html><head><script id="__NEXT_DATA__" type="application/json">` +
    `${JSON.stringify(payload)}</script></head><body></body></html>`
  );
}

function indexPage(subCategories: unknown[]): string {
  return page({
    props: { pageProps: { initialState: { static: { category: { id: 1, subCategories } } } } },
  });
}

function subEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    originalTitle: "Lesson 1",
    title: "Hello and Goodbye",
    wordsCount: 2,
    position: 0,
    cards: [],
    ...overrides,
  };
}

function wordListPage(cards: unknown[], title = "Hello and Goodbye"): string {
  return page({
    props: { pageProps: { initialState: { static: { subcategory: { id: 1, title, cards } } } } },
  });
}

/** Карточка в форме реального ответа en-RU (проверено curl'ом на уроке 1). */
function cardFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    mainTranslation: {
      partOfSpeech: { partOfSpeechType: "interjection", grammaticalInformation: null },
      title: "hello",
      translation: "a word we say when we meet someone or answer the phone",
      word: { wordEntry: { id: 88038, entry: "hello", lang: "en", metadata: [] } },
      otherTranslations: "",
      localizedProperties: { translation: "здравствуйте" },
      examples: [
        {
          id: 840321,
          example: "Hello, I am the new student and my name is Sarah.",
          localizedProperties: { example: "**Привет**, я новый студент, и меня зовут Сара." },
        },
        // У части примеров русского перевода на en-RU нет — ru остаётся "".
        { id: 840322, example: "Hello there! What brings you here?" },
      ],
      ...overrides,
    },
  };
}

/** Транспорт-заглушка: отдаёт записанные страницы, помнит порядок запросов. */
function transportFor(pages: Record<string, string>) {
  const requested: string[] = [];
  const fetchHtml = async (url: string): Promise<string> => {
    requested.push(url);
    const html = pages[url];
    if (html === undefined) throw new Error(`неожиданный URL в тесте: ${url}`);
    return html;
  };
  return { fetchHtml, requested };
}

/* ------------------------------------------------------------------ *
 * Индекс уровня
 * ------------------------------------------------------------------ */

describe("fetchLevelIndex", () => {
  it("разбирает уроки, поля и сортировку по position", async () => {
    const { fetchHtml, requested } = transportFor({
      [A1_INDEX_URL]: indexPage([
        subEntry({ id: 7, position: 2, title: "Third", originalTitle: "Lesson 3", wordsCount: 9 }),
        subEntry({ id: 3, position: 0, title: "First", originalTitle: "Lesson 1", wordsCount: 4 }),
        subEntry({ id: 5, position: 1, title: "Second", originalTitle: "Lesson 2", wordsCount: 6 }),
      ]),
    });

    const index = await fetchLevelIndex({ level: "A1", fetchHtml });

    expect(index).toEqual({
      level: "A1",
      categoryId: 1,
      slug: "a1-level",
      lessons: [
        { subId: 3, position: 0, title: "First", originalTitle: "Lesson 1", wordsCount: 4 },
        { subId: 5, position: 1, title: "Second", originalTitle: "Lesson 2", wordsCount: 6 },
        { subId: 7, position: 2, title: "Third", originalTitle: "Lesson 3", wordsCount: 9 },
      ],
    });
    expect(requested).toEqual([A1_INDEX_URL]);
  });

  it("каждый уровень обращается к своей категории langeek", async () => {
    const expectations: Array<[string, string]> = [
      ["A1", "https://langeek.co/en/vocab/category/1/a1-level"],
      ["A2", "https://langeek.co/en/vocab/category/6/a2-level"],
      ["B1", "https://langeek.co/en/vocab/category/7/b1-level"],
      ["B2", "https://langeek.co/en/vocab/category/8/b2-level"],
      ["C1", "https://langeek.co/en/vocab/category/35/c1-level"],
      ["C2", "https://langeek.co/en/vocab/category/251/c2-level"],
    ];
    for (const [level, url] of expectations) {
      const { fetchHtml, requested } = transportFor({ [url]: indexPage([subEntry()]) });
      const index = await fetchLevelIndex({ level, fetchHtml });
      expect(index.categoryId).toBe(Number(new URL(url).pathname.split("/")[4]));
      expect(requested).toEqual([url]);
    }
  });

  it("0 уроков → ошибка с URL страницы", async () => {
    const { fetchHtml } = transportFor({ [A1_INDEX_URL]: indexPage([]) });
    await expect(fetchLevelIndex({ level: "A1", fetchHtml })).rejects.toThrow(LangeekError);
    await expect(fetchLevelIndex({ level: "A1", fetchHtml })).rejects.toThrow(/0 уроков/);
    await expect(fetchLevelIndex({ level: "A1", fetchHtml })).rejects.toThrow(A1_INDEX_URL);
  });

  it("структура без subCategories → та же ошибка (0 уроков)", async () => {
    const { fetchHtml } = transportFor({
      [A1_INDEX_URL]: page({
        props: { pageProps: { initialState: { static: { category: {} } } } },
      }),
    });
    await expect(fetchLevelIndex({ level: "A1", fetchHtml })).rejects.toThrow(/0 уроков/);
  });

  it("неизвестный уровень → ошибка до обращения к сети", async () => {
    await expect(fetchLevelIndex({ level: "Z9" })).rejects.toThrow(/Z9/);
    await expect(fetchLevelIndex({ level: "Z9" })).rejects.toThrow(/A1, A2, B1, B2, C1, C2/);
  });

  it("HTML без __NEXT_DATA__ → ошибка с URL", async () => {
    const { fetchHtml } = transportFor({ [A1_INDEX_URL]: "<html><body>loading…</body></html>" });
    await expect(fetchLevelIndex({ level: "A1", fetchHtml })).rejects.toThrow(/__NEXT_DATA__/);
  });
});

/* ------------------------------------------------------------------ *
 * Урок (word-list, en-RU)
 * ------------------------------------------------------------------ */

describe("fetchLesson", () => {
  it("парсит все 6 полей карточки", async () => {
    const url = wordListUrl(1);
    const { fetchHtml } = transportFor({
      [url]: wordListPage([cardFixture()], "Hello and Goodbye"),
    });

    const lesson = await fetchLesson({ subId: 1, fetchHtml });

    expect(lesson.subId).toBe(1);
    expect(lesson.title).toBe("Hello and Goodbye");
    expect(lesson.cards).toHaveLength(1);
    expect(lesson.cards[0]).toEqual({
      word: "hello",
      wordEntryId: 88038,
      pos: "interjection",
      definition: "a word we say when we meet someone or answer the phone",
      translationRu: "здравствуйте",
      examples: [
        {
          id: 840321,
          en: "Hello, I am the new student and my name is Sarah.",
          ru: "**Привет**, я новый студент, и меня зовут Сара.",
        },
        { id: 840322, en: "Hello there! What brings you here?", ru: "" },
      ],
    });
  });

  it("en/ru примеры склеены из одного объекта ответа (по id)", async () => {
    const url = wordListUrl(1);
    const { fetchHtml } = transportFor({
      [url]: wordListPage([
        cardFixture({
          examples: [
            {
              id: 111,
              example: "Hello there!",
              localizedProperties: { example: "Привет!" },
            },
            { id: 222, example: "Hi!", localizedProperties: { example: "Здравствуй!" } },
          ],
        }),
      ]),
    });

    const { cards } = await fetchLesson({ subId: 1, fetchHtml });
    expect(cards[0].examples).toEqual([
      { id: 111, en: "Hello there!", ru: "Привет!" },
      { id: 222, en: "Hi!", ru: "Здравствуй!" },
    ]);
  });

  it('нет examples[] → пустой массив, пустая часть речи → pos ""', async () => {
    const url = wordListUrl(1);
    const { fetchHtml } = transportFor({
      [url]: wordListPage([
        cardFixture({ examples: undefined, partOfSpeech: { partOfSpeechType: null } }),
      ]),
    });

    const { cards } = await fetchLesson({ subId: 1, fetchHtml });
    expect(cards[0].examples).toEqual([]);
    expect(cards[0].pos).toBe("");
  });

  it("0 карточек → ошибка с URL word-list", async () => {
    const url = wordListUrl(42);
    const { fetchHtml } = transportFor({ [url]: wordListPage([]) });
    await expect(fetchLesson({ subId: 42, fetchHtml })).rejects.toThrow(LangeekError);
    await expect(fetchLesson({ subId: 42, fetchHtml })).rejects.toThrow(/0 карточек/);
    await expect(fetchLesson({ subId: 42, fetchHtml })).rejects.toThrow(url);
  });

  it("некорректный subId → ошибка без обращения к сети", async () => {
    await expect(fetchLesson({ subId: Number.NaN })).rejects.toThrow(/subId/);
  });
});

/* ------------------------------------------------------------------ *
 * Канонические части речи
 * ------------------------------------------------------------------ */

describe("canonicalPos", () => {
  it("нормальные значения проходят без изменений", () => {
    expect(canonicalPos("noun")).toBe("noun");
    expect(canonicalPos("verb")).toBe("verb");
    expect(canonicalPos("adjective")).toBe("adjective");
    expect(canonicalPos("interjection")).toBe("interjection");
    expect(canonicalPos("numeral")).toBe("numeral");
  });

  it("регистр приводится к нижнему регистру", () => {
    expect(canonicalPos("Numeral")).toBe("numeral");
    expect(canonicalPos("  Noun ")).toBe("noun");
  });

  it("сокращения разворачиваются в полные слова (баг normalizePOS)", () => {
    // src/lib/db/queries.ts:557-572: adv. → verb, pron. — косвенно к noun.
    expect(canonicalPos("adv.")).toBe("adverb");
    expect(canonicalPos("pron.")).toBe("pronoun");
    expect(canonicalPos("adj.")).toBe("adjective");
    expect(canonicalPos("v.")).toBe("verb");
    expect(CANONICAL_POS).toContain("adverb");
    expect(CANONICAL_POS).toContain("pronoun");
  });

  it("«sentence» — реальный partOfSpeechType langeek для фразеологизмов (F7)", () => {
    // «would rather», «break a leg»: иначе canonical-pos валит verify.
    expect(canonicalPos("sentence")).toBe("sentence");
    expect(CANONICAL_POS).toContain("sentence");
    expect(isKnownPos("sentence")).toBe(true);
  });

  it("пустое значение → пустая строка", () => {
    expect(canonicalPos("")).toBe("");
    expect(canonicalPos("   ")).toBe("");
    expect(canonicalPos(null)).toBe("");
    expect(canonicalPos(undefined)).toBe("");
  });

  it("неизвестный тип сохраняется в нижнем регистре и помечается", () => {
    expect(canonicalPos("Expression")).toBe("expression");
    expect(isKnownPos("expression")).toBe(false);
    expect(isKnownPos("noun")).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * Сбор уровня
 * ------------------------------------------------------------------ */

describe("collectLevel", () => {
  const lesson1 = wordListUrl(1);
  const lesson2 = wordListUrl(2);

  function pagesForTwoLessons(): Record<string, string> {
    return {
      [A1_INDEX_URL]: indexPage([
        subEntry({ id: 1, position: 0, title: "First", wordsCount: 2 }),
        subEntry({ id: 2, position: 1, title: "Second", wordsCount: 2 }),
      ]),
      [lesson1]: wordListPage(
        [cardFixture(), cardFixture({ title: "bye", partOfSpeech: { partOfSpeechType: "noun" } })],
        "First",
      ),
      [lesson2]: wordListPage(
        [
          cardFixture({
            title: "great",
            partOfSpeech: { partOfSpeechType: "expression" },
            translation: "very good",
            localizedProperties: { translation: "потрясающий" },
          }),
          cardFixture({
            title: "well",
            partOfSpeech: { partOfSpeechType: "adverb" },
            translation: "in a good way",
            localizedProperties: { translation: "хорошо" },
          }),
        ],
        "Second",
      ),
    };
  }

  it("собирает индекс и все уроки, считает counts и неизвестные POS", async () => {
    const { fetchHtml, requested } = transportFor(pagesForTwoLessons());

    // spacingMs: 0 — два параллельных старта word-list'ов без паузы стартуют
    // в порядке микрозадач (детерминированно); со spacing (200 мс по умолчанию)
    // их таймеры просыпаются одновременно и порядок запросов не гарантирован.
    const collected = await collectLevel({ level: "A1", fetchHtml, spacingMs: 0 });

    expect(collected.counts).toEqual({ lessons: 2, words: 4, indexLessons: 2 });
    expect(collected.lessons.map((lesson: { subId: number }) => lesson.subId)).toEqual([1, 2]);
    expect(collected.lessons[1].cards.map((card: { word: string }) => card.word)).toEqual([
      "great",
      "well",
    ]);
    // "expression" нет в CANONICAL_POS — попадает в отчёт; известные — нет.
    expect(collected.unknownPosTypes).toEqual(["expression"]);
    expect(requested).toEqual([A1_INDEX_URL, lesson1, lesson2]);
  });

  it("limit — бюджет карточек: лишние уроки даже не запрашиваются", async () => {
    const { fetchHtml, requested } = transportFor(pagesForTwoLessons());

    const collected = await collectLevel({ level: "A1", limit: 2, fetchHtml });

    expect(collected.counts).toEqual({ lessons: 1, words: 2, indexLessons: 2 });
    expect(collected.lessons).toHaveLength(1);
    expect(collected.lessons[0].cards).toHaveLength(2);
    // wordsCount урока 1 (2) покрывает limit — второй урок не ходим.
    expect(requested).toEqual([A1_INDEX_URL, lesson1]);
  });

  it("limit обрезает последний урок ровно до бюджета", async () => {
    const { fetchHtml } = transportFor(pagesForTwoLessons());

    const collected = await collectLevel({ level: "A1", limit: 3, fetchHtml });

    expect(collected.counts).toEqual({ lessons: 2, words: 3, indexLessons: 2 });
    expect(collected.lessons[0].cards).toHaveLength(2);
    expect(collected.lessons[1].cards).toHaveLength(1);
  });

  it("limit больше доступного — собирает всё, что есть", async () => {
    const { fetchHtml } = transportFor(pagesForTwoLessons());
    const collected = await collectLevel({ level: "A1", limit: 100, fetchHtml });
    expect(collected.counts).toEqual({ lessons: 2, words: 4, indexLessons: 2 });
  });

  it("битый урок → ошибка с названием и subId виновника", async () => {
    const pages = pagesForTwoLessons();
    delete pages[lesson2];
    const { fetchHtml } = transportFor(pages);
    await expect(collectLevel({ level: "A1", fetchHtml })).rejects.toThrow(
      /урок "Second" \(subId 2\)/,
    );
  });

  it("невалидный limit → ошибка", async () => {
    const { fetchHtml } = transportFor(pagesForTwoLessons());
    await expect(collectLevel({ level: "A1", limit: 0, fetchHtml })).rejects.toThrow(/limit/);
    await expect(collectLevel({ level: "A1", limit: 1.5, fetchHtml })).rejects.toThrow(/limit/);
  });
});

/* ------------------------------------------------------------------ *
 * Транспорт: кеш, офлайн, вежливость, backoff
 * ------------------------------------------------------------------ */

describe("createTransport: дисковый кеш", () => {
  const url = A1_INDEX_URL;
  const html = indexPage([subEntry()]);

  it("промах → сеть + запись файла; повторный запуск читает кеш без сети", async () => {
    const cacheDir = tempDir();
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      return html;
    };

    const first = await createTransport({ fetchHtml, cacheDir }).get(url);
    expect(calls).toBe(1);
    expect(first).toBe(html);
    expect(readFileSync(path.join(cacheDir, `${sha256(url)}.html`), "utf8")).toBe(html);

    // Новый транспорт (симуляция повторного прогона) — сеть уже не нужна.
    const second = await createTransport({ fetchHtml, cacheDir }).get(url);
    expect(second).toBe(html);
    expect(calls).toBe(1);
  });

  it("cache: false — всегда сеть, файл не создаётся", async () => {
    const cacheDir = tempDir();
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      return html;
    };
    const transport = createTransport({ fetchHtml, cacheDir, cache: false });
    await transport.get(url);
    await transport.get(url);
    expect(calls).toBe(2);
    expect(existsSync(path.join(cacheDir, `${sha256(url)}.html`))).toBe(false);
  });

  it("офлайн + промах кеша → ошибка с URL, сеть не вызвана", async () => {
    const cacheDir = tempDir();
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      return html;
    };
    const transport = createTransport({ fetchHtml, cacheDir, offline: true });
    await expect(transport.get(url)).rejects.toThrow(LangeekError);
    await expect(transport.get(url)).rejects.toThrow(url);
    await expect(transport.get(url)).rejects.toThrow(/офлайн/);
    expect(calls).toBe(0);
  });

  it("кешированный ответ проходит все парсеры (offline-honest)", async () => {
    const cacheDir = tempDir();
    await createTransport({ fetchHtml: async () => indexPage([subEntry()]), cacheDir }).get(url);
    const index = await fetchLevelIndex({
      level: "A1",
      fetchHtml: () => Promise.reject(new Error("сеть не должна вызываться")),
      cacheDir,
      offline: true,
    });
    expect(index.lessons).toHaveLength(1);
  });
});

describe("createTransport: только разрешённые пути (robots.txt)", () => {
  it("category и word-list проходят", () => {
    expect(() => assertAllowedUrl(A1_INDEX_URL)).not.toThrow();
    expect(() => assertAllowedUrl(wordListUrl(1))).not.toThrow();
  });

  it("/learn/* отклоняется с упоминанием robots.txt, сеть не трогается", async () => {
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      return "<html></html>";
    };
    const transport = createTransport({ fetchHtml });
    const learnUrl = "https://langeek.co/en/vocab/subcategory/1/learn/flashcards";
    await expect(transport.get(learnUrl)).rejects.toThrow(/robots\.txt/);
    expect(calls).toBe(0);
  });

  it("прочие пути отклоняются", () => {
    expect(() => assertAllowedUrl("https://langeek.co/en/profile")).toThrow(/форма пути/);
    expect(() => assertAllowedUrl("https://example.com/vocab/category/1/a1-level")).toThrow(
      /запрещённый хост/,
    );
    expect(() => assertAllowedUrl("не-url")).toThrow(/некорректный URL/);
  });
});

describe("createTransport: backoff на 429/403", () => {
  const url = A1_INDEX_URL;
  const html = indexPage([subEntry()]);

  function statusError(status: number): Error & { status: number } {
    const err = new Error(`HTTP ${status}`) as Error & { status: number };
    err.status = status;
    return err;
  }

  it("429 → экспоненциальный backoff, успех со второй попытки", async () => {
    const delays: number[] = [];
    const sleep = async (ms: number): Promise<void> => {
      delays.push(ms);
    };
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      if (calls <= 2) throw statusError(429);
      return html;
    };

    const transport = createTransport({ fetchHtml, sleep, spacingMs: 0, backoffMs: 500 });
    expect(await transport.get(url)).toBe(html);
    expect(calls).toBe(3);
    expect(delays).toEqual([500, 1000]); // 500 * 2^0, 500 * 2^1
  });

  it("403 после всех попыток → ошибка с URL, статусом и числом попыток", async () => {
    const delays: number[] = [];
    const sleep = async (ms: number): Promise<void> => {
      delays.push(ms);
    };
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      throw statusError(403);
    };

    const transport = createTransport({ fetchHtml, sleep, spacingMs: 0, backoffMs: 100 });
    const err = await transport.get(url).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LangeekError);
    const message = (err as Error).message;
    expect(message).toContain(url);
    expect(message).toContain("HTTP 403 (попытка 3 из 3)");
    expect(calls).toBe(3);
    expect(delays).toEqual([100, 200]);
  });

  it("не-retryable статус (500) → сразу ошибка, без повторов", async () => {
    const delays: number[] = [];
    const sleep = async (ms: number): Promise<void> => {
      delays.push(ms);
    };
    let calls = 0;
    const fetchHtml = async (): Promise<string> => {
      calls += 1;
      throw statusError(500);
    };

    const transport = createTransport({ fetchHtml, sleep, spacingMs: 0 });
    await expect(transport.get(url)).rejects.toThrow(/HTTP 500/);
    expect(calls).toBe(1);
    expect(delays).toEqual([]);
  });
});

describe("createTransport: лимит параллельных запросов и паузы", () => {
  it("не более 2 запросов одновременно", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const gates: Array<() => void> = [];
    const releaseAll = (): void => {
      while (gates.length > 0) gates.pop()!();
    };
    const fetchHtml = async (): Promise<string> => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => {
        gates.push(resolve);
        if (gates.length >= 2) releaseAll();
        // Страховка: одиночный запрос отпускается по таймеру (иначе — таймаут теста).
        else setTimeout(releaseAll, 50);
      });
      inFlight -= 1;
      return "<html></html>";
    };

    const transport = createTransport({ fetchHtml, cache: false, spacingMs: 0 });
    const urls = Array.from({ length: 6 }, (_, i) => wordListUrl(i + 1));
    await Promise.all(urls.map((u) => transport.get(u)));

    expect(maxInFlight).toBe(2);
  });

  it("пауза spacingMs между стартами запросов (виртуальные часы)", async () => {
    const delays: number[] = [];
    let virtualNow = 0;
    const sleep = async (ms: number): Promise<void> => {
      delays.push(ms);
      virtualNow += ms;
    };
    const transport = createTransport({
      fetchHtml: async () => "<html></html>",
      cache: false,
      spacingMs: 200,
      sleep,
      now: () => virtualNow,
    });

    await transport.get(wordListUrl(1));
    await transport.get(wordListUrl(2));
    await transport.get(wordListUrl(3));

    expect(delays).toEqual([200, 200]); // первый запрос ждать не должен
  });
});

/* ------------------------------------------------------------------ *
 * Сквозная проводка: seed-vocab.mjs на записанных ответах langeek
 * ------------------------------------------------------------------ */

describe.skipIf(!HAS_LANGEEK_FIXTURES)(
  "seed-vocab.mjs: сбор F2 (записанные ответы, без сети)",
  () => {
    /** Полностью мигрированная БД — guard F1 пройден, начинается сбор F2. */
    function createMigratedDb(dbPath: string): void {
      const db = new DatabaseSync(dbPath);
      applyAppMigrations(db);
      db.close();
    }

    it("--limit 10: сводка сбора, все поля AC-2 в примере, exit 0, БД не тронута", () => {
      const dbPath = path.join(tempDir(), "test.db");
      createMigratedDb(dbPath);
      const sha256Before = createHash("sha256").update(readFileSync(dbPath)).digest("hex");

      const run = runSeed(["--level", "A1", "--limit", "10", "--db", dbPath]);

      expect(run.status).toBe(0);
      expect(run.stderr).toBe("");
      expect(run.stdout).toContain("[seed-vocab] сбор langeek: уроков 1 из 2, слов: 10 (лимит 10)");

      const sampleLine = run.stdout.split("\n").find((line) => line.includes("карточка 1: "));
      expect(sampleLine).toBeDefined();
      const card = JSON.parse(
        sampleLine!.slice(sampleLine!.indexOf("карточка 1: ") + "карточка 1: ".length),
      );
      expect(Object.keys(card).sort()).toEqual([
        "definition",
        "examples",
        "pos",
        "translationRu",
        "word",
        "wordEntryId",
      ]);
      expect(card.word).toBe("hello");
      expect(card.pos).toBe("interjection");
      expect(card.translationRu).toBe("здравствуйте");
      expect(card.definition).toBe("a word we say when we meet someone or answer the phone");
      expect(card.examples[0]).toEqual({
        id: 840321,
        en: "Hello, I am the new student and my name is Sarah.",
        ru: "**Привет**, я новый студент, и меня зовут Сара.",
      });

      const sha256After = createHash("sha256").update(readFileSync(dbPath)).digest("hex");
      expect(sha256After).toBe(sha256Before);
    });
  },
);
