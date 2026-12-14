// ─────────────────────────────────────────────────────────────────────────────
// WDIO-конфиг LLM e2e-прогона: реальное Tauri-приложение (debug-бинарь со
// встроенным WebDriver-сервером, @wdio/tauri-service provider 'embedded').
//
// Запуск:  npm run test:e2e        (см. e2e/README.md)
//
// Герметичность прогона:
//  - onPrepare: бэкап БД приложения + регенерация фикстуры профиля;
//  - внутри spec: снимок/откат localStorage;
//  - onComplete: восстановление БД из бэкапа (тестовые чаты не остаются).
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IDENTIFIER = "com.english-teacher.app";
/** Маркер успеха из after() — приложение остаётся открытым для проверки. */
const KEEP_OPEN = path.join(ROOT, "e2e", ".keep-open");

/**
 * Каталог данных приложения. По умолчанию — стандартный app_data_dir
 * Tauri. Переопределяется переменной ENGLISH_TEACHER_DATA_DIR (тот же
 * механизм, что и в приложении — см. src-tauri/src/paths.rs): нужен,
 * когда каталог по умолчанию недоступен для записи (sandbox/CI).
 */
const APP_DATA = process.env.ENGLISH_TEACHER_DATA_DIR
  ? path.resolve(process.env.ENGLISH_TEACHER_DATA_DIR)
  : process.platform === "darwin"
    ? path.join(os.homedir(), "Library", "Application Support", IDENTIFIER)
    : process.platform === "win32"
      ? path.join(os.homedir(), "AppData", "Local", IDENTIFIER)
      : path.join(os.homedir(), ".local", "share", IDENTIFIER);

const DB = path.join(APP_DATA, "english-teacher.db");
const DB_BAK = `${DB}.e2e-backup`;
/** Маркер «прогон не восстановил БД» — следующий запуск откатит БД сам. */
const DB_DIRTY = `${DB_BAK}.dirty`;
const BINARY = path.join(ROOT, "src-tauri", "target", "debug", "english-teacher");

function backupDb(): void {
  for (const suffix of ["", "-wal", "-shm"]) {
    const src = `${DB}${suffix}`;
    const dst = `${DB_BAK}${suffix}`;
    if (fs.existsSync(src)) fs.copyFileSync(src, dst);
  }
}

function restoreDb(): void {
  if (!fs.existsSync(DB_BAK)) return;
  // Откат: удаляем текущие файлы (включая WAL/SHM) и возвращаем бэкап.
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      if (fs.existsSync(`${DB}${suffix}`)) fs.rmSync(`${DB}${suffix}`);
    } catch {
      /* файл может быть занят — попробуем ниже ещё раз */
    }
  }
  fs.copyFileSync(DB_BAK, DB);
  for (const suffix of ["-wal", "-shm"]) {
    if (fs.existsSync(`${DB_BAK}${suffix}`)) {
      fs.copyFileSync(`${DB_BAK}${suffix}`, `${DB}${suffix}`);
    }
  }
}

function generateProfileFixture(): void {
  const r = spawnSync("npx", ["vite-node", "e2e/fixtures/generate-profile.ts"], {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });
  if (r.status !== 0) {
    throw new Error("не удалось сгенерировать e2e/fixtures/profile.json");
  }
}

/**
 * Оставляет приложение открытым после УСПЕШНОГО прогона.
 *
 * config.onComplete выполняется до service.onComplete (убийства приложения) —
 * поэтому запускаем detached-помощника: он ждёт смерти оригинального процесса
 * (его убьёт сервис по SIGTERM) и поднимает бинарь заново. Откат БД при этом
 * пропускается — чаты остаются для ручной проверки; маркер DB_DIRTY сохраняется,
 * и следующий запуск сам вычистит тестовые данные.
 */
function keepAppOpen(): void {
  const script = [
    // Ждём, пока wdio-сервис убьет оригинальный процесс (SIGTERM → exit).
    `for i in $(seq 1 30); do pgrep -x english-teacher >/dev/null 2>&1 || break; sleep 1; done`,
    `pkill -x english-teacher >/dev/null 2>&1`,
    `sleep 1`,
    `exec "${BINARY}"`,
  ].join("; ");
  const child = spawn("sh", ["-c", script], { detached: true, stdio: "ignore" });
  child.unref();
  console.log(
    `[e2e] приложение будет оставлено открытым для проверки чатов (${BINARY}).` +
      "\n[e2e] Следующий запуск test:e2e перенесёт прошедшие кейсы (чат сохранится) и удалит остальные тестовые чаты." +
      "\n[e2e] Полный чистый прогон: E2E_FRESH=1 npm run test:e2e. Закрыть сейчас: pkill -x english-teacher",
  );
}

/** Журнал прошлого прогона (см. e2e/lib/profile.ts) — основа resume. */
const LAST_RUN = path.join(ROOT, "e2e", ".last-run.json");

/**
 * Убивает приложение, оставшееся открытым после прошлого прогона (keep-open).
 * Обязательно ДО файловых операций с БД и до старта новой инстанции: живой
 * процесс держит тестовые чаты в памяти и перезаписывает localStorage/БД
 * поверх зачистки — именно из-за него «история не очищается в начале e2e».
 */
