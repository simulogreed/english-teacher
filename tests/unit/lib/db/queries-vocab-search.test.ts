import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Глобальный поиск слова по всем уровням (searchVocabWords): подстрока по
 * word/translation, join с прогрессом, короткий запрос в БД не идёт.
 * jsdom не имеет IPC — invoke замокан и разруливается по SQL.
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { LOCAL_USER_ID, searchVocabWords } from "@/lib/db/queries";

/**
 * Строка поиска в порядке колонок select: vocabulary_entries (11 колонок
 * схемы) + mastery, isFavorite, lastReviewedAt из left join.
 */
function searchRow(word: string, level: string, mastery: number | null = 0) {
  return [
    `entry-${word}`, // id
    word, // word
    "noun", // pos
    `перевод «${word}»`, // translation
    "/wɜːd/", // phonetic
    "a word", // definition
    "[]", // examples (json)
    "[]", // synonyms (json)
    level, // cefr_level
    "People & Family", // group_name
    "2026-01-01T00:00:00.000Z", // created_at
    mastery, // mastery
    false, // isFavorite
    null, // lastReviewedAt
  ];
}

let rows: unknown[][] = [];

beforeEach(() => {
  rows = [];
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, _args?: unknown) => {
    if (cmd === "db_all") return rows;
    return undefined;
  });
});

describe("searchVocabWords", () => {
  it("ищет подстроку по word и translation через like, без фильтра уровня", async () => {
    rows = [searchRow("flower", "A1"), searchRow("sunflower", "B2", 3)];

    const found = await searchVocabWords(LOCAL_USER_ID, "flower");

    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ word: "flower", cefrLevel: "A1", mastery: 0 });
    expect(found[1]).toMatchObject({ word: "sunflower", cefrLevel: "B2", mastery: 3 });

    const [cmd, args] = invoke.mock.calls[0] as [string, { sql: string; params: unknown[] }];
    expect(cmd).toBe("db_all");
    expect(args.sql).toContain("left join");
    // фильтр — только like по word/translation (or), без eq по уровню
    expect(args.sql.match(/like/gi)?.length).toBeGreaterThanOrEqual(2);
    expect(args.params).toContain("%flower%");
    expect(args.params).toContain(LOCAL_USER_ID);
  });

  it("без строки прогресса mastery 0 (слово ещё не в тренировке)", async () => {
    rows = [searchRow("run", "A1", null)];

    const [entry] = await searchVocabWords(LOCAL_USER_ID, "run");

    expect(entry.mastery).toBe(0);
    expect(entry.isFavorite).toBe(false);
    expect(entry.lastReviewedAt).toBeNull();
  });

  it("запрос короче 2 символов и пустой — в БД не идёт", async () => {
    expect(await searchVocabWords(LOCAL_USER_ID, "")).toEqual([]);
    expect(await searchVocabWords(LOCAL_USER_ID, "a")).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("тримит запрос и режет выдачу по limit", async () => {
    await searchVocabWords(LOCAL_USER_ID, "  word  ", 5);

    const [, args] = invoke.mock.calls[0] as [string, { sql: string; params: unknown[] }];
    expect(args.params).toContain("%word%");
    expect(args.sql).toMatch(/limit/i);
    expect(args.params).toContain(5);
  });

  it("ранжирует выдачу: точное слово/перевод, затем префикс, затем подстрока", async () => {
    rows = [
      searchRow("momentous", "C2"), // подстрока — ранг 3
      searchRow("mom", "A1"), // точное слово — ранг 0
      searchRow("momentum", "C2"), // префикс — ранг 2
    ];

    const found = await searchVocabWords(LOCAL_USER_ID, "mom");

    // Сортировку делает SQLite; здесь проверяем контракт SQL
    const [, args] = invoke.mock.calls[0] as [string, { sql: string; params: unknown[] }];
    expect(args.sql).toMatch(/case\b/i);
    expect(args.sql).toMatch(/order by/i);
    // точное слово, точный перевод, префикс «mom%», подстрока — 4 ветки рангов
    expect(args.params).toContain("mom");
    expect(args.params).toContain("mom%");
    expect(args.sql).toMatch(/lower\(/i);
    expect(found.map((w) => w.word)).toEqual(["momentous", "mom", "momentum"]);
  });
});
