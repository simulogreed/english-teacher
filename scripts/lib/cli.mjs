/**
 * Разбор CLI-флагов scripts/seed-vocab.mjs: --level/--limit/--dry-run/--skip-llm/
 * --llm/--llm-batch/--db/--verify/--help. Чистый модуль без побочных эффектов и
 * записи в БД — любой невалидный флаг приводит к CliError до того, как точка
 * входа откроет файл базы (AC-7). Импортируется и из скрипта, и из тестов.
 *
 * F6: phonetic/synonyms по умолчанию берутся со страницы слова langeek;
 * --llm включает опциональный фолбэк локальной Qwen (по умолчанию ВЫКЛ —
 * без флага llama-server не спрашивается вообще, AC-10), --skip-llm
 * отключает обогащение целиком (прежнее поведение, отладка).
 */
import { parseArgs } from "node:util";

/** Уровни CEFR, которые умеет скрипт (категории langeek.co). */
export const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];

const USAGE = [
  "Заливка словаря CEFR в SQLite-файл приложения (langeek.co + локальная Qwen).",
  "",
  "Использование:",
  "  node scripts/seed-vocab.mjs --level <уровень> [опции]",
  "",
  "Опции:",
  "  --level <уровень>  уровень CEFR (обязательный): A1, A2, B1, B2, C1, C2",
  "  --limit <n>        ограничить количество карточек (для отладки)",
  "  --dry-run          ничего не писать в БД, только показать план",
  "  --skip-llm         пропустить обогащение целиком (страницы слов и Qwen;",
  "                     phonetic/synonyms останутся пустыми — отладка)",
  "  --llm              опциональный фолбэк локальной Qwen для слов, где страница",
  "                     слова не дала синонимов (по умолчанию выкл.: без флага",
  "                     llama-server не запрашивается вообще)",
  "  --llm-batch <n>    размер батча обогащения Qwen (по умолчанию 8)",
  "  --db <путь>        путь к файлу БД (по умолчанию — БД приложения)",
  "  --verify           только проверить залитый уровень (sqlite-запросы, без записи);",
  "                     exit 0 только если все проверки OK (см. scripts/AGENTS.md)",
  "  -h, --help         показать эту справку",
  "",
].join("\n");

/** Ошибка разбора аргументов: скрипт завершается с exit-кодом 1 до открытия БД. */
export class CliError extends Error {
  constructor(message) {
    super(message);
    this.name = "CliError";
  }
}

/** Текст --help. */
export function formatUsage() {
  return USAGE;
}

/**
 * Разбирает argv (без node и пути скрипта) в структурированные опции.
 * Бросает CliError с понятным сообщением при любом невалидном флаге:
 * неизвестная опция, отсутствующий/неизвестный --level, некорректный --limit.
 *
 * @param {string[]} argv
 * @returns {{
 *   help: boolean,
 *   level: string | null,
 *   limit: number | null,
 *   dryRun: boolean,
 *   skipLlm: boolean,
 *   llm: boolean,
 *   llmBatch: number | null,
 *   db: string | null,
 *   verify: boolean,
 * }}
 */
export function parseCliArgs(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      allowPositionals: false,
      options: {
        level: { type: "string" },
        limit: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        "skip-llm": { type: "boolean", default: false },
        llm: { type: "boolean", default: false },
        "llm-batch": { type: "string" },
        db: { type: "string" },
        verify: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
  } catch (err) {
    // node:util бросает свой текст («Unknown option '--bogus'» и т.п.) — сохраняем его.
    throw new CliError(`некорректные аргументы: ${err?.message ?? err}; см. --help`);
  }

  if (values.help) {
    return {
      help: true,
      level: null,
      limit: null,
      dryRun: false,
      skipLlm: false,
      llm: false,
      llmBatch: null,
      db: null,
      verify: false,
    };
  }

  if (values.level === undefined || values.level === "") {
    throw new CliError(
      `не указан обязательный флаг --level; допустимые уровни: ${LEVELS.join(", ")}`,
    );
  }

  const level = String(values.level).toUpperCase();
  if (!LEVELS.includes(level)) {
    throw new CliError(
      `неизвестный уровень "${values.level}"; допустимые уровни: ${LEVELS.join(", ")}`,
    );
  }

  let limit = null;
  if (values.limit !== undefined) {
    if (!/^\d+$/.test(values.limit) || Number(values.limit) < 1) {
      throw new CliError(`--limit должен быть целым числом больше 0, получено "${values.limit}"`);
    }
    limit = Number(values.limit);
  }

  if (values.db !== undefined && values.db.trim() === "") {
    throw new CliError("--db требует непустой путь к файлу базы");
  }

  let llmBatch = null;
  if (values["llm-batch"] !== undefined) {
    if (!/^\d+$/.test(values["llm-batch"]) || Number(values["llm-batch"]) < 1) {
      throw new CliError(
        `--llm-batch должен быть целым числом больше 0, получено "${values["llm-batch"]}"`,
      );
    }
    llmBatch = Number(values["llm-batch"]);
  }

  return {
    help: false,
    level,
    limit,
    dryRun: values["dry-run"],
    skipLlm: values["skip-llm"],
    llm: values.llm,
    llmBatch,
    db: values.db ?? null,
    verify: values.verify,
  };
}
