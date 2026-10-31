import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Обёртка db_run_batch (src/lib/db/batch.ts): список { sql, params }
 * пересекает IPC одной командой и выполняется Rust-стороной в одной
 * транзакции. jsdom не имеет IPC — invoke замокан.
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { runDbBatch, type DbStatement } from "@/lib/db/batch";

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
});

describe("runDbBatch", () => {
  it("передаёт список { sql, params } в db_run_batch как есть", async () => {
    const statements: DbStatement[] = [
      { sql: 'insert into "t" ("a") values (?)', params: [1] },
      { sql: 'update "t" set "a" = ?', params: ["значение"] },
    ];

    await runDbBatch(statements);

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("db_run_batch", { statements });
  });

  it("параметры без значения нормализуются в [] (контракт Rust Vec<Value>)", async () => {
    await runDbBatch([{ sql: 'delete from "t"' }]);

    expect(invoke).toHaveBeenCalledWith("db_run_batch", {
      statements: [{ sql: 'delete from "t"', params: [] }],
    });
  });

  it("пустой список уходит как есть (Rust выполнит пустую транзакцию)", async () => {
    await runDbBatch([]);

    expect(invoke).toHaveBeenCalledWith("db_run_batch", { statements: [] });
  });

  it("пробрасывает ошибку транзакции из бэкенда без подмены", async () => {
    invoke.mockRejectedValueOnce(new Error("execute [insert…]: constraint failed"));

    await expect(runDbBatch([{ sql: 'insert into "t" values (1)', params: [] }])).rejects.toThrow(
      "constraint failed",
    );
  });
});