function killLeftoverApp(): void {
  const alive = () => spawnSync("pgrep", ["-x", "english-teacher"]).status === 0;
  if (!alive()) return;
  console.log("[e2e] найден живой процесс english-teacher (keep-open прошлого прогона) — завершаю");
  spawnSync("pkill", ["-x", "english-teacher"]);
  for (let i = 0; i < 100 && alive(); i++) {
    spawnSync("sleep", ["0.1"]);
  }
  if (alive()) {
    // SIGTERM проигнорирован — давим SIGKILL, иначе SQLite-файлы останутся заняты.
    spawnSync("pkill", ["-9", "-x", "english-teacher"]);
    for (let i = 0; i < 50 && alive(); i++) {
      spawnSync("sleep", ["0.1"]);
    }
  }
  if (alive()) {
    throw new Error(
      "не удалось завершить процесс english-teacher прошлого прогона — закройте его вручную",
    );
  }
}

/** Читает журнал прошлого прогона (для решения: файловый откат БД или resume). */
function lastRunExists(): boolean {
  try {
    return fs.existsSync(LAST_RUN);
  } catch {
    return false;
  }
}

const CONF_DIR = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  runner: "local",
  specs: [path.join(CONF_DIR, "specs", "**", "*.e2e.ts")],
  maxInstances: 1,
  waitforTimeout: 120_000,
  connectionRetryTimeout: 300_000,
  connectionRetryCount: 1,
  // info: ловим логи приложения (stderr паник/диагностику) через captureBackendLogs.
  logLevel: "info",
  // Capabilities для embedded WebDriver (@wdio/tauri-service сам подставит порт).
  // Важно: browserName НЕ указываем — сервис сам подставит 'tauri'.
  capabilities: [
    {
      "wdio:tauriServiceOptions": {
        binary: BINARY,
        args: [],
      },
    },
  ],
  services: [
    [
      "@wdio/tauri-service",
      {
        driverProvider: "embedded",
        appBinaryPath: BINARY,
        // Первый boot приложения грузит модель — даём запас.
        startTimeout: 300_000,
        commandTimeout: 120_000,
        // Каталог данных приложения для прогона. По умолчанию —
        // ~/Library/Application Support/com.english-teacher.app; на CI и в
        // песочницах он может быть недоступен для записи, и приложение
        // падает с «readonly database». Переопределяем переменной окружения
        // (см. src-tauri/src/paths.rs).
        env: {
          ...(process.env.ENGLISH_TEACHER_DATA_DIR
            ? { ENGLISH_TEACHER_DATA_DIR: process.env.ENGLISH_TEACHER_DATA_DIR }
            : {}),
        },
        // Фокус-хук ждёт __TAURI_INTERNALS__ 5с перед КАЖДОЙ командой.
        // Нам он не нужен — автоматизация не требует фокуса окна.
        // Отключение убирает 5-секундные задержки и предотвращает гонку
        // с applyWdioShim (который тоже использует browser.execute).
        focusHook: false,
        // stdout/stderr приложения (panic, [e2e-diag]) — прямо в лог wdio.
        captureBackendLogs: true,
        backendLogLevel: "info",
      },
    ],
  ],
  framework: "mocha",
  mochaOpts: {
    ui: "bdd",
    timeout: 1_800_000, // 30 мин на кейс — LLM может думать долго
  },
  reporters: ["spec"],

  onPrepare(): void {
    if (!fs.existsSync(BINARY)) {
      throw new Error(`нет debug-бинаря ${BINARY} — соберите: npx tauri build --debug --no-bundle`);
    }
    // Сначала убираем живой процесс прошлого прогона (keep-open): он держит
    // файлы БД и localStorage и конкурировал бы с новой инстанцией.
    killLeftoverApp();
    // Самолечение после упавшего прогона: маркер говорит, что onComplete не
    // восстановил БД. Откатываем из ПРОШЛОГО бэкапа до снятия нового — НО
    // если прошлый прогон оставил чаты для просмотра (keep-open + журнал),
    // файловый откат стёр бы и их: чаты прошедших кейсов защищены, БД
    // почистим точечно в before() (db_run DELETE по id из журнала).
    if (fs.existsSync(DB_DIRTY)) {
      if (lastRunExists() && !process.env.E2E_FRESH) {
        console.log(
          "[e2e] маркер грязного прогона + журнал keep-open — файловый откат БД пропущен, " +
            "непрошедшие тестовые чаты удалятся точечно в before()",
        );
      } else {
        console.log("[e2e] маркер грязного прогона — восстанавливаю БД из прошлого бэкапа");
        restoreDb();
      }
      fs.rmSync(DB_DIRTY, { force: true });
    }
    backupDb();
    fs.writeFileSync(DB_DIRTY, new Date().toISOString());
    generateProfileFixture();
  },

  onComplete(): void {
    // Успех + не запрещено → БД НЕ откатываем, приложение перезапускаем и
    // оставляем: пользователь проверяет тестовые чаты в Sidebar сам.
    if (fs.existsSync(KEEP_OPEN)) {
      fs.rmSync(KEEP_OPEN, { force: true });
      keepAppOpen();
      return;
    }
    try {
      restoreDb();
      fs.rmSync(DB_DIRTY, { force: true });
      console.log(`[e2e] БД восстановлена из бэкапа: ${DB_BAK}`);
    } catch (e) {
      console.error(
        `[e2e] НЕ удалось восстановить БД (${DB}) — восстановите вручную из ${DB_BAK} ` +
          `(маркер ${DB_DIRTY} остался — следующий запуск восстановит сам):`,
        e,
      );
    }
  },
};
