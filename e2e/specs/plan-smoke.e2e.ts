// ─────────────────────────────────────────────────────────────────────────────
// plan-smoke — живой e2e-прогон фичи «учебный план» (docs/specs/roadmap.md)
// против реального Tauri-приложения.
//
// Запуск (один spec, не трогая 12 кейсов llm-cases):
//   npx wdio run e2e/wdio.conf.ts --spec e2e/specs/plan-smoke.e2e.ts
//
// Артефакты: e2e/reports/plan-smoke-2026-10-20/
//   unit-*.md       — полный текст сгенерированных юнитов + метрики
//   cards/cards-*   — DOM-порции карточек (грамматика/слова/квиз)
//   panel-*.json, screenshots/, run-summary.json, errors.json
//
// after(): при успехе — e2e/.keep-open (приложение остаётся открытым с тестовым
// чатом, БД не откатывается); при провале — откат localStorage (БД откатит
// onComplete wdio.conf). Сбор консольных ошибок webview — window.__e2eErrors.
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs";
import path from "node:path";
import { browser } from "@wdio/globals";
import * as ui from "../lib/ui";
import {
  ensureProfile,
  snapshotStorage,
  restoreStorage,
  cleanupTestChats,
  writeLastRun,
} from "../lib/profile";

const REPORT_BASE = path.resolve(process.cwd(), "e2e/reports", "plan-smoke-2026-10-20");
// Инкрементальные артефакты: каждый прогон в свой run-<n>/ (первый незанятый),
// чтобы рестарт/крэш не терял данные run1/run2.
const RUN_NO = (() => {
  for (let n = 1; n < 100; n++) {
    if (!fs.existsSync(path.join(REPORT_BASE, `run-${n}`))) return n;
  }
  return 99;
})();
const REPORT_DIR = path.join(REPORT_BASE, `run-${RUN_NO}`);
const SHOT_DIR = path.join(REPORT_DIR, "screenshots");
const CARDS_DIR = path.join(REPORT_DIR, "cards");
const CHAT_TITLE = "plan-smoke — Путешествия A2→B1";
const PLAN_REQUEST =
  "Составь учебный план по теме «Путешествия». Мой уровень сейчас A2, цель — B1.";

// ─── чтение панели RoadmapPanel ──────────────────────────────────────────────

interface PanelUnit {
  idx: number;
  title: string;
  description: string;
  /** Символ маркера: ✓ (completed) / ● (in_progress) / ○ (pending). */
  mark: string | null;
  active: boolean;
  /** Кнопка активного юнита (если отрисована). */
  btn: { text: string; disabled: boolean } | null;
}

interface PanelState {
  present: boolean;
  goal: string | null;
  completed: number | null;
  total: number | null;
  units: PanelUnit[];
}

/** Состояние панели учебного плана. null — панель не отрисована. */
async function readPanel(): Promise<PanelState | null> {
  return browser.execute(() => {
    // Sidebar — тоже <aside>: RoadmapPanel опознаём по уникальным маркерам
    // («Учебный план» + прогресс «N/M завершено»).
    // ВАЖНО (регресс run1/run2): trailing \b после кириллицы («завершено\b»)
    // в JS-regex никогда не матчится — кириллица не \w, границы нет.
    const asides = Array.from(document.querySelectorAll("aside"));
    const aside =
      asides.find((a) => {
        const tx = a.innerText ?? "";
        return (
          tx.includes("Учебный план") &&
          (tx.includes("Юнит завершается") || /\d+\s*\/\s*\d+\s*завершено/u.test(tx))
        );
      }) ?? null;
    if (!aside) return null;
    const lines = (aside.innerText ?? "").split("\n").map((l) => l.trim());
    const goalIdx = lines.findIndex((l) => l === "Цель" || l.startsWith("Цель"));
    const goalLine = goalIdx >= 0 ? (lines[goalIdx] ?? "") : "";
    const goal =
      goalIdx >= 0
        ? goalLine === "Цель"
          ? (lines[goalIdx + 1] ?? null)
          : goalLine.replace(/^Цель[:\s—-]+/u, "").trim() || (lines[goalIdx + 1] ?? null)
        : null;
    const m = /(\d+)\s*\/\s*(\d+)\s*завершено/u.exec(aside.innerText);
    const units: PanelUnit[] = [];
    Array.from(aside.querySelectorAll<HTMLElement>("div.mx-2.my-1")).forEach((it, i) => {
      const full = (it.innerText ?? "")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      const titleLine = full.find((l) => /^\d+\.\s/u.test(l)) ?? full[0] ?? "";
      const markSpan = it.querySelector("span span");
      const btnEl = it.querySelector("button");
      units.push({
        idx: i,
        title: titleLine.replace(/^\d+\.\s*/u, ""),
        description: full
          .filter((l) => l !== titleLine)
          .join(" ")
          .slice(0, 200),
        mark: markSpan ? (markSpan.textContent ?? "").trim() : null,
        active: (it.className ?? "").includes("bg-[#f0eeff]"),
        btn: btnEl ? { text: (btnEl.textContent ?? "").trim(), disabled: !!btnEl.disabled } : null,
      });
    });
    return {
      present: true,
      goal,
      completed: m ? Number(m[1]) : null,
      total: m ? Number(m[2]) : null,
      units,
    };
  });
}

