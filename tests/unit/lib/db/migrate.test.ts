// @vitest-environment node
/**
 * Поведение src/lib/db/migrate.ts на реальной SQLite (:memory:) через
 * подменённый invoke — драйвер ходит через Tauri IPC (см. driver.ts), в
 * тестах команды db_run / db_all / db_exec_batch обслуживает node:sqlite
 * (тот же паттерн, что tests/unit/scripts/db-guard.test.ts).
 *
 * Покрытие дефектов:
 *  - повторный прогон набора миграций — no-op (0000 с IF NOT EXISTS);
 *  - hash в schema_migrations — настоящий контент-хеш SQL, расхождение — ошибка;
 *  - legacy-строки (тег вместо хеша) не ломают установку и усыновляются;
 *  - база с миграциями НОВЕЕ журнала — отказ с понятным сообщением.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { computeSqlHash, runMigrations } from "@/lib/db/migrate";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

interface FakeDb {
  db: DatabaseSync;
  /** Все вызовы invoke по порядку — для счётчиков «сколько SQL выполнилось». */
  calls: { cmd: string; args: Record<string, unknown> }[];
}

/** Возвращает invoke-реализацию поверх :memory: SQLite. */
function createFakeInvoke(): FakeDb {
  const db = new DatabaseSync(":memory:");
  const calls: FakeDb["calls"] = [];

  const fake = async (cmd: string, args: Record<string, unknown>): Promise<unknown> => {
    calls.push({ cmd, args });
    if (cmd === "db_run") {
      const result = db.prepare(args.sql as string).run(...((args.params ?? []) as never[]));
      return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
    }
    if (cmd === "db_all") {
      const rows = db.prepare(args.sql as string).all(...((args.params ?? []) as never[]));
      return rows.map((row) => Object.values(row));
    }
    if (cmd === "db_exec_batch") {
      // Зеркало db.rs: одинаковые statements в ОДНОЙ транзакции.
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
    throw new Error(`неизвестная команда: ${cmd}`);
  };

  invoke.mockImplementation(fake);
  return { db, calls };
}

function migrationSql(tag: string): string {
  return readFileSync(path.join(ROOT, "drizzle", `${tag}.sql`), "utf8");
}

function appliedRows(db: DatabaseSync): { version: number; hash: string }[] {
  return db
    .prepare("SELECT version, hash FROM schema_migrations ORDER BY version")
    .all() as unknown as { version: number; hash: string }[];
}

function hasTable(db: DatabaseSync, name: string): boolean {
  const row = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name);
  return row !== undefined;
}

/**
 * Записи журнала (те же, что применяет migrate.ts). Читаются из реального
 * drizzle/meta/_journal.json: миграция добавляет сюда запись, и тест
 * не приходится править вручную под каждый новый номер.
 */
interface JournalEntryTest {
  idx: number;
  tag: string;
}

const journal = JSON.parse(
  readFileSync(path.join(ROOT, "drizzle", "meta", "_journal.json"), "utf8"),
) as { entries: { idx: number; tag: string }[] };
const JOURNAL: JournalEntryTest[] = journal.entries
  .map(({ idx, tag }) => ({ idx, tag }))
  .sort((a, b) => a.idx - b.idx);
const MAX_JOURNAL_VERSION = JOURNAL[JOURNAL.length - 1].idx;

let harness: FakeDb;

beforeEach(() => {
  invoke.mockReset();
  harness = createFakeInvoke();
});

describe("computeSqlHash", () => {
  it("детерминирован, отличается для разного SQL, формат fnv1a64:<16 hex>", () => {
    const a = computeSqlHash("CREATE TABLE t (id text)");
    expect(a).toBe(computeSqlHash("CREATE TABLE t (id text)"));
    expect(a).not.toBe(computeSqlHash("CREATE TABLE t (id text )"));
    expect(a).toMatch(/^fnv1a64:[0-9a-f]{16}$/);
  });
});

