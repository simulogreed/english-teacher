import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * SM-2 расписание (issue «к повторению сегодня»): applyVocabReview
 * пересчитывает и persist-ит полный SRS-набор полей, due-запросы выбирают
 * карточки с наступившим due_at. IPC нет — invoke замокан и разруливается
 * по SQL (см. tests/AGENTS.md): db_run → { rowsAffected, lastInsertId },
 * db_all → строки-массивы в порядке колонок схемы.
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  LOCAL_USER_ID,
  applyVocabReview,
  getDueVocabCount,
  getDueVocabWords,
  getVocabOverview,
} from "@/lib/db/queries";

const NOW = new Date("2026-10-03T12:00:00.000Z");
const WORD_ID = "word-1";

/** Строка user_vocabulary_progress в порядке колонок схемы. */
function scheduledRow() {
  return [
    "local", // user_id
    WORD_ID, // word_id
    2, // mastery
    0, // is_favorite
    "2026-09-20T12:00:00.000Z", // last_reviewed_at
    2.5, // ease_factor
    6, // interval_days
    2, // repetitions
    "2026-10-01T12:00:00.000Z", // due_at (просрочена)
  ];
}

function legacyRow(mastery: number) {
  return ["local", WORD_ID, mastery, 0, "2026-09-20T12:00:00.000Z", null, null, null, null];
}

/** Строка join-запроса due-слов: 11 колонок entries + 3 колонки прогресса. */
function dueJoinRow(id: string, word: string, mastery: number) {
  return [
    id,
    word,
    "verb",
    `перевод «${word}»`,
    "/wɜːd/",
    "определение",
    "[]",
    "[]",
    "B1",
    "Unit 1",
    "2026-01-01T00:00:00.000Z",
    mastery,
    0,
    "2026-09-20T12:00:00.000Z",
  ];
}

let progressRows: unknown[][] = [];

beforeEach(() => {
  progressRows = [];
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: { sql?: string; params?: unknown[] }) => {
    const sql = args?.sql ?? "";
    if (cmd === "db_run") return { rowsAffected: 1, lastInsertId: 0 };
    if (cmd === "db_all") {
      if (/count\(\*\)/i.test(sql)) return [[7]];
      if (/from "user_vocabulary_progress"/i.test(sql)) return progressRows;
      if (/from "vocabulary_entries"/i.test(sql)) return [dueJoinRow(WORD_ID, "commit", 2)];
      return [];
    }
    return undefined;
  });
});

type RunCall = [cmd: string, args: { sql: string; params: unknown[] }];

const runCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === "db_run") as RunCall[];

const progressUpserts = () =>
  runCalls().filter(([, a]) => /^insert into "user_vocabulary_progress"/.test(a.sql));

describe("applyVocabReview", () => {
  it("persist-ит полный SRS-набор полей и возвращает новое состояние", async () => {
    progressRows = [scheduledRow()];

    const next = await applyVocabReview("local", WORD_ID, "good", NOW);

    // лесенка: серия 3 → round(6 × 2.5) = 15 дней
    expect(next).toEqual({
      easeFactor: 2.5,
      intervalDays: 15,
      repetitions: 3,
      dueAt: "2026-10-18T12:00:00.000Z",
      mastery: 3,
    });

    expect(progressUpserts()).toHaveLength(1);
    const { sql, params } = progressUpserts()[0][1];
    expect(sql).toContain(
      'on conflict ("user_vocabulary_progress"."user_id", "user_vocabulary_progress"."word_id") do update set',
    );
    expect(params).toContain(LOCAL_USER_ID);
    expect(params).toContain(WORD_ID);
    expect(params).toContain(3); // mastery
    expect(params).toContain(2.5); // ease
    expect(params).toContain(15); // interval
    expect(params).toContain("2026-10-18T12:00:00.000Z"); // due_at
    expect(params).toContain(NOW.toISOString()); // last_reviewed_at
  });

  it("legacy-строка без SRS-полей: mastery переносится в repetitions", async () => {
    progressRows = [legacyRow(3)];

    const next = await applyVocabReview("local", WORD_ID, "good", NOW);

    // репетitions стартуют с 3 → серия 4, mastery 4; интервала не было → 1 день
    expect(next.repetitions).toBe(4);
    expect(next.mastery).toBe(4);
    expect(next.intervalDays).toBe(1);

    const { params } = progressUpserts()[0][1];
    expect(params).toContain(4);
    expect(params).toContain(1);
  });

  it("слова без строки прогресса стартуют как новые карточки", async () => {
    progressRows = [];

    const next = await applyVocabReview("local", WORD_ID, "again", NOW);

    expect(next.repetitions).toBe(0);
    expect(next.mastery).toBe(0);
    expect(next.easeFactor).toBe(2.3);
    expect(next.dueAt).toBe("2026-10-04T12:00:00.000Z");
    expect(progressUpserts()).toHaveLength(1);
  });
});

