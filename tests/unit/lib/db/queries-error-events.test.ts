import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Трек ошибок разговора (AC-1, слой queries): ошибки в БД пишутся ОДНОЙ
 * пакетной транзакцией db_run_batch — один IPC-вызов на реплику, а не INSERT
 * на каждое событие. Реплика без ошибок (пустой список) БД не трогает.
 * jsdom не имеет IPC, поэтому invoke замокан (@tauri-apps/api/core).
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { saveErrorEvents, type ErrorEventInput } from "@/lib/db/queries";

interface BatchStatement {
  sql: string;
  params?: unknown[];
}

const batchCalls = () =>
  invoke.mock.calls.filter(([cmd]) => cmd === "db_run_batch") as Array<
    [string, { statements: BatchStatement[] }]
  >;

const statements = () => batchCalls().flatMap(([, a]) => a.statements);

describe("saveErrorEvents", () => {
  beforeEach(() => {
    invoke.mockReset();
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_run_batch") return null;
      return undefined;
    });
  });

  it("ошибки одной реплики пишутся одной транзакцией, по записи на событие", async () => {
    const events: ErrorEventInput[] = [
      {
        chatId: "chat-1",
        messageId: "m1",
        category: "Irregular verb",
        wrong: "I goed to school",
        correct: "I went to school",
      },
      {
        chatId: "chat-1",
        messageId: "m1",
        category: "Subject-verb agreement",
        wrong: "he go",
        correct: "he goes",
      },
    ];

    await saveErrorEvents(events);

    // Одна транзакция на реплику — сколько бы ошибок в ней ни было.
    expect(batchCalls()).toHaveLength(1);
    const inserts = statements().filter((s) => s.sql.includes('insert into "error_events"'));
    expect(inserts).toHaveLength(2);
    for (const s of inserts) {
      // id, chat_id, message_id, category, wrong, correct, created_at
      // ($defaultFn подставляется на стороне запроса, в params остаётся 7-м)
      expect(s.params?.length).toBe(7);
      expect(s.params?.[6]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }
    // Категории доезжают до параметров: свободная строка, не enum.
    expect(inserts[0]?.params?.[3]).toBe("Irregular verb");
    expect(inserts[1]?.params?.[3]).toBe("Subject-verb agreement");
  });

  it("категория, wrong и correct попадают в параметры записи", async () => {
    await saveErrorEvents([
      {
        chatId: "chat-1",
        messageId: "m2",
        category: "Irregular verb",
        wrong: "I goed",
        correct: "I went",
      },
    ]);

    const [stmt] = statements();
    expect(stmt.params).toContain("Irregular verb");
    expect(stmt.params).toContain("I goed");
    expect(stmt.params).toContain("I went");
    expect(stmt.params).toContain("m2");
    expect(stmt.params).toContain("chat-1");
  });

  it("реплика без ошибок не пишет в БД вовсе", async () => {
    await saveErrorEvents([]);

    expect(invoke).not.toHaveBeenCalled();
  });

  it("chatId/messageId без значения сохраняются как null", async () => {
    await saveErrorEvents([
      {
        chatId: null,
        messageId: null,
        category: "Articles",
        wrong: "a apple",
        correct: "an apple",
      },
    ]);

    const [stmt] = statements();
    expect(stmt.params).toContain(null);
  });
});
