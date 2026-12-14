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
// AC-F8-2 [live LLM + e2e]: живой прогон читалки в приложении.
// Фраза в чате → ReaderCard (готовая книга) → ReaderView (глава 1) →
// «Следующая глава» (глава 2) → закрыть → «Продолжить · гл. 2» → перезапуск
// приложения → «Продолжить · гл. 2», ReaderView открывает главу 2, в БД та же
// книга и currentChapter = 2. Прогон не оставляет ошибок в чате.
//
// Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/reader-e2e-live.test.tsx
// Без флага или без llama-server — пропускается; пропуск НЕ закрывает AC-F8-2.
//
// IPC Tauri подменён настоящей in-memory SQLite (как в
// tests/unit/lib/db/readerPersistence.test.ts): миграции, атомарная запись
// книги и guarded-прогресс выполняются по-настоящему. LLM-трафик не мокается.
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
import { createProfileFromOnboarding } from "@/contexts/StudentProfileContext";
import { runMigrations } from "@/lib/db/migrate";
import { logger } from "@/lib/logger";
import type { OnboardingResult, OnboardingSetup } from "@/types/onboarding";

// ─── Локальный llama-server (как в app-chat-live.test.tsx) ───────────────────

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
      // Зеркало db.rs::run_transaction: все statements в одной транзакции.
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

/**
 * Диагностика живых LLM-запросов из теста: логирует старт/финиш POST-запросов
 * к llama-server — видно, на каком этапе генерация потеряла время.
 */
function instrumentFetch(): void {
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("127.0.0.1:8081") && (!init?.method || init.method === "POST")) {
      const started = Date.now();
      const body = String(init?.body ?? "");
      const preview = body.slice(0, 120).replace(/\s+/g, " ");
      console.log(`[fetch] POST ${url} start t=${started} body≈${body.length}b "${preview}…"`);
      try {
        const response = await originalFetch(input, init);
        console.log(
          `[fetch] POST ${url} done in ${Date.now() - started}ms status=${response.status}`,
        );
        return response;
      } catch (error) {
        console.log(`[fetch] POST ${url} ERROR after ${Date.now() - started}ms: ${String(error)}`);
        throw error;
      }
    }
    return originalFetch(input, init);
  }) as typeof fetch;
}

// ─── Помощники по DOM ────────────────────────────────────────────────────────

/** Поднимает приложение и ждёт готовности Sidebar'а; возвращает unmount. */
async function bootApp(): Promise<() => void> {
  const view = render(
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
  // useChats завершил первичную загрузку (флаг isLoaded → списки в localStorage).
  await waitFor(
    () =>
      expect(
        localStorage.getItem("kaginari_chats"),
        "useChats не завершил загрузку",
      ).not.toBeNull(),
    { timeout: 15_000 },
  );
  return view.unmount;
}

/** Открывает свежий чат; возвращает поле ввода. */
async function openNewChat(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByTitle("Новый чат"));
  return await waitFor(() => screen.getByPlaceholderText("Ask anything..."), { timeout: 15_000 });
}

/**
 * Ждёт, пока карточка книги станет готовой. При ошибке падает сразу
 * (текст ошибки карточки — в сообщении), а не выжидает весь таймаут.
 */
async function waitForCardReady(timeoutMs: number): Promise<HTMLElement> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const card = screen.queryByTestId("reader-card");
    if (card) {
      const state = card.getAttribute("data-state");
      if (state === "ready") return card;
      if (state === "error") {
        throw new Error(`карточка книги перешла в error: ${card.textContent ?? ""}`);
      }
    }
    if (Date.now() > deadline) {
      throw new Error(
        `карточка не стала готовой за ${timeoutMs}ms ` +
          `(state=${card?.getAttribute("data-state") ?? "нет карточки"}, ` +
          `текст: ${card?.textContent ?? ""})`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** Абзацы прозы текущей главы в ReaderView. */
function readerParagraphs(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-testid="reader-view"] article div[lang="en"] p'),
  );
}

const LIVE = process.env.LIVE_LLM === "1";
const HAS_LLM = existsSync(SERVER_BIN) && existsSync(MODEL_PATH);

