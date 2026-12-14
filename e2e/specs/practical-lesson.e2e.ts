/**
 * practical-lesson — живой e2e практического (функционального) урока.
 *
 * Проверяет два пути:
 *  1) прямой запрос → роутер вызывает startPracticalLesson → PracticalLessonCard
 *     + интерактивный квиз;
 *  2) roadmap для Travel → в плане есть practical-юниты → intro «Далее →»
 *     запускает именно практический урок, а не грамматику.
 *
 * Скриншоты сохраняются в полном окне приложения (maximizeWindow с fallback
 * на setWindowRect по размеру экрана).
 */
import fs from "node:fs";
import path from "node:path";
import { browser, expect } from "@wdio/globals";
import * as ui from "../lib/ui";
import { cleanupTestChats, ensureProfile, snapshotStorage, restoreStorage } from "../lib/profile";

const REPORT_DIR = path.resolve(
  process.cwd(),
  "e2e/reports",
  `practical-${new Date().toISOString().replace(/[:.]/g, "-")}`,
);
const SHOT_DIR = path.join(REPORT_DIR, "screenshots");

interface PracticalCardInfo {
  found: boolean;
  text: string;
  label: string | null;
  phraseCount: number;
  hasDialogue: boolean;
  hasProductionTask: boolean;
  degraded: boolean;
}

async function fullWindow(): Promise<void> {
  try {
    await browser.maximizeWindow();
    return;
  } catch {
    // embedded Tauri WebDriver может не поддерживать maximizeWindow.
  }
  try {
    const screen = await browser.execute(() => ({
      width: window.screen.availWidth,
      height: window.screen.availHeight,
    }));
    await browser.setWindowRect(0, 0, screen.width, screen.height);
  } catch {
    // Оставляем текущий размер: saveScreenshot всё равно снимет окно.
  }
}

async function shot(name: string): Promise<void> {
  await browser.pause(400);
  await browser.saveScreenshot(path.join(SHOT_DIR, `${name}.png`));
}

async function readPracticalCard(): Promise<PracticalCardInfo> {
  return browser.execute(() => {
    const labels = Array.from(document.querySelectorAll<HTMLElement>('[class*="uppercase"]'));
    const label = labels.find((el) => (el.textContent ?? "").trim() === "Практика");
    const card = label?.closest<HTMLElement>('div[class*="bg-[#fafafa]"]') ?? null;
    const text = (card?.innerText ?? "").replace(/\s+/g, " ").trim();
    const phraseBlocks = card
      ? Array.from(card.querySelectorAll<HTMLElement>('div[class*="bg-white"]')).filter((el) =>
          /Когда|фраз|Could|Here is|I have|What /i.test(el.innerText ?? ""),
        ).length
      : 0;
    return {
      found: !!card,
      text,
      label: label ? (label.textContent ?? "").trim() : null,
      phraseCount: phraseBlocks,
      hasDialogue: text.includes("Диалог-образец"),
      hasProductionTask: text.includes("Ваша очередь"),
      degraded: text.includes("упрощённом режиме"),
    };
  });
}

async function readRoadmapText(): Promise<string> {
  return browser.execute(() => {
    const aside = Array.from(document.querySelectorAll<HTMLElement>("aside")).find((a) => {
      const t = a.innerText ?? "";
      return t.includes("Учебный план") && /завершено/u.test(t);
    });
    return (aside?.innerText ?? "").replace(/\s+/g, " ").trim();
  });
}

async function clickButton(text: string): Promise<boolean> {
  return browser.execute((label: string) => {
    const btn = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => (b.textContent ?? "").trim() === label,
    );
    if (!btn) return false;
    btn.click();
    return true;
  }, text);
}

async function waitPracticalCard(timeoutMs = 300_000): Promise<PracticalCardInfo> {
  const deadline = Date.now() + timeoutMs;
  let last = await readPracticalCard();
  while (Date.now() < deadline) {
    last = await readPracticalCard();
    if (last.found) return last;
    await browser.pause(500);
  }
  return last;
}

