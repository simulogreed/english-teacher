// @vitest-environment node
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
// Чистые .mjs-модули без side effects — импортируются напрямую (.ts-обёртки,
// потому что vitest не подбирает *.mjs как тесты). F5: sqlite-запросы режима
// --verify (AC-1/AC-5). БД — только :memory: и временные файлы с реальным DDL
// всех миграций из drizzle/; настоящий файл приложения не открывается.
import { openDb } from "../../../scripts/lib/db.mjs";
import {
  EXPECTED_LEVELS,
  KEY_FIELDS,
  checkCanonicalPos,
  checkDuplicates,
  checkEmptyFields,
  checkEntries,
  checkGroups,
  checkSynonymsCoverage,
  verifyLevel,
} from "../../../scripts/lib/verify.mjs";
import {
  applyAppMigrations,
  execMigrationFiles,
  makeTempDir,
  runSeed,
  sha256File,
} from "./seed-harness";

const OPEN_DATABASES: DatabaseSync[] = [];

afterEach(() => {
  for (const db of OPEN_DATABASES.splice(0)) db.close();
});

/** Тестовая БД: реальные DDL всех миграций; withMigration — ещё и guard-записи. */
function createDb(withMigration = false): DatabaseSync {
  const db = openDb(":memory:") as DatabaseSync;
  if (withMigration) {
    applyAppMigrations(db);
  } else {
    execMigrationFiles(db);
  }
  OPEN_DATABASES.push(db);
  return db;
}

/** 32 названия уроков A1 (первое — реальное «Hello and Goodbye»). */
const GROUP_NAMES = Array.from({ length: EXPECTED_LEVELS.A1.groups }, (_, i) =>
  i === 0 ? "Hello and Goodbye" : `Lesson ${i + 1}`,
);

function seedGroups(db: DatabaseSync, names: string[], level = "A1"): void {
  const insert = db.prepare(
    "INSERT INTO vocabulary_groups (id, name, cefr_level, description, sort_order) " +
      "VALUES (?, ?, ?, ?, ?)",
  );
  names.forEach((name, i) => insert.run(`a1-group-${i}`, name, level, `Lesson ${i + 1}`, i));
}

const INSERT_ENTRY_SQL =
  "INSERT INTO vocabulary_entries " +
  "(id, word, pos, translation, phonetic, definition, examples, synonyms, cefr_level, " +
  "group_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

/** Валидные записи word0…wordN-1 — все ключевые поля непустые, pos каноничен. */
function seedEntries(db: DatabaseSync, amount: number, level = "A1"): void {
  const insert = db.prepare(INSERT_ENTRY_SQL);
  for (let i = 0; i < amount; i += 1) {
    insert.run(
      `${level}-word-${i}`,
      `word${i}`,
      "noun",
      "перевод",
      "/wɜːd/",
      "a definition",
      JSON.stringify([{ en: "An example.", ru: "Пример." }]),
      JSON.stringify(["sample"]),
      level,
      "Hello and Goodbye",
      "2026-10-02T00:00:00.000Z",
    );
  }
}

/** Фикстура «всё OK» с явными ожиданиями: 2 группы, 4 записи. */
function fixture(): DatabaseSync {
  const db = createDb();
  seedGroups(db, GROUP_NAMES.slice(0, 2));
  seedEntries(db, 4);
  return db;
}

const checkById = (result: ReturnType<typeof verifyLevel>, id: string) =>
  result.checks.find((check) => check.id === id)!;

/* ─── Ожидания плана F5 и числа M3 ──────────────────────────── */

describe("EXPECTED_LEVELS — числа из плана F5/F7", () => {
  it("A1: 32 группы, 599 записей (609 карточек − 10 межурочных дублей)", () => {
    expect(EXPECTED_LEVELS.A1).toEqual({ groups: 32, entries: 599, cards: 609 });
  });

  it("все уровни M3: группы/записи (уникальные строки) / карточки research", () => {
    expect(EXPECTED_LEVELS).toEqual({
      A1: { groups: 32, entries: 599, cards: 609 },
      A2: { groups: 50, entries: 1496, cards: 1581 },
      B1: { groups: 58, entries: 1631, cards: 1850 },
      B2: { groups: 64, entries: 2153, cards: 2223 },
      C1: { groups: 67, entries: 2408, cards: 2481 },
      C2: { groups: 89, entries: 2131, cards: 2152 },
    });
    // строки всегда ≤ карточек: уникальный индекс (word, cefr_level) держит
    // одну строку на слово внутри уровня
    for (const { entries, cards } of Object.values(EXPECTED_LEVELS)) {
      expect(entries).toBeLessThanOrEqual(cards);
    }
  });

  it("KEY_FIELDS — пять ключевых полей AC-5 (без synonyms, AC-5 смягчён)", () => {
    expect(KEY_FIELDS).toEqual(["definition", "examples", "phonetic", "translation", "group_name"]);
  });
});