describe("getDueVocabCount", () => {
  it("считает только карточки с наступившим due_at", async () => {
    const count = await getDueVocabCount("local", NOW);

    expect(count).toBe(7);
    const call = invoke.mock.calls.find(
      ([cmd, args]) => cmd === "db_all" && /count\(\*\)/i.test((args as { sql: string }).sql),
    );
    const args = call?.[1] as { sql: string; params: unknown[] };
    expect(args.sql).toContain('"due_at" is not null');
    expect(args.sql).toContain('"due_at" <=');
    expect(args.params).toContain(NOW.toISOString());
    expect(args.params).toContain(LOCAL_USER_ID);
  });

  it("пустой ответ БД → 0", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_all") return [];
      return { rowsAffected: 0, lastInsertId: 0 };
    });

    expect(await getDueVocabCount("local", NOW)).toBe(0);
  });
});

describe("getDueVocabWords", () => {
  it("возвращает due-слова, отсортированные по due_at, с лимитом", async () => {
    invoke.mockImplementation(async (cmd: string, args?: { sql?: string; params?: unknown[] }) => {
      const sql = args?.sql ?? "";
      if (cmd === "db_run") return { rowsAffected: 1, lastInsertId: 0 };
      if (cmd === "db_all") {
        if (/inner join/i.test(sql)) {
          return [dueJoinRow("w1", "commit", 2), dueJoinRow("w2", "deadline", 5)];
        }
        return [];
      }
      return undefined;
    });

    const words = await getDueVocabWords("local", 15, NOW);

    expect(words).toHaveLength(2);
    expect(words[0]).toMatchObject({
      id: "w1",
      word: "commit",
      translation: "перевод «commit»",
      mastery: 2,
      isFavorite: false,
      lastReviewedAt: "2026-09-20T12:00:00.000Z",
    });
    expect(words[1]).toMatchObject({ id: "w2", word: "deadline", mastery: 5 });

    const call = invoke.mock.calls.find(
      ([cmd, args]) => cmd === "db_all" && /inner join/i.test((args as { sql: string }).sql),
    );
    const args = call?.[1] as { sql: string; params: unknown[] };
    expect(args.sql).toContain('"due_at" is not null');
    expect(args.sql).toContain('order by "user_vocabulary_progress"."due_at" asc');
    expect(args.sql).toContain("limit");
    expect(args.params).toContain(15);
    expect(args.params).toContain(NOW.toISOString());
  });
});

describe("getVocabOverview: dueToday по SRS", () => {
  function progressWithDue(mastery: number, dueAt: string | null) {
    return ["local", WORD_ID, mastery, 0, "2026-09-20T12:00:00.000Z", 2.5, 6, mastery, dueAt];
  }

  // Часы зафиксированы: getVocabOverview сравнивает due_at с текущим
  // временем (Date.now()), поэтому «будущая» карточка без заморозки часов
  // рано или поздно становится просроченной и тест ломается сам по себе.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("dueToday = просроченные due_at, включая освоенные; null и будущие не считаются", async () => {
    invoke.mockImplementation(async (cmd: string, args?: { sql?: string }) => {
      const sql = args?.sql ?? "";
      if (cmd === "db_all") {
        if (/from "user_vocabulary_progress"/i.test(sql)) {
          return [
            progressWithDue(2, "2026-10-01T00:00:00.000Z"), // просрочена
            progressWithDue(5, "2026-10-02T00:00:00.000Z"), // освоенная, но due
            progressWithDue(3, "2026-11-01T00:00:00.000Z"), // будущая
            progressWithDue(1, null), // нерасписанная (legacy/новая)
          ];
        }
        return [];
      }
      return { rowsAffected: 0, lastInsertId: 0 };
    });

    const overview = await getVocabOverview();

    expect(overview.userStats.dueToday).toBe(2);
    // старые счётчики не сломаны
    expect(overview.userStats.inProgress).toBe(3);
    expect(overview.userStats.mastered).toBe(1);
  });
});
