// @vitest-environment node
/**
 * F2 reader-persistence (AC-F2-1..AC-F2-7): реальная :memory: SQLite поверх
 * замоканного Tauri IPC. Миграции накатывает runMigrations(), запись книги
 * идёт одним db_run_batch (BEGIN … COMMIT / ROLLBACK) — как в db.rs.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { computeSqlHash, runMigrations } from "@/lib/db/migrate";
import {
  appendReaderChapterDb,
  appendReaderExercisesDb,
  createChatDb,
  createReaderDb,
  deleteChatDb,
  ensureLocalProfile,
  fetchReaderDb,
  fetchReaderLibraryDb,
  updateReaderProgressDb,
  updateReaderStatusDb,
} from "@/lib/db/queries";
import type { Chat } from "@/types/chat";
import type {
  CreateReaderInput,
  ReaderChapterInput,
  ReaderExerciseInput,
  ReaderPlan,
} from "@/types/reader";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function createFakeInvoke(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");

  invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "db_run") {
      const result = db.prepare(args.sql as string).run(...((args.params ?? []) as never[]));
      return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
    }
    if (cmd === "db_all") {
      const rows = db.prepare(args.sql as string).all(...((args.params ?? []) as never[]));
      return rows.map((row) => Object.values(row));
    }
    if (cmd === "db_exec_batch") {
      db.exec("BEGIN");
      try {
        for (const sql of args.statements as string[]) db.exec(sql);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return null;
    }
    if (cmd === "db_run_batch") {
      // Зеркало db.rs::run_transaction: все statements в одной транзакции.
      db.exec("BEGIN");
      try {
        for (const statement of args.statements as { sql: string; params: unknown[] }[]) {
          db.prepare(statement.sql).run(...(statement.params as never[]));
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return null;
    }
    throw new Error(`неизвестная команда: ${cmd}`);
  });

  return db;
}

function count(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number };
  return Number(row.n);
}

function hasTable(db: DatabaseSync, name: string): boolean {
  return (
    db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !==
    undefined
  );
}

let db: DatabaseSync;

beforeEach(() => {
  invoke.mockReset();
  db = createFakeInvoke();
});

const PLAN: ReaderPlan = {
  chapters: [
    { number: 1, title: "The Letter", summary: "Anna gets a letter.", newWords: ["letter"] },
  ],
  people: [{ name: "Anna", role: "student" }],
};

const CHAPTER_ONE: ReaderChapterInput = {
  number: 1,
  title: "The Letter",
  text: "Anna found a letter under the blue door. She read it twice.",
  summary: "Anna finds a letter.",
  glossary: [{ word: "letter", translation: "письмо" }],
  questions: [
    {
      question: "Where was the letter?",
      answer: "Under the door.",
      evidence: "under the blue door",
    },
  ],
};

function readerInput(overrides: Partial<CreateReaderInput> = {}): CreateReaderInput {
  return {
    title: "The Blue Door",
    level: "A2",
    blurb: "A short mystery.",
    people: [{ name: "Anna", role: "student", description: "A curious student." }],
    plan: PLAN,
    glossary: [{ word: "letter", translation: "письмо" }],
    chapterCount: 8,
    chapters: [CHAPTER_ONE],
    exercises: [
      {
        chapterNumber: 1,
        type: "gap-fill",
        payload: { sentence: "Anna found a ___." },
        answerKey: { answer: "letter" },
      },
    ],
    ...overrides,
  };
}

describe("AC-F2-1: книга читается обратно без потерь, битый JSON — fallback", () => {
  it("createReaderDb → fetchReaderDb сохраняет книгу, главы и упражнения", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput());

    const loaded = await fetchReaderDb(readerId);
    expect(loaded).not.toBeNull();
    expect(loaded!.reader).toMatchObject({
      id: readerId,
      chatId: null,
      title: "The Blue Door",
      level: "A2",
      blurb: "A short mystery.",
      chapterCount: 8,
      currentChapter: 1,
      status: "active",
    });
    expect(loaded!.reader.people).toEqual([
      { name: "Anna", role: "student", description: "A curious student." },
    ]);
    expect(loaded!.reader.plan).toEqual(PLAN);
    expect(loaded!.reader.glossary).toEqual([{ word: "letter", translation: "письмо" }]);

    expect(loaded!.chapters).toHaveLength(1);
    expect(loaded!.chapters[0]).toMatchObject({
      readerId,
      number: 1,
      title: "The Letter",
      text: CHAPTER_ONE.text,
      summary: "Anna finds a letter.",
      glossary: [{ word: "letter", translation: "письмо" }],
      questions: CHAPTER_ONE.questions,
    });
    expect(loaded!.chapters[0].wordCount).toBeGreaterThan(0);

    expect(loaded!.exercises).toHaveLength(1);
    expect(loaded!.exercises[0]).toMatchObject({
      readerId,
      chapterId: loaded!.chapters[0].id,
      type: "gap-fill",
      payload: { sentence: "Anna found a ___." },
      answerKey: { answer: "letter" },
    });
  });

  it("learningFocus книги переживает запись/чтение через JSON-план", async () => {
    await runMigrations();
    const learningFocus = {
      currentTopics: ["Present Perfect"],
      masteredTopics: ["Past Simple"],
      weakAreas: ["Present Perfect"],
      goals: ["travel"],
      activeTargets: ["Present Perfect"],
      omittedCurrentTopics: 0,
      omittedMasteredTopics: 0,
      hasProfile: true,
    };
    const readerId = await createReaderDb(
      readerInput({ plan: { ...PLAN, learningFocus } }),
    );
    const loaded = await fetchReaderDb(readerId);
    expect(loaded!.reader.plan.learningFocus).toEqual(learningFocus);
  });

  it("битый уровень в БД не роняет чтение: fallback A2", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput({ level: "B2" }));
    db.prepare("UPDATE readers SET level = ? WHERE id = ?").run("D7", readerId);
    const loaded = await fetchReaderDb(readerId);
    expect(loaded!.reader.level).toBe("A2");
  });

  it("битый/пустой JSON в people, plan, glossary, questions не роняет чтение", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput());

    db.prepare("UPDATE readers SET people = ?, plan = ?, glossary = ? WHERE id = ?").run(
      "{oops",
      "",
      "null",
      readerId,
    );
    db.prepare("UPDATE reader_chapters SET glossary = ?, questions = ? WHERE reader_id = ?").run(
      "[broken",
      "",
      readerId,
    );

    const loaded = await fetchReaderDb(readerId);
    expect(loaded).not.toBeNull();
    expect(loaded!.reader.people).toEqual([]);
    expect(loaded!.reader.plan).toEqual({ chapters: [], people: [] });
    expect(loaded!.reader.glossary).toEqual([]);
    expect(loaded!.chapters[0].glossary).toEqual([]);
    expect(loaded!.chapters[0].questions).toEqual([]);
  });
});

describe("AC-F2-2: сбой в середине записи не оставляет частичных строк", () => {
  it("дубль номера главы откатывает всю книгу", async () => {
    await runMigrations();

    await expect(
      createReaderDb(
        readerInput({
          chapters: [CHAPTER_ONE, { ...CHAPTER_ONE, title: "The Second Letter" }],
        }),
      ),
    ).rejects.toThrow(/unique|constraint/i);

    expect(count(db, "readers")).toBe(0);
    expect(count(db, "reader_chapters")).toBe(0);
    expect(count(db, "reader_exercises")).toBe(0);
  });
});

describe("AC-F2-3: guarded-прогресс двигает ровно на +1", () => {
  it("устаревший expected не двигает, корректный — двигает", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput());

    expect(await updateReaderProgressDb(readerId, 0)).toBeNull();
    expect((await fetchReaderDb(readerId))!.reader.currentChapter).toBe(1);

    expect(await updateReaderProgressDb(readerId, 1)).toBe(2);
    expect((await fetchReaderDb(readerId))!.reader.currentChapter).toBe(2);

    // Гонка/двойной клик: expected уже устарел — второго сдвига нет.
    expect(await updateReaderProgressDb(readerId, 1)).toBeNull();
    expect((await fetchReaderDb(readerId))!.reader.currentChapter).toBe(2);
  });
});

describe("AC-F2-4: повторная глава с тем же номером отклоняется", () => {
  it("вторая строка не появляется", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput({ chapters: [], exercises: [] }));

    expect(await appendReaderChapterDb(readerId, CHAPTER_ONE)).toBe(true);
    expect(await appendReaderChapterDb(readerId, { ...CHAPTER_ONE, title: "Duplicate" })).toBe(
      false,
    );

    const rows = db
      .prepare("SELECT number, title FROM reader_chapters WHERE reader_id = ?")
      .all(readerId) as { number: number; title: string }[];
    expect(rows).toEqual([{ number: 1, title: "The Letter" }]);
  });
});

describe("AC-F2-5: удаление чата не удаляет книгу", () => {
  it("chatId становится null, книга остаётся в выборке пользователя", async () => {
    await runMigrations();
    await ensureLocalProfile();
    const chat: Chat = {
      id: "chat-1",
      title: "Detective story",
      createdAt: new Date(),
      updatedAt: new Date(),
      projectId: null,
      messages: [],
    };
    await createChatDb(chat);

    const readerId = await createReaderDb(readerInput({ chatId: "chat-1" }));
    await deleteChatDb("chat-1");

    const loaded = await fetchReaderDb(readerId);
    expect(loaded).not.toBeNull();
    expect(loaded!.reader.chatId).toBeNull();

    const library = await fetchReaderLibraryDb();
    expect(library.map((item) => item.id)).toContain(readerId);
  });
});

describe("AC-F2-6: библиотека — проекция без текста глав, updatedAt desc", () => {
  it("свежие книги первыми, поля text в элементе нет", async () => {
    await runMigrations();
    const olderId = await createReaderDb(readerInput({ title: "Older" }));
    const newerId = await createReaderDb(readerInput({ title: "Newer" }));

    db.prepare("UPDATE readers SET updated_at = ? WHERE id = ?").run(
      "2026-01-01T00:00:00.000Z",
      olderId,
    );
    db.prepare("UPDATE readers SET updated_at = ? WHERE id = ?").run(
      "2026-02-01T00:00:00.000Z",
      newerId,
    );

    const library = await fetchReaderLibraryDb();
    expect(library.map((item) => item.id)).toEqual([newerId, olderId]);
    expect(library[0]).toEqual({
      id: newerId,
      title: "Newer",
      level: "A2",
      currentChapter: 1,
      chapterCount: 8,
      status: "active",
      updatedAt: "2026-02-01T00:00:00.000Z",
      chatId: null,
    });
    expect(library[0]).not.toHaveProperty("text");
  });

  it("chatId книги попадает в проекцию библиотеки (continueReader продолжает «свою»)", async () => {
    await runMigrations();
    await ensureLocalProfile();
    const chat: Chat = {
      id: "chat-1",
      title: "Detective story",
      createdAt: new Date(),
      updatedAt: new Date(),
      projectId: null,
      messages: [],
    };
    await createChatDb(chat);
    const readerId = await createReaderDb(readerInput({ chatId: "chat-1" }));

    const library = await fetchReaderLibraryDb();
    expect(library.find((item) => item.id === readerId)?.chatId).toBe("chat-1");
  });
});

describe("AC-F2-7: миграция на пустой и предыдущей БД, повторный boot", () => {
  const journal = JSON.parse(
    readFileSync(path.join(ROOT, "drizzle", "meta", "_journal.json"), "utf8"),
  ) as { entries: { idx: number; tag: string }[] };
  const entries = [...journal.entries].sort((a, b) => a.idx - b.idx);

  function migrationSql(tag: string): string {
    return readFileSync(path.join(ROOT, "drizzle", `${tag}.sql`), "utf8");
  }

  function appliedVersions(): number[] {
    return (
      db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as unknown as {
        version: number;
      }[]
    ).map((row) => row.version);
  }

  it("пустая БД: 0006 создаёт reader-таблицы; повторный запуск ничего не дублирует", async () => {
    await runMigrations();

    expect(hasTable(db, "readers")).toBe(true);
    expect(hasTable(db, "reader_chapters")).toBe(true);
    expect(hasTable(db, "reader_exercises")).toBe(true);
    expect(appliedVersions()).toEqual(entries.map((entry) => entry.idx));

    const before = appliedVersions();
    await runMigrations();
    expect(appliedVersions()).toEqual(before);
    expect(count(db, "schema_migrations")).toBe(entries.length);
  });

  it("БД предыдущей версии (0000..0005): применяется только 0006", async () => {
    db.exec(
      "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at INTEGER NOT NULL)",
    );
    for (const entry of entries.filter((e) => e.idx <= 5)) {
      const sql = migrationSql(entry.tag);
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (version, hash, created_at) VALUES (?, ?, 1)").run(
        entry.idx,
        computeSqlHash(sql),
      );
    }
    expect(hasTable(db, "readers")).toBe(false);

    await runMigrations();

    expect(hasTable(db, "readers")).toBe(true);
    expect(appliedVersions()).toEqual(entries.map((entry) => entry.idx));
    expect(count(db, "schema_migrations")).toBe(entries.length);
  });
});

// F6 / AC-F6-1: after-reading лежит в reader_exercises с chapterId = null,
// payload без ответов, answerKey с ответами; повторная запись не дублирует.
const AFTER_READING: ReaderExerciseInput[] = [
  {
    chapterNumber: null,
    type: "gap-fill",
    payload: { items: [{ sentence: "Anna found a ___ under the door." }] },
    answerKey: { items: [{ answer: "letter", acceptIf: ["note"], evidence: "found a letter" }] },
  },
  {
    chapterNumber: null,
    type: "matching",
    payload: { left: ["Anna"], right: ["student"] },
    answerKey: { pairs: [{ left: "Anna", right: "student", evidence: "Anna found a letter" }] },
  },
  {
    chapterNumber: null,
    type: "discussion",
    payload: { prompts: [{ question: "Why did Anna read it twice?" }] },
    answerKey: { samples: [{ answer: "She was surprised.", evidence: "read it twice" }] },
  },
];

interface ExerciseRow {
  chapter_id: string | null;
  type: string;
  payload: string;
  answer_key: string;
}

function exerciseRows(readerId: string): ExerciseRow[] {
  return db
    .prepare(
      "SELECT chapter_id, type, payload, answer_key FROM reader_exercises WHERE reader_id = ?",
    )
    .all(readerId) as unknown as ExerciseRow[];
}

describe("AC-F6-1: after-reading сохраняется с chapterId = null", () => {
  it("три строки: типы, payload без ответов, answerKey с ответами", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput({ chapters: [CHAPTER_ONE], exercises: [] }));

    expect(await appendReaderExercisesDb(readerId, AFTER_READING)).toBe(true);

    const rows = exerciseRows(readerId);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.chapter_id === null)).toBe(true);
    expect(rows.map((row) => row.type).sort()).toEqual(["discussion", "gap-fill", "matching"]);
    for (const row of rows) {
      expect(row.payload).not.toContain("answer");
      expect(row.payload).not.toContain("evidence");
      expect(row.answer_key).toContain("evidence");
    }

    const loaded = await fetchReaderDb(readerId);
    expect(loaded!.exercises).toHaveLength(3);
    expect(loaded!.exercises.every((exercise) => exercise.chapterId === null)).toBe(true);
    const gapFill = loaded!.exercises.find((exercise) => exercise.type === "gap-fill")!;
    expect(gapFill.payload).toEqual({
      items: [{ sentence: "Anna found a ___ under the door." }],
    });
    expect(gapFill.answerKey).toEqual({
      items: [{ answer: "letter", acceptIf: ["note"], evidence: "found a letter" }],
    });
  });

  it("повторная запись не дублирует строки", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput({ chapters: [CHAPTER_ONE], exercises: [] }));

    expect(await appendReaderExercisesDb(readerId, AFTER_READING)).toBe(true);
    expect(await appendReaderExercisesDb(readerId, AFTER_READING)).toBe(false);

    expect(count(db, "reader_exercises")).toBe(3);
  });

  it("пустой список — false, строк не появляется", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput({ chapters: [CHAPTER_ONE], exercises: [] }));

    expect(await appendReaderExercisesDb(readerId, [])).toBe(false);
    expect(count(db, "reader_exercises")).toBe(0);
  });

  it("упражнения главы (chapterId != null) не блокируют after-reading", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput({ chapters: [CHAPTER_ONE] }));
    expect(count(db, "reader_exercises")).toBe(1);

    expect(await appendReaderExercisesDb(readerId, AFTER_READING)).toBe(true);
    expect(count(db, "reader_exercises")).toBe(4);
  });
});

describe("AC-F6-4: завершённая книга видна в библиотеке", () => {
  it("updateReaderStatusDb → completed в библиотеке и в книге", async () => {
    await runMigrations();
    const readerId = await createReaderDb(readerInput({ chapters: [CHAPTER_ONE] }));

    expect((await fetchReaderLibraryDb()).find((item) => item.id === readerId)?.status).toBe(
      "active",
    );

    await updateReaderStatusDb(readerId, "completed");

    expect((await fetchReaderLibraryDb()).find((item) => item.id === readerId)?.status).toBe(
      "completed",
    );
    expect((await fetchReaderDb(readerId))!.reader.status).toBe("completed");
  });
});