/* ─── Позитив ───────────────────────────────────────────────── */

describe("verifyLevel: позитив", () => {
  it("фикстура с явными ожиданиями → все шесть проверок OK, ok=true", () => {
    const db = fixture();
    const result = verifyLevel(db, { level: "A1", expectedGroups: 2, expectedEntries: 4 });

    expect(result.level).toBe("A1");
    expect(result.checks.map((check) => check.id)).toEqual([
      "groups",
      "entries",
      "empty-fields",
      "synonyms-coverage",
      "canonical-pos",
      "duplicates",
    ]);
    expect(result.checks.every((check) => check.ok)).toBe(true);
    expect(result.ok).toBe(true);
    // каждая деталь содержит числа
    expect(checkById(result, "groups").detail).toContain("2");
    expect(checkById(result, "entries").detail).toContain("4");
    expect(checkById(result, "empty-fields").detail).toContain("0");
    expect(checkById(result, "synonyms-coverage").detail).toContain("покрытие 100%");
  });

  it("A1 по умолчанию: 32 группы + 599 записей → OK (AC-1/AC-5)", () => {
    const db = createDb();
    seedGroups(db, GROUP_NAMES);
    seedEntries(db, EXPECTED_LEVELS.A1.entries);

    const result = verifyLevel(db, { level: "A1" });
    expect(result.ok).toBe(true);
    expect(checkById(result, "groups").detail).toContain("32");
    expect(checkById(result, "entries").detail).toContain("599");
  });

  it("уровень без ожиданий (B3, нет в EXPECTED_LEVELS) → достаточно >0", () => {
    const db = createDb();
    seedGroups(db, ["Any lesson"], "B3");
    seedEntries(db, 3, "B3");

    expect(verifyLevel(db, { level: "B3" }).ok).toBe(true);
    expect(checkGroups(db, "B3").ok).toBe(true);
    expect(checkEntries(db, "B3").ok).toBe(true);
  });

  it("отдельные проверки: каждый вызов читает только свой срез", () => {
    const db = fixture();
    expect(checkGroups(db, "A1", 2).ok).toBe(true);
    expect(checkEntries(db, "A1", 4).ok).toBe(true);
    expect(checkEmptyFields(db, "A1").ok).toBe(true);
    expect(checkSynonymsCoverage(db, "A1").ok).toBe(true);
    expect(checkCanonicalPos(db, "A1").ok).toBe(true);
    expect(checkDuplicates(db, "A1").ok).toBe(true);
  });
});

/* ─── Негатив: по одной проверке на каждую ──────────────────── */