describe("practical lesson — реальное приложение", () => {
  let storageSnap: Record<string, string> | null = null;
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

  before(async () => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const ready = await ui.waitForAppReady(300_000);
    if (!ready.ok) throw new Error(`приложение не готово: ${ready.error}`);
    const prof = await ensureProfile();
    if (prof.error) throw new Error(prof.error);
    if (prof.source === "seeded") {
      const ready2 = await ui.waitForAppReady(180_000);
      if (!ready2.ok) throw new Error(`после сида профиля приложение не готово: ${ready2.error}`);
    }
    await cleanupTestChats([], []);
    storageSnap = await snapshotStorage();
    await fullWindow();
    await shot("00-app-ready");
  });

  after(async () => {
    fs.writeFileSync(
      path.join(REPORT_DIR, "checks.json"),
      JSON.stringify({ checks, at: new Date().toISOString() }, null, 2),
    );
    if (storageSnap) await restoreStorage(storageSnap).catch(() => {});
  });

  it("прямой запрос создаёт практический урок и квиз", async function () {
    this.timeout(1_800_000);
    const created = await ui.newChat();
    if (!created.ok) throw new Error(created.error ?? "не удалось создать чат");

    const sent = await ui.send(
      "Проведи практический урок по теме «регистрация в аэропорту» для уровня A2. Нужны фразы для стойки регистрации, диалог и задание.",
    );
    if (!sent.sent) throw new Error(sent.error ?? "не удалось отправить сообщение");
    await ui.waitIdle(3000, 900_000);

    const card = await waitPracticalCard(300_000);
    checks.push({
      name: "PracticalLessonCard отрисована",
      ok: card.found,
      detail: card.found ? card.text.slice(0, 500) : "карточка не найдена",
    });
    checks.push({
      name: "есть ключевые фразы",
      ok: card.phraseCount >= 3 || /Ключевые фразы/.test(card.text),
      detail: `phraseBlocks=${card.phraseCount}`,
    });
    checks.push({
      name: "есть диалог-образец",
      ok: card.hasDialogue,
      detail: card.hasDialogue ? "найден" : "нет",
    });
    checks.push({
      name: "есть продуктивное задание",
      ok: card.hasProductionTask,
      detail: card.hasProductionTask ? "найдено" : "нет",
    });

    const quiz = await ui.waitQuizGenerated({
      minQuestions: 8,
      minOptions: 2,
      expectInputBlocked: true,
      timeoutMs: 300_000,
    });
    checks.push({
      name: "квиз практического урока сгенерирован",
      ok: quiz.ok,
      detail: quiz.ok
        ? `${quiz.total} вопросов, вариантов=${quiz.options}, вопрос=${quiz.questionText}`
        : (quiz.error ?? "квиз не найден"),
    });

    const st = await ui.readState();
    checks.push({
      name: "нет ошибок в UI",
      ok: !st.errorToast && !st.errorText,
      detail: st.errorToast ? "error toast" : st.errorText ? "error text" : "clean",
    });

    await shot("01-direct-practical-lesson");
    const dom = await browser.execute(() => document.body.innerText);
    fs.writeFileSync(path.join(REPORT_DIR, "direct-practical-dom.txt"), dom);
    expect(card.found).toBe(true);
  });

  it("roadmap создаёт practical-юниты и запускает практический урок после intro", async function () {
    this.timeout(1_800_000);
    const created = await ui.newChat();
    if (!created.ok) throw new Error(created.error ?? "не удалось создать чат");

    const sent = await ui.send(
      "Составь учебный план по теме «Путешествия». Мой уровень сейчас A2, цель — B1. Нужны реальные ситуации: аэропорт, отель, кафе, направления.",
    );
    if (!sent.sent) throw new Error(sent.error ?? "не удалось отправить сообщение");
    await ui.waitIdle(3000, 900_000);
    const auto = await ui.waitAutoMessage({
      minUserMessages: 2,
      minReplies: 1,
      timeoutMs: 300_000,
    });
    if (!auto.ok) console.warn("[practical-e2e] auto intro:", auto.error);

    const roadmapText = await readRoadmapText();
    const hasPracticalBadge = roadmapText.includes("Практика");
    checks.push({
      name: "roadmap содержит practical-юниты",
      ok: hasPracticalBadge,
      detail: roadmapText.slice(0, 800),
    });
    fs.writeFileSync(path.join(REPORT_DIR, "roadmap-text.txt"), roadmapText);
    await shot("02-roadmap-practical-units");

    const before = await ui.readState();
    const clicked = await clickButton("Далее →");
    checks.push({
      name: "intro можно закрыть кнопкой «Далее →»",
      ok: clicked,
      detail: clicked ? "клик выполнен" : "кнопка не найдена",
    });
    if (clicked) {
      // Ждём первый признак генерации нового урока, затем затишье.
      await browser.waitUntil(
        async () => {
          const st = await ui.readState();
          return st.replies > before.replies || (await ui.isBusy());
        },
        { timeout: 60_000, timeoutMsg: "практический урок не начал генерироваться" },
      );
      await ui.waitIdle(3000, 900_000);
      const card = await waitPracticalCard(300_000);
      checks.push({
        name: "после intro сгенерирован практический, а не грамматический урок",
        ok: card.found,
        detail: card.found ? card.text.slice(0, 700) : "PracticalLessonCard не найдена",
      });
      await shot("03-roadmap-practical-lesson");
      const dom = await browser.execute(() => document.body.innerText);
      fs.writeFileSync(path.join(REPORT_DIR, "roadmap-practical-dom.txt"), dom);
      expect(card.found).toBe(true);
    }

    const failed = checks.filter((c) => !c.ok);
    expect(failed.map((c) => `${c.name}: ${c.detail}`)).toEqual([]);
  });
});
