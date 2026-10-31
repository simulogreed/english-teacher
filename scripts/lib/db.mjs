/**
 * Прямая работа с файлом SQLite приложения через node:sqlite (встроен в Node 26),
 * минуя Tauri IPC. Повторяет PRAGMA из src-tauri/src/db.rs:15-30.
 *
 * Перед ЛЮБОЙ записью вызывается assertSchema() — зеркало guard-логики
 * src/lib/db/migrate.ts:22-50: таблицы vocabulary_groups/vocabulary_entries
 * должны уже существовать в sqlite_master, и все миграции из
 * drizzle/meta/_journal.json должны быть применены в schema_migrations.
 * Схему сам скрипт НЕ создаёт: это работа приложения при старте, иначе
 * заливка может молотить по неполной базе (AC-7: ошибка без единой записи).
 */
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

/** Таблицы, без которых заливка словаря невозможна. */
export const REQUIRED_TABLES = ["vocabulary_groups", "vocabulary_entries"];

/** Подсказка при любой ошибке guard'а — что делать оператору. */
const MIGRATION_HINT = "запустите приложение и дождитесь миграции";

const JOURNAL_URL = new URL("../../drizzle/meta/_journal.json", import.meta.url);

/** Guard-ошибка: схема не готова, записи быть не должно. */
export class SchemaError extends Error {
  constructor(message) {
    super(message);
    this.name = "SchemaError";
  }
}

let journalCache = null;

/**
 * Журнал миграций Drizzle — как его читает src/lib/db/migrate.ts:34-35:
 * отсортированный по idx список {idx, tag} из drizzle/meta/_journal.json.
 */
function loadJournal() {
  if (!journalCache) {
    const raw = JSON.parse(readFileSync(JOURNAL_URL, "utf8"));
    journalCache = [...raw.entries].sort((a, b) => a.idx - b.idx);
  }
  return journalCache;
}

/**
 * Открывает файл БД и настраивает соединение как приложение:
 * foreign_keys=ON, busy_timeout=5000 (db.rs:23-28).
 * journal_mode НЕ меняется — переключение записано бы в файл.
 *
 * @param {string} dbPath путь к файлу базы
 * @returns {DatabaseSync}
 */
export function openDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  return db;
}

function hasTable(db, name) {
  const row = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name);
  return row !== undefined;
}

/**
 * Guard записи: схема приложения должна быть уже применена приложением.
 * Только чтение — сам по себе вызов никогда ничего не пишет.
 *
 * @param {DatabaseSync} db
 * @throws {SchemaError} если таблиц нет или миграция не применена
 */
export function assertSchema(db) {
  for (const table of REQUIRED_TABLES) {
    if (!hasTable(db, table)) {
      throw new SchemaError(
        `таблица "${table}" отсутствует в базе — схема не применена; ${MIGRATION_HINT}`,
      );
    }
  }

  if (!hasTable(db, "schema_migrations")) {
    throw new SchemaError(
      `таблица "schema_migrations" отсутствует в базе — миграции не применялись; ${MIGRATION_HINT}`,
    );
  }

  const applied = new Set(
    db
      .prepare("SELECT version FROM schema_migrations")
      .all()
      .map((row) => Number(row.version)),
  );
  for (const entry of loadJournal()) {
    if (!applied.has(entry.idx)) {
      throw new SchemaError(`миграция ${entry.idx} (${entry.tag}) не применена; ${MIGRATION_HINT}`);
    }
  }
}

/**
 * Выполняет fn внутри одной транзакции: COMMIT при успехе, ROLLBACK при ошибке.
 * Одна транзакция на прогон скрипта — записи не применяются частично.
 * fn синхронный: node:sqlite работает синхронно.
 *
 * @template T
 * @param {DatabaseSync} db
 * @param {() => T} fn
 * @returns {T} результат fn
 */
export function withTransaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* транзакция уже откатилась — не маскируем исходную ошибку */
    }
    throw err;
  }
}