/**
 * Текст тоста об ошибке (Toast.tsx, fixed bottom-5 right-5). Тост висит,
 * пока не закрыт вручную, — поэтому «errorToast=true» в последующих шагах
 * может быть эхом прежнего сбоя; текст помогает отделить сбои друг от друга.
 */
async function readToastText(): Promise<string | null> {
  return browser.execute(() => {
    const el = document.querySelector<HTMLElement>("div.fixed.bottom-5.right-5");
    if (!el) return null;
    const tx = (el.innerText ?? "").replace(/\s+/g, " ").trim();
    return tx.replace(/^Error\s*/u, "") || null;
  });
}

/** Реальные фразы сбоев приложения (ChatCard/UI/тосты) для скана реплик. */
const FAILURE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  {
    re: /модель не ответила вовремя/iu,
    label: "«Модель не ответила вовремя» (таймаут/мёртвый запрос)",
  },
  {
    re: /модель вернула нечитаемый ответ/iu,
    label: "«Модель вернула нечитаемый ответ» (unusable-reply)",
  },
  {
    re: /не удалось получить ответ модели/iu,
    label: "«Не удалось получить ответ модели» (непонятный сбой)",
  },
  {
    re: /не удалось связаться с локальной моделью/iu,
    label: "«Не удалось связаться с llama-server» (unreachable)",
  },
  {
    re: /модель не смогла подготовить ответ/iu,
    label: "fallback-бубл «Модель не смогла подготовить ответ»",
  },
  { re: /произошла ошибка/iu, label: "«произошла ошибка» (текстовый сброс в чате)" },
];

/**
 * Ждёт, пока активный юнит панели сдвинется: юнит `fromIdx` станет ✓, а
 * `fromIdx + 1` — активным. Сдвиг синхронный, генерация после — отдельным
 * скрытым сообщением, поэтому граница короткая (20 с).
 */
async function waitPanelShift(fromIdx: number, timeoutMs = 20_000): Promise<PanelState | null> {
  const deadline = Date.now() + timeoutMs;
  let last: PanelState | null = null;
  while (Date.now() < deadline) {
    last = await readPanel();
    if (last && last.units[fromIdx]?.mark === "✓" && last.units[fromIdx + 1]?.active) return last;
    await browser.pause(100);
  }
  return last;
}

// ─── реплики без обрезки + карточки ──────────────────────────────────────────

/** Все реплики ассистента («English Teacher • now») целиком. */
async function fullReplies(): Promise<string[]> {
  return browser.execute(() => {
    const re = /^\s*English Teacher\s*•\s*now\s*$/u;
    const out: string[] = [];
    for (const d of Array.from(document.querySelectorAll("div"))) {
      if (!re.test(d.innerText ?? "")) continue;
      const b = (d.parentElement?.innerText ?? "").replace(/\s+/g, " ").trim();
      if (b.length > 26) out.push(b);
    }
    return out;
  });
}

/** DOM-порции карточек (стандартный стиль bg-[#fafafa]): грамматика/слова/квиз. */
async function cardsSnapshot(): Promise<Array<{ labels: string[]; text: string }>> {
  return browser.execute(() => {
    const LABELS = ["Грамматика", "Слова и фразы", "Мини-квиз", "Результат квиза"];
    const cards = Array.from(document.querySelectorAll<HTMLElement>("div")).filter((d) => {
      const c = d.getAttribute("class") ?? "";
      return c.includes("bg-[#fafafa]") && c.includes("border-[#f0f0f0]");
    });
    return cards.slice(-12).map((c) => {
      const text = (c.innerText ?? "").replace(/\s+/g, " ").trim();
      return {
        labels: LABELS.filter((lb) => c.textContent?.includes(lb) ?? false),
        text: text.length > 6000 ? text.slice(0, 6000) + "…[обрезано]" : text,
      };
    });
  });
}

interface GenResult {
  /** от t0 до первого признака генерации (стрим/typing/контент); -1, если не увидели */
  tFirstTokenSec: number;
  /** от t0 до затишья */
  tTotalSec: number;
  errorAfter: boolean;
  /** что удерживало приложение занятым в конце ожидания (tаймаут-диагностика) */
  busyTail: string | null;
}

