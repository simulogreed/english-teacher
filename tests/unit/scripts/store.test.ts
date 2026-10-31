// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
// Чистые .mjs-модули без side effects — импортируются напрямую (.ts-обёртки,
// потому что vitest не подбирает *.mjs как тесты). F4: запись групп/записей
// (AC-2 — сборка строки, AC-4 — идемпотентность). БД — только :memory: с реальным
// DDL всех миграций из drizzle/; настоящий файл приложения не открывается.
import { assertSchema, openDb, withTransaction } from "../../../scripts/lib/db.mjs";
import {
  buildEntries,
  buildGroups,
  entryId,
  stripHtml,
  stripMarkdownEmphasis,
  upsertEntries,
  upsertGroups,
} from "../../../scripts/lib/store.mjs";
import { applyAppMigrations } from "./seed-harness";

/* ─── Временные базы ────────────────────────────────────────── */

const OPEN_DATABASES: DatabaseSync[] = [];

afterEach(() => {
  for (const db of OPEN_DATABASES.splice(0)) db.close();
});

/** Тестовая БД: все миграции приложения + записи о них (для guard'а). */
function createMigratedDb(): DatabaseSync {
  const db = openDb(":memory:") as DatabaseSync;
  applyAppMigrations(db);
  OPEN_DATABASES.push(db);
  return db;
}

function rowCount(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
  return row.n;
}

function allIds(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`SELECT id FROM ${table} ORDER BY id`).all() as Array<{ id: string }>).map(
    (row) => row.id,
  );
}

/* ─── Фикстуры уроков и обогащения ──────────────────────────── */

interface Example {
  id: number | null;
  en: string;
  ru: string;
}

interface Card {
  word: string;
  wordEntryId: number | null;
  pos: string;
  definition: string;
  translationRu: string;
  examples: Example[];
}

interface Lesson {
  subId: number;
  position: number;
  title: string;
  originalTitle: string;
  cards: Card[];
}

function card(word: string, overrides: Partial<Card> = {}): Card {
  return {
    word,
    wordEntryId: null,
    pos: "interjection",
    definition: "",
    translationRu: "",
    // Примеры по умолчанию: buildEntries не пишет карточки без примеров (AC-8).
    examples: [{ id: null, en: `An example with ${word}.`, ru: `Пример с ${word}.` }],
    ...overrides,
  };
}

/** Урок 1: slug «hello-and-goodbye» (уникален). */
const LESSON_1: Lesson = {
  subId: 1,
  position: 1,
  title: "Hello and Goodbye",
  originalTitle: "Lesson 1",
  cards: [
    card("hello", {
      wordEntryId: 101,
      definition: "used as a greeting",
      translationRu: "привет",
      examples: [{ id: 1, en: "Hello, I am the new student.", ru: "**Привет**, я новый студент." }],
    }),
    card("goodbye", {
      wordEntryId: 102,
      definition: "said when leaving",
      translationRu: "до свидания",
      examples: [{ id: 2, en: "Goodbye, see you tomorrow!", ru: "**До свидания**!" }],
    }),
  ],
};

/** Тот же title, другой subId — коллизия slug'а в рамках уровня. */
const LESSON_1_COLLISION: Lesson = {
  subId: 7,
  position: 2,
  title: "Hello and Goodbye",
  originalTitle: "Lesson 7",
  cards: [
    card("thanks", { definition: "used to say thank you", translationRu: "спасибо" }),
    card("please", {
      pos: "verb",
      definition: "used in polite requests",
      translationRu: "пожалуйста",
    }),
  ],
};

/** Результаты обогащения — ровно то, что отдал бы enrichLevel/mergeCard-вход. */
const RESULTS = new Map<string, object>([
  ["hello", { word: "hello", phonetic: "/həˈloʊ/", synonyms: ["hi", "hey"] }],
  ["goodbye", { word: "goodbye", phonetic: "/ˈɡʊdbaɪ/", synonyms: ["bye", "farewell"] }],
  ["thanks", { word: "thanks", phonetic: "/θæŋks/", synonyms: ["cheers"] }],
  ["please", { word: "please", phonetic: "/pliːz/", synonyms: ["kindly"] }],
]);

