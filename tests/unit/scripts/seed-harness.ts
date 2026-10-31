/**
 * Общие помощники тестов CLI-скелета: запуск scripts/seed-vocab.mjs дочерним
 * процессом (без сети) и временные каталоги. Не тестовый файл — по шаблону
 * имён не попадает под include vitest (только *.test.* / *.spec.*).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const SEED_SCRIPT = path.join(ROOT, "scripts", "seed-vocab.mjs");

/** Минимальный интерфейс node:sqlite DatabaseSync, нужный фикстурам. */
interface SqliteDb {
  exec(sql: string): unknown;
}

const DRIZZLE_DIR = path.join(ROOT, "drizzle");

/** Записи drizzle-журнала, отсортированные по idx (как src/lib/db/migrate.ts). */
function loadJournal(): { idx: number; tag: string }[] {
  const journal = JSON.parse(
    readFileSync(path.join(DRIZZLE_DIR, "meta", "_journal.json"), "utf8"),
  ) as { entries: { idx: number; tag: string }[] };
  return [...journal.entries].sort((a, b) => a.idx - b.idx);
}

/**
 * Исполняет ВСЕ sql-файлы миграций из drizzle/ (без journal-учёта).
 * Журнал, а не захардкоженный файл 0000: новая миграция приложения не
 * должна ломать фикстуры тестов сида (guard assertSchema сверяется
 * с журналом целиком).
 */
export function execMigrationFiles(db: SqliteDb): void {
  for (const entry of loadJournal()) {
    db.exec(readFileSync(path.join(DRIZZLE_DIR, `${entry.tag}.sql`), "utf8"));
  }
}

/**
 * «Полностью мигрированная» БД-фикстура: все миграции приложения + записи
 * о каждой в schema_migrations — ровно то, что assertSchema считает нормой.
 */
export function applyAppMigrations(db: SqliteDb): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at INTEGER NOT NULL)",
  );
  execMigrationFiles(db);
  for (const entry of loadJournal()) {
    db.exec(
      `INSERT INTO schema_migrations (version, hash, created_at) VALUES (${entry.idx}, '${entry.tag.replace(/'/g, "''")}', 1)`,
    );
  }
}
/**
 * Кеш с ЗАПИСАННЫМИ ответами langeek (tests/unit/scripts/fixtures/langeek-cache,
 * см. SOURCES.txt внутри). runSeed подставляет его дочернему процессу вместе с
 * SEED_VOCAB_OFFLINE=1 — unit-прогоны никогда не ходят в сеть (F2).
 */
export const LANGEEK_FIXTURE_CACHE = path.join(
  ROOT,
  "tests",
  "unit",
  "scripts",
  "fixtures",
  "langeek-cache",
);

/**
 * Recorded langeek responses are scraped web pages and are NOT redistributed
 * with this repository (see NOTICE). Populate the fixture cache locally to run
 * the vocab-seeder suites — tests that need it skip otherwise.
 */
export const HAS_LANGEEK_FIXTURES = existsSync(LANGEEK_FIXTURE_CACHE);

export interface SeedRunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface SeedRunOptions {
  /** Дополнительные переменные окружения дочернего процесса (перекрывают базовые). */
  env?: Record<string, string>;
  /**
   * Разрешить опциональный Qwen-фолбэк (F3): добавляет --llm. По умолчанию
   * false, иначе юнит-прогоны попытаются запустить настоящий llama-server.
   * Тесты обогащения передают llm: true + свой transport
   * (SEED_VOCAB_QWEN_TRANSPORT) — сеть и спавн остаются выключенными.
   */
  llm?: boolean;
  /**
   * Обогащение страницами слов (F6) без LLM: НЕ добавляет ни --skip-llm, ни
   * --llm — работает путь по умолчанию. Тесты передают wordpage: true +
   * предзаписанные страницы слов в SEED_VOCAB_CACHE_DIR (кеш-хиты, без сети).
   * Без обеих опций юнит-прогоны получают --skip-llm и не трогают ни сеть,
   * ни llama-server.
   */
  wordpage?: boolean;
}

/**
 * Запускает seed-vocab.mjs дочерним процессом текущим бинарём node.
 * По умолчанию добавляет --skip-llm (см. SeedRunOptions.llm/wordpage);
 * llm: true → добавляет --llm, wordpage: true → оба флага не добавляются.
 */
export function runSeed(args: string[], options: SeedRunOptions = {}): SeedRunResult {
  const finalArgs = [...args];
  const hasSkip = finalArgs.includes("--skip-llm");
  if (!options.llm && !options.wordpage && !hasSkip) finalArgs.push("--skip-llm");
  if (options.llm && !finalArgs.includes("--llm") && !hasSkip) finalArgs.push("--llm");
  const res = spawnSync(process.execPath, [SEED_SCRIPT, ...finalArgs], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      // F2: записанные ответы langeek вместо сети; промах кеша — ошибка.
      SEED_VOCAB_CACHE_DIR: LANGEEK_FIXTURE_CACHE,
      SEED_VOCAB_OFFLINE: "1",
      ...options.env,
    },
  });
  if (res.error) throw res.error;
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

/** Временный каталог для БД-фикстур; чистится в afterEach тестов. */
export function makeTempDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "seed-vocab-test-"));
}

/** SHA-256 файла — для проверки «ни одной записи» байт-в-байт. */
export function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}
