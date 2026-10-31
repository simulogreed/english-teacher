// @vitest-environment node
/**
 * scripts/check-schema-drift.mjs — гард «schema.ts и drizzle/ не разошлись»,
 * встроенный в npm run validate. Проверяет оба исхода на реальном drizzle-kit:
 * чистое состояние (no-op) и смоделированный дрейф (столбец добавили в копию
 * schema.ts без db:generate → появляется новая миграция).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
// Чистый .mjs-модуль без side effects (isMain-guard) — импортируется напрямую.
import { checkSchemaDrift } from "../../../scripts/check-schema-drift.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SCHEMA_PATH = path.join(ROOT, "src", "lib", "db", "schema.ts");

const TEMP_DIRS: string[] = [];

afterEach(() => {
  for (const dir of TEMP_DIRS.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Каталог для временной копии schema.ts: drizzle-kit резолвит импорты
 * drizzle-orm от положения файла, поэтому копия должна лежать ВНУТРИ
 * проекта (node_modules/.cache — в .gitignore).
 */
function makeTempSchemaDir(): string {
  const cacheDir = path.join(ROOT, "node_modules", ".cache");
  mkdirSync(cacheDir, { recursive: true });
  const dir = mkdtempSync(path.join(cacheDir, "schema-drift-test-"));
  TEMP_DIRS.push(dir);
  return dir;
}

/** Копия schema.ts с добавленным столбцом — типичный «забыли db:generate». */
function makeDriftedSchema(): string {
  const dir = makeTempSchemaDir();
  const original = readFileSync(SCHEMA_PATH, "utf8");
  const drifted = original.replace(
    /sortOrder: integer\("sort_order"\)\.default\(0\),/,
    'sortOrder: integer("sort_order").default(0),\n  driftProbe: text("drift_probe"),',
  );
  expect(drifted).not.toBe(original); // замена обязана случиться
  const file = path.join(dir, "schema.ts");
  writeFileSync(file, drifted);
  return file;
}

describe("checkSchemaDrift", () => {
  it("schema.ts и drizzle/ согласованы — дрейфа нет", () => {
    const result = checkSchemaDrift();
    expect(result.drifted).toBe(false);
    expect(result.addedFiles).toEqual([]);
  }, 120_000);

  it("изменённый schema.ts без db:generate — дрейф обнаружен, названа недостающая миграция", () => {
    const result = checkSchemaDrift({ schema: makeDriftedSchema() });
    expect(result.drifted).toBe(true);
    expect(result.addedFiles).toHaveLength(1);
    // Номер следующей миграции зависит от набора drizzle/ (сейчас 0004+, F1
    // добавила error_events как 0004) — проверяем только форму тега.
    expect(result.addedFiles[0]).toMatch(/^000\d_.*\.sql$/);
  }, 120_000);
});
