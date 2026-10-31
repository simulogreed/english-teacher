import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * Ручное сохранение слов из карточки урока (issue №13): кнопка
 * «＋ Сохранить в словарь» на каждом слове, «＋ Сохранить все» на карточке,
 * сохранённые слова сразу показывают «Сохранено». IPC нет — invoke мокается.
 *
 * Уровень сохранения берётся из реального состояния профиля
 * (StudentProfileContext), а не из мёртвой колонки profiles.cefr_level,
 * поэтому мок БД НЕ имитирует профиль — он возвращает пусто, как и в проде.
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { VocabularyCard } from "@/components/lesson/VocabularyCard";
import { StudentProfileProvider } from "@/contexts/StudentProfileContext";
import type { StudentProfile } from "@/types/student-profile";

/** Слова, которые join-запрос «уже в словаре» вернёт как сохранённые. */
let savedJoinWords: unknown[][] = [];

function vocabWord(word: string) {
  return {
    word,
    partOfSpeech: "verb",
    translation: `перевод «${word}»`,
    example: `I ${word} it every day.`,
  };
}

function makeProfile(currentLevel: string): StudentProfile {
  return {
    name: "Real Student",
    initials: "RS",
    sinceDate: "March 2026",
    lessonsPerWeek: 3,
    streakDays: 3,
    streakRecord: 3,
    cefr: {
      current: currentLevel,
      target: "C1",
      progress: 0,
      completedTopics: 0,
      totalTopics: 7,
    },
    stats: {
      totalHours: 5,
      vocabularySize: 0,
      accuracy: 0,
      levelGrowth: "",
      growthPeriod: "",
    },
    weeklyActivity: [],
    weeklyDone: 0,
    weeklyTotal: 7,
    goals: [],
    recommendations: [],
    grammarPath: [],
    onboardingCompleted: true,
  };
}

/** Ответы мока IPC: db_run → runResult, db_all → строки,
 * db_run_batch → одна транзакция на весь пакет (null). */
interface BatchStatement {
  sql: string;
  params: unknown[];
}
type BatchCall = [cmd: string, args: { statements: BatchStatement[] }];

beforeEach(() => {
  localStorage.clear();
  savedJoinWords = [];
  invoke.mockReset();
  invoke.mockImplementation(
    async (
      cmd: string,
      args?: { sql?: string; params?: unknown[]; statements?: BatchStatement[] },
    ) => {
      const sql = args?.sql ?? "";
      if (cmd === "db_run") return { rowsAffected: 1, lastInsertId: 0 };
      if (cmd === "db_run_batch") return null;
      if (cmd === "db_all") {
        if (/inner join/i.test(sql)) return savedJoinWords;
        if (/from "vocabulary_entries"/i.test(sql)) {
          const word = String(args?.params?.[0]);
          return [
            [
              `entry-${word}`,
              word,
              "verb",
              "t",
              "",
              "",
              "[]",
              "[]",
              "B1",
              "Из чата",
              "2026-01-01T00:00:00.000Z",
            ],
          ];
        }
        return [];
      }
      return undefined;
    },
  );
});

/** Все выражения из пакетов db_run_batch (весь пакет — одна транзакция). */
const batchStatements = () =>
  (invoke.mock.calls.filter(([cmd]) => cmd === "db_run_batch") as BatchCall[]).flatMap(
    ([, a]) => a.statements ?? [],
  );

const entryUpserts = () =>
  batchStatements().filter((s) => /^insert into "vocabulary_entries"/.test(s.sql));

const progressInserts = () =>
  batchStatements().filter((s) => /^insert into "user_vocabulary_progress"/.test(s.sql));

describe("VocabularyCard: сохранение в словарь", () => {
  it("кнопка слова делает upsert + прогресс mastery 0 и показывает «Сохранено»", async () => {
    render(<VocabularyCard cefrLevel="B1" words={[vocabWord("commit"), vocabWord("deadline")]} />);

    const saveButtons = await screen.findAllByRole("button", { name: /сохранить слово «/i });
    expect(saveButtons).toHaveLength(2);
    expect(screen.getByRole("button", { name: /сохранить все/i })).toBeTruthy();

    fireEvent.click(saveButtons[0]);

    await waitFor(() => expect(screen.getByText("Сохранено")).toBeTruthy());
    // второе слово всё ещё несохранённое
    expect(screen.getByRole("button", { name: /сохранить слово «deadline»/i })).toBeTruthy();

    const upserts = entryUpserts();
    expect(upserts).toHaveLength(1);
    expect(upserts[0].sql).toContain(
      'on conflict ("vocabulary_entries"."word", "vocabulary_entries"."cefr_level") do update set',
    );
    const progress = progressInserts();
    expect(progress).toHaveLength(1);
    expect(progress[0].sql).toContain('on conflict ("user_id", "word_id") do nothing');
    expect(progress[0].params).toContain(0);
  });

  it("уже сохранённые слова сразу показывают «Сохранено» без кнопки", async () => {
    savedJoinWords = [["commit"]];

    render(<VocabularyCard cefrLevel="B1" words={[vocabWord("commit"), vocabWord("review")]} />);

    await waitFor(() => expect(screen.getByText("Сохранено")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /сохранить слово «commit»/i })).toBeNull();
    expect(screen.getByRole("button", { name: /сохранить слово «review»/i })).toBeTruthy();
  });

  it("«Сохранить все» сохраняет только несохранённые слова", async () => {
    savedJoinWords = [["commit"]];

    render(
      <VocabularyCard
        cefrLevel="B1"
        words={[vocabWord("commit"), vocabWord("deadline"), vocabWord("review")]}
      />,
    );

    await waitFor(() => expect(screen.getByText("Сохранено")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /сохранить все/i }));

    await waitFor(() => expect(screen.getAllByText("Сохранено")).toHaveLength(3));
    expect(entryUpserts()).toHaveLength(2);
    // всё сохранено — кнопки больше нет
    expect(screen.queryByRole("button", { name: /сохранить все/i })).toBeNull();
  });

  it("уровень сохранения — реальный уровень профиля, а не колонка profiles.cefr_level", async () => {
    // В БД колонка cefr_level навсегда остаётся SQL-дефолтом 'A1' (мок БД её
    // вообще не возвращает) — уровень берётся из состояния профиля пользователя.
    localStorage.setItem("kaginari_student_profile", JSON.stringify(makeProfile("B2")));

    render(
      <StudentProfileProvider>
        <VocabularyCard words={[vocabWord("commit")]} />
      </StudentProfileProvider>,
    );

    const btn = await screen.findByRole("button", { name: /сохранить слово «commit»/i });
    fireEvent.click(btn);

    await waitFor(() => expect(screen.getByText("Сохранено")).toBeTruthy());
    const params = entryUpserts()[0].params;
    expect(params).toContain("B2");
    expect(params).not.toContain("A1");
  });
});

describe("VocabularyCard: сетка слов", () => {
  it("три карточки в строку и широкая карточка раздела", async () => {
    const { container } = render(
      <VocabularyCard
        cefrLevel="B1"
        words={[vocabWord("commit"), vocabWord("deadline"), vocabWord("issue")]}
      />,
    );

    const grid = container.querySelector(".grid");
    expect(grid).not.toBeNull();
    expect(grid?.className).toContain("grid-cols-3");

    // Широкая карточка: контейнер раздела не ограничен старыми 480px.
    const section = grid?.parentElement;
    expect(section?.className).toContain("max-w-[720px]");

    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /сохранить слово «/i })).toHaveLength(3),
    );
  });
});
