// @vitest-environment node
import { rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
// Чистый .mjs-модуль без side effects — импортируется напрямую (.ts-обёртка,
// потому что vitest не подбирает *.mjs как тесты).
import { assertSchema, openDb, withTransaction } from "../../../scripts/lib/db.mjs";
import {
  applyAppMigrations,
  execMigrationFiles,
  HAS_LANGEEK_FIXTURES,
  makeTempDir,
  runSeed,
  sha256File,
} from "./seed-harness";

const TEMP_DIRS: string[] = [];

afterEach(() => {
  for (const dir of TEMP_DIRS.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDbPath(): string {
  const dir = makeTempDir();
  TEMP_DIRS.push(dir);
  return path.join(dir, "test.db");
}

const SCHEMA_MIGRATIONS_DDL =
  "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at INTEGER NOT NULL)";
const MIGRATION_ROW =
  "INSERT INTO schema_migrations (version, hash, created_at) VALUES (0, '0000_nebulous_microbe', 1)";

/** Полностью мигрированная БД: все миграции приложения + записи о них. */
function createMigratedDb(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  applyAppMigrations(db);
  db.close();
}

/** Схема приложения без единой строки в schema_migrations. */
function createDbWithoutMigrationRow(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  execMigrationFiles(db);
  db.exec(SCHEMA_MIGRATIONS_DDL);
  db.close();
}

/** Строка миграции есть, но vocab-таблицы не созданы. */
function createDbWithoutVocabTables(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA_MIGRATIONS_DDL);
  db.exec(MIGRATION_ROW);
  db.close();
}

describe("openDb", () => {
  it("включает foreign_keys=ON и busy_timeout=5000 (как db.rs)", () => {
    const db = openDb(tempDbPath());
    try {
      const fk = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
      const busy = db.prepare("PRAGMA busy_timeout").get() as { timeout: number };
      expect(fk.foreign_keys).toBe(1);
      expect(busy.timeout).toBe(5000);
    } finally {
      db.close();
    }
  });
});

describe("assertSchema", () => {
  it("проходит на полностью мигрированной базе", () => {
    const dbPath = tempDbPath();
    createMigratedDb(dbPath);
    const db = openDb(dbPath);
    try {
      expect(() => assertSchema(db)).not.toThrow();
    } finally {
      db.close();
    }
  });

  it("пустая база (нет vocab-таблиц) — понятная ошибка с подсказкой", () => {
    const db = openDb(tempDbPath());
    try {
      expect(() => assertSchema(db)).toThrow(/vocabulary_groups/);
      expect(() => assertSchema(db)).toThrow(/запустите приложение и дождитесь миграции/);
    } finally {
      db.close();
    }
  });

  it("vocab-таблицы есть, schema_migrations нет — ошибка", () => {
    const dbPath = tempDbPath();
    const db0 = new DatabaseSync(dbPath);
    execMigrationFiles(db0);
    db0.close();

    const db = openDb(dbPath);
    try {
      expect(() => assertSchema(db)).toThrow(/schema_migrations/);
      expect(() => assertSchema(db)).toThrow(/запустите приложение и дождитесь миграции/);
    } finally {
      db.close();
    }
  });

  it("schema_migrations пуст — миграция считается неприменённой", () => {
    const dbPath = tempDbPath();
    createDbWithoutMigrationRow(dbPath);
    const db = openDb(dbPath);
    try {
      expect(() => assertSchema(db)).toThrow(/0000_nebulous_microbe/);
      expect(() => assertSchema(db)).toThrow(/запустите приложение и дождитесь миграции/);
    } finally {
      db.close();
    }
  });

  it("строка миграции есть, vocab-таблиц нет — сначала жалуется на таблицы", () => {
    const dbPath = tempDbPath();
    createDbWithoutVocabTables(dbPath);
    const db = openDb(dbPath);
    try {
      expect(() => assertSchema(db)).toThrow(/vocabulary_groups/);
    } finally {
      db.close();
    }
  });
});

describe("withTransaction", () => {
  it("фиксирует записи при успехе и возвращает результат fn", () => {
    const dbPath = tempDbPath();
    const db = openDb(dbPath);
    try {
      db.exec("CREATE TABLE scratch (x TEXT NOT NULL)");
      const result = withTransaction(db, () => {
        db.prepare("INSERT INTO scratch (x) VALUES (?)").run("a");
        return "ok";
      });

      expect(result).toBe("ok");
      const row = db.prepare("SELECT COUNT(*) AS n FROM scratch").get() as { n: number };
      expect(row.n).toBe(1);
    } finally {
      db.close();
    }
  });

  it("откатывает всё при ошибке внутри fn, соединение остаётся рабочим", () => {
    const dbPath = tempDbPath();
    const db = openDb(dbPath);
    try {
      db.exec("CREATE TABLE scratch (x TEXT NOT NULL)");

      expect(() =>
        withTransaction(db, () => {
          db.prepare("INSERT INTO scratch (x) VALUES (?)").run("boom");
          throw new Error("boom");
        }),
      ).toThrow("boom");

      const afterRollback = db.prepare("SELECT COUNT(*) AS n FROM scratch").get() as {
        n: number;
      };
      expect(afterRollback.n).toBe(0);

      // Транзакция откатилась, но база пригодна для следующей.
      withTransaction(db, () => {
        db.prepare("INSERT INTO scratch (x) VALUES (?)").run("ok");
      });
      const afterCommit = db.prepare("SELECT COUNT(*) AS n FROM scratch").get() as {
        n: number;
      };
      expect(afterCommit.n).toBe(1);
    } finally {
      db.close();
    }
  });
});

describe.skipIf(!HAS_LANGEEK_FIXTURES)("seed-vocab.mjs: guard БД (AC-7)", () => {
  it("миграция не применена → exit 1, подсказка, файл байт-в-байт не изменён", () => {
    const dbPath = tempDbPath();
    createDbWithoutMigrationRow(dbPath);
    const before = sha256File(dbPath);

    const run = runSeed(["--level", "A1", "--db", dbPath]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("[seed-vocab] ERROR:");
    expect(run.stderr).toContain("0000_nebulous_microbe");
    expect(run.stderr).toContain("запустите приложение и дождитесь миграции");
    expect(sha256File(dbPath)).toBe(before);
  });

  it("нет vocab-таблиц → exit 1, подсказка, файл байт-в-байт не изменён", () => {
    const dbPath = tempDbPath();
    createDbWithoutVocabTables(dbPath);
    const before = sha256File(dbPath);

    const run = runSeed(["--level", "A1", "--db", dbPath]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("vocabulary_groups");
    expect(run.stderr).toContain("запустите приложение и дождитесь миграции");
    expect(sha256File(dbPath)).toBe(before);
  });

  it("новый файл БД: guard падает, скрипт не создаёт ни одной таблицы", () => {
    const dbPath = tempDbPath();

    const run = runSeed(["--level", "A1", "--db", dbPath]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("запустите приложение и дождитесь миграции");

    const db = new DatabaseSync(dbPath);
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
      expect(tables).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it("мигрированная база: скелет завершается exit 0 и ничего не пишет", () => {
    const dbPath = tempDbPath();
    createMigratedDb(dbPath);
    const before = sha256File(dbPath);

    const run = runSeed(["--level", "A1", "--limit", "10", "--db", dbPath]);

    expect(run.status).toBe(0);
    expect(run.stdout).toContain("[seed-vocab] уровень: A1");
    expect(run.stdout).toContain("limit=10");
    expect(run.stderr).toBe("");
    expect(sha256File(dbPath)).toBe(before);
  });

  it("--dry-run на мигрированной базе: exit 0, запись отключена, файл не изменён", () => {
    const dbPath = tempDbPath();
    createMigratedDb(dbPath);
    const before = sha256File(dbPath);

    const run = runSeed(["--level", "A2", "--dry-run", "--db", dbPath]);

    expect(run.status).toBe(0);
    expect(run.stdout).toContain("[seed-vocab] уровень: A2");
    expect(run.stdout).toContain("dry-run: запись в БД отключена");
    expect(sha256File(dbPath)).toBe(before);
  });
});