/**
 * Метрики генерации: ждём начала занятости (≤60 с), затем затишья quietMs.
 * Занятость = кнопка Stop или typing-фраза TypingIndicator'а.
 * idleTimeoutMs до 920 s: абсолютный cap приложения 900 s — нельзя обрезать
 * ожидание раньше, чем модель закончит живой стрим.
 */
async function waitGeneration(
  startReplies: number,
  t0: number,
  idleTimeoutMs = 920_000,
  quietMs = 2500,
): Promise<GenResult> {
  let first = -1;
  const pollUntil = t0 + 60_000;
  while (Date.now() < pollUntil) {
    const reason = await ui.busyReason();
    if (reason) {
      first = (Date.now() - t0) / 1000;
      break;
    }
    if ((await ui.readState()).replies > startReplies) {
      first = (Date.now() - t0) / 1000;
      break;
    }
    await browser.pause(100);
  }
  const idle = await ui.waitIdle(quietMs, idleTimeoutMs);
  const st = await ui.readState();
  return {
    tFirstTokenSec: first,
    tTotalSec: (Date.now() - t0) / 1000,
    errorAfter: st.errorToast || st.errorText,
    busyTail: idle.idle ? null : idle.lastReason,
  };
}

// ─── артефакты / сбор проверок ───────────────────────────────────────────────

interface UnitMetrics {
  key: string; // ключ артефакта, напр. "3-intro", "4-lesson"
  unitTitle: string;
  tFirstTokenSec: number | null;
  tTotalSec: number;
  shiftHold: boolean;
  replyDelta: number;
  materialChars: number;
  cards: string[];
  errors: string[];
}

const unitRows: UnitMetrics[] = [];
const anomalies: string[] = [];
const pageErrLog: string[] = [];

/** Проверка шага: копится в список, при провале — заметка в anomalies. */
class Ctx {
  private checks: Array<{ ok: boolean; msg: string }> = [];
  verify(cond: boolean, msg: string): void {
    this.checks.push({ ok: cond, msg });
    if (!cond) anomalies.push(`CHECK FAIL: ${msg}`);
  }
  /** В конце it(): есть проваленные проверки → исключение (тест падает). */
  assertAll(tag: string): void {
    const bad = this.checks.filter((c) => !c.ok);
    if (bad.length) throw new Error(`${tag}: ${bad.map((c) => c.msg).join("; ")}`);
  }
}

function logErr(msg: string): void {
  anomalies.push(`${new Date().toISOString()} ${msg}`);
}

async function saveShot(name: string): Promise<void> {
  try {
    await browser.saveScreenshot(path.join(SHOT_DIR, `${name}.png`));
  } catch (e) {
    logErr(`скриншот ${name}: ${String(e).slice(0, 120)}`);
  }
}

async function grabPageErrors(): Promise<void> {
  try {
    const errs = await browser.execute(() => {
      const w = window as unknown as { __e2eErrors?: string[] };
      return Array.isArray(w.__e2eErrors) ? w.__e2eErrors.slice(-30) : [];
    });
    for (const e of errs) pageErrLog.push(`[page] ${e}`);
  } catch (e) {
    logErr(`pageErrors недоступны: ${String(e).slice(0, 120)}`);
  }
}

async function attachErrorListener(): Promise<void> {
  await browser.execute(() => {
    const w = window as unknown as { __e2eErrors?: string[] };
    if (w.__e2eErrors) return;
    w.__e2eErrors = [];
    window.addEventListener("error", (e) => {
      w.__e2eErrors!.push(`error: ${String((e as ErrorEvent).message ?? e)}`);
    });
    window.addEventListener("unhandledrejection", (e) => {
      w.__e2eErrors!.push(`unhandledrejection: ${String(e.reason)}`);
    });
  });
}

function dumpUnit(
  key: string,
  type: string,
  unitTitle: string,
  rows: Omit<UnitMetrics, "key" | "unitTitle">,
  texts: string[],
  goal: string | null,
): void {
  fs.writeFileSync(
    path.join(REPORT_DIR, `unit-${key}-${type}.md`),
    [
      `# Юнит ${key} (type=${type}) — ${unitTitle}`,
      "",
      `- t_first_token: ${rows.tFirstTokenSec === null ? "—" : `${rows.tFirstTokenSec}s`} (от клика до первого признака генерации)`,
      `- t_total: ${rows.tTotalSec.toFixed(1)}s`,
      `- сдвиг ровно на 1: ${rows.shiftHold ? "да" : "НЕТ"}`,
      `- новых ответов: ${rows.replyDelta}`,
      `- объём материала: ${rows.materialChars} симв.`,
      `- карточки: ${rows.cards.length ? rows.cards.join(", ") : "—"}`,
      `- ошибки: ${rows.errors.length ? rows.errors.join(" | ") : "нет"}`,
      goal ? `- цель плана: ${goal}` : "",
      "",
      "## Материал юнита (реплики ассистента этого шага)",
      ...texts.map((t, i) => `\n--- реплика ${i + 1} ---\n${t}\n`),
    ].join("\n"),
  );
}

