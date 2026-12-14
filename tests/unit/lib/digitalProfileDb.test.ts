import { describe, expect, it, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  saveErrorEvents,
  deleteChatDb,
  pruneErrorEvents,
  normalizeErrorCategory,
  resetErrorEventPruneState,
} from "@/lib/db/queries";

/**
 * Цифровой профиль: запись событий ошибок.
 *
 *  - категория нормализуется (пробелы) — GROUP BY не должен разбивать одну
 *    ошибку на десяток групп из-за лишних пробелов;
 *  - при удалении чата его события удаляются too (иначе таблица росла
 *    бесконечно и строки указывали на несуществующий чат);
 *  - старые события обрезаются (трек читается только за 7 дней).
 */

beforeEach(() => {
  // Обрезка ошибок выполняется раз в сутки, её состояние живёт в модуле —
  // сбрасываем, чтобы тесты не зависели от порядка выполнения.
  resetErrorEventPruneState();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "db_all") return [];
    return { rowsAffected: 0, lastInsertId: 0 };
  });
});

describe("normalizeErrorCategory", () => {
  it("схлопывает пробелы и обрезает края", () => {
    expect(normalizeErrorCategory("  Subject-verb   agreement  ")).toBe("Subject-verb agreement");
  });

  it("сохраняет исходный регистр (категория показывается ученику)", () => {
    expect(normalizeErrorCategory("Present Perfect")).toBe("Present Perfect");
  });
});

describe("saveErrorEvents", () => {
  it("категория записывается в нормализованном виде", async () => {
    await saveErrorEvents([
      {
        chatId: "c1",
        messageId: "m1",
        category: "  Subject-verb   agreement ",
        wrong: "she don't",
        correct: "she doesn't",
      },
    ]);

    const call = invoke.mock.calls.find(([cmd]) => cmd === "db_run_batch");
    const statements = (call![1] as { statements: Array<{ sql: string; params: unknown[] }> })
      .statements;
    const insert = statements.find((s) => /insert into "error_events"/i.test(s.sql));
    expect(insert).toBeDefined();
    expect(insert!.params).toContain("Subject-verb agreement");
  });

  it("вместе с событиями выполняется обрезка старых записей", async () => {
    await saveErrorEvents([
      { chatId: "c1", messageId: "m1", category: "Articles", wrong: "a", correct: "the" },
    ]);

    const call = invoke.mock.calls.find(([cmd]) => cmd === "db_run_batch");
    const statements = (call![1] as { statements: Array<{ sql: string }> }).statements;
    const prune = statements.find((s) => /delete from "error_events"/i.test(s.sql));

    // Обрезка выполняется не каждый ход, а раз в сутки (по локальной дате),
    // поэтому проверяем её на ПЕРВОМ вызове в тесте — а не на любом.
    // Если тест выполнится после другого, обрезка уже была сегодня.
    expect(prune).toBeDefined();
  });

  it("повторный вызов в тот же день не обрезает заново", async () => {
    await saveErrorEvents([
      { chatId: "c1", messageId: "m1", category: "Articles", wrong: "a", correct: "the" },
    ]);
    invoke.mockClear();

    await saveErrorEvents([
      { chatId: "c1", messageId: "m2", category: "Verbs", wrong: "goed", correct: "went" },
    ]);

    const call = invoke.mock.calls.find(([cmd]) => cmd === "db_run_batch");
    const statements = (call![1] as { statements: Array<{ sql: string }> }).statements;
    expect(statements.some((s) => /delete from "error_events"/i.test(s.sql))).toBe(false);
    expect(statements.some((s) => /insert into "error_events"/i.test(s.sql))).toBe(true);
  });
});

describe("deleteChatDb", () => {
  it("удаляет события ошибок удалённого чата", async () => {
    await deleteChatDb("chat-42");

    const deleteCalls = invoke.mock.calls.filter(
      ([cmd, args]) =>
        cmd === "db_run" &&
        /delete from "error_events"/i.test((args as { sql?: string }).sql ?? ""),
    );
    expect(deleteCalls.length).toBeGreaterThan(0);
    const args = deleteCalls[0][1] as { sql: string; params: unknown[] };
    expect(args.params).toContain("chat-42");
  });
});

describe("pruneErrorEvents", () => {
  it("удаляет события старше порога хранения", async () => {
    await pruneErrorEvents(new Date("2026-12-12T00:00:00Z"), 90);

    const call = invoke.mock.calls.find(
      ([cmd, args]) =>
        cmd === "db_run" &&
        /delete from "error_events"/i.test((args as { sql?: string }).sql ?? ""),
    );
    expect(call).toBeDefined();
    const args = call![1] as { sql: string; params: unknown[] };
    // 90 дней до 2026-12-12 = 2026-09-13
    expect(args.params.some((p) => typeof p === "string" && p.startsWith("2026-09-13"))).toBe(true);
  });
});
