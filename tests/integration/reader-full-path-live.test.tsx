import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// ─────────────────────────────────────────────────────────────────────────────
// AC-F8-6 [live LLM + e2e]: полный клиентский путь фичи graded reader одним
// прогоном, без ручных обходов.
//
// Живой остаётся только LLM-часть пути — генерация after-reading упражнений
// (gap-fill / matching / discussion) на реальной llama-модели. Прочитанные
// главы сеются прямо in-memory БД (readers + reader_chapters, фикстурная
// проза), current_chapter = chapter_count: ReaderView сразу открывается на
// последней главе, где footер уже предлагает «Задания по книге».
//
// Шаги пути: чат не нужен — книги открываются из Library (Sidebar →
// «Библиотека» → Continue), это пользовательские клики без перезагрузок:
//   1) Пропустить на вопросах: эталон показан, оценки «правильно/сверьтесь» нет.
//   2) «Проверить ответы» на главе 3: эталон (Эталон:) и evidence видны.
//   3) «Задания по книге»: три группы генерируются живой LLM.
//   4) Reveal каждой группы (aria-expanded=true, answer key виден) →
//      скрыть → показать снова; «Завершить книгу» активна только после
//      reveal всех групп.
//   5) «Завершить книгу» → «Книга прочитана», в БД status='completed',
//      в библиотеке «Прочитано».
//   6) Никаких role="alert"; logger.error по reader-подсистеме пуст.
//
// Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/reader-full-path-live.test.tsx
// Без флага или без llama-server — пропускается; пропуск НЕ закрывает AC-F8-6.
// IPC Tauri подменён настоящей in-memory SQLite (как в reader-e2e-live.test.tsx).
// ─────────────────────────────────────────────────────────────────────────────

// jsdom не реализует Element.prototype.scrollTo (нужен ChatMessages и ReaderView).
if (typeof Element.prototype.scrollTo !== "function") {
  Element.prototype.scrollTo = () => {};
}

const invoke = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke }));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
  once: vi.fn(async () => () => {}),
  emit: vi.fn(async () => {}),
  await: vi.fn(async () => () => {}),
}));

import { BootGate } from "@/components/BootGate";
import App from "@/App";
import { runMigrations } from "@/lib/db/migrate";
import { logger } from "@/lib/logger";
import { ensureLocalProfile } from "@/lib/db/queries";
import { createProfileFromOnboarding } from "@/contexts/StudentProfileContext";
import type { OnboardingResult, OnboardingSetup } from "@/types/onboarding";
import type { ReaderQuestion, ReaderGlossary } from "@/types/reader";

// ─── Локальный llama-server (как в reader-e2e-live.test.tsx) ─────────────────

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(TEST_DIR, "../..");

const LLAMA_DIR = path.join(PROJECT_ROOT, "src-tauri", "resources", "llama");
const SERVER_BIN = path.join(
  LLAMA_DIR,
  process.platform === "win32" ? "llama-server.exe" : "llama-server",
);
const MODEL_FILE = "Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf";
const SERVER_URL = "http://127.0.0.1:8081";
const START_TIMEOUT_MS = 180_000;

function appDataDir(): string {
  const conf = JSON.parse(
    readFileSync(path.join(PROJECT_ROOT, "src-tauri", "tauri.conf.json"), "utf8"),
  ) as { identifier: string };
  const id = conf.identifier;
  if (process.platform === "darwin")
    return path.join(os.homedir(), "Library", "Application Support", id);
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? "", id);
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), id);
}

const MODEL_PATH = path.join(appDataDir(), "models", MODEL_FILE);

let server: ChildProcess | null = null;
let serverLog = "";

