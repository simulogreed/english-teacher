import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * Практика кормит оценки в SM-2: каждая оценка уходит в applyVocabReview
 * (persist полного SRS-состояния), режим «due» гоняет весь присланный список
 * без сэмплирования, на финальном экране — дата следующего повторения.
 * IPC нет — invoke замокан (см. tests/AGENTS.md).
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { PracticeSession } from "@/components/vocabulary/PracticeSession";
import { LOCAL_USER_ID } from "@/lib/db/queries";
import type { VocabEntryWithProgress } from "@/types/vocabulary";

function word(id: string, mastery = 0): VocabEntryWithProgress {
  return {
    id,
    word: `word-${id}`,
    pos: "verb",
    translation: `перевод «${id}»`,
    phonetic: "",
    definition: "",
    examples: [],
    synonyms: [],
    cefrLevel: "B1",
    groupName: "Unit 1",
    createdAt: "2026-01-01T00:00:00.000Z",
    mastery,
    isFavorite: false,
    lastReviewedAt: null,
  };
}

/** Строка user_vocabulary_progress в порядке колонок схемы. */
function progressRow(mastery: number, ease: number | null, interval: number | null) {
  return [
    "local",
    "w-1",
    mastery,
    0,
    "2026-09-20T12:00:00.000Z",
    ease,
    interval,
    ease === null ? null : mastery,
    ease === null ? null : "2026-10-01T00:00:00.000Z",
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
      if (/from "user_vocabulary_progress"/i.test(sql)) return progressRows;
      return [];
    }
    return undefined;
  });
});

type RunCall = [cmd: string, args: { sql: string; params: unknown[] }];

const progressUpserts = () =>
  (invoke.mock.calls.filter(([cmd]) => cmd === "db_run") as RunCall[]).filter(([, a]) =>
    /^insert into "user_vocabulary_progress"/.test(a.sql),
  );

/**
 * Позиции параметров upsert'а applyVocabReview (insert-часть):
 * [0]=user_id [1]=word_id [2]=mastery [3]=is_favorite [4]=last_reviewed_at
 * [5]=ease_factor [6]=interval_days [7]=repetitions [8]=due_at
 */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function revealAndRate(label: RegExp) {
  fireEvent.click(screen.getByText(/word-w-\d+/i));
  fireEvent.click(screen.getByRole("button", { name: label }));
}

describe("PracticeSession: оценки уходят в SM-2", () => {
  it("good на новом слове persist-ит ease 2.5, интервал 1 день, серию 1", async () => {
    render(
      <PracticeSession
        words={[word("w-1")]}
        userId={LOCAL_USER_ID}
        onComplete={() => {}}
        onCancel={() => {}}
      />,
    );

    revealAndRate(/good/i);

    await waitFor(() => expect(progressUpserts()).toHaveLength(1));
    const { sql, params } = progressUpserts()[0][1];
    expect(sql).toContain(
      'on conflict ("user_vocabulary_progress"."user_id", "user_vocabulary_progress"."word_id") do update set',
    );
    expect(params[0]).toBe(LOCAL_USER_ID);
    expect(params[1]).toBe("w-1");
    expect(params[2]).toBe(1); // mastery
    expect(params[5]).toBe(2.5); // ease_factor
    expect(params[6]).toBe(1); // interval_days
    expect(params[7]).toBe(1); // repetitions
    // due_at (завтра) и last_reviewed_at (сейчас) — ISO-timestamp'ы
    expect(String(params[4])).toMatch(ISO_RE);
    expect(String(params[8])).toMatch(ISO_RE);
    expect(Date.parse(String(params[8]))).toBeGreaterThan(Date.parse(String(params[4])));
  });

  it("again на расписанном слове — провал: серия и mastery в 0, ease −0.2", async () => {
    progressRows = [progressRow(4, 2.5, 15)];

    render(
      <PracticeSession
        words={[word("w-1", 4)]}
        userId={LOCAL_USER_ID}
        onComplete={() => {}}
        onCancel={() => {}}
      />,
    );

    revealAndRate(/again/i);

    await waitFor(() => expect(progressUpserts()).toHaveLength(1));
    const { params } = progressUpserts()[0][1];
    expect(params[2]).toBe(0); // mastery
    expect(params[5]).toBe(2.3); // ease_factor
    expect(params[6]).toBe(1); // interval_days
    expect(params[7]).toBe(0); // repetitions
  });

  it("legacy-слово без SRS-полей: mastery переносится в серию, прогресс не обнуляется", async () => {
    progressRows = [progressRow(3, null, null)];

    render(
      <PracticeSession
        words={[word("w-1", 3)]}
        userId={LOCAL_USER_ID}
        onComplete={() => {}}
        onCancel={() => {}}
      />,
    );

    revealAndRate(/good/i);

    await waitFor(() => expect(progressUpserts()).toHaveLength(1));
    const { params } = progressUpserts()[0][1];
    expect(params[7]).toBe(4); // repetitions: 3 (перенос mastery) + 1
    expect(params[2]).toBe(4); // mastery
    expect(params[6]).toBe(1); // interval_days: прошлого интервала не было
  });

  it("ошибка БД не ломает сессию: слово зачтено, экран завершения показан", async () => {
    invoke.mockImplementation(async () => {
      throw new Error("ipc is gone");
    });

    const onComplete = vi.fn();
    render(
      <PracticeSession
        words={[word("w-1")]}
        userId={LOCAL_USER_ID}
        onComplete={onComplete}
        onCancel={() => {}}
      />,
    );

    revealAndRate(/good/i);

    await waitFor(() => expect(screen.getByText("Session Complete!")).toBeTruthy());
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});

describe("PracticeSession: режим «due»", () => {
  const many = Array.from({ length: 12 }, (_, i) => word(`w-${i}`));

  it("гоняет весь присланный список без сэмплирования по 10 слов", async () => {
    render(
      <PracticeSession
        words={many}
        userId={LOCAL_USER_ID}
        mode="due"
        title="К повторению"
        onComplete={() => {}}
        onCancel={() => {}}
      />,
    );

    await waitFor(() => expect(screen.getByText(/1 of 12/)).toBeTruthy());

    // тот же список в обычном режиме сэмплируется до 10 слов
    const standard = render(
      <PracticeSession
        words={many}
        userId={LOCAL_USER_ID}
        onComplete={() => {}}
        onCancel={() => {}}
      />,
    );
    await waitFor(() => expect(standard.getByText(/1 of 10/)).toBeTruthy());
  });

  it("финальный экран показывает дату следующего повторения", async () => {
    render(
      <PracticeSession
        words={[word("w-1")]}
        userId={LOCAL_USER_ID}
        mode="due"
        title="К повторению"
        onComplete={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByText(/Practice — К повторению/)).toBeTruthy();
    revealAndRate(/good/i);

    await waitFor(() => expect(screen.getByText("Session Complete!")).toBeTruthy());
    expect(screen.getByText(/Следующее повторение: \d+ [а-яё]+/i)).toBeTruthy();
  });
});
