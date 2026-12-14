/**
 * profile-grammar-roadmap — пользовательский путь:
 * Профиль → «Изучить» грамматическую тему → roadmap → intro → grammar lesson
 * → прохождение квиза → результат и продвижение плана.
 *
 * Тест работает против реального Tauri-приложения и реальной локальной LLM.
 * Скриншоты сохраняются в полном окне приложения.
 */
import fs from "node:fs";
import path from "node:path";
import { browser, expect } from "@wdio/globals";
import * as ui from "../lib/ui";
import { cleanupTestChats, ensureProfile, snapshotStorage, restoreStorage } from "../lib/profile";

const REPORT_DIR = path.resolve(
  process.cwd(),
  "e2e/reports",
  `profile-grammar-${new Date().toISOString().replace(/[:.]/g, "-")}`,
);
const SHOT_DIR = path.join(REPORT_DIR, "screenshots");
const TOPIC = "Глагол to be (Present Simple)";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

async function fullWindow(): Promise<void> {
  try {
    await browser.maximizeWindow();
    return;
  } catch {
    /* fallback ниже */
  }
  try {
    const screen = await browser.execute(() => ({
      width: window.screen.availWidth,
      height: window.screen.availHeight,
    }));
    await browser.setWindowRect(0, 0, screen.width, screen.height);
  } catch {
    /* оставляем текущий размер */
  }
}

async function scrollToGrammarCard(): Promise<void> {
  await browser.execute(() => {
    const label = Array.from(document.querySelectorAll<HTMLElement>('[class*="uppercase"]')).find(
      (el) => (el.textContent ?? "").trim() === "Грамматика",
    );
    label?.scrollIntoView({ block: "start" });
  });
  await browser.pause(250);
}

async function scrollChatToBottom(): Promise<void> {
  await browser.execute(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('[class*="overflow-y-auto"]'),
    ).sort((a, b) => b.scrollHeight - a.scrollHeight);
    if (candidates[0]) candidates[0].scrollTop = candidates[0].scrollHeight;
  });
  await browser.pause(250);
}

async function shot(name: string): Promise<void> {
  await browser.pause(400);
  await browser.saveScreenshot(path.join(SHOT_DIR, `${name}.png`));
}

async function clickButtonExact(text: string): Promise<boolean> {
  return browser.execute((label: string) => {
    const btn = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => (b.textContent ?? "").trim() === label,
    );
    if (!btn) return false;
    btn.click();
    return true;
  }, text);
}

