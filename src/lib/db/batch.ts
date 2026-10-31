import { invoke } from "@tauri-apps/api/core";

/** Одно параметризованное выражение для транзакции db_run_batch. */
export interface DbStatement {
  sql: string;
  params?: unknown[];
}

/**
 * Выполняет список `{ sql, params }` в ОДНОЙ транзакции (Rust-команда
 * `db_run_batch`): BEGIN … COMMIT, при любой ошибке — откат, частичных
 * записей не остаётся. В отличие от последовательных `db_run` здесь нельзя
 * «поймать» шаг 2 после записанного шага 1.
 *
 * Параметры без значения нормализуются в `[]` — Rust-сторона ждёт
 * `Vec<Value>` на каждый элемент.
 */
export async function runDbBatch(statements: DbStatement[]): Promise<void> {
  await invoke("db_run_batch", {
    statements: statements.map(({ sql, params }) => ({ sql, params: params ?? [] })),
  });
}