describe.runIf(LIVE && HAS_LLM)(
  "E2E reader: чат → ReaderCard → ReaderView → next chapter → перезапуск",
  () => {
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
      instrumentFetch();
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
      const setup: OnboardingSetup = {
        name: "Test Student",
        goals: ["general"],
        lessonsPerWeek: 2,
      };
      localStorage.setItem(
        "kaginari_student_profile",
        JSON.stringify(createProfileFromOnboarding(result, setup)),
      );
    });

    it("AC-F8-2: книга создаётся из чата, глава 2 генерируется и переживает перезапуск", async () => {
      const errorSpy = vi.spyOn(logger, "error");
      const user = userEvent.setup();

      // 1. Приложение поднялось, открыт свежий чат.
      const unmount = await bootApp();
      const input = await openNewChat(user);

      // 2. Фраза в чате → роутер выбирает startReader (AC-F3-1 live подтверждает
      //    устойчивость фраз этого вида на реальной модели).
      const phrase = "Прочитай книгу уровня A2 про кота-детектива в старом доме.";
      await user.type(input, phrase);
      await user.click(
        await waitFor(() => screen.getByRole("button", { name: /Send/ }), { timeout: 5000 }),
      );
      await waitFor(
        () => expect(screen.getByText(phrase), "реплика не отобразилась").toBeTruthy(),
        { timeout: 15_000 },
      );

      // 3. Карточка книги появилась (генерация), затем стала готовой.
      await waitFor(
        () => expect(screen.getByTestId("reader-card"), "карточка книги не появилась").toBeTruthy(),
        { timeout: 120_000, interval: 500 },
      );
      await waitForCardReady(600_000);

      // 4. ReaderCard готова: CTA «Открыть книгу», readerId в data-reader-trigger.
      const trigger = document.querySelector<HTMLElement>("[data-reader-trigger]");
      expect(trigger, "готовая карточка без data-reader-trigger").toBeTruthy();
      const readerId = trigger!.getAttribute("data-reader-trigger")!;
      const openButton = screen.getByRole("button", { name: "Открыть книгу" });
      expect(openButton).toBeTruthy();

      // 5. Открываем ReaderView: глава 1 с прозой, «Следующая глава» доступен.
      await user.click(openButton);
      await waitFor(() => expect(screen.getByTestId("reader-view")).toBeTruthy(), {
        timeout: 30_000,
      });
      await waitFor(() => expect(screen.getByText(/^Глава 1 из \d+$/)).toBeTruthy(), {
        timeout: 30_000,
      });
      const chapterOneHeading = document.querySelector<HTMLElement>(
        '[data-testid="reader-view"] article h2',
      );
      expect(
        (chapterOneHeading?.textContent ?? "").length,
        "заголовок главы 1 пуст",
      ).toBeGreaterThan(2);
      expect(readerParagraphs().length, "глава 1 без прозы").toBeGreaterThanOrEqual(3);
      const nextButton = screen.getByRole("button", { name: "Следующая глава" });
      expect(nextButton, "«Следующая глава» недоступен на главе 1").toBeEnabled();

      // 6. Следующая глава: генерация главой 2 через реальную LLM.
      await user.click(nextButton);
      await waitFor(() => expect(screen.getByText(/^Глава 2 из \d+$/)).toBeTruthy(), {
        timeout: 600_000,
        interval: 1000,
      });
      const chapterTwoHeading = document.querySelector<HTMLElement>(
        '[data-testid="reader-view"] article h2',
      );
      expect(
        (chapterTwoHeading?.textContent ?? "").length,
        "заголовок главы 2 пуст",
      ).toBeGreaterThan(2);
      expect(chapterTwoHeading?.textContent, "глава 2 показывает заголовок главы 1").not.toBe(
        chapterOneHeading?.textContent,
      );
      expect(readerParagraphs().length, "глава 2 без прозы").toBeGreaterThanOrEqual(3);

      // 7. БД: та же книга, currentChapter = 2, главы 1 и 2, номера уникальны.
      const readerRow = db
        .prepare(
          "SELECT title, level, chapter_count, current_chapter, status FROM readers WHERE id = ?",
        )
        .get(readerId) as Record<string, unknown>;
      expect(readerRow, "книга не найдена в БД").toBeTruthy();
      expect(readerRow.current_chapter, "currentChapter != 2 после next chapter").toBe(2);
      expect(readerRow.chapter_count as number).toBeGreaterThanOrEqual(2);
      expect(readerRow.status).toBe("active");
      const chapterRows = db
        .prepare("SELECT number FROM reader_chapters WHERE reader_id = ? ORDER BY number")
        .all(readerId) as Array<{ number: number }>;
      expect(chapterRows.map((row) => Number(row.number))).toEqual([1, 2]);

      // 8. Закрываем читалку — карточка в чате показывает «Продолжить · гл. 2».
      await user.click(screen.getByRole("button", { name: "Назад" }));
      await waitFor(
        () =>
          expect(
            screen.getByRole("button", { name: "Продолжить · гл. 2" }),
            "карточка не показала «Продолжить · гл. 2» после закрытия читалки",
          ).toBeTruthy(),
        { timeout: 30_000 },
      );

      // 9. Перезапуск приложения: localStorage и БД живы, чат восстанавливается.
      const storedChats = JSON.parse(localStorage.getItem("kaginari_chats") ?? "[]") as Array<{
        title?: string;
      }>;
      const chatTitle = storedChats.at(0)?.title ?? "";
      unmount();
      await new Promise((resolve) => setTimeout(resolve, 500));

      const user2 = userEvent.setup();
      await bootApp();
      const continueButton = await waitFor(
        () =>
          expect(
            screen.getByRole("button", { name: "Продолжить · гл. 2" }),
            "после перезапуска активный чат без «Продолжить · гл. 2»",
          ).toBeTruthy(),
        { timeout: 60_000 },
      ).catch(async () => {
        // Фолбэк: активный чат не восстановился — открываем его из Sidebar.
        expect(chatTitle, "нет сохранённого титула чата для фолбэка").toBeTruthy();
        const chatButton = screen
          .queryAllByRole("button")
          .find((button) =>
            (button.textContent ?? "").includes(
              (chatTitle ?? "").split(/\s+/).slice(0, 3).join(" "),
            ),
          );
        expect(chatButton, `чат «${chatTitle}» не найден в Sidebar`).toBeTruthy();
        await user2.click(chatButton!);
        await waitFor(
          () =>
            expect(
              screen.getByRole("button", { name: "Продолжить · гл. 2" }),
              "в открытом чате нет «Продолжить · гл. 2»",
            ).toBeTruthy(),
          { timeout: 30_000 },
        );
        return screen.getByRole("button", { name: "Продолжить · гл. 2" });
      });

      // 10. ReaderView после перезапуска открывает сразу главу 2.
      await user2.click(continueButton);
      await waitFor(() => expect(screen.getByTestId("reader-view")).toBeTruthy(), {
        timeout: 30_000,
      });
      await waitFor(() => expect(screen.getByText(/^Глава 2 из \d+$/)).toBeTruthy(), {
        timeout: 30_000,
      });
      const restoredHeading = document.querySelector<HTMLElement>(
        '[data-testid="reader-view"] article h2',
      );
      expect(restoredHeading?.textContent, "после перезапуска открыта не глава 2").toBe(
        chapterTwoHeading?.textContent,
      );
      expect(
        readerParagraphs().length,
        "глава 2 после перезапуска без прозы",
      ).toBeGreaterThanOrEqual(3);

      // 11. БД после перезапуска: книга на месте, currentChapter = 2.
      const restoredRow = db
        .prepare("SELECT current_chapter, title FROM readers WHERE id = ?")
        .get(readerId) as Record<string, unknown>;
      expect(restoredRow.current_chapter, "после перезапуска currentChapter != 2").toBe(2);

      // 12. Прогон не оставил ошибок: карточка не в error, в читалке нет alert.
      const finalCard = screen.queryByTestId("reader-card");
      expect(finalCard?.getAttribute("data-state") ?? "none", "карточка ушла в error").not.toBe(
        "error",
      );
      expect(screen.queryByRole("alert"), "в интерфейсе остался блок ошибки").toBeNull();
      const readerErrors = errorSpy.mock.calls.filter(([tag]) =>
        /reader|startReader|decompose/i.test(String(tag)),
      );
      expect(readerErrors, "reader-подсистема писала logger.error").toEqual([]);

      errorSpy.mockRestore();
    }, 900_000);
  },
);
