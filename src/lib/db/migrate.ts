import { invoke } from "@tauri-apps/api/core";
import { logger } from "../logger";
import journalJson from "../../../drizzle/meta/_journal.json";

const sqlFiles = import.meta.glob("../../../drizzle/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

interface JournalEntry {
  idx: number;
  tag: string;
}

const journal = journalJson as unknown as { entries: JournalEntry[] };

/** Префикс настоящего контент-хеша; legacy-строки старых установок хранят тег. */
const HASH_PREFIX = "fnv1a64:";

/**
 * FNV-1a (64 бит) по UTF-16 код-юнитам SQL-файла: детерминированный,
 * беззависимостный контент-хеш. Работает одинаково в webview (Tauri) и в
 * node/тестах — crypto.subtle в jsdom недоступен, а синхронность упрощает
 * валидацию. Коллизии не страшны: сравниваются длиные SQL-файлы одного набора.
 */
export function computeSqlHash(sql: string): string {
  const mask = 0xffffffffffffffffn;
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < sql.length; i++) {
    hash = ((hash ^ BigInt(sql.charCodeAt(i))) * prime) & mask;
  }
  return HASH_PREFIX + hash.toString(16).padStart(16, "0");
}

/**
 * Проверяет запись schema_migrations против текущего файла миграции.
 *
 * Правило совместимости (legacy): старые установки писали в `hash` ТЕГ
 * миграции (например `0000_nebulous_microbe`), а не хеш. Такие строки
 * ПРИНИМАЮТСЯ без сверки — проверить содержимое применённого SQL задним
 * числом нельзя, а brick-ать существующие установки нельзя. Вместо этого
 * legacy-строка «усыновляется»: в неё записывается настоящий хеш текущего
 * файла, и защита включается. Строки с настоящим хешем (`fnv1a64:…`)
 * сверяются строго: расхождение — громкая ошибка.
 */
function assertRecordedHashMatches(entry: JournalEntry, recorded: string, sql: string): void {
  const expected = computeSqlHash(sql);
  if (recorded === expected) return;

  if (recorded === entry.tag) {
    logger.info(
      "db:migrate",
      `миграция ${entry.idx} (${entry.tag}): legacy-запись без хеша, записываю текущий хеш ${expected}`,
    );
    return;
  }

  if (recorded.startsWith(HASH_PREFIX)) {
    throw new Error(
      `Миграция ${entry.idx} (${entry.tag}.sql) была изменена после применения: ` +
        `в базе записан хеш ${recorded}, в приложении — ${expected}. ` +
        `Приложение не может продолжать на изменённой схеме. ` +
        `Восстановите исходный файл миграции из репозитория или удалите файл базы, ` +
        `чтобы пройти миграцию заново (данные будут потеряны).`,
    );
  }

  throw new Error(
    `Миграция ${entry.idx} (${entry.tag}.sql): неизвестный формат записи в schema_migrations ` +
      `— «${recorded}» (ожидается тег миграции или хеш ${HASH_PREFIX}…). ` +
      `База данных повреждена; восстановите её из резервной копии.`,
  );
}

/**
 * Применяет недостающие миграции Drizzle к локальной SQLite-базе.
 * Каждая миграция выполняется в одной транзакции вместе с записью
 * версии и контент-хеша SQL в schema_migrations.
 *
 * Перед применением: (1) если в базе есть версии НОВЕЕ журнала (откат
 * версии приложения) — громкая ошибка, приложение не запускается на
 * неизвестной схеме; (2) для каждой уже применённой миграции контент-хеш
 * записи сверяется с текущим файлом — отредактированный задним числом SQL
 * не проходит молча.
 */
export async function runMigrations(): Promise<void> {
  await invoke("db_run", {
    sql: "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at INTEGER NOT NULL)",
    params: [],
  });

  const appliedRows = await invoke<unknown[][]>("db_all", {
    sql: "SELECT version, hash FROM schema_migrations",
    params: [],
  });
  const applied = new Map<number, string>(
    appliedRows.map((r) => [Number(r[0]), String(r[1] ?? "")]),
  );

  const entries = [...journal.entries].sort((a, b) => a.idx - b.idx);

  // Гард отката: в базе есть миграции, которых нет в журнале приложения.
  const maxJournalIdx = entries.length > 0 ? entries[entries.length - 1].idx : -1;
  const maxApplied = applied.size > 0 ? Math.max(...applied.keys()) : -1;
  if (maxApplied > maxJournalIdx) {
    throw new Error(
      `База данных мигрирована более новой версией приложения: в базе миграции до ` +
        `версии ${maxApplied}, а эта версия приложения знает только до ${maxJournalIdx}. ` +
        `Запуск на устаревшей схеме невозможен — установите более новую версию приложения ` +
        `или восстановите базу из резервной копии этой версии.`,
    );
  }

  const legacyRowsToUpgrade: { entry: JournalEntry; hash: string }[] = [];

  for (const entry of entries) {
    const sql = sqlFiles[`../../../drizzle/${entry.tag}.sql`];
    if (!sql) {
      throw new Error(`Файл миграции не найден: ${entry.tag}.sql`);
    }

    const recorded = applied.get(entry.idx);
    if (recorded !== undefined) {
      assertRecordedHashMatches(entry, recorded, sql);
      if (recorded === entry.tag) {
        legacyRowsToUpgrade.push({ entry, hash: computeSqlHash(sql) });
      }
      continue;
    }

    const hash = computeSqlHash(sql).replace(/'/g, "''");
    await invoke("db_exec_batch", {
      statements: [
        sql,
        `INSERT INTO schema_migrations (version, hash, created_at) VALUES (${entry.idx}, '${hash}', ${Date.now()})`,
      ],
    });
  }

  for (const { entry, hash } of legacyRowsToUpgrade) {
    try {
      await invoke("db_run", {
        sql: "UPDATE schema_migrations SET hash = ? WHERE version = ?",
        params: [hash, entry.idx],
      });
    } catch (err) {
      // Усыновление legacy-строки не критично: защита включится при следующем
      // старте, а установка не должна вспыхивать из-за него.
      logger.warn("db:migrate", `не удалось обновить legacy-хеш ${entry.tag}: ${String(err)}`);
    }
  }

  await backfillSrsDueAt();
}

/**
 * Одноразовый бэкфилл SRS (миграция 0001): слова, которые уже изучались
 * (mastery > 0), но не имеют due_at, попадают в очередь повторений сразу —
 * датой последнего просмотра (или «сегодня», если её нет). Новые карточки
 * (mastery = 0) остаются вне расписания до первого повторения. Идемпотентно:
 * после первого прогона условие WHERE не срабатывает.
 */
async function backfillSrsDueAt(): Promise<void> {
  try {
    await invoke("db_run", {
      sql: `UPDATE user_vocabulary_progress
            SET due_at = COALESCE(last_reviewed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            WHERE due_at IS NULL AND mastery > 0`,
      params: [],
    });
  } catch (err) {
    // Бэкфилл не должен ломать загрузку приложения: расписание просто
    // стартует с первого повторения каждой карточки.
    logger.warn("db:migrate", `бэкфилл due_at не выполнен: ${String(err)}`);
  }
}