async function isServerHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`${SERVER_URL}/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForHealthy(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isServerHealthy()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function startServer(): ChildProcess {
  const child = spawn(
    SERVER_BIN,
    [
      "-m",
      MODEL_PATH,
      "--host",
      "127.0.0.1",
      "--port",
      "8081",
      "-c",
      "16384",
      "-ngl",
      "99",
      "--jinja",
      "--alias",
      "local",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const collect = (chunk: Buffer) => {
    serverLog = (serverLog + chunk.toString()).slice(-4000);
  };
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);
  child.on("error", (err) => {
    serverLog += `\nspawn error: ${err.message}`;
  });
  return child;
}

// ─── In-memory SQLite за замоканным Tauri IPC ────────────────────────────────

let db: DatabaseSync;

function installFakeInvoke(): void {
  invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "db_run") {
      const result = db.prepare(args.sql as string).run(...((args.params ?? []) as never[]));
      return {
        rowsAffected: Number(result.changes),
        lastInsertId: Number(result.lastInsertRowid),
      };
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
    if (cmd === "db_run_batch") {
      db.exec("BEGIN");
      try {
        for (const statement of args.statements as { sql: string; params: unknown[] }[]) {
          db.prepare(statement.sql).run(...(statement.params as never[]));
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return null;
    }
    if (cmd === "llm_status") {
      return { ready: true, running: true, modelExists: true, busy: false, modelPath: "" };
    }
    return null;
  });
}

// ─── Засев прочитанных книг ──────────────────────────────────────────────────

const PROSE = [
  "Anna walked to the old house. The cat sat on the step.",
  "Marta opened the door. The room was quiet and full of books.",
  "A letter lay on the table. Anna read the letter twice.",
].join("\n\n");

const GLOSSARY: ReaderGlossary = [
  { word: "letter", translation: "письмо" },
  { word: "quiet", translation: "тихий" },
];

const QUESTIONS: ReaderQuestion[] = [
  {
    question: "What did Anna read?",
    answer: "The letter.",
    evidence: "Anna read the letter twice.",
  },
  {
    question: "Who opened the door?",
    answer: "Marta.",
    evidence: "Marta opened the door.",
  },
];

const CHAPTER_NUMBERS = [1, 2, 3];

function seedReader(
  id: string,
  title: string,
  chapterCount: number,
  currentChapter: number,
  lastChapterQuestions: ReaderQuestion[],
): void {
  const now = new Date().toISOString();
  const glossaryJson = JSON.stringify(GLOSSARY);
  const plan = {
    title,
    blurb: "A quiet house, a cat and a lost letter.",
    people: [
      { name: "Anna", role: "neighbour" },
      { name: "Marta", role: "librarian" },
    ],
    chapters: CHAPTER_NUMBERS.slice(0, chapterCount).map((number) => ({
      number,
      title: `Chapter ${number}`,
      summary: "Anna follows the next clue at the old house.",
    })),
  };
  db.prepare(
    "INSERT INTO readers (id, user_id, chat_id, title, level, blurb, people, plan, glossary, chapter_count, current_chapter, status, created_at, updated_at) " +
      "VALUES (?, 'local', NULL, ?, 'A2', ?, ?, ?, ?, ?, ?, 'active', ?, ?)",
  ).run(
    id,
    title,
    plan.blurb,
    JSON.stringify(plan.people),
    JSON.stringify(plan),
    glossaryJson,
    chapterCount,
    currentChapter,
    now,
    now,
  );
  for (const number of CHAPTER_NUMBERS.slice(0, currentChapter)) {
    const isLast = number === currentChapter;
    db.prepare(
      "INSERT INTO reader_chapters (id, reader_id, number, title, text, summary, glossary, questions, word_count, created_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      `${id}-ch-${number}`,
      id,
      number,
      `Chapter ${number}: The Letter at the Door`,
      PROSE,
      "Anna found a letter at the old house.",
      glossaryJson,
      JSON.stringify(isLast ? lastChapterQuestions : QUESTIONS),
      PROSE.split(/\s+/).length,
      now,
    );
  }
}

function playerStatus(readerId: string): Record<string, unknown> {
  return db
    .prepare("SELECT status, current_chapter, chapter_count FROM readers WHERE id = ?")
    .get(readerId) as Record<string, unknown>;
}

// ─── Помощники по DOM ────────────────────────────────────────────────────────

async function bootApp(): Promise<void> {
  render(
    <BootGate>
      <App />
    </BootGate>,
  );
  await waitFor(
    () => {
      expect(
        screen.queryByText("Не удалось запустить локальный ИИ"),
        "BootGate показал ошибку загрузки",
      ).toBeNull();
      expect(screen.getByTitle("Новый чат"), "Sidebar не отрендерился").toBeTruthy();
    },
    { timeout: 60_000 },
  );
}

/** Библиотека → Continue нужной книги → ReaderView открыт. */
async function openReaderViaLibrary(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
): Promise<void> {
  await user.click(
    await waitFor(() => screen.getByRole("button", { name: "Библиотека" }), {
      timeout: 15_000,
    }),
  );
  await waitFor(
    () => expect(screen.getByTestId("reader-library"), "библиотека не открылась").toBeTruthy(),
    { timeout: 15_000 },
  );
  await user.click(
    await waitFor(() => screen.getByRole("button", { name: `Продолжить: ${title}` }), {
      timeout: 15_000,
    }),
  );
  await waitFor(() => expect(screen.getByTestId("reader-view")).toBeTruthy(), {
    timeout: 30_000,
  });
}

const LIVE = process.env.LIVE_LLM === "1";
const HAS_LLM = existsSync(SERVER_BIN) && existsSync(MODEL_PATH);

describe.runIf(LIVE && HAS_LLM)("E2E reader: полный путь AC-F8-6 без ручных обходов", () => {
  beforeAll(async () => {
    if (!(await isServerHealthy())) {
      server = startServer();
      const healthy = await waitForHealthy(START_TIMEOUT_MS);
      if (!healthy) {
        throw new Error(
          `llama-server не поднялся за ${START_TIMEOUT_MS / 1000}с. Лог:\n${serverLog}`,
        );
      }
    }
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys=ON");
    installFakeInvoke();
    await runMigrations();
    await ensureLocalProfile();
  }, START_TIMEOUT_MS + 60_000);

  afterAll(async () => {
    db?.close();
    if (!server) return;
    server.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const deadline = Date.now() + 10_000;
      const tick = () => {
        if (server === null || server.exitCode !== null || Date.now() > deadline) {
          if (server && server.exitCode === null) server.kill("SIGKILL");
          resolve();
          return;
        }
        setTimeout(tick, 200);
      };
      tick();
    });
    server = null;
  });

  beforeEach(() => {
    localStorage.clear();
    const result: OnboardingResult = {
      finalTheta: 0.5,
      cefrLevel: "B1",
      cefrLevelName: "Intermediate",
      totalCorrect: 6,
      totalAsked: 10,
      skillBreakdown: {
        grammar: { correct: 3, total: 4 },
        vocabulary: { correct: 2, total: 3 },
        reading: { correct: 1, total: 3 },
      },
    };
    const setup: OnboardingSetup = { name: "Test Student", goals: ["general"], lessonsPerWeek: 2 };
    localStorage.setItem(
      "kaginari_student_profile",
      JSON.stringify(createProfileFromOnboarding(result, setup)),
    );
  });

  it("Пропустить → Проверить ответы → after-reading (живая генерация) → reveal трёх групп → завершение → «Прочитано»", async () => {
    const errorSpy = vi.spyOn(logger, "error");
    const user = userEvent.setup();

    seedReader("e2e-skip-book", "The Quiet Cat", 1, 1, [
      {
        question: "Who sat on the step?",
        answer: "The cat.",
        evidence: "The cat sat on the step.",
      },
    ]);
    seedReader("e2e-main-book", "The Detective Cat", 3, 3, QUESTIONS);

    // ── 1. Пропустить: эталон показан, оценки «правильно/сверьтесь» нет. ──
    await bootApp();
    await openReaderViaLibrary(user, "The Quiet Cat");
    await waitFor(() => expect(screen.getByText(/^Глава 1 из 1$/)).toBeTruthy(), {
      timeout: 30_000,
    });
    await user.click(screen.getByRole("button", { name: "Пропустить" }));
    await waitFor(() => expect(screen.getAllByText(/^Эталон:/)).toHaveLength(1));
    expect(screen.queryByText("Похоже на правильный ответ.")).toBeNull();
    expect(screen.queryByText("Сверьтесь с эталоном.")).toBeNull();

    // Книгу оставляем на месте (status не менялся) — после завершения
    // второй книги обе будут в библиотеке, у первой прогресс «Глава 1 из 1».
    expect(playerStatus("e2e-skip-book").status).toBe("active");
    await user.click(screen.getByRole("button", { name: "Назад" }));
    await waitFor(() => expect(screen.queryByTestId("reader-view")).toBeNull());

    // ── 2. Проверить ответы: эталон + evidence для каждого вопроса. ──
    await openReaderViaLibrary(user, "The Detective Cat");
    await waitFor(() => expect(screen.getByText(/^Глава 3 из 3$/)).toBeTruthy(), {
      timeout: 30_000,
    });
    // atEnd: «Следующая глава» нет, вместо него after-reading CTA.
    expect(screen.queryByRole("button", { name: "Следующая глава" })).toBeNull();
    const startAfter = screen.getByRole("button", { name: "Задания по книге" });
    expect(startAfter).toBeEnabled();

    const textareas = await waitFor(
      () => {
        const boxes = Array.from(
          document.querySelectorAll<HTMLTextAreaElement>(
            '[data-testid="reader-view"] article textarea',
          ),
        );
        expect(boxes.length).toBe(QUESTIONS.length);
        return boxes;
      },
      { timeout: 15_000 },
    );
    await user.type(textareas[0], "The letter");
    await user.click(await waitFor(() => screen.getByRole("button", { name: "Проверить ответы" })));
    await waitFor(() => expect(screen.getAllByText(/^Эталон:/)).toHaveLength(2));
    await waitFor(
      () => {
        const evidences = Array.from(document.querySelectorAll("p")).filter((p) =>
          /^Подтверждение в тексте:/.test(p.textContent ?? ""),
        );
        expect(evidences.length).toBeGreaterThan(0);
      },
      { timeout: 15_000 },
    );

    // ── 3. Задания по книге: живая генерация трёх групп. ──
    await user.click(startAfter);
    await waitFor(() => expect(screen.getByText("Задания по книге")).toBeTruthy(), {
      timeout: 15_000,
    });
    for (const group of ["Заполните пропуски", "Соответствия", "Обсуждение"]) {
      await waitFor(
        () =>
          expect(
            screen.getByRole("heading", { name: group }),
            `группа «${group}» не отрисовалась`,
          ).toBeTruthy(),
        { timeout: 480_000, interval: 2000 },
      );
    }

    // ── 4. Reveal каждой группы: aria-expanded, answer key, скрытие. ──
    // «Завершить книгу» заблокирована, пока ответы скрыты хоть в одной группе.
    expect(screen.getByRole("button", { name: "Завершить книгу" })).toBeDisabled();

    const revealButtons = () =>
      screen.getAllByRole("button", { name: /^Показать ответы:/ }) as HTMLButtonElement[];
    expect(revealButtons()).toHaveLength(3);
    // Сохраняем элемент первой кнопки: после раскрытия её подпись меняется
    // на «Скрыть ответы:», поэтому запрос по /^Показать ответы:/ её больше
    // не найдёт — повторный клик по тому же узлу скрывает answer key.
    const firstReveal = revealButtons()[0];
    for (const button of revealButtons()) {
      await user.click(button);
      await waitFor(() => expect(button.getAttribute("aria-expanded")).toBe("true"));
      // Панель группы раскрыта и показывает answer key (не пустой).
      const panel = document.getElementById(button.getAttribute("aria-controls") ?? "");
      expect(
        panel,
        `панель группы ${button.getAttribute("aria-controls")} не найдена`,
      ).toBeTruthy();
      expect(panel!.hidden).toBe(false);
      expect((panel!.textContent ?? "").length).toBeGreaterThan(0);
    }
    // Повторное нажатие скрывает answer key одной группы: «Завершить книгу»
    // снова блокируется, пока не открыть все три снова.
    await user.click(firstReveal);
    await waitFor(() => expect(firstReveal.getAttribute("aria-expanded")).toBe("false"));
    expect(screen.getByRole("button", { name: "Завершить книгу" })).toBeDisabled();
    // Снова открываем первую группу для завершения.
    await user.click(firstReveal);
    await waitFor(() => expect(firstReveal.getAttribute("aria-expanded")).toBe("true"));
    const complete = await waitFor(() => {
      const button = screen.getByRole("button", { name: "Завершить книгу" });
      expect(button).toBeEnabled();
      return button;
    });

    // ── 5. Завершение: блок «Книга прочитана», БД completed, «Прочитано». ──
    await user.click(complete);
    await waitFor(() => expect(screen.getByText("Книга прочитана")).toBeTruthy(), {
      timeout: 30_000,
    });
    await waitFor(
      () =>
        expect(String(playerStatus("e2e-main-book").status), "книга не помечена completed").toBe(
          "completed",
        ),
      { timeout: 15_000 },
    );

    // «Назад в чат» есть и в completed-блоке, и в footере главы — берём
    // кнопку из completed-блока.
    const completedBlock = screen.getByText("Книга прочитана").closest("div[role='status']");
    const backFromComplete = Array.from(
      completedBlock?.querySelectorAll<HTMLButtonElement>("button") ?? [],
    ).find((button) => button.textContent === "Назад в чат");
    expect(backFromComplete, "в completed-блоке нет Назад в чат").toBeTruthy();
    await user.click(backFromComplete!);
    await waitFor(() => expect(screen.queryByTestId("reader-view")).toBeNull());

    // Библиотека: «Прочитано» + Перечитать для завершённой книги.
    await user.click(screen.getByRole("button", { name: "Библиотека" }));
    await waitFor(() => expect(screen.getByTestId("reader-library")).toBeTruthy());
    const mainRow = screen.getByRole("button", { name: "Перечитать: The Detective Cat" });
    expect(mainRow).toBeTruthy();
    const textNear = mainRow.closest("div")?.parentElement?.textContent ?? "";
    expect(textNear).toContain("Прочитано");
    // Пропущенная книга осталась активной с прогрессом «Глава 1 из 1».
    expect(screen.getByRole("button", { name: "Продолжить: The Quiet Cat" })).toBeTruthy();

    // ── 6. Ни одного alert, logger.error по reader пуст. ──
    expect(screen.queryByRole("alert"), "в интерфейсе остался блок ошибки").toBeNull();
    const readerErrors = errorSpy.mock.calls.filter(([tag]) =>
      /reader|startReader|afterReading/i.test(String(tag)),
    );
    expect(readerErrors, "reader-подсистема писала logger.error").toEqual([]);
    errorSpy.mockRestore();
  }, 900_000);
});