describe("verifyLevel: негатив по каждой проверке", () => {
  it("недостающая группа (1 из 2) → FAIL только группы", () => {
    const db = fixture();
    db.exec("DELETE FROM vocabulary_groups WHERE id = 'a1-group-1'");

    const result = verifyLevel(db, { level: "A1", expectedGroups: 2, expectedEntries: 4 });
    expect(result.ok).toBe(false);
    expect(checkById(result, "groups").ok).toBe(false);
    expect(checkById(result, "groups").detail).toContain("1");
    expect(checkById(result, "entries").ok).toBe(true);
    expect(checkById(result, "empty-fields").ok).toBe(true);
    expect(checkById(result, "canonical-pos").ok).toBe(true);
    expect(checkById(result, "duplicates").ok).toBe(true);
  });

  it("A1: 31 группа вместо 32 по умолчанию → FAIL", () => {
    const db = createDb();
    seedGroups(db, GROUP_NAMES.slice(0, 31));

    const result = verifyLevel(db, { level: "A1" });
    expect(checkById(result, "groups").ok).toBe(false);
    expect(checkById(result, "groups").detail).toContain("31");
    expect(checkById(result, "groups").detail).toContain("32");
    expect(result.ok).toBe(false);
  });

  it("недостающая запись (3 из 4) → FAIL только записи", () => {
    const db = fixture();
    db.exec("DELETE FROM vocabulary_entries WHERE word = 'word3'");

    const result = verifyLevel(db, { level: "A1", expectedGroups: 2, expectedEntries: 4 });
    expect(result.ok).toBe(false);
    expect(checkById(result, "entries").ok).toBe(false);
    expect(checkById(result, "entries").detail).toContain("3");
    expect(checkById(result, "groups").ok).toBe(true);
    expect(checkById(result, "empty-fields").ok).toBe(true);
    expect(checkById(result, "canonical-pos").ok).toBe(true);
    expect(checkById(result, "duplicates").ok).toBe(true);
  });

  it("A1: 598 записей вместо 599 по умолчанию → FAIL", () => {
    const db = createDb();
    seedGroups(db, GROUP_NAMES);
    seedEntries(db, EXPECTED_LEVELS.A1.entries - 1);

    const result = verifyLevel(db, { level: "A1" });
    expect(checkById(result, "entries").ok).toBe(false);
    expect(checkById(result, "entries").detail).toContain("598");
    expect(checkById(result, "entries").detail).toContain("599");
  });

  it.each([...KEY_FIELDS])("пустое поле %s (NULL и '') → FAIL только пустые поля", (field) => {
    const db = fixture();
    db.prepare(`UPDATE vocabulary_entries SET ${field} = '' WHERE word = 'word1'`).run();
    db.prepare(`UPDATE vocabulary_entries SET ${field} = NULL WHERE word = 'word2'`).run();

    const result = verifyLevel(db, { level: "A1", expectedGroups: 2, expectedEntries: 4 });
    expect(result.ok).toBe(false);
    const empty = checkById(result, "empty-fields");
    expect(empty.ok).toBe(false);
    expect(empty.detail).toContain(`${field}=2`);
    expect(checkById(result, "groups").ok).toBe(true);
    expect(checkById(result, "entries").ok).toBe(true);
    expect(checkById(result, "canonical-pos").ok).toBe(true);
    expect(checkById(result, "duplicates").ok).toBe(true);
  });

  it("неканонический pos ('adv.' и NULL) → FAIL только pos", () => {
    const db = fixture();
    db.prepare("UPDATE vocabulary_entries SET pos = 'adv.' WHERE word = 'word1'").run();
    db.prepare("UPDATE vocabulary_entries SET pos = NULL WHERE word = 'word2'").run();

    const result = verifyLevel(db, { level: "A1", expectedGroups: 2, expectedEntries: 4 });
    expect(result.ok).toBe(false);
    const pos = checkById(result, "canonical-pos");
    expect(pos.ok).toBe(false);
    expect(pos.detail).toContain("неканонических pos: 2");
    expect(pos.detail).toContain('"adv."');
    expect(pos.detail).toContain("NULL");
    expect(checkById(result, "groups").ok).toBe(true);
    expect(checkById(result, "entries").ok).toBe(true);
    expect(checkById(result, "empty-fields").ok).toBe(true);
    expect(checkById(result, "duplicates").ok).toBe(true);
  });

  it("пустые синонимы НЕ валят verify (AC-5 смягчён): статистика с числами", () => {
    const db = fixture();
    db.prepare("UPDATE vocabulary_entries SET synonyms = '' WHERE word = 'word1'").run();
    db.prepare("UPDATE vocabulary_entries SET synonyms = NULL WHERE word = 'word2'").run();

    const result = verifyLevel(db, { level: "A1", expectedGroups: 2, expectedEntries: 4 });

    expect(result.ok).toBe(true);
    const coverage = checkById(result, "synonyms-coverage");
    expect(coverage.ok).toBe(true);
    expect(coverage.detail).toContain("покрытие 50%");
    expect(coverage.detail).toContain("с синонимами 2 из 4");
    expect(coverage.detail).toContain("без 2");
    // synonyms вне KEY_FIELDS — пустые синонимы не трогают строгую проверку
    expect(checkById(result, "empty-fields").ok).toBe(true);
    expect(checkById(result, "empty-fields").detail).toContain("0");
  });

  it("дубль (word, cefr_level) → FAIL только дубли", () => {
    const db = fixture();
    // уникальный индекс мешает вставить дубль — снимаем его (проверка не
    // полагается на его существование, только на сам GROUP BY/HAVING)
    db.exec("DROP INDEX uq_vocab_entry_word_level");
    db.prepare(INSERT_ENTRY_SQL).run(
      "a1-word-0-copy",
      "word0",
      "noun",
      "перевод",
      "/wɜːd/",
      "a definition",
      JSON.stringify([{ en: "An example.", ru: "Пример." }]),
      JSON.stringify(["sample"]),
      "A1",
      "Hello and Goodbye",
      "2026-10-02T00:00:00.000Z",
    );

    const result = verifyLevel(db, { level: "A1", expectedGroups: 2, expectedEntries: 5 });
    expect(result.ok).toBe(false);
    const dupes = checkById(result, "duplicates");
    expect(dupes.ok).toBe(false);
    expect(dupes.detail).toContain("дубликатов (word, cefr_level): 1");
    expect(dupes.detail).toContain("word0×2");
    expect(checkById(result, "groups").ok).toBe(true);
    expect(checkById(result, "entries").ok).toBe(true);
    expect(checkById(result, "empty-fields").ok).toBe(true);
    expect(checkById(result, "canonical-pos").ok).toBe(true);
  });
});