/* ─── Guard: тестовая база — настоящая схема приложения ─────── */

describe("тестовая БД", () => {
  it("проходит assertSchema приложения (реальный DDL миграции 0)", () => {
    const db = createMigratedDb();
    expect(() => assertSchema(db)).not.toThrow();
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  });
});

/* ─── AC-4: идемпотентность ─────────────────────────────────── */

describe("два прогона (AC-4)", () => {
  it("без дублей групп и записей, счётчики второго прогона стабильны", () => {
    const db = createMigratedDb();
    const lessons = [LESSON_1, LESSON_1_COLLISION];
    const groups = buildGroups({ level: "A1", lessons });
    const built = buildEntries({ level: "A1", lessons, results: RESULTS });

    // коллизия slug'а двух уроков → две разные группы
    expect(groups.map((group) => group.id)).toEqual([
      "a1-hello-and-goodbye",
      "a1-hello-and-goodbye-7",
    ]);
    expect(built.entries).toHaveLength(4);
    expect(built.skipped).toBe(0);

    const first = withTransaction(db, () => ({
      groups: upsertGroups(db, groups),
      entries: upsertEntries(db, built.entries),
    }));
    expect(first).toEqual({
      groups: { inserted: 2, updated: 0, unchanged: 0 },
      entries: { inserted: 4, updated: 0, unchanged: 0, skipped: 0 },
    });

    const second = withTransaction(db, () => ({
      groups: upsertGroups(db, groups),
      entries: upsertEntries(db, built.entries),
    }));
    expect(second).toEqual({
      groups: { inserted: 0, updated: 0, unchanged: 2 },
      entries: { inserted: 0, updated: 0, unchanged: 4, skipped: 0 },
    });

    expect(rowCount(db, "vocabulary_groups")).toBe(2);
    expect(rowCount(db, "vocabulary_entries")).toBe(4);
    expect(
      db
        .prepare(
          "SELECT word FROM vocabulary_entries GROUP BY word, cefr_level HAVING COUNT(*) > 1",
        )
        .all(),
    ).toEqual([]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("непустое поле не перезаписывается, пустое заполняется; id/created_at не меняются", () => {
    const db = createMigratedDb();
    const entry = {
      word: "hello",
      pos: "interjection",
      translation: "привет",
      phonetic: "/həˈloʊ/",
      definition: "",
      examples: [],
      synonyms: [],
      cefrLevel: "A1",
      groupName: "Hello and Goodbye",
    };

    const first = upsertEntries(db, [entry], { now: "2026-01-01T00:00:00.000Z" });
    expect(first).toEqual({ inserted: 1, updated: 0, unchanged: 0, skipped: 0 });

    // второй прогон отдаёт ДРУГИЕ значения — непустое должно устоять
    const second = upsertEntries(
      db,
      [
        {
          ...entry,
          pos: "verb",
          translation: "здравствуйте",
          phonetic: "/хело/",
          definition: "used as a greeting",
          examples: [{ en: "Hello there!", ru: "**Привет**, ты тут!" }],
          synonyms: ["hi"],
          groupName: "Другой урок",
        },
      ],
      { now: "2026-01-02T00:00:00.000Z" },
    );
    expect(second).toEqual({ inserted: 0, updated: 1, unchanged: 0, skipped: 0 });

    const row = db.prepare("SELECT * FROM vocabulary_entries").get() as Record<string, unknown>;
    expect(row.id).toBe("a1-hello");
    expect(row.created_at).toBe("2026-01-01T00:00:00.000Z");
    expect(row.pos).toBe("interjection"); // непустое — не тронуто
    expect(row.translation).toBe("привет");
    expect(row.phonetic).toBe("/həˈloʊ/");
    expect(row.group_name).toBe("Hello and Goodbye");
    expect(row.definition).toBe("used as a greeting"); // пустое — заполнено
    expect(row.examples).toBe(JSON.stringify([{ en: "Hello there!", ru: "Привет, ты тут!" }]));
    expect(row.synonyms).toBe('["hi"]');

    // третий прогон: всё непустое → без изменений, строка не пересоздаётся
    const third = upsertEntries(db, [entry], { now: "2026-01-03T00:00:00.000Z" });
    expect(third).toEqual({ inserted: 0, updated: 0, unchanged: 1, skipped: 0 });
    const after = db.prepare("SELECT * FROM vocabulary_entries").get() as Record<string, unknown>;
    expect(after).toEqual(row);
  });

  it("строка user_vocabulary_progress и её FK переживают оба прогона", () => {
    const db = createMigratedDb();
    const lessons = [LESSON_1, LESSON_1_COLLISION];
    const run = () =>
      withTransaction(db, () => {
        upsertGroups(db, buildGroups({ level: "A1", lessons }));
        return upsertEntries(db, buildEntries({ level: "A1", lessons, results: RESULTS }).entries);
      });

    run();
    db.prepare("INSERT INTO profiles (id) VALUES (?)").run("local");
    db.prepare(
      "INSERT INTO user_vocabulary_progress (user_id, word_id, mastery, is_favorite) VALUES (?, ?, ?, ?)",
    ).run("local", entryId("A1", "hello"), 3, 1);
    const before = db
      .prepare("SELECT id, created_at FROM vocabulary_entries WHERE word = 'hello'")
      .get();

    run();

    expect(
      db
        .prepare("SELECT user_id, word_id, mastery, is_favorite FROM user_vocabulary_progress")
        .all(),
    ).toEqual([{ user_id: "local", word_id: "a1-hello", mastery: 3, is_favorite: 1 }]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(
      db.prepare("SELECT id, created_at FROM vocabulary_entries WHERE word = 'hello'").get(),
    ).toEqual(before);
    expect(rowCount(db, "vocabulary_entries")).toBe(4);
  });

  it("дубликат слова в двух уроках: одна заявка, первый урок победил, id стабилен", () => {
    const db = createMigratedDb();
    const lessons: Lesson[] = [
      {
        subId: 1,
        position: 1,
        title: "Hello and Goodbye",
        originalTitle: "Lesson 1",
        cards: [card("hello", { definition: "greeting EN", translationRu: "привет" })],
      },
      {
        subId: 2,
        position: 2,
        title: "Greetings",
        originalTitle: "Lesson 2",
        cards: [card("hello", { definition: "другое определение", translationRu: "иной перевод" })],
      },
    ];
    // Дедуп по normKey в buildEntries: одна заявка на слово, первый урок победил.
    const built = buildEntries({ level: "A1", lessons, results: RESULTS });
    expect(built.entries).toHaveLength(1);
    expect(built.skipped).toBe(0);

    expect(upsertEntries(db, built.entries)).toEqual({
      inserted: 1,
      updated: 0,
      unchanged: 0,
      skipped: 0,
    });
    expect(upsertEntries(db, built.entries)).toEqual({
      inserted: 0,
      updated: 0,
      unchanged: 1,
      skipped: 0,
    });

    expect(
      db
        .prepare("SELECT id, word, group_name, definition, translation FROM vocabulary_entries")
        .all(),
    ).toEqual([
      {
        id: "a1-hello",
        word: "hello",
        group_name: "Hello and Goodbye",
        definition: "greeting EN",
        translation: "привет",
      },
    ]);
  });

  it("регистровый дубль («Mandarin»/«mandarin»): одна строка, первая встреча победила", () => {
    const lessons: Lesson[] = [
      {
        subId: 1,
        position: 1,
        title: "Fruits",
        originalTitle: "Lesson 1",
        cards: [card("Mandarin", { definition: "a fruit", translationRu: "мандарин" })],
      },
      {
        subId: 2,
        position: 2,
        title: "Languages",
        originalTitle: "Lesson 2",
        cards: [card("mandarin", { definition: "a language", translationRu: "китайский" })],
      },
    ];
    const results = new Map([
      ["mandarin", { word: "mandarin", phonetic: "/mænˈdærɪn/", synonyms: ["tangerine"] }],
    ]);
    const built = buildEntries({ level: "B1", lessons, results });
    expect(built.entries).toHaveLength(1);
    expect(built.entries[0].word).toBe("Mandarin");
    expect(built.entries[0].groupName).toBe("Fruits");
  });

  it("карточка без ru-перевода пропускается (AC-8: неполная карточка не пишется)", () => {
    const lessons: Lesson[] = [
      {
        subId: 1,
        position: 1,
        title: "Idioms",
        originalTitle: "Lesson 1",
        cards: [card("up to snuff", { definition: "meeting a standard", translationRu: "" })],
      },
    ];
    const results = new Map([
      ["up to snuff", { word: "up to snuff", phonetic: "/ʌp tə snʌf/", synonyms: ["adequate"] }],
    ]);
    const built = buildEntries({ level: "C2", lessons, results });
    expect(built.entries).toHaveLength(0);
    expect(built.skipped).toBe(1);
  });

  it("карточка без примеров пропускается (AC-8: неполная карточка не пишется)", () => {
    const lessons: Lesson[] = [
      {
        subId: 1,
        position: 1,
        title: "Accommodation",
        originalTitle: "Lesson 1",
        cards: [
          card("accommodations", {
            definition: "a place to stay",
            translationRu: "жилье",
            examples: [],
          }),
        ],
      },
    ];
    const results = new Map([
      [
        "accommodations",
        { word: "accommodations", phonetic: "/əˈkɒmədeɪʃənz/", synonyms: ["housing"] },
      ],
    ]);
    const built = buildEntries({ level: "B1", lessons, results });
    expect(built.entries).toHaveLength(0);
    expect(built.skipped).toBe(1);
  });

  it("slug двух разных слов: id добивается суффиксом, обе строки живут", () => {
    const db = createMigratedDb();
    const entries = [
      {
        word: "ice cream",
        pos: "noun",
        translation: "мороженое",
        phonetic: "/ˈaɪs kriːm/",
        definition: "cold sweet food",
        examples: [],
        synonyms: ["gelato"],
        cefrLevel: "A1",
        groupName: "Food",
      },
      {
        word: "ice-cream",
        pos: "noun",
        translation: "пломбир",
        phonetic: "/ˈaɪs kriːm/",
        definition: "frozen dessert",
        examples: [],
        synonyms: ["sorbet"],
        cefrLevel: "A1",
        groupName: "Food",
      },
    ];

    expect(upsertEntries(db, entries).inserted).toBe(2);
    const ids = allIds(db, "vocabulary_entries");
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe("a1-ice-cream");
    expect(ids[1].startsWith("a1-ice-cream-")).toBe(true);

    expect(upsertEntries(db, entries)).toEqual({
      inserted: 0,
      updated: 0,
      unchanged: 2,
      skipped: 0,
    });
    expect(allIds(db, "vocabulary_entries")).toEqual(ids);
  });
});

/* ─── Группы ────────────────────────────────────────────────── */

describe("upsertGroups", () => {
  it("NULL-описание заполняется, метаданные источника обновляются, id не меняется", () => {
    const db = createMigratedDb();
    db.prepare(
      "INSERT INTO vocabulary_groups (id, name, cefr_level, description, sort_order) VALUES (?, ?, ?, ?, ?)",
    ).run("a1-hello-and-goodbye", "Hello and Goodbye", "A1", null, 0);

    const groups = buildGroups({ level: "A1", lessons: [LESSON_1] });
    expect(upsertGroups(db, groups)).toEqual({ inserted: 0, updated: 1, unchanged: 0 });
    expect(db.prepare("SELECT * FROM vocabulary_groups").get()).toEqual({
      id: "a1-hello-and-goodbye",
      name: "Hello and Goodbye",
      cefr_level: "A1",
      description: "Lesson 1",
      sort_order: 1,
    });

    expect(upsertGroups(db, groups)).toEqual({ inserted: 0, updated: 0, unchanged: 1 });
    expect(rowCount(db, "vocabulary_groups")).toBe(1);
  });
});

/* ─── Санитизация ───────────────────────────────────────────── */

describe("санитизация перед записью", () => {
  it("stripHtml вырезает теги, stripMarkdownEmphasis снимает **…** и *слово*", () => {
    expect(stripHtml("Hello <b>world</b>!")).toBe("Hello world!");
    expect(stripHtml("one<br>two")).toBe("one two");
    expect(stripHtml("  plain text ")).toBe("plain text");
    expect(stripHtml("5 < 10 and 10 > 5")).toBe("5 < 10 and 10 > 5");
    expect(stripMarkdownEmphasis("**будильник** на столе")).toBe("будильник на столе");
    expect(stripMarkdownEmphasis("*будильник*")).toBe("будильник");
    expect(stripMarkdownEmphasis("5 * 3")).toBe("5 * 3");
    expect(stripMarkdownEmphasis("обычный текст")).toBe("обычный текст");
  });

  it("примеры чистятся, JSON-колонки — точный JSON-текст, pos каноничен", () => {
    const db = createMigratedDb();
    upsertEntries(db, [
      {
        word: "  hello  ",
        pos: "adv.",
        translation: "  привет  ",
        phonetic: "/həˈloʊ/",
        definition: "used as a greeting",
        examples: [{ en: "I <b>am</b> the new student.", ru: "**Привет**, я студент." }],
        synonyms: ["hi", "**greetings**"],
        cefrLevel: "A1",
        groupName: "Hello and Goodbye",
      },
    ]);

    const row = db.prepare("SELECT * FROM vocabulary_entries").get() as Record<string, unknown>;
    expect(row.word).toBe("hello");
    expect(row.pos).toBe("adverb"); // обход бага normalizePOS (queries.ts:557-572)
    expect(row.translation).toBe("привет");
    expect(row.examples).toBe(
      JSON.stringify([{ en: "I am the new student.", ru: "Привет, я студент." }]),
    );
    expect(JSON.parse(String(row.examples))).toEqual([
      { en: "I am the new student.", ru: "Привет, я студент." },
    ]);
    expect(JSON.parse(String(row.synonyms))).toEqual(["hi", "greetings"]);
    expect(row.group_name).toBe("Hello and Goodbye");
  });
});

/* ─── AC-2: сборка строки LevelDetail ───────────────────────── */

describe("строка БД целиком (AC-2)", () => {
  it("word, канонический pos, ru-translation, phonetic, definition, examples[{en,ru}], synonyms[], cefrLevel, groupName", () => {
    const db = createMigratedDb();
    const lessons = [LESSON_1];
    const built = buildEntries({ level: "A1", lessons, results: RESULTS });
    expect(built.skipped).toBe(0);

    const summary = withTransaction(db, () => ({
      groups: upsertGroups(db, buildGroups({ level: "A1", lessons })),
      entries: upsertEntries(db, built.entries),
    }));
    expect(summary).toEqual({
      groups: { inserted: 1, updated: 0, unchanged: 0 },
      entries: { inserted: 2, updated: 0, unchanged: 0, skipped: 0 },
    });

    const row = db.prepare("SELECT * FROM vocabulary_entries WHERE word = 'hello'").get() as Record<
      string,
      unknown
    >;
    expect({ ...row }).toEqual({
      id: "a1-hello",
      word: "hello",
      pos: "interjection",
      translation: "привет",
      phonetic: "/həˈloʊ/",
      definition: "used as a greeting",
      examples: JSON.stringify([
        { en: "Hello, I am the new student.", ru: "Привет, я новый студент." },
      ]),
      synonyms: JSON.stringify(["hi", "hey"]),
      cefr_level: "A1",
      group_name: "Hello and Goodbye",
      created_at: expect.any(String),
    });
    expect(String(row.created_at)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    expect(db.prepare("SELECT * FROM vocabulary_groups").get()).toEqual({
      id: "a1-hello-and-goodbye",
      name: "Hello and Goodbye",
      cefr_level: "A1",
      description: "Lesson 1",
      sort_order: 1,
    });
  });

  it("слово без результата обогащения не попадает в записи (AC-8)", () => {
    const built = buildEntries({ level: "A1", lessons: [LESSON_1], results: new Map() });
    expect(built.entries).toHaveLength(0);
    expect(built.skipped).toBe(2);

    const db = createMigratedDb();
    expect(upsertEntries(db, built.entries)).toEqual({
      inserted: 0,
      updated: 0,
      unchanged: 0,
      skipped: 0,
    });
    expect(rowCount(db, "vocabulary_entries")).toBe(0);
  });
});