async function openProfile(): Promise<boolean> {
  const opened = await browser.execute(() => {
    const btn = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      /Level\s+[ABC][12]/u.test(b.innerText ?? ""),
    );
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (!opened) return false;

  await browser.waitUntil(
    async () => (await browser.execute(() => document.body.innerText)).includes("GRAMMAR PATH"),
    { timeout: 20_000, timeoutMsg: "профиль не открылся: нет GRAMMAR PATH" },
  );
  return true;
}

async function clickStudyTopic(topic: string): Promise<boolean> {
  return browser.execute((topicName: string) => {
    const cards = Array.from(document.querySelectorAll<HTMLElement>("div")).filter((el) =>
      (el.innerText ?? "").includes(topicName),
    );
    for (const card of cards) {
      const button = Array.from(card.querySelectorAll<HTMLButtonElement>("button")).find(
        (b) => (b.innerText ?? "").trim() === "Изучить",
      );
      if (button) {
        button.click();
        return true;
      }
    }
    return false;
  }, topic);
}

async function readRoadmapPanel(): Promise<string> {
  return browser.execute(() => {
    const aside = Array.from(document.querySelectorAll<HTMLElement>("aside")).find((a) => {
      const text = a.innerText ?? "";
      return text.includes("Учебный план") && /завершено/u.test(text);
    });
    return (aside?.innerText ?? "").replace(/\s+/g, " ").trim();
  });
}

async function readGrammarCardText(): Promise<string> {
  return browser.execute(() => {
    const label = Array.from(document.querySelectorAll<HTMLElement>('[class*="uppercase"]')).find(
      (el) => (el.textContent ?? "").trim() === "Грамматика",
    );
    const card = label?.closest<HTMLElement>('div[class*="bg-[#fafafa]"]') ?? null;
    return (card?.innerText ?? "").replace(/\s+/g, " ").trim();
  });
}

async function readQuizCorrectIndexes(): Promise<number[]> {
  return browser.execute(() => {
    const activeId = localStorage.getItem("kaginari_active_chat");
    const rawChats = localStorage.getItem("kaginari_chats");
    if (!activeId || !rawChats) return [];
    const chats = JSON.parse(rawChats) as Array<{
      id: string;
      messages?: Array<{ role?: string; parts?: Array<Record<string, unknown>> }>;
    }>;
    const chat = chats.find((item) => item.id === activeId);
    if (!chat?.messages) return [];
    for (const message of [...chat.messages].reverse()) {
      for (const part of message.parts ?? []) {
        const type = String(part.type ?? "");
        if (
          type !== "tool-startLesson" &&
          type !== "tool-startPracticalLesson" &&
          type !== "tool-startQuiz"
        ) {
          continue;
        }
        const output = part.output as { parts?: Array<Record<string, unknown>> } | undefined;
        const nested = Array.isArray(output?.parts) ? output.parts : [];
        for (const sub of nested) {
          if (String(sub.type ?? "") !== "tool-generateQuiz") continue;
          const data = sub.output as { questions?: Array<{ correctIndex?: number }> } | undefined;
          if (Array.isArray(data?.questions) && data.questions.length > 0) {
            return data.questions.map((q) => Number(q.correctIndex ?? -1));
          }
        }
      }
    }
    return [];
  });
}

async function waitQuizAnswers(timeoutMs = 60_000): Promise<number[]> {
  const deadline = Date.now() + timeoutMs;
  let indexes: number[] = [];
  while (Date.now() < deadline) {
    indexes = await readQuizCorrectIndexes();
    if (indexes.length > 0 && indexes.every((n) => n >= 0 && n <= 3)) return indexes;
    await browser.pause(300);
  }
  return indexes;
}

interface QuizUiState {
  visible: boolean;
  progress: string | null;
  total: number | null;
  options: string[];
}

async function readQuizUi(): Promise<QuizUiState> {
  return browser.execute(() => {
    const spans = Array.from(document.querySelectorAll<HTMLElement>("span"));
    const progressEl = spans.find((span) =>
      /^\d+\s*\/\s*\d+$/u.test((span.textContent ?? "").trim()),
    );
    const progress = progressEl ? (progressEl.textContent ?? "").trim() : null;
    const match = progress?.match(/^(\d+)\s*\/\s*(\d+)$/u) ?? null;
    const options = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
      .filter((button) => {
        const cls = button.getAttribute("class") ?? "";
        return cls.includes("rounded-[10px]") && button.offsetParent !== null;
      })
      .map((button) => (button.innerText ?? "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    return {
      visible: !!progress && options.length >= 2,
      progress,
      total: match ? Number(match[2]) : null,
      options,
    };
  });
}

async function waitQuizVisible(timeoutMs = 300_000): Promise<QuizUiState> {
  const deadline = Date.now() + timeoutMs;
  let last: QuizUiState = { visible: false, progress: null, total: null, options: [] };
  while (Date.now() < deadline) {
    last = await readQuizUi();
    if (last.visible && (last.total ?? 0) >= 8) return last;
    await browser.pause(500);
  }
  return last;
}

async function readLatestGrammarOutput(): Promise<Record<string, unknown> | null> {
  return browser.execute(() => {
    const activeId = localStorage.getItem("kaginari_active_chat");
    const raw = localStorage.getItem("kaginari_chats");
    if (!activeId || !raw) return null;
    const chats = JSON.parse(raw) as Array<{
      id: string;
      messages?: Array<{ parts?: Array<Record<string, unknown>> }>;
    }>;
    const chat = chats.find((item) => item.id === activeId);
    if (!chat?.messages) return null;
    for (const message of [...chat.messages].reverse()) {
      for (const part of message.parts ?? []) {
        const output = part.output as { parts?: Array<Record<string, unknown>> } | undefined;
        for (const sub of output?.parts ?? []) {
          if (String(sub.type ?? "") === "tool-generateGrammarLesson") {
            return (sub.output as Record<string, unknown>) ?? null;
          }
        }
      }
    }
    return null;
  });
}

async function answerCurrentQuestion(correctIndex: number): Promise<boolean> {
  return browser.execute((idx: number) => {
    const options = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).filter(
      (button) => {
        const cls = button.getAttribute("class") ?? "";
        return cls.includes("rounded-[10px]") && button.offsetParent !== null;
      },
    );
    if (!options[idx]) return false;
    options[idx].click();
    return true;
  }, correctIndex);
}

async function advanceQuiz(): Promise<boolean> {
  await browser.pause(250);
  return clickButtonExact("Дальше →");
}

describe("Профиль → тема → roadmap → грамматический урок", () => {
  let storageSnap: Record<string, string> | null = null;
  const checks: Check[] = [];

  before(async () => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const ready = await ui.waitForAppReady(300_000);
    if (!ready.ok) throw new Error(`приложение не готово: ${ready.error}`);
    const prof = await ensureProfile();
    if (prof.error) throw new Error(prof.error);
    if (prof.source === "seeded") {
      const ready2 = await ui.waitForAppReady(180_000);
      if (!ready2.ok) throw new Error(`после профиля приложение не готово: ${ready2.error}`);
    }
    await cleanupTestChats([], []);
    storageSnap = await snapshotStorage();
    await fullWindow();
    await shot("00-start");
  });

  after(async () => {
    fs.writeFileSync(
      path.join(REPORT_DIR, "checks.json"),
      JSON.stringify({ checks, topic: TOPIC, at: new Date().toISOString() }, null, 2),
    );
    if (storageSnap) await restoreStorage(storageSnap).catch(() => {});
  });

  it("генерирует grammar lesson и проходит квиз", async function () {
    this.timeout(1_800_000);

    const opened = await openProfile();
    checks.push({
      name: "профиль открылся",
      ok: opened,
      detail: opened ? "найден GRAMMAR PATH" : "кнопка профиля не найдена",
    });
    expect(opened).toBe(true);
    await shot("01-profile-grammar-path");

    const studied = await clickStudyTopic(TOPIC);
    checks.push({
      name: "в профиле найдена тема и кнопка «Изучить»",
      ok: studied,
      detail: studied ? `тема: ${TOPIC}` : "кнопка не найдена",
    });
    expect(studied).toBe(true);

    // Стартовое сообщение помечено metadata.source=app, поэтому userMessages
    // в DOM не растёт — ждём реальный признак генерации.
    await browser.waitUntil(async () => (await ui.isBusy()) || (await ui.readState()).replies > 0, {
      timeout: 120_000,
      timeoutMsg: "чат после «Изучить» не начал генерацию",
    });
    await ui.waitIdle(3000, 900_000);

    await browser.waitUntil(
      async () => {
        const panel = await readRoadmapPanel();
        return panel.includes("Учебный план") && /завершено/u.test(panel);
      },
      { timeout: 120_000, timeoutMsg: "roadmap не появился после генерации" },
    );
    const panelText = await readRoadmapPanel();
    checks.push({
      name: "roadmap построен для выбранной темы",
      ok: panelText.includes("Учебный план") && /завершено/u.test(panelText),
      detail: panelText.slice(0, 900),
    });
    checks.push({
      name: "в roadmap есть грамматические юниты",
      ok: panelText.includes("Грамматика"),
      detail: panelText.slice(0, 900),
    });
    await shot("02-roadmap-created");

    const stateBeforeLesson = await ui.readState();
    const advanced = await clickButtonExact("Далее →");
    checks.push({
      name: "intro завершён кнопкой «Далее →»",
      ok: advanced,
      detail: advanced ? "клик выполнен" : "кнопка не найдена",
    });
    expect(advanced).toBe(true);

    await browser.waitUntil(
      async () => {
        const st = await ui.readState();
        return st.replies > stateBeforeLesson.replies || (await ui.isBusy());
      },
      { timeout: 60_000, timeoutMsg: "генерация грамматического урока не началась" },
    );
    await ui.waitIdle(3000, 900_000);

    const lessonState = await ui.readState();
    checks.push({
      name: "отрисована карточка грамматики",
      ok: (lessonState.cards["Грамматика"] ?? 0) > 0,
      detail: `Грамматика=${lessonState.cards["Грамматика"] ?? 0}`,
    });
    checks.push({
      name: "отрисована карточка слов",
      ok: (lessonState.cards["Слова и фразы"] ?? 0) > 0,
      detail: `Слова и фразы=${lessonState.cards["Слова и фразы"] ?? 0}`,
    });
    const grammarCardText = await readGrammarCardText();
    checks.push({
      name: "урок соответствует теме «Глагол to be» и собран без degraded-каркаса",
      ok:
        /\b(am|is|are)\b/i.test(grammarCardText) &&
        /to be/i.test(grammarCardText) &&
        !/упрощённом режиме/u.test(grammarCardText) &&
        !/\b(will|going to)\b/i.test(grammarCardText),
      detail: grammarCardText.slice(0, 700),
    });
    const grammarOutput = await readLatestGrammarOutput();
    fs.writeFileSync(
      path.join(REPORT_DIR, "grammar-output.json"),
      JSON.stringify(grammarOutput, null, 2),
    );
    await scrollToGrammarCard();
    await shot("03a-grammar-card");

    const quiz = await waitQuizVisible(300_000);
    checks.push({
      name: "мини-квиз сгенерирован и виден в PracticeHub",
      ok: quiz.visible && quiz.total === 10,
      detail: quiz.visible
        ? `${quiz.total} вопросов, вариантов=${quiz.options.length}, прогресс=${quiz.progress}`
        : "квиз не найден в DOM",
    });
    const chatTextAfterLesson = await ui.bodyText();
    checks.push({
      name: "в активном уроке нет degraded-предупреждений",
      ok: !chatTextAfterLesson.includes("упрощённом режиме"),
      detail: chatTextAfterLesson.includes("упрощённом режиме")
        ? "найдено предупреждение об упрощённом режиме"
        : "предупреждений нет",
    });
    await scrollChatToBottom();
    await shot("03-grammar-lesson-and-quiz");

    const answers = await waitQuizAnswers();
    checks.push({
      name: "correctIndex доступны из состояния квиза",
      ok: answers.length >= 8,
      detail: `получено ответов: ${answers.length}`,
    });

    if (answers.length > 0) {
      for (let i = 0; i < answers.length; i++) {
        const picked = await answerCurrentQuestion(answers[i]);
        if (!picked) {
          checks.push({
            name: `ответ на вопрос ${i + 1}`,
            ok: false,
            detail: "вариант ответа не найден",
          });
          break;
        }
        if (i < answers.length - 1) {
          const next = await advanceQuiz();
          if (!next) {
            checks.push({
              name: `переход к вопросу ${i + 2}`,
              ok: false,
              detail: "кнопка «Дальше →» не найдена",
            });
            break;
          }
        }
      }
      const advancedLast = await advanceQuiz();
      checks.push({
        name: "последний ответ подтверждён",
        ok: advancedLast,
        detail: advancedLast ? "нажата кнопка «Дальше →»" : "кнопка не найдена",
      });
    }

    await browser.waitUntil(
      async () => {
        const body = await ui.bodyText();
        return body.includes("Результат квиза") || body.includes("Правильных ответов");
      },
      { timeout: 30_000, timeoutMsg: "результат квиза не появился" },
    );

    const resultText = await browser.execute(() => {
      const card = Array.from(document.querySelectorAll<HTMLElement>("div")).find((d) =>
        (d.innerText ?? "").includes("Правильных ответов"),
      );
      return (card?.innerText ?? "").replace(/\s+/g, " ").trim();
    });
    const scoreMatch = /Правильных ответов:\s*(\d+)\s*из\s*(\d+)/u.exec(resultText);
    const correct = scoreMatch ? Number(scoreMatch[1]) : 0;
    const total = scoreMatch ? Number(scoreMatch[2]) : 0;
    checks.push({
      name: "квиз завершён и сдан",
      ok: total > 0 && correct >= Math.ceil(total * 0.8),
      detail: resultText.slice(0, 500),
    });
    await scrollChatToBottom();
    await shot("04-quiz-result");

    await browser.waitUntil(
      async () => /2\s*\/\s*\d+\s*завершено/u.test(await readRoadmapPanel()),
      {
        timeout: 30_000,
        timeoutMsg: "план не продвинулся на следующий юнит",
      },
    );
    const panelAfter = await readRoadmapPanel();
    checks.push({
      name: "текущий юнит завершён, план перешёл к следующему",
      ok: /2\s*\/\s*\d+\s*завершено/u.test(panelAfter) && panelAfter.includes("Текущий юнит"),
      detail: panelAfter.slice(0, 900),
    });

    fs.writeFileSync(path.join(REPORT_DIR, "final-dom.txt"), await ui.bodyText());
    const failed = checks.filter((check) => !check.ok);
    expect(failed.map((check) => `${check.name}: ${check.detail}`)).toEqual([]);
  });
});