// ─── сам прогон ──────────────────────────────────────────────────────────────

describe("plan-smoke — учебный план против реального приложения", () => {
  let storageSnap: Record<string, string> | null = null;
  let success = false;
  let chatId: string | null = null;

  before(async () => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.mkdirSync(CARDS_DIR, { recursive: true });

    const ready = await ui.waitForAppReady(300_000);
    if (!ready.ok) throw new Error(`приложение не готово: ${ready.error}`);
    await browser.execute(() => {
      const w = window as unknown as Record<string, unknown>;
      if (!w.__wdio_original_core__ && w.__TAURI_INTERNALS__) {
        w.__wdio_original_core__ = w.__TAURI_INTERNALS__;
      }
    });
    await attachErrorListener();

    const prof = await ensureProfile();
    if (prof.error) throw new Error(prof.error);
    if (prof.source === "seeded") {
      await attachErrorListener();
      const ready2 = await ui.waitForAppReady(180_000);
      if (!ready2.ok) throw new Error(`после сида профиля приложение не готово: ${ready2.error}`);
    }

    // Хвосты прошлых прогонов, опознанные по заголовкам тестовых шаблонов.
    const removed = await cleanupTestChats([], []);
    if (removed.length)
      console.log(`[plan-smoke] удалены тестовые чаты прошлого прогона: ${removed.join("; ")}`);
    await attachErrorListener();

    try {
      const res = await fetch("http://127.0.0.1:8081/health", {
        signal: AbortSignal.timeout(10_000),
      });
      console.log(
        `[plan-smoke] llama-server: HTTP ${res.status}: ${(await res.text()).slice(0, 120)}`,
      );
    } catch (e) {
      console.log(`[plan-smoke] llama-server недоступен: ${String(e).slice(0, 120)}`);
    }

    storageSnap = await snapshotStorage();
  });

  it("01: новый чат, переименование, готовность", async function () {
    const t = new Ctx();
    const nc = await ui.newChat();
    t.verify(nc.ok, nc.ok ? "новый чат открыт" : `новый чат: ${nc.error}`);
    if (!nc.ok) {
      t.assertAll("01");
      return;
    }
    chatId = (await ui.getActiveChatId()) ?? null;
    console.log(`[plan-smoke] активный чат: ${chatId}`);
    t.verify(!!chatId, "kaginari_active_chat установлен");
    const rr = await ui.renameActiveChat(CHAT_TITLE);
    t.verify(rr.ok, rr.ok ? `название чата «${CHAT_TITLE}»` : `переименование: ${rr.error}`);
    t.assertAll("01");
  });

  it("02: генерация плана (intro → уроки) + авто-интро", async function () {
    this.timeout(1_500_000);
    const t = new Ctx();
    const before = await ui.readState();
    const t0 = Date.now();
    const sent = await ui.send(PLAN_REQUEST, 120_000);
    t.verify(sent.sent, sent.sent ? "запрос плана отправлен" : `отправка: ${sent.error}`);
    if (!sent.sent) {
      t.assertAll("02");
      return;
    }

    // Появление панели с юнитами (план создаётся инструментом во время ответа).
    let panel: PanelState | null = null;
    const tPanel0 = Date.now();
    while (Date.now() - tPanel0 < 420_000) {
      const st = await ui.readState();
      panel = await readPanel();
      if (st.cards["Учебный план готов!"] > 0 && panel && panel.units.length >= 2) break;
      await browser.pause(150);
    }
    t.verify(
      !!panel,
      panel
        ? `панель готова за ${((Date.now() - tPanel0) / 1000).toFixed(1)}s`
        : "панель учебного плана не появилась за 420s",
    );
    if (!panel) {
      await grabPageErrors();
      t.assertAll("02");
      return;
    }
    const tPlanMs = Date.now() - tPanel0;

    // Авто-старт первого юнита (pendingGrammarStart → startIntro/lesson) приходит следом.
    const idle = await ui.waitIdle(3000, 920_000);
    if (!idle.idle) {
      await ui.stopStreaming(30_000);
      t.verify(
        false,
        `генерация после плана не завершилась сама (${idle.lastReason}) — гасили Stop`,
      );
    }

    const after = await ui.readState();
    const panel2 = await readPanel();
    t.verify(
      after.replies >= 2,
      `план + первый юнит (ответов ${after.replies}, было ${before.replies})`,
    );
    const first = panel2?.units[0];
    const firstType =
      first?.btn?.text === "Далее →"
        ? "intro"
        : first?.btn?.text === "Следующий юнит →"
          ? "lesson"
          : (first?.btn?.text ?? "—");
    if (firstType === "intro") {
      t.verify(true, "первый юнит — intro с кнопкой «Далее →» (структура вводного юнита есть)");
    } else if (firstType === "lesson") {
      t.verify(
        false,
        "у плана НЕТ intro-юнита: первый юнит — lesson («Следующий юнит →») — отклонение от структуры intro → lesson",
      );
    } else {
      t.verify(false, `у первого юнита неожиданная кнопка «${first?.btn?.text ?? "—"}»`);
    }
    // Сообщение таймаута, если модель молчала.
    t.verify(
      !/модель не ответила вовремя/iu.test(after.replyTexts.join("\n")),
      "нет сообщения «Модель не ответила вовремя»",
    );
    t.verify(
      panel2?.completed === 0,
      `«0/N завершено» (факт: ${panel2?.completed}/${panel2?.total})`,
    );
    t.verify(
      !after.errorToast && !after.errorText,
      after.errorToast
        ? "тост Error виден"
        : after.errorText
          ? "«произошла ошибка» в чате"
          : "без ошибок",
    );
    t.verify((panel2?.total ?? 0) >= 3, `юнитов в плане ≥ 3 (факт: ${panel2?.total})`);
    // Юниты: intro первым, остальные lesson.
    const units2 = panel2?.units ?? [];
    const types = units2.map((u) => u.mark);
    t.verify(types[0] === "●", `первый юнит в работе (маркер ${types[0]})`);
    t.verify(
      units2.every((u) => !u.active || u === units2[0]),
      "активен ровно один юнит",
    );

    const texts = await fullReplies();
    const autoText = texts[texts.length - 1] ?? "";
    t.verify(
      autoText.length > 120,
      `материал первого юнита содержательный (${autoText.length} симв.)`,
    );
    // Уровень/размер плана из анонса («Уровень: beginner · 8 юнитов»).
    const planAnnounce =
      (await ui.readState()).replyTexts.find((r) => /Учебный план готов/u.test(r)) ?? "";
    const levelMatch = /Уровень:\s*([^\s·]+)\s*·\s*(\d+)\s*юнит/u.exec(planAnnounce);
    const planLevel = levelMatch ? levelMatch[1] : null;
    const planUnitsAnnounced = levelMatch ? Number(levelMatch[2]) : null;
    console.log(`[plan-smoke] анонс плана: уровень=${planLevel}, юнитов=${planUnitsAnnounced}`);

    const cards = await cardsSnapshot();
    const unit0Type = firstType === "intro" ? "intro" : "lesson";
    fs.writeFileSync(
      path.join(REPORT_DIR, `unit-0-${unit0Type}.md`),
      [
        `# Юнит 0 (${unit0Type}) — авто-генерация после создания плана`,
        `- t_plan (панель готова): ${(tPlanMs / 1000).toFixed(1)}s`,
        `- цель плана: ${panel.goal}`,
        `- уровень (из анонса): ${planLevel}`,
        `- юнитов: ${panel.total} (анонс: ${planUnitsAnnounced})`,
        `- юниты: ${(panel2?.units ?? []).map((u) => u.title).join(" | ")}`,
        "",
        `## Материал первого юнита (полный текст последней реплики)`,
        autoText,
      ].join("\n"),
    );
    fs.writeFileSync(path.join(REPORT_DIR, "panel-0-plan.json"), JSON.stringify(panel2, null, 2));
    fs.writeFileSync(path.join(CARDS_DIR, "cards-0-plan.json"), JSON.stringify(cards, null, 2));
    await saveShot("panel-0-plan");
    unitRows.push({
      key: "0",
      unitTitle: first?.title ?? "",
      tFirstTokenSec: null,
      tTotalSec: (Date.now() - t0) / 1000,
      shiftHold: true,
      replyDelta: after.replies - before.replies,
      materialChars: autoText.length,
      cards: [...new Set(cards.flatMap((c) => c.labels))],
      errors: [],
    });
    console.log(
      `[plan-smoke] план за ${(tPlanMs / 1000).toFixed(1)}s, юнитов ${panel.total}, первый юнит (${unit0Type}) ${autoText.length} симв.`,
    );
    t.assertAll("02");
  });

  it("03: чат как чат — свободное сообщение, textarea, стрим", async function () {
    this.timeout(1_200_000);
    const t = new Ctx();
    const st0 = await ui.readState();
    const t0 = Date.now();
    const sent = await ui.send(
      "Emma, do you think autumn is a good season for travelling? What about a trip to Lake Baikal in September?",
    );
    t.verify(sent.sent, sent.sent ? "сообщение 1 отправлено" : `отправка: ${sent.error}`);
    if (sent.sent) {
      const taDisabled = await browser.execute(
        () => (document.querySelector("textarea") as HTMLTextAreaElement | null)?.disabled ?? null,
      );
      t.verify(
        taDisabled === false,
        `textarea активен во время свободного диалога (disabled=${taDisabled})`,
      );
      const res = await waitGeneration(st0.replies, t0);
      t.verify(
        res.tFirstTokenSec >= 0 && res.tFirstTokenSec < 60,
        `генерация началась (first token +${res.tFirstTokenSec}s)`,
      );
      const after = await ui.readState();
      t.verify(after.replies > st0.replies, `ответ пришёл (+${after.replies - st0.replies})`);
      t.verify(!res.errorAfter, "без ошибок");
      t.verify(
        !res.busyTail,
        res.busyTail ? `генерация не завершилась (${res.busyTail})` : "генерация завершилась сама",
      );
    }
    t.assertAll("03");
  });

  it("04: чат как чат — Stop/abort без мёртвых сообщений и тоста", async function () {
    const t = new Ctx();
    const before = await ui.readState();
    const sent = await ui.send(
      "Расскажи, какие вещи обязательно взять с собой на сентябрьское путешествие — список подлиннее, пожалуйста.",
    );
    t.verify(sent.sent, sent.sent ? "сообщение 2 (на Stop) отправлено" : `отправка: ${sent.error}`);
    if (sent.sent) {
      const t0 = Date.now();
      let sawBusy = false;
      while (Date.now() - t0 < 45_000) {
        if (await ui.isBusy()) {
          sawBusy = true;
          break;
        }
        await browser.pause(100);
      }
      t.verify(sawBusy, "стрим начался (Stop виден)");
      const stopped = await ui.stopStreaming(25_000);
      t.verify(
        stopped,
        stopped ? "Stop нажался, затишье наступило" : "Stop не нажался/стрим не остановился",
      );
      await browser.pause(250);
      const after = await ui.readState();
      t.verify(!after.errorToast, "abort не показал тост ошибки (Stop ≠ сбой)");
      t.verify(
        after.replies === before.replies,
        `мёртвых ответов после Stop нет (${before.replies} → ${after.replies})`,
      );
      const ta = await browser.execute(() => {
        const el = document.querySelector("textarea") as HTMLTextAreaElement | null;
        return { disabled: el?.disabled ?? null, value: el?.value ?? "" };
      });
      t.verify(
        ta.disabled === false,
        `textarea снова активен после Stop (disabled=${ta.disabled})`,
      );
      console.log(`[plan-smoke] текст в поле после Stop: «${ta.value.slice(0, 80)}»`);
    }
    t.assertAll("04");
  });

  it("05: чат как чат — второе сообщение подряд, память, порядок ленты", async function () {
    this.timeout(1_200_000);
    const t = new Ctx();
    const st0 = await ui.readState();
    const t0 = Date.now();
    const sent = await ui.send("Мы говорили о Байкале. Какой сентябрь там обычно по погоде?");
    t.verify(sent.sent, sent.sent ? "сообщение 3 отправлено" : `отправка: ${sent.error}`);
    if (sent.sent) {
      const res = await waitGeneration(st0.replies, t0);
      const after = await ui.readState();
      t.verify(
        after.replies > st0.replies,
        `второе сообщение подряд с ответом (+${after.replies - st0.replies})`,
      );
      t.verify(!res.errorAfter, "без ошибок");
      const texts = await fullReplies();
      const joined = texts.slice(-3).join(" ").toLowerCase();
      t.verify(/байкал|baikal/u.test(joined), "память: последний ответ упоминает Байкал");
      const counts = await browser.execute(() => {
        const txt = document.body.innerText;
        return {
          me: (txt.match(/Me\s*•\s*now/gu) ?? []).length,
          teacher: (txt.match(/English Teacher\s*•\s*now/gu) ?? []).length,
        };
      });
      console.log(`[plan-smoke] лента: Me=${counts.me}, Teacher=${counts.teacher}`);
      t.verify(counts.teacher > 0 && counts.me > 0, "в ленте есть и наши сообщения, и ответы");
    }
    t.assertAll("05");
  });

  // ─── продвиж по юнитам: intro → уроки (до 7 слотов) ───────────────────────

  describe("продвиг по юнитам", () => {
    /**
     * Кликнуть кнопку активного юнита, проверить сдвиг ровно на 1, дождаться
     * генерации контента, снять артефакты.
     * Возвращает false, если тип активного юнита не совпал (для skip слотов).
     */
    async function runAdvance(t: Ctx, btnText: string, type: "intro" | "lesson"): Promise<boolean> {
      const panel0 = await readPanel();
      if (!panel0) {
        logErr("панель не отрисована перед продвижением");
        return false;
      }
      const ai = panel0.units.findIndex((u) => u.active);
      if (ai < 0) {
        logErr("активного юнита нет на панели");
        return false;
      }
      const actualBtn = panel0.units[ai].btn?.text ?? "";
      if (actualBtn !== btnText) {
        console.log(
          `[plan-smoke] слот ${type}: активен юнит с кнопкой «${actualBtn}» — шаг пропущен`,
        );
        return false;
      }
      const unitTitle = panel0.units[ai].title;
      const goal = panel0.goal;
      const beforeReplies = (await ui.readState()).replies;
      const shift0 = { completed: panel0.completed, total: panel0.total };
      const t0 = Date.now();

      // WebKit-драйвер не кликает элементы под оверлеями — JS-клик.
      const clicked = await browser.execute((txt: string) => {
        const btn = Array.from(document.querySelectorAll("button")).find(
          (b) => (b.textContent ?? "").trim() === txt,
        );
        if (!btn) return false;
        btn.click();
        return true;
      }, btnText);
      t.verify(clicked, clicked ? `клик «${btnText}»` : `кнопка «${btnText}» не найдена`);
      if (!clicked) return true;

      const panel1 = await waitPanelShift(ai);
      t.verify(
        !!panel1,
        panel1 ? `юнит «${unitTitle}» закрыт (${ai + 2}-й активен)` : "панель не сдвинулась за 20s",
      );
      if (!panel1) return true;
      // Сдвиг проверяем по маркерам и позициям (первично); счётчик «N/M
      // завершено» — вторично (в run1/run2 парсер счётчика был с багом
      // trailing-\b и всегда давал null, хотя фактический сдвиг был).
      const shiftHold =
        panel1.units[ai]?.mark === "✓" &&
        panel1.units[ai + 1]?.active === true &&
        panel1.units.slice(0, ai + 1).every((u) => u.mark === "✓") &&
        panel1.units.filter((u) => u.active).length === 1;
      t.verify(
        shiftHold,
        shiftHold
          ? `сдвиг ровно на 1 по маркерам (юнит ${ai + 1} ✓, активен ${ai + 2})`
          : `мarker-сдвиг нарушен (mark[${ai}]=${panel1.units[ai]?.mark}, active[${ai + 1}]=${panel1.units[ai + 1]?.active})`,
      );
      if (shift0.completed !== null && panel1.completed !== null) {
        t.verify(
          panel1.completed === shift0.completed + 1,
          `счётчик «завершено» сдвинулся ровно на 1 (${shift0.completed} → ${panel1.completed}/${panel1.total})`,
        );
      } else {
        anomalies.push(
          `CHECK NOTE: счётчик «N/M завершено» нечитаем (${shift0.completed} → ${panel1.completed})`,
        );
      }
      // Генерация контента следующего юнита.
      const res = await waitGeneration(beforeReplies, t0, 920_000);
      const texts = await fullReplies();
      const newTexts = texts.slice(beforeReplies);
      const material = newTexts.join("\n").length;
      const cards = await cardsSnapshot();
      const errs: string[] = [];
      if (res.errorAfter) {
        const toast = await readToastText();
        errs.push(
          `тост/текст ошибки после генерации${toast ? `: «${toast}»` : " (текст тоста не прочитан)"}`,
        );
      }
      for (const p of FAILURE_PATTERNS) {
        if (p.re.test(newTexts.join("\n"))) errs.push(p.label);
      }
      if (res.busyTail) errs.push(`генерация не завершилась (${res.busyTail})`);
      if (res.tFirstTokenSec < 0) errs.push("признак стрима так и не наблюдался");

      t.verify(
        newTexts.length > 0 && material >= 300,
        material >= 300
          ? `контент сгенерирован (${newTexts.length} репл., ${material} симв.)`
          : `контент пуст/короткий (${newTexts.length} репл., ${material} симв.)`,
      );
      t.verify(!res.errorAfter, "без ошибок после генерации юнита");

      const key = String(ai + 1);
      unitRows.push({
        key,
        unitTitle,
        tFirstTokenSec: res.tFirstTokenSec < 0 ? null : res.tFirstTokenSec,
        tTotalSec: res.tTotalSec,
        shiftHold,
        replyDelta: newTexts.length,
        materialChars: material,
        cards: [...new Set(cards.flatMap((c) => c.labels))],
        errors: errs,
      });
      dumpUnit(
        key,
        type,
        unitTitle,
        {
          tFirstTokenSec: res.tFirstTokenSec < 0 ? null : res.tFirstTokenSec,
          tTotalSec: res.tTotalSec,
          shiftHold,
          replyDelta: newTexts.length,
          materialChars: material,
          cards: [...new Set(cards.flatMap((c) => c.labels))],
          errors: errs,
        },
        newTexts,
        goal,
      );
      fs.writeFileSync(
        path.join(CARDS_DIR, `cards-${key}-${type}.json`),
        JSON.stringify(cards, null, 2),
      );
      await saveShot(`unit-${key}-${type}`);
      console.log(
        `[plan-smoke] юнит ${key} (${type}): first_token=${res.tFirstTokenSec}s, total=${res.tTotalSec.toFixed(1)}s, материал ${material} симв.`,
      );
      return true;
    }

    it("10: intro — «Далее →» генерирует первый урок", async function () {
      this.timeout(1_500_000);
      const t = new Ctx();
      const done = await runAdvance(t, "Далее →", "intro");
      if (!done) {
        await grabPageErrors();
        this.skip();
        return;
      }
      t.assertAll("10");
    });

    for (let slot = 1; slot <= 7; slot++) {
      it(`2${slot}0: урок-слот ${slot} — «Следующий юнит →»`, async function () {
        this.timeout(1_500_000);
        const t = new Ctx();
        const done = await runAdvance(t, "Следующий юнит →", "lesson");
        if (!done) {
          await grabPageErrors();
          this.skip();
          return;
        }
        // Проверка INV-1: кнопка «Следующий юнит →» снова активна у нового урока.
        const p = await readPanel();
        t.verify(
          !!p?.units.some((u) => u.active && u.btn),
          "у нового юнита есть кнопка продвижения",
        );
        t.assertAll(`2${slot}0`);
      });
    }

    it("99: перезагрузка приложения — история и прогресс сохранены", async function () {
      const t = new Ctx();
      const panelBefore = await readPanel();
      const stBefore = await ui.readState();
      const chatIdBefore = await ui.getActiveChatId();
      const progress = `${panelBefore?.completed}/${panelBefore?.total}`;
      await grabPageErrors(); // ошибки, накопившиеся до reload — последний шанс сохранить

      await ui.reloadApp();
      await browser.execute(() => {
        const w = window as unknown as Record<string, unknown>;
        if (!w.__wdio_original_core__ && w.__TAURI_INTERNALS__) {
          w.__wdio_original_core__ = w.__TAURI_INTERNALS__;
        }
      });
      await attachErrorListener();
      const ready = await ui.waitForAppReady(180_000);
      t.verify(
        ready.ok,
        ready.ok ? "приложение снова готово" : `не готово после reload: ${ready.error}`,
      );

      const chatIdAfter = await ui.getActiveChatId();
      const panelAfter = await readPanel();
      const stAfter = await ui.readState();
      t.verify(
        chatIdAfter === chatIdBefore,
        `активный чат сохранён (${chatIdBefore} → ${chatIdAfter})`,
      );
      t.verify(
        stAfter.replies === stBefore.replies,
        `история сохранена (ответов ${stBefore.replies} → ${stAfter.replies})`,
      );
      t.verify(
        `${panelAfter?.completed}/${panelAfter?.total}` === progress,
        `прогресс плана сохранён (${progress})`,
      );
      await saveShot("after-reload");
      fs.writeFileSync(
        path.join(REPORT_DIR, "panel-99-reload.json"),
        JSON.stringify(
          { panelBefore, panelAfter, stBefore, stAfter, chatIdBefore, chatIdAfter },
          null,
          2,
        ),
      );
      t.assertAll("99");
    });
  });

  after(async () => {
    await grabPageErrors();
    // Успех = добрались до перезагрузки с сохранённым прогрессом. Тогда
    // keep-open: приложение останется открытым с тестовым чатом (БД не
    // откатывается), пользователь/человек проверит чаты руками.
    success = unitRows.some((r) => r.key === "99");
    fs.writeFileSync(
      path.join(REPORT_DIR, "run-summary.json"),
      JSON.stringify({ units: unitRows, success }, null, 2),
    );
    fs.writeFileSync(
      path.join(REPORT_DIR, "errors.json"),
      JSON.stringify({ anomalies, pageErrors: pageErrLog, ts: new Date().toISOString() }, null, 2),
    );

    writeLastRun({
      at: new Date().toISOString(),
      report: REPORT_DIR,
      cases: [
        {
          id: "plan-smoke",
          title: CHAT_TITLE,
          status: success ? "pass" : "fail",
          chatId: chatId ?? undefined,
        },
      ],
    });

    if (success) {
      fs.writeFileSync(
        path.resolve(process.cwd(), "e2e/.keep-open"),
        JSON.stringify({ report: REPORT_DIR, at: new Date().toISOString() }),
      );
      console.log("[plan-smoke] приложение останется открытым с тестовым чатом (keep-open)");
    } else if (storageSnap) {
      await restoreStorage(storageSnap).catch((e) =>
        console.error("[plan-smoke] откат localStorage:", e),
      );
    }
  });
});