/* ─── CLI: --verify (exit-коды) ─────────────────────────────── */

describe("seed-vocab.mjs --verify: exit-коды", () => {
  /** Файловая БД с DDL миграций + фикстурой (паттерн store.test.ts). */
  function seedFileDb(dbPath: string, groups: number, entries: number): void {
    const db = openDb(dbPath) as DatabaseSync;
    applyAppMigrations(db);
    seedGroups(db, GROUP_NAMES.slice(0, groups));
    seedEntries(db, entries);
    db.close();
  }

  function tempDbPath(): string {
    return path.join(makeTempDir(), "verify.db");
  }

  it("валидная БД (32 группы, 599 записей) → exit 0, ИТОГ OK, файл не изменился", () => {
    const dbPath = tempDbPath();
    seedFileDb(dbPath, EXPECTED_LEVELS.A1.groups, EXPECTED_LEVELS.A1.entries);
    const before = sha256File(dbPath);

    const run = runSeed(["--level", "A1", "--verify", "--db", dbPath]);

    expect(run.status).toBe(0);
    expect(run.stderr).toBe("");
    expect(run.stdout).toContain("verify: OK  группы уровня");
    expect(run.stdout).toContain("verify: OK  записи уровня");
    expect(run.stdout).toContain("verify: OK  пустые ключевые поля");
    expect(run.stdout).toContain("verify: OK  покрытие синонимов (статистика)");
    expect(run.stdout).toContain("verify: OK  канонические pos");
    expect(run.stdout).toContain("verify: OK  дубли (word, cefr_level)");
    expect(run.stdout).toContain("verify: ИТОГ OK — проверок 6");
    // режим только читает: файл байт-в-байт тот же
    expect(sha256File(dbPath)).toBe(before);
  }, 30_000);

  it("сломанная БД (31 группа) → exit 1, FAIL с числами", () => {
    const dbPath = tempDbPath();
    seedFileDb(dbPath, EXPECTED_LEVELS.A1.groups, EXPECTED_LEVELS.A1.entries);
    const db = openDb(dbPath) as DatabaseSync;
    db.exec("DELETE FROM vocabulary_groups WHERE id = 'a1-group-31'");
    db.close();

    const run = runSeed(["--level", "A1", "--verify", "--db", dbPath]);

    expect(run.status).toBe(1);
    expect(run.stdout).toContain("verify: FAIL группы уровня");
    expect(run.stdout).toContain("31");
    expect(run.stdout).toContain("32");
    expect(run.stdout).toContain("verify: ИТОГ FAIL — провалено 1 из 6");
  }, 30_000);

  it("пустая (несхемная) БД → exit 1 c ошибкой guard'а, без проверок", () => {
    const dbPath = tempDbPath();
    const run = runSeed(["--level", "A1", "--verify", "--db", dbPath]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("[seed-vocab] ERROR:");
    expect(run.stdout).not.toContain("verify: ИТОГ");
  }, 30_000);

  it("--help перечисляет --verify", () => {
    const run = runSeed(["--help"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("--verify");
  });
});
