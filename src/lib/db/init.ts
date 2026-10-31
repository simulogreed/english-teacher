import { runMigrations } from "./migrate";
import { ensureLocalProfile } from "./queries";

let initPromise: Promise<void> | null = null;

/**
 * Инициализация локальной БД: миграции + гарантия профиля.
 * Одиночный промис — повторные/параллельные вызовы (StrictMode)
 * не запускают миграции дважды.
 */
export function initLocalDatabase(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await runMigrations();
      await ensureLocalProfile();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}
