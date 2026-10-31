import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F7, AC-12 (вторая половина): прогресс повторения достаётся только записи
 * каталога по паре (word, cefrLevel). Слова вне vocabulary_entries записи не
 * получают — ни строки user_vocabulary_progress, ни запроса на запись.
 * IPC нет — invoke замокан и разруливается по SQL (см. tests/AGENTS.md).
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { touchRecalledWord } from "@/lib/db/queries";

const NOW = new Date("2026-10-03T12:00:00.000Z");
const WORD_ID = "word-1";

/** Каталог: (word, cefrLevel) → существует ли запись. */
let catalog = new Map<string, string>([["commit::B1", WORD_ID]]);

beforeEach(() => {
  catalog = new Map([["commit::B1", WORD_ID]]);
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: { sql?: string; params?: unknown[] }) => {
    const sql = args?.sql ?? "";
    if (cmd === "db_run") return { rowsAffected: 1, lastInsertId: 0 };
    if (cmd === "db_all") {
      if (/from "vocabulary_entries"/i.test(sql)) {
        const word = args?.params?.[0] as string;
        const level = args?.params?.[1] as string;
        const id = catalog.get(`${word}::${level}`);
        // db_all отдаёт строки позиционными массивами (driver.ts → proxy).
        return id ? [[id]] : [];
      }
      if (/from "user_vocabulary_progress"/i.test(sql)) return [];
      return [];
    }
    return undefined;
  });
});

type RunCall = [cmd: string, args: { sql: string; params: unknown[] }];

const runCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === "db_run") as RunCall[];

const progressUpserts = () =>
  runCalls().filter(([, a]) => /^insert into "user_vocabulary_progress"/.test(a.sql));

describe("touchRecalledWord", () => {
  it("слово из каталога: user_vocabulary_progress пересчитывается по SM-2", async () => {
    await expect(touchRecalledWord("commit", "B1", "good", NOW)).resolves.toBe(true);

    const upserts = progressUpserts();
    expect(upserts).toHaveLength(1);
    expect(upserts[0][1].params).toContain(WORD_ID);
    // Повторение состоялось: серия выросла, карточка перенесена на 1 день.
    expect(upserts[0][1].params).toContain(1);
    expect(upserts[0][1].params).toContain(NOW.toISOString());
  });

  it("слово было исправлено: качество again обнуляет серию повторений", async () => {
    catalog = new Map([["commit::B1", WORD_ID]]);
    await expect(touchRecalledWord("commit", "B1", "again", NOW)).resolves.toBe(true);

    const upserts = progressUpserts();
    expect(upserts).toHaveLength(1);
    // repetitions → 0, mastery → 0, ease 2.5 − 0.2 = 2.3.
    expect(upserts[0][1].params).toContain(2.3);
  });

  it("слова нет в каталоге: записи прогресса не происходит", async () => {
    await expect(touchRecalledWord("commitment", "B1", "good", NOW)).resolves.toBe(false);
    expect(progressUpserts()).toHaveLength(0);
    expect(runCalls()).toHaveLength(0);
  });

  it("то же слово другого уровня — не та запись каталога: пропуск", async () => {
    // Уровень приходит из строки due-слова; подмена уровня = подмена записи.
    await expect(touchRecalledWord("commit", "C1", "good", NOW)).resolves.toBe(false);
    expect(progressUpserts()).toHaveLength(0);
  });
});
