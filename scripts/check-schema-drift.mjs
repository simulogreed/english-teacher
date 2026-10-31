/**
 * Guard: src/lib/db/schema.ts и сгенерированные миграции drizzle/ не должны
 * расходиться. Запускает drizzle-kit generate во ВРЕМЕННОЙ копии каталога
 * drizzle/ (настоящий drizzle/ не трогается): если schema.ts изменили, а
 * `npm run db:generate` не запускали, drizzle-kit допишет новую миграцию в
 * копию — это и есть сигнал дрейфа, exit 1 с подсказкой.
 *
 * Использование: npm run db:check (входит в npm run validate).
 * Переопределения для тестов: SCHEMA_DRIFT_SCHEMA / SCHEMA_DRIFT_OUT — пути
 * от корня проекта (schema-копия должна лежать ВНУТРИ проекта, иначе
 * drizzle-kit не разрешит импорт drizzle-orm).
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DRIZZLE_KIT_BIN = path.join(ROOT, "node_modules", "drizzle-kit", "bin.cjs");

/** Все .sql-файлы каталога (имена, отсортированные). */
function listSqlFiles(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

/**
 * @returns {{ drifted: boolean, addedFiles: string[], output: string }}
 *   drifted=true — schema.ts изменили без db:generate; output всегда полный
 *   вывод drizzle-kit для диагностики.
 */
export function checkSchemaDrift(options = {}) {
  const schemaRel = path.relative(
    ROOT,
    path.resolve(ROOT, options.schema ?? process.env.SCHEMA_DRIFT_SCHEMA ?? "src/lib/db/schema.ts"),
  );
  const drizzleDir = path.resolve(
    ROOT,
    options.drizzleDir ?? process.env.SCHEMA_DRIFT_OUT ?? "drizzle",
  );

  const tmp = mkdtempSync(path.join(tmpdir(), "schema-drift-"));
  try {
    const outDir = path.join(tmp, "drizzle");
    cpSync(drizzleDir, outDir, { recursive: true });
    // drizzle-kit резолвит out/schema ОТНОСИТЕЛЬНО cwd, поэтому конфиг пишем
    // с путями от корня проекта и запускаем с cwd=ROOT.
    const configPath = path.join(tmp, "drizzle.config.ts");
    writeFileSync(
      configPath,
      [
        "export default {",
        `  schema: ${JSON.stringify(schemaRel.split(path.sep).join("/"))},`,
        `  out: ${JSON.stringify(path.relative(ROOT, outDir).split(path.sep).join("/"))},`,
        '  dialect: "sqlite",',
        "};",
        "",
      ].join("\n"),
    );

    const before = listSqlFiles(outDir);
    const run = spawnSync(process.execPath, [DRIZZLE_KIT_BIN, "generate", "--config", configPath], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 120_000,
    });
    const output = [run.stdout, run.stderr].filter(Boolean).join("\n");
    if (run.error) {
      throw run.error;
    }

    const addedFiles = listSqlFiles(outDir).filter((name) => !before.includes(name));
    if (addedFiles.length > 0) {
      return { drifted: true, addedFiles, output };
    }
    if (!output.includes("No schema changes")) {
      // Ни чистого результата, ни новой миграции — drizzle-kit упал по другой
      // причине (нет модулей, битый конфиг…): это тоже провал проверки.
      throw new Error(`drizzle-kit generate завершился неожиданно:\n${output}`);
    }
    return { drifted: false, addedFiles: [], output };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const result = checkSchemaDrift();
    if (result.drifted) {
      process.stderr.write(
        `[db:check] ДРЕЙФ СХЕМЫ: src/lib/db/schema.ts изменили, но миграции не сгенерированы.\n` +
          `drizzle-kit создал бы: ${result.addedFiles.join(", ")}\n` +
          `Запустите \`npm run db:generate\` и закоммитьте drizzle/ вместе со schema.ts.\n`,
      );
      process.exit(1);
    }
    process.stdout.write("[db:check] schema.ts и drizzle/ согласованы.\n");
  } catch (err) {
    process.stderr.write(
      `[db:check] Проверка не пройдена: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  }
}
