import { invoke } from "@tauri-apps/api/core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import * as schema from "./schema";

type Method = "run" | "all" | "values" | "get";

/**
 * Драйвер drizzle поверх Tauri-команд db_run / db_all.
 * Контракт sqlite-proxy:
 *  - "run"   → { rows: [], rowsAffected, lastInsertId }
 *  - "all"   → { rows: [[...], [...]] }
 *  - "values"→ { rows: [[...], [...]] }
 *  - "get"   → { rows: [...одна строка...] } | { rows: undefined }
 */
async function proxy(
  sql: string,
  params: unknown[],
  method: Method,
): Promise<{ rows: any[]; rowsAffected?: number; lastInsertId?: number }> {
  if (method === "run") {
    const r = await invoke<{ rowsAffected: number; lastInsertId: number }>("db_run", {
      sql,
      params,
    });
    return { rows: [], rowsAffected: r.rowsAffected, lastInsertId: r.lastInsertId };
  }

  const rows = await invoke<unknown[][]>("db_all", { sql, params });

  if (method === "get") {
    return { rows: rows.length > 0 ? [rows[0]] : [] };
  }
  return { rows };
}

export const db = drizzle<typeof schema>(proxy, { schema });
