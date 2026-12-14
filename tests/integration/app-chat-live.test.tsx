import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";

// ─────────────────────────────────────────────────────────────────────────────
// Живой e2e-тест: приложение поднимается в jsdom (BootGate → App), сообщение
// вставляется в чат и отправляется, реальная локальная LLM (llama-server на
// 127.0.0.1:8081) отвечает — без ошибок в логах, тостов и падения стрима.
//
// Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/app-chat-live.test.tsx
// Без флага — пропускается (как tests/integration/llm-local.test.ts).
// Если llama-server ещё не запущен — тест поднимает его сам и гасит в afterAll.
// Если бинарник или модель не найдены — сьют пропускается, чтобы не падать
// на машинах без локального LLM.
// ─────────────────────────────────────────────────────────────────────────────

// jsdom не реализует Element.prototype.scrollTo, а ChatMessages зовёт его при
// каждом новом сообщении — без шима эффект бросает TypeError и роняет дерево.
if (typeof Element.prototype.scrollTo !== "function") {
  Element.prototype.scrollTo = () => {};
}

// Tauri-IPC в jsdom недоступен (нет window.__TAURI_INTERNALS__). Подменяем его
// «пустой» локальной базой — так выглядит первый запуск приложения.
// LLM-трафик не мокается: модель отвечает по-настоящему.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    switch (cmd) {
      case "db_run":
        return { rowsAffected: 0, lastInsertId: 0 };
      case "db_all":
        return [];
      case "llm_status":
        return { ready: true, running: true, modelExists: true, busy: false, modelPath: "" };
      default:
        return null;
    }
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
  once: vi.fn(async () => () => {}),
  emit: vi.fn(async () => {}),
  await: vi.fn(async () => () => {}),
}));

import { BootGate } from "@/components/BootGate";
import App from "@/App";
import { createProfileFromOnboarding } from "@/contexts/StudentProfileContext";
import type { OnboardingResult, OnboardingSetup } from "@/types/onboarding";
import { logger } from "@/lib/logger";

// ─── Локальный llama-server (те же аргументы, что в src-tauri/src/llm.rs) ───

// NB: new URL("./…", import.meta.url) здесь нельзя — Vite переписывает такой
// паттерн в dev-URL. Считаем путь от каталога теста явно.
const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(TEST_DIR, "../..");

const LLAMA_DIR = path.join(PROJECT_ROOT, "src-tauri", "resources", "llama");
const SERVER_BIN = path.join(
  LLAMA_DIR,
  process.platform === "win32" ? "llama-server.exe" : "llama-server",
);
const MODEL_FILE = "Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf"; // дефолт каталога MODELS в llm.rs
const SERVER_URL = "http://127.0.0.1:8081";
const START_TIMEOUT_MS = 180_000;

/** app_data_dir из Tauri: <userData>/<identifier>, где identifier — из tauri.conf.json. */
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
    return res.ok; // во время загрузки модели llama-server отвечает 503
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

// ─── Помощники по DOM ───────────────────────────────────────────────────────

const TEACHER_LABEL = /English Teacher\s*•\s*now/;

/** Текст ответов ассистента (пузыри «English Teacher • now»). */
function teacherReplyTexts(): string[] {
  return screen.queryAllByText(TEACHER_LABEL).map((label) => {
    const bubble = label.parentElement;
    return (bubble?.textContent ?? "").replace(TEACHER_LABEL, "").replace(/\s+/g, " ").trim();
  });
}

