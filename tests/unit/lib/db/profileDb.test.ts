import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { upsertProfileDb, ensureLocalProfile } from "@/lib/db/queries";

/**
 * Профиль пишется в SQLite в двух видах: полный JSON (profile_data) —
 * источник истины, и зеркало в структурированных колонках. Раньше
 * структурированные колонки не заполнялись, и данные в них расходились
 * с profile_data (в частности, после сброса уровня).
 */

describe("upsertProfileDb: профиль сохраняется в обоих видах", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_all") return [];
      return { rowsAffected: 0, lastInsertId: 0 };
    });
  });

  it("заполняет структурированные колонки зеркалом профиля", async () => {
    const profile = {
      name: "Иван",
      onboardingCompleted: true,
      cefr: { current: "B1", target: "B2" },
      goals: [{ name: "IELTS / TOEFL" }],
      weeklyActivity: [{ date: "2026-01-01", status: "done" }],
      stats: { totalHours: 12, accuracy: 78 },
    };

    await upsertProfileDb(profile);

    const call = invoke.mock.calls.find(
      ([cmd, args]) =>
        cmd === "db_run" && /update "profiles"/i.test((args as { sql?: string }).sql ?? ""),
    );
    expect(call).toBeDefined();

    const args = call![1] as { sql: string; params: unknown[] };
    expect(args.sql).toContain('"cefr_level"');
    expect(args.sql).toContain('"target_level"');
    expect(args.sql).toContain('"onboarding_completed"');
    expect(args.sql).toContain('"goals"');
    expect(args.sql).toContain('"weekly_activity"');
    expect(args.sql).toContain('"stats"');

    // Значения колонок соответствуют профилю.
    const flat = args.params.map((p) => JSON.stringify(p)).join("|");
    expect(flat).toContain("B1");
    expect(flat).toContain("B2");
    expect(flat).toContain("IELTS");
  });

  it("после сброса уровня зеркало показывает сброшенное состояние", async () => {
    await upsertProfileDb({
      name: "Иван",
      onboardingCompleted: false,
      cefr: { current: "B1", target: "B2" },
    });

    const call = invoke.mock.calls.find(
      ([cmd, args]) =>
        cmd === "db_run" && /update "profiles"/i.test((args as { sql?: string }).sql ?? ""),
    );
    const args = call![1] as { sql: string; params: unknown[] };
    // mode: "boolean" — drizzle сериализует false как 0
    expect(args.params).toContain(0);
  });

  it("ensureLocalProfile создаёт строку профиля без выдуманного уровня", async () => {
    await ensureLocalProfile();
    const call = invoke.mock.calls.find(
      ([cmd, args]) =>
        cmd === "db_run" && /insert into "profiles"/i.test((args as { sql?: string }).sql ?? ""),
    );
    expect(call).toBeDefined();

    // Уровень до онбординга неизвестен: дефолт схемы "A1" выглядел бы
    // как «ученик уровня A1», поэтому пишем null.
    const args = call![1] as { sql: string; params: unknown[] };
    expect(args.params).toContain(null);
    expect(args.params).not.toContain("A1");
  });
});
