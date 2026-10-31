// @vitest-environment node
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// Чистый .mjs-модуль без side effects — импортируется напрямую (.ts-обёртка,
// потому что vitest не подбирает *.mjs как тесты).
import { CliError, LEVELS, parseCliArgs } from "../../../scripts/lib/cli.mjs";
import { makeTempDir, runSeed } from "./seed-harness";

const TEMP_DIRS: string[] = [];

afterEach(() => {
  for (const dir of TEMP_DIRS.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDbPath(): string {
  const dir = makeTempDir();
  TEMP_DIRS.push(dir);
  return path.join(dir, "test.db");
}

describe("parseCliArgs", () => {
  it("разбирает все поддерживаемые флаги", () => {
    const opts = parseCliArgs([
      "--level",
      "A1",
      "--limit",
      "25",
      "--dry-run",
      "--skip-llm",
      "--llm",
      "--db",
      "/tmp/custom.db",
      "--verify",
    ]);
    expect(opts).toEqual({
      help: false,
      level: "A1",
      limit: 25,
      dryRun: true,
      skipLlm: true,
      llm: true,
      llmBatch: null,
      db: "/tmp/custom.db",
      verify: true,
    });
  });

  it("необязательные флаги имеют значения по умолчанию", () => {
    expect(parseCliArgs(["--level", "B2"])).toEqual({
      help: false,
      level: "B2",
      limit: null,
      dryRun: false,
      skipLlm: false,
      llm: false,
      llmBatch: null,
      db: null,
      verify: false,
    });
  });

  it("--llm выключен по умолчанию (AC-10: без флага llama-server не нужен)", () => {
    expect(parseCliArgs(["--level", "A1"]).llm).toBe(false);
    expect(parseCliArgs(["--level", "A1", "--llm"]).llm).toBe(true);
    expect(parseCliArgs(["--help"]).llm).toBe(false);
  });

  it("--help не требует --level", () => {
    expect(parseCliArgs(["--help"]).help).toBe(true);
    expect(parseCliArgs(["-h"]).help).toBe(true);
  });

  it("без --level — понятная ошибка со списком допустимых уровней", () => {
    expect(() => parseCliArgs([])).toThrow(CliError);
    expect(() => parseCliArgs([])).toThrow(/--level/);
    expect(() => parseCliArgs([])).toThrow(new RegExp(LEVELS.join(", ")));
  });

  it("неизвестный уровень — ошибка с указанием значения и допустимых уровней", () => {
    let err: unknown = null;
    try {
      parseCliArgs(["--level", "X9"]);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CliError);
    const message = String((err as Error).message);
    expect(message).toContain("X9");
    expect(message).toContain(LEVELS.join(", "));
  });

  it("неизвестная опция — CliError", () => {
    expect(() => parseCliArgs(["--level", "A1", "--bogus"])).toThrow(CliError);
    expect(() => parseCliArgs(["--level", "A1", "--bogus"])).toThrow(/--bogus/);
  });

  it("значение без уровня (--level без аргумента) — CliError", () => {
    expect(() => parseCliArgs(["--level"])).toThrow(CliError);
  });

  it("некорректный --limit — ошибка", () => {
    expect(() => parseCliArgs(["--level", "A1", "--limit", "0"])).toThrow(/--limit/);
    expect(() => parseCliArgs(["--level", "A1", "--limit", "abc"])).toThrow(/--limit/);
  });
});

describe("seed-vocab.mjs: некорректные флаги (AC-7)", () => {
  it("неизвестный уровень → exit ≠ 0, понятная ошибка, ни одной записи", () => {
    const dbPath = tempDbPath();
    const run = runSeed(["--level", "X9", "--db", dbPath]);

    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("[seed-vocab] ERROR:");
    expect(run.stderr).toContain("X9");
    expect(run.stderr).toContain(LEVELS.join(", "));
    // Разбор падает до открытия БД — файл базы даже не создаётся.
    expect(existsSync(dbPath)).toBe(false);
  });

  it("неизвестный флаг → exit ≠ 0 и имя флага в ошибке, БД не создаётся", () => {
    const dbPath = tempDbPath();
    const run = runSeed(["--level", "A1", "--bogus", "--db", dbPath]);

    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("--bogus");
    expect(existsSync(dbPath)).toBe(false);
  });

  it("без --level → exit ≠ 0 с подсказкой, БД не создаётся", () => {
    const dbPath = tempDbPath();
    const run = runSeed(["--db", dbPath]);

    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("--level");
    expect(existsSync(dbPath)).toBe(false);
  });

  it("--help → exit 0 и справка", () => {
    const run = runSeed(["--help"]);

    expect(run.status).toBe(0);
    expect(run.stdout).toContain("--level");
    expect(run.stdout).toContain("--llm");
    expect(run.stderr).toBe("");
  });
});