describe("runMigrations: свежая установка", () => {
  it("применяет все миграции и записывает контент-хеш, а не тег", async () => {
    await runMigrations();

    expect(hasTable(harness.db, "chats")).toBe(true);
    expect(hasTable(harness.db, "user_vocabulary_progress")).toBe(true);

    const rows = appliedRows(harness.db);
    expect(rows.map((r) => r.version)).toEqual(JOURNAL.map((j) => j.idx));
    for (const entry of JOURNAL) {
      const row = rows.find((r) => r.version === entry.idx);
      expect(row?.hash).toBe(computeSqlHash(migrationSql(entry.tag)));
      expect(row?.hash).not.toBe(entry.tag);
    }
    // Новая таблица трека ошибок (F1) создаётся миграцией.
    expect(hasTable(harness.db, "error_events")).toBe(true);
  });
});

describe("runMigrations: повторный прогон — no-op (дефект 1)", () => {
  it("второй запуск не выполняет ни одного SQL-пакета и ничего не меняет", async () => {
    await runMigrations();
    const before = appliedRows(harness.db);

    harness.calls.length = 0;
    await runMigrations();

    expect(harness.calls.filter((c) => c.cmd === "db_exec_batch")).toHaveLength(0);
    expect(appliedRows(harness.db)).toEqual(before);
  });

  it("набор SQL-файлов, применённый вне учёта, проигрывается заново без ошибок", async () => {
    // Сценарий дефекта 1: таблицы созданы вручную (sqlite3 / второй инстанс /
    // крах до записи версии), строки schema_migrations отсутствуют.
    harness.db.exec(migrationSql("0000_nebulous_microbe"));

    await runMigrations();

    const rows = appliedRows(harness.db);
    expect(rows.map((r) => r.version)).toEqual(JOURNAL.map((j) => j.idx));
    expect(rows[0].hash).toBe(computeSqlHash(migrationSql("0000_nebulous_microbe")));
  });
});

describe("runMigrations: контент-хеш записи (дефект 2)", () => {
  it("расхождение записанного хеша с файлом миграции — громкая ошибка", async () => {
    await runMigrations();
    harness.db
      .prepare("UPDATE schema_migrations SET hash = ? WHERE version = 0")
      .run("fnv1a64:deadbeefdeadbeef");

    await expect(runMigrations()).rejects.toThrow(/изменена после применения/);
    await expect(runMigrations()).rejects.toThrow(/0000_nebulous_microbe/);
  });

  it("legacy-строка (тег вместо хеша) не ломает запуск и усыновляется", async () => {
    // Симуляция установки, записанной старым кодом: DDL применён, в hash — тег.
    harness.db.exec(
      "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at INTEGER NOT NULL)",
    );
    for (const entry of JOURNAL) {
      harness.db.exec(migrationSql(entry.tag));
      harness.db
        .prepare("INSERT INTO schema_migrations (version, hash, created_at) VALUES (?, ?, 1)")
        .run(entry.idx, entry.tag);
    }

    await runMigrations();

    const rows = appliedRows(harness.db);
    for (const entry of JOURNAL) {
      const row = rows.find((r) => r.version === entry.idx);
      expect(row?.hash).toMatch(/^fnv1a64:[0-9a-f]{16}$/);
      expect(row?.hash).toBe(computeSqlHash(migrationSql(entry.tag)));
    }
  });

  it("неизвестный формат записи в hash — ошибка, а не молчаливое принятие", async () => {
    await runMigrations();
    harness.db
      .prepare("UPDATE schema_migrations SET hash = ? WHERE version = 0")
      .run("не-тег-и-не-хеш");

    await expect(runMigrations()).rejects.toThrow(/неизвестный формат/);
  });
});

describe("runMigrations: защита от отката версии приложения (дефект 3)", () => {
  it("в базе миграция новее журнала — отказ с понятным сообщением", async () => {
    await runMigrations();
    harness.db
      .prepare("INSERT INTO schema_migrations (version, hash, created_at) VALUES (?, ?, ?)")
      .run(99, "fnv1a64:0000000000000000", 1);

    await expect(runMigrations()).rejects.toThrow(/более новой версией приложения/);
    await expect(runMigrations()).rejects.toThrow(/99/);
    await expect(runMigrations()).rejects.toThrow(new RegExp(`до ${MAX_JOURNAL_VERSION}`));
  });
});