/** Поднимает приложение и открывает свежий чат; возвращает поле ввода. */
async function bootAndOpenChat(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  render(
    <BootGate>
      <App />
    </BootGate>,
  );

  // Приложение поднялось: BootGate прошёл, виден рабочий экран.
  await waitFor(
    () => {
      expect(
        screen.queryByText("Не удалось запустить локальный ИИ"),
        "BootGate показал ошибку загрузки",
      ).toBeNull();
      expect(
        screen.getByTitle("Новый чат"),
        "Sidebar не отрендерился — приложение не поднялось",
      ).toBeTruthy();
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

  await user.click(screen.getByTitle("Новый чат"));
  return await waitFor(() => screen.getByPlaceholderText("Ask anything..."), { timeout: 15_000 });
}

/** Отправляет реплику и дожидается ОТВЕТА именно на неё. */
async function ask(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
  message: string,
): Promise<string> {
  const before = teacherReplyTexts().length;
  await user.clear(input);
  await user.type(input, message);
  await user.click(
    await waitFor(() => screen.getByRole("button", { name: /Send/ }), { timeout: 5000 }),
  );
  await waitFor(() => expect(screen.getByText(message), "реплика не отобразилась").toBeTruthy(), {
    timeout: 15_000,
  });
  await waitFor(
    () =>
      expect(
        teacherReplyTexts().length,
        `ответа LLM нет (лог llama-server: ${serverLog.slice(-500)})`,
      ).toBeGreaterThan(before),
    { timeout: 300_000, interval: 500 },
  );
  // Стрим завершился: кнопка вернулась из «Stop» в «Send».
  await waitFor(
    () => expect(screen.queryByRole("button", { name: /Stop/ }), "стрим не завершился").toBeNull(),
    {
      timeout: 120_000,
    },
  );
  return teacherReplyTexts().at(before) ?? "";
}

/**
 * Вопросы реплики: предложения, оканчивающиеся на «?».
 * Цитаты и примеры внутри кавычек вырезаются — тьютор вправе привести фразу
 * ученика в кавычках («Где ближайший магазин?»), это не второй вопрос-задание.
 */
function questionSentences(reply: string): string[] {
  return reply
    .replace(/[«“"'][^«»“”"']{0,120}[»”"']/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.endsWith("?"));
}

/**
 * Вопросы реплики ВКЛЮЧАЯ вопросы в скобках (например «…lately? (Right?)»):
 * по контракту фильтр убирает у скобочного уточнения `?`, сохранив текст,
 * поэтому наблюдаемый критерий — «вне цитат `?` ровно один». Кавычки с фразой
 * ученика вопросами не считаются.
 */
function questionSentencesWithParens(reply: string): string[] {
  return reply
    .replace(/[«“"'][^«»“”"']{0,120}[»”"']/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.includes("?"));
}

/** Количество слов в вопросе (для AC-9/AC-13: задание — не менее 4 слов). */
function wordCount(sentence: string): number {
  return sentence
    .replace(/[?!.,:;"'()]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
}

const LIVE = process.env.LIVE_LLM === "1";
const HAS_LLM = existsSync(SERVER_BIN) && existsSync(MODEL_PATH);

describe.runIf(LIVE && HAS_LLM)("приложение + живая локальная LLM", () => {
  beforeAll(async () => {
    if (await isServerHealthy()) return;
    server = startServer();
    const healthy = await waitForHealthy(START_TIMEOUT_MS);
    if (!healthy) {
      throw new Error(
        `llama-server не поднялся за ${START_TIMEOUT_MS / 1000}с. Лог:\n${serverLog}`,
      );
    }
  }, START_TIMEOUT_MS + 60_000);

  afterAll(async () => {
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
    // Профиль с пройденным онбордингом — иначе App рендерит OnboardingOverlay.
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
    // Ключ хранения профиля: getStorageKey() в StudentProfileContext.
    localStorage.setItem(
      "kaginari_student_profile",
      JSON.stringify(createProfileFromOnboarding(result, setup)),
    );
  });

  it("поднимает приложение, отправляет сообщение в чат и получает ответ LLM без ошибок", async () => {
    const errorSpy = vi.spyOn(logger, "error");
    const user = userEvent.setup();

    // 0–2. Приложение поднялось, открыт свежий чат с полем ввода.
    const input = await bootAndOpenChat(user);

    // 3. Вставляем сообщение и отправляем.
    const question = "Hello! How do I say that I am tired after work?";
    await user.type(input, question);
    await user.click(
      await waitFor(() => screen.getByRole("button", { name: /Send/ }), { timeout: 5000 }),
    );

    // 4. Сообщение пользователя отображено в чате.
    await waitFor(
      () => expect(screen.getByText(question), "сообщение не отобразилось").toBeTruthy(),
      {
        timeout: 15_000,
      },
    );

    // 5. Локальная LLM отвечает: появляется пузырь ассистента с текстом.
    await waitFor(
      () => {
        expect(
          teacherReplyTexts().length,
          `ответа LLM нет за 5 минут (лог llama-server: ${serverLog.slice(-500)})`,
        ).toBeGreaterThan(0);
      },
      { timeout: 300_000, interval: 500 },
    );

    // 6. Стрим завершился: кнопка вернулась из «Stop» в «Send».
    await waitFor(
      () =>
        expect(screen.queryByRole("button", { name: /Stop/ }), "стрим не завершился").toBeNull(),
      { timeout: 120_000 },
    );

    const reply = teacherReplyTexts().join(" ").trim();

    // 7. Ответ валиден и не содержит ошибок.
    expect(reply.length, "ответ LLM пустой").toBeGreaterThan(10);
    expect(reply).not.toMatch(/произошла ошибка/i); // chat-инструмент отдаёт ошибку текстом
    expect(screen.queryByText("Error"), "показан тост об ошибке").toBeNull();
    expect(
      screen.getByText(question),
      "сообщение пропало — useChat откатил историю после onError",
    ).toBeTruthy();
    expect(errorSpy, "logger.error вызывался во время обмена с LLM").not.toHaveBeenCalled();

    errorSpy.mockRestore();
  }, 420_000);

  it("прикрепляет файл-сочинение и модель отвечает по его содержимому", async () => {
    const errorSpy = vi.spyOn(logger, "error");
    const user = userEvent.setup();

    // 0–2. Приложение поднялось, открыт новый чат с полем ввода.
    await bootAndOpenChat(user);

    // 3. Прикрепляем реальное сочинение из фикстур (текст сообщения не набираем).
    const essay = readFileSync(path.join(PROJECT_ROOT, "tests", "fixtures", "essay.md"), "utf8");
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput, "скрытый input для вложений не найден").toBeTruthy();
    fireEvent.change(fileInput, {
      target: { files: [new File([essay], "essay.md", { type: "text/markdown" })] },
    });

    // 4. Превью-стопка с бейджом «+1» на месте, Send активен без текста.
    await waitFor(
      () => {
        expect(screen.getByText("+1"), "превью вложения не появилось").toBeInTheDocument();
      },
      { timeout: 15_000 },
    );
    const sendBtn = await waitFor(() => screen.getByRole("button", { name: /Send/ }), {
      timeout: 5_000,
    });
    expect(sendBtn, "Send неактивна с вложением и без текста").toBeEnabled();

    // 5. Отправляем сообщение-вложение.
    await user.click(sendBtn);

    // 6. Пузырь пользователя со стопкой отображён (стопка ввода уже убрана).
    await waitFor(
      () => expect(screen.getByText("+1"), "вложение не отобразилось в пузыре").toBeTruthy(),
      { timeout: 15_000 },
    );

    // 7. LLM отвечает: пузырь ассистента с текстом появился.
    await waitFor(
      () => {
        expect(
          teacherReplyTexts().length,
          `ответа LLM нет за 5 минут (лог llama-server: ${serverLog.slice(-500)})`,
        ).toBeGreaterThan(0);
      },
      { timeout: 300_000, interval: 500 },
    );

    // 8. Стрим завершился: кнопка вернулась из «Stop» в «Send».
    await waitFor(() => expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull(), {
      timeout: 120_000,
    });

    const reply = teacherReplyTexts().join(" ").trim();

    // 9. Ответ валиден, ошибок нет.
    expect(reply.length, "ответ LLM пустой").toBeGreaterThan(10);
    expect(reply).not.toMatch(/произошла ошибка/i);
    expect(screen.queryByText("Error"), "показан тост об ошибке").toBeNull();
    expect(errorSpy, "logger.error вызывался во время обмена с LLM").not.toHaveBeenCalled();

    // 10. Доказательство, что тело файла дошло до модели: текста сочинения
    // в DOM нет (в пузыре — только бейдж), поэтому «gap» может появиться
    // лишь из ответа модели или карточки коррекции по содержимому файла.
    const pageText = (document.body.textContent ?? "").replace(/\s+/g, " ");
    expect(pageText, "модель ответила без упоминания содержимого сочинения").toMatch(/gap/i);

    errorSpy.mockRestore();
  }, 420_000);

  // ─── AC-9: ровно один вопрос-задание (≥4 слов), второго нет ───────────────
  it("AC-9: при свободном разговоре реплика заканчивается ровно одним вопросом-заданием ≥4 слов", async () => {
    const user = userEvent.setup();
    const input = await bootAndOpenChat(user);

    // Свободный разговор по теме (не запрос урока/сцены — иначе роутер уводит
    // в другой инструмент, а AC-9 проверяет именно реплику `chat`).
    const reply = await ask(
      user,
      input,
      "Tell me about learning a language while travelling abroad.",
    );

    // Наблюдаемый критерий (контракт пересобран в rework-3): реплика любого
    // языка заканчивается РОВНО ОДНИМ вопросом ≥4 слов, и во всей реплике
    // вне цитат «?» ровно один — риторика и скобочные уточнения не остаются
    // вопросами. Содержание при этом не теряется (AC-13 проверяет длину).
    const questions = questionSentences(reply);
    expect(
      questions,
      `в реплике должен быть ровно один вопрос-задание, второй вопрос лишний: «${reply}»`,
    ).toHaveLength(1);
    expect(
      wordCount(questions[0]),
      `вопрос короче 4 слов: «${questions[0]}»`,
    ).toBeGreaterThanOrEqual(4);
    expect(
      questionSentencesWithParens(reply),
      `в реплике «?» вне цитат должен быть ровно один: «${reply}»`,
    ).toHaveLength(1);
    expect(reply.trimEnd().endsWith("?"), `реплика не заканчивается вопросом: «${reply}»`).toBe(
      true,
    );
    // Ответ не подменён служебной заглушкой/ошибкой.
    expect(reply).not.toMatch(/произошла ошибка/i);
  }, 420_000);

  // ─── AC-13: пассивный ученик — тьютор сам делает следующий шаг ─────────────
  it("AC-13: на пассивную реплику Emma отвечает содержательно и сама задаёт следующий шаг", async () => {
    const user = userEvent.setup();
    const input = await bootAndOpenChat(user);

    // Диалог в теме, затем пассивный ответ — проверяем лидирование тьютора.
    await ask(user, input, "Tell me about learning a language while travelling abroad.");
    // Стимул «ок» часто даёт РУССКУЮ реплику тьютора (живой факт validation-3):
    // в проверках ниже нет ни одного языкового исключения.
    const reply = await ask(user, input, "ок");

    expect(reply.length, "пассивная реплика не получила содержательного ответа").toBeGreaterThan(
      20,
    );
    const questions = questionSentences(reply);
    expect(questions, `тьютор не задал следующего шага сам: «${reply}»`).toHaveLength(1);
    expect(
      wordCount(questions[0]),
      `шаг-вопрос короче 4 слов: «${questions[0]}»`,
    ).toBeGreaterThanOrEqual(4);
    // AC-13 → правила AC-9: вне цитат «?» ровно один (включая скобочные).
    expect(
      questionSentencesWithParens(reply),
      `в реплике «?» вне цитат должен быть ровно один: «${reply}»`,
    ).toHaveLength(1);
    // Не встречная заглушка «а ты что хочешь?».
    expect(reply, "встречная заглушка вместо лидирования").not.toMatch(
      /what would you like to do|what do you want to do|что (ты )?хочешь делать|чем (ты )?хочешь заняться/i,
    );
  }, 600_000);

  // ─── F4: roadmap в живом приложении ────────────────────────────────────────
  it("F4: учебный план создаётся, панель показывает юниты, intro стартует сам", async () => {
    const errorSpy = vi.spyOn(logger, "error");
    const user = userEvent.setup();
    const input = await bootAndOpenChat(user);

    // 1. Просьба о плане → роутер вызывает createRoadmap, план кладётся в
    //    хранилище чата (localStorage синхронизируется с БД).
    await ask(user, input, "Составь план подготовки к путешествиям за границей для уровня B1");

    await waitFor(
      () => {
        const raw = localStorage.getItem("kaginari_roadmaps");
        expect(raw, "план не сохранился в localStorage").not.toBeNull();
        expect(JSON.parse(raw!).length, "план не создан").toBeGreaterThan(0);
      },
      { timeout: 60_000 },
    );

    const roadmap = JSON.parse(localStorage.getItem("kaginari_roadmaps")!)[0];
    const units = roadmap.units as Array<{ type: string; lessonKind?: string; title: string }>;
    expect(units.length, "в плане должно быть 5–8 юнитов").toBeGreaterThanOrEqual(5);
    expect(units.length).toBeLessThanOrEqual(8);
    expect(units[0].type).toBe("intro");
    // Служебная метка модели "intro" не должна попадать в панель; осмысленный
    // заголовок (например, "Travel Basics") — валиден.
    expect(units[0].title.trim().length).toBeGreaterThan(0);
    expect(units[0].title).not.toMatch(/^intro\b/i);
    expect(units.some((unit) => unit.type === "test")).toBe(false);
    expect(units.some((unit) => unit.type === "lesson")).toBe(true);
    // Практическая цель не превращается в чистую грамматику.
    const lessons = units.filter((unit) => unit.type === "lesson");
    expect(
      lessons.filter((unit) => unit.lessonKind === "practical").length,
      "ни одного практического юнита при цели про путешествия",
    ).toBeGreaterThan(0);

    // 2. Панель плана видна и показывает цель + юниты.
    await waitFor(
      () => expect(screen.getAllByText("Учебный план").length).toBeGreaterThan(0),
      { timeout: 15_000 },
    );
    expect(screen.getAllByText(/Цель/).length).toBeGreaterThan(0);

    // 3. Авто-старт первого юнита: intro приходит без действий пользователя.
    await waitFor(
      () =>
        expect(
          teacherReplyTexts().length,
          `intro не стартовал автоматически (лог: ${serverLog.slice(-400)})`,
        ).toBeGreaterThanOrEqual(2),
      { timeout: 180_000, interval: 500 },
    );
    expect(teacherReplyTexts().join(" ")).not.toMatch(/произошла ошибка/i);
    expect(screen.queryByText("Error"), "показан тост об ошибке").toBeNull();
    expect(errorSpy, "logger.error вызывался во время создания плана").not.toHaveBeenCalled();
    errorSpy.mockRestore();
  }, 420_000);
});
