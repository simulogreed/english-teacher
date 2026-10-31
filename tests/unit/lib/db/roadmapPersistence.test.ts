// @vitest-environment node
/**
 * P1-1: CEFR ученика должен переживать сохранение плана. Дорожная карта
 * кладётся в SQLite через createRoadmapDb и читается fetchRoadmaps —
 * на реальной :memory: SQLite, миграции накатывают runMigrations() (тот же
 * harness, что tests/unit/lib/db/migrate.test.ts).
 */
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { runMigrations } from "@/lib/db/migrate";
import { createRoadmapDb, fetchRoadmaps } from "@/lib/db/queries";
import type { Roadmap, RoadmapUnit } from "@/types/roadmap";

function createFakeInvoke(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "db_run") {
      const result = db.prepare(args.sql as string).run(...((args.params ?? []) as never[]));
      return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
    }
    if (cmd === "db_all") {
      const rows = db.prepare(args.sql as string).all(...((args.params ?? []) as never[]));
      return rows.map((row) => Object.values(row));
    }
    if (cmd === "db_exec_batch") {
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
  });
  return db;
}

let db: DatabaseSync;

beforeEach(() => {
  invoke.mockReset();
  db = createFakeInvoke();
});

const UNITS: RoadmapUnit[] = [
  {
    id: "u1",
    title: "Unit 1",
    description: "Первый урок",
    suggestedTopics: ["Present Simple"],
    order: 0,
    status: "in_progress",
    type: "lesson",
  },
];

function roadmapOf(cefrLevel: string): Roadmap {
  return {
    id: "rm-1",
    chatId: "chat-1",
    goal: "Ехать в отпуск",
    level: "beginner",
    cefrLevel,
    units: UNITS,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

describe("roadmap cefrLevel: сохранение и чтение (P1-1)", () => {
  beforeEach(async () => {
    // runMigrations на пустой БД каждый раз: свежая установка платит миграции.
    await runMigrations();
    // FK-ссылки плана: пользователь и чат должны существовать.
    db.exec("INSERT INTO profiles (id) VALUES ('local')");
    db.exec("INSERT INTO chats (id, user_id) VALUES ('chat-1', 'local')");
  });

  it("миграция создаёт колонку cefr_level на свежей БД", async () => {
    await runMigrations();

    const columns = db.prepare("PRAGMA table_info(roadmaps)").all() as unknown as Array<{
      name: string;
    }>;
    expect(columns.map((c) => c.name)).toContain("cefr_level");
  });

  it("createRoadmapDb → fetchRoadmaps сохраняет cefrLevel 'A2'", async () => {
    await runMigrations();

    await createRoadmapDb(roadmapOf("A2"));

    const [loaded] = await fetchRoadmaps();
    expect(loaded).toBeDefined();
    expect(loaded.cefrLevel).toBe("A2");
    expect(loaded.level).toBe("beginner"); // целевой ярлык не подменяет CEFR
    expect(loaded.units).toEqual(UNITS);
  });

  it("onConflictDoUpdate: повторное сохранение обновляет cefrLevel", async () => {
    await runMigrations();

    await createRoadmapDb(roadmapOf("A2"));
    await createRoadmapDb(roadmapOf("B1"));

    const [loaded] = await fetchRoadmaps();
    expect(loaded.cefrLevel).toBe("B1");
  });
});
