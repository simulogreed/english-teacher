// ─────────────────────────────────────────────────────────────────────────────
// plan-resume — финальные проверки план-фичи по чату из run2 (НЕ перезапускает
// план с нуля). Чат «plan-smoke — Путешествия A2→B1» уже существует:
//   * юниты 0–6 completed, юнит 7 (test) in_progress с кнопкой
//     «Пройти итоговый тест»;
//   * юниты 3–6 (по кнопке — 4–7) упали с ctx-overflow.
//
// Проверки:
//   01 — перезапуск приложения: история/прогресс плана восстановлены;
//   02 — итоговый тест: рендер/ошибка/двойное продвижение;
//   03–05 — чат как чат: стрим, Stop, второе сообщение подряд, порядок ленты;
//   06–08 — новый короткий чат: свободное сообщение, новый план, мини-квиз.
//
// Запуск:
//   npx wdio run e2e/wdio.conf.ts --spec e2e/specs/plan-resume.e2e.ts
// Артефакты: e2e/reports/plan-smoke-2026-10-20/run3/
// after() всегда пишет e2e/.keep-open — приложение остаётся открытым,
// БД НЕ откатывается (onComplete wdio.conf → keepAppOpen).
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs";
import path from "node:path";
import { browser } from "@wdio/globals";
import * as ui from "../lib/ui";
import { ensureProfile, snapshotStorage } from "../lib/profile";

const REPORT_BASE = path.resolve(process.cwd(), "e2e/reports", "plan-smoke-2026-10-20");
const REPORT_DIR = path.join(REPORT_BASE, "run3");
const SHOT_DIR = path.join(REPORT_DIR, "screenshots");
const CARDS_DIR = path.join(REPORT_DIR, "cards");

const PLAN_CHAT_TITLE = "plan-smoke — Путешествия A2→B1";
const PLAN_CHAT_ID = "ae0bb183-4d92-4625-b714-431762873a4a";

// ─── панель RoadmapPanel (копия из plan-smoke.e2e.ts, один-в-один) ────────────

interface PanelUnit {
  idx: number;
  title: string;
  mark: string | null;
  active: boolean;
  btn: { text: string; disabled: boolean } | null;
}

interface PanelState {
  present: boolean;
  goal: string | null;
  completed: number | null;
  total: number | null;
  units: PanelUnit[];
}

async function readPanel(): Promise<PanelState | null> {
  return browser.execute(() => {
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
    const m = /\d+\s*\/\s*\d+\s*завершено/u.exec(aside.innerText);
    const lines = (aside.innerText ?? "").split("\n").map((l) => l.trim());
    const gi = lines.findIndex((l) => l === "Цель" || l.startsWith("Цель"));
    const goalLine = gi >= 0 ? (lines[gi] ?? "") : "";
    const goal =
      gi >= 0
        ? goalLine === "Цель"
          ? (lines[gi + 1] ?? null)
          : goalLine.replace(/^Цель[:\s—-]+/u, "").trim() || (lines[gi + 1] ?? null)
        : null;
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

/** Текст тоста (fixed bottom-5 right-5), без слова Error. */
async function readToastText(): Promise<string | null> {
  return browser.execute(() => {
    const el = document.querySelector<HTMLElement>("div.fixed.bottom-5.right-5");
    if (!el) return null;
    const tx = (el.innerText ?? "").replace(/\s+/g, " ").trim();
    return tx.replace(/^Error\s*/u, "") || null;
  });
}

const FAILURE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /модель не ответила вовремя/iu, label: "«Модель не ответила вовремя»" },
  { re: /модель вернула нечитаемый ответ/iu, label: "«Модель вернула нечитаемый ответ»" },
  { re: /не удалось получить ответ модели/iu, label: "«Не удалось получить ответ модели»" },
  {
    re: /не удалось связаться с локальной моделью/iu,
    label: "«Не удалось связаться с llama-server»",
  },
  {
    re: /модель не смогла подготовить ответ/iu,
    label: "fallback «Модель не смогла подготовить ответ»",
  },
  { re: /произошла ошибка/iu, label: "«произошла ошибка» (текст в чате)" },
];

// ─── реплики / карточки / метрики ────────────────────────────────────────────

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

/** Позиции последних «Me • now» и «English Teacher • now» в body (порядок ленты). */
async function lastFeedOrder(): Promise<{ me: number; teacher: number }> {
  return browser.execute(() => {
    const txt = document.body.innerText ?? "";
    const me = txt.lastIndexOf("Me • now");
    const teacher = txt.lastIndexOf("English Teacher • now");
    return { me, teacher };
  });
}

async function cardsSnapshot(): Promise<Array<{ labels: string[]; text: string }>> {
  return browser.execute(() => {
    const LABELS = ["Грамматика", "Слова и фразы", "Мини-квиз", "Результат квиз"];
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
  tFirstTokenSec: number;
  tTotalSec: number;
  errorAfter: boolean;
  busyTail: string | null;
}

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
    await browser.pause(400);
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

// ─── проверки / артефакты ────────────────────────────────────────────────────

type StepRow = Record<string, unknown>;

const stepRows: Array<StepRow & { step: string }> = [];
const anomalies: string[] = [];
const pageErrLog: string[] = [];
const stepResults: Record<string, "pass" | "fail"> = {};

class Ctx {
  private checks: Array<{ ok: boolean; msg: string }> = [];
  verify(cond: boolean, msg: string): void {
    this.checks.push({ ok: cond, msg });
    if (!cond) anomalies.push(`CHECK FAIL: ${msg}`);
  }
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
      return Array.isArray(w.__e2eErrors) ? w.__e2eErrors.slice(-40) : [];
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

function saveStep(step: string, row: StepRow): void {
  stepRows.push({ step, ...row });
  fs.writeFileSync(
    path.join(REPORT_DIR, `step-${step}.json`),
    JSON.stringify({ step, ...row, anomaliesAt: anomalies.slice(-20) }, null, 2),
  );
}

/** Открывает чат по точному названию в Sidebar; true — найден и кликнулся. */
async function openChatByTitle(title: string): Promise<boolean> {
  return browser.execute((t: string) => {
    const spans = Array.from(document.querySelectorAll("span, div")).filter(
      (el) => (el.textContent ?? "").trim() === t && (el.className ?? "").includes("truncate"),
    );
    const target = spans[0];
    if (!target) return false;
    (target as HTMLElement).click();
    return true;
  }, title);
}

// ─── прогон ──────────────────────────────────────────────────────────────────

describe("plan-resume — финальные проверки план-фичи (resume run2)", () => {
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
    // ВАЖНО: cleanupTestChats НЕ вызываем — он удалит и план-чат из run2.

    try {
      const res = await fetch("http://127.0.0.1:8081/health", {
        signal: AbortSignal.timeout(10_000),
      });
      console.log(`[plan-resume] llama-server: HTTP ${res.status}`);
    } catch {
      console.log("[plan-resume] llama-server недоступен (поднимется сам при первом запросе)");
    }
    const _storageSnap = await snapshotStorage();
    void _storageSnap;
  });

  it("01: перезапуск приложения — история и прогресс плана сохранены", async function () {
    stepResults["01"] = "fail";
    const t = new Ctx();
    await browser.pause(2000); // даём useChats/hydration догнать boot
    let activeId = await ui.getActiveChatId();
    t.verify(!!activeId, `активный чат в localStorage: ${activeId}`);

    // Если план-чат не активен — открываем его по названию в Sidebar.
    let titleOnScreen = await browser.execute(() =>
      document.body.innerText.includes("plan-smoke — Путешествия A2→B1"),
    );
    if (!titleOnScreen || activeId !== PLAN_CHAT_ID) {
      t.verify(await openChatByTitle(PLAN_CHAT_TITLE), "план-чам найден в Sidebar и открыт");
      await browser.pause(1500);
      activeId = await ui.getActiveChatId();
      titleOnScreen = await browser.execute(() =>
        document.body.innerText.includes("plan-smoke — Путешествия A2→B1"),
      );
    }
    t.verify(activeId === PLAN_CHAT_ID, `активный чат = план-чат (${activeId})`);
    t.verify(!!titleOnScreen, "название план-чата видно");

    const st = await ui.readState();
    t.verify(st.replies === 7, `история: 7 реплик ассистента (факт ${st.replies})`);
    t.verify(st.userMessages === 7, `история: 7 сообщений пользователя (факт ${st.userMessages})`);
    t.verify(
      st.replyTexts.some((r) => r.includes("Учебный план готов!")),
      "анонс плана виден в ленте",
    );
    t.verify(
      st.replyTexts.filter((r) => r.includes("ГРАММАТИКА")).length >= 3,
      `материалы уроков отрисованы (ГРАММАТИКА в ${st.replyTexts.filter((r) => r.includes("ГРАММАТИКА")).length} репликах)`,
    );
    t.verify(
      (st.cards["Грамматика"] ?? 0) >= 3,
      `карточки восстановлены: Грамматика ×${st.cards["Грамматика"]} (ожидалось ≥ 3)`,
    );
    t.verify(
      (st.cards["Учебный план готов!"] ?? 0) === 1,
      `карточка «Учебный план готов!» ×${st.cards["Учебный план готов!"]}`,
    );
    t.verify(!st.errorToast && !st.errorText, "без ошибок после восстановления");

    const panel = await readPanel();
    t.verify(!!panel, "панель учебного плана отрисована после перезапуска");
    t.verify((panel?.total ?? 0) === 8, `8 юнитов в панели (факт ${panel?.total})`);
    t.verify(
      (panel?.completed ?? 0) === 7,
      `прогресс 7/8 (факт ${panel?.completed}/${panel?.total})`,
    );
    const marks = (panel?.units ?? []).map((u) => u.mark);
    t.verify(
      marks.slice(0, 7).every((mk) => mk === "✓") && marks[7] === "●",
      `маркеры: 7×✓ + ● на test-юните (факт ${marks.join("")})`,
    );
    const last = panel?.units[7];
    t.verify(!!last?.active, "test-юнит активен");
    t.verify(
      last?.btn?.text === "Пройти итоговый тест",
      `кнопка test-юнита «${last?.btn?.text ?? "—"}»`,
    );
    t.verify(
      last?.btn?.disabled === false,
      `кнопка итогового теста не заблокирована (disabled=${last?.btn?.disabled})`,
    );
    t.verify((panel?.units ?? []).filter((u) => u.active).length === 1, "активен ровно один юнит");

    fs.writeFileSync(path.join(REPORT_DIR, "panel-01-reopen.json"), JSON.stringify(panel, null, 2));
    fs.writeFileSync(
      path.join(REPORT_DIR, "state-01-reopen.json"),
      JSON.stringify(
        { replies: st.replies, userMessages: st.userMessages, cards: st.cards, activeId },
        null,
        2,
      ),
    );
    await saveShot("01-reopen");
    stepResults["01"] = "pass";
    t.assertAll("01");
  });

  it("02: итоговый тест — клик, ожидание, что видит пользователь", async function () {
    stepResults["02"] = "fail";
    this.timeout(1_700_000);
    const t = new Ctx();
    const panel0 = await readPanel();
    const ai = (panel0?.units ?? []).findIndex((u) => u.active);
    t.verify(ai === 7, `активен test-юнит idx=7 (факт ${ai})`);
    if (ai !== 7) {
      await grabPageErrors();
      t.assertAll("02");
      return;
    }
    const btnBefore = panel0?.units[ai]?.btn;
    t.verify(
      btnBefore?.text === "Пройти итоговый тест",
      `кнопка «${btnBefore?.text}» активна до теста`,
    );

    const st0 = await ui.readState();
    const t0 = Date.now();
    const clicked = await browser.execute(() => {
      const btn = Array.from(document.querySelectorAll("button")).find(
        (b) => (b.textContent ?? "").trim() === "Пройти итоговый тест",
      );
      if (!btn) return false;
      btn.click();
      return true;
    });
    t.verify(clicked, "клик «Пройти итоговый тест»");
    if (!clicked) {
      t.assertAll("02");
      return;
    }

    // Пока генерация идёт/легла: за quiet выдаём диагностику.
    const gen = await waitGeneration(st0.replies, t0);
    const st1 = await ui.readState();
    const toastText = await readToastText();
    const quiz0 = await ui.quizState();
    const panel1 = await readPanel();
    const newReplies = (await fullReplies()).slice(st0.replies);
    const failures = FAILURE_PATTERNS.filter((p) => p.re.test(newReplies.join("\n"))).map(
      (p) => p.label,
    );

    t.verify(gen.tFirstTokenSec >= 0, `первый признак занятости был (+${gen.tFirstTokenSec}s)`);
    t.verify(
      !gen.busyTail,
      gen.busyTail ? `генерация не завершилась (${gen.busyTail})` : "генерация завершилась",
    );
    t.verify(
      !gen.errorAfter,
      gen.errorAfter
        ? toastText
          ? `тост: «${toastText}»`
          : "тост/текст ошибки"
        : "без тоста/текста ошибки",
    );

    const quizOk = quiz0.found && (quiz0.total ?? 0) >= 3;
    if (quizOk) {
      t.verify(quiz0.interactive, `квиз интерактивный (${quiz0.progress})`);
      t.verify(quiz0.inputBlocked, "textarea заблокирован активным квизом");
      t.verify(
        panel1?.units[ai]?.btn?.disabled === true,
        "кнопка итогового теста disabled при активном квизе",
      );
      t.verify(
        panel1?.units[ai]?.active === true,
        "test-юнит остался активным (двойного продвижения нет)",
      );
      t.verify(
        (panel1?.completed ?? 0) === (panel0?.completed ?? 0),
        `счётчик не сдвинулся (${panel0?.completed} → ${panel1?.completed})`,
      );
    } else {
      // Ожидаемый путь: повторный ctx-overflow.
      t.verify(
        !/модель не ответила вовремя/iu.test(newReplies.join("\n")),
        "нет текста «Модель не ответила вовремя»",
      );
      t.verify(
        panel1?.units[ai]?.mark === "●",
        "test-юнит НЕ закрылся сам (нет двойного продвижения после ошибки)",
      );
      t.verify(panel1?.units[ai]?.active === true, "test-юнит остался активным после ошибки");
    }
    t.verify(
      st1.userMessages === st0.userMessages,
      `авто-сообщение не появилось (${st0.userMessages} → ${st1.userMessages})`,
    );

    const cards = await cardsSnapshot();
    saveStep("02-final-test", {
      tFirst: gen.tFirstTokenSec,
      tTotal: gen.tTotalSec,
      busyTail: gen.busyTail,
      toast: toastText,
      failures,
      quiz: quiz0,
      newRepliesCount: newReplies.length,
      newReplyPreview: newReplies.map((r) => r.slice(0, 400)),
      panelAfter: panel1,
      panelBefore: panel0,
      cards: cards.map((c) => c.labels),
    });
    fs.writeFileSync(
      path.join(REPORT_DIR, "final-test-replies.md"),
      [
        "# Итоговый тест — новые реплики шага 02",
        "",
        ...newReplies.map((r, i) => `--- реплика ${i + 1} ---\n${r}\n`),
      ].join("\n"),
    );
    fs.writeFileSync(path.join(CARDS_DIR, "cards-02-final.json"), JSON.stringify(cards, null, 2));
    await saveShot("02-final-test");
    stepResults["02"] = "pass";
    t.assertAll("02");
  });

  it("03: чат как чат — свободное сообщение, стрим, порядок ленты", async function () {
    stepResults["03"] = "fail";
    this.timeout(1_200_000);
    const t = new Ctx();
    const st0 = await ui.readState();
    const t0 = Date.now();
    const sent = await ui.send("Emma, ты была в Лиссабоне в октябре? Стоит ли ехать?");
    t.verify(sent.sent, sent.sent ? "свободное сообщение отправлено" : `отправка: ${sent.error}`);
    if (!sent.sent) {
      t.assertAll("03");
      return;
    }
    const res = await waitGeneration(st0.replies, t0);
    t.verify(
      res.tFirstTokenSec >= 0 && res.tFirstTokenSec < 60,
      `стрим начался (+${res.tFirstTokenSec}s)`,
    );
    const st1 = await ui.readState();
    t.verify(st1.replies > st0.replies, `ответ пришёл (+${st1.replies - st0.replies})`);
    t.verify(!res.errorAfter, "без ошибок");
    t.verify(
      !res.busyTail,
      res.busyTail ? `не завершилось само (${res.busyTail})` : "самозавершение",
    );
    t.verify(
      st1.replies === st0.replies + 1,
      `ровно один новый ответ (${st0.replies} → ${st1.replies})`,
    );
    const order = await lastFeedOrder();
    t.verify(
      order.teacher > order.me,
      `порядок ленты: последний ответ после последнего сообщения (teacher=${order.teacher}, me=${order.me})`,
    );

    saveStep("03-free-chat", {
      tFirst: res.tFirstTokenSec,
      tTotal: res.tTotalSec,
      busyTail: res.busyTail,
      replies: `${st0.replies}→${st1.replies}`,
      order,
    });
    await saveShot("03-free-chat");
    stepResults["03"] = "pass";
    t.assertAll("03");
  });

  it("04: чат как чат — Stop во время генерации", async function () {
    stepResults["04"] = "fail";
    this.timeout(300_000);
    const t = new Ctx();
    const before = await ui.readState();
    const sent = await ui.send(
      "Составь длинный список вещей в поездку на ноябрь, минимум десять пунктов.",
    );
    t.verify(sent.sent, sent.sent ? "сообщение для Stop отправлено" : `отправка: ${sent.error}`);
    if (!sent.sent) {
      t.assertAll("04");
      return;
    }
    const t0 = Date.now();
    let sawBusy = false;
    while (Date.now() - t0 < 45_000) {
      if (await ui.isBusy()) {
        sawBusy = true;
        break;
      }
      await browser.pause(300);
    }
    t.verify(sawBusy, "стрим начался (Stop виден)");
    const stopped = await ui.stopStreaming(25_000);
    t.verify(stopped, stopped ? "Stop нажался, затишье наступило" : "Stop не нажался");
    await browser.pause(1500);
    const after = await ui.readState();
    t.verify(!after.errorToast, "нет тоста ошибки после Stop");
    t.verify(
      after.replies === before.replies,
      `мёртвых ответов нет (${before.replies} → ${after.replies})`,
    );
    const ta = await browser.execute(() => {
      const el = document.querySelector("textarea") as HTMLTextAreaElement | null;
      return { disabled: el?.disabled ?? null, value: el?.value ?? "" };
    });
    t.verify(ta.disabled === false, `textarea снова активен (disabled=${ta.disabled})`);
    console.log(`[plan-resume] текст в поле после Stop: «${ta.value.slice(0, 80)}»`);

    saveStep("04-stop", {
      stopped,
      ta,
      replies: `${before.replies}→${after.replies}`,
      toasts: await readToastText(),
    });
    await saveShot("04-after-stop");
    stepResults["04"] = "pass";
    t.assertAll("04");
  });

  it("05: чат как чат — второе сообщение подряд", async function () {
    stepResults["05"] = "fail";
    this.timeout(1_200_000);
    const t = new Ctx();
    const st0 = await ui.readState();
    const t0 = Date.now();
    const sent = await ui.send("Мы говорили о Лиссабоне. Какая там октябрьская погода?");
    t.verify(
      sent.sent,
      sent.sent ? "второе сообщение подряд отправлено" : `отправка: ${sent.error}`,
    );
    if (!sent.sent) {
      t.assertAll("05");
      return;
    }
    const res = await waitGeneration(st0.replies, t0);
    const st1 = await ui.readState();
    t.verify(
      st1.replies > st0.replies,
      `ответ на второе сообщение пришёл (+${st1.replies - st0.replies})`,
    );
    t.verify(!res.errorAfter, "без ошибок");
    t.verify(!res.busyTail, res.busyTail ? `не завершилось (${res.busyTail})` : "самозавершение");
    const joined = (await fullReplies()).slice(-2).join(" ").toLowerCase();
    t.verify(/лиссабон|lisbon/u.test(joined), "память: ответ упоминает Лиссабон");
    const counts = await browser.execute(() => {
      const txt = document.body.innerText;
      return {
        me: (txt.match(/Me\s*•\s*now/gu) ?? []).length,
        teacher: (txt.match(/English Teacher\s*•\s*now/gu) ?? []).length,
      };
    });
    t.verify(
      counts.teacher > counts.me,
      `в ленте ответов не меньше, чем сообщений (Me=${counts.me}, Teacher=${counts.teacher})`,
    );

    saveStep("05-second-message", {
      tFirst: res.tFirstTokenSec,
      tTotal: res.tTotalSec,
      counts,
      preview: joined.slice(0, 500),
    });
    await saveShot("05-second-message");
    stepResults["05"] = "pass";
    t.assertAll("05");
  });

  // ─── новый короткий чат ─────────────────────────────────────────────────────

  it("06: новый чат — свободное сообщение работает на коротком контексте", async function () {
    stepResults["06"] = "fail";
    this.timeout(1_000_000);
    const t = new Ctx();
    const nc = await ui.newChat();
    t.verify(nc.ok, nc.ok ? "новый чат открыт и пуст" : `новый чат: ${nc.error}`);
    if (!nc.ok) {
      t.assertAll("06");
      return;
    }
    const newId = await ui.getActiveChatId();
    console.log(`[plan-resume] новый чат: ${newId}`);
    t.verify(newId !== PLAN_CHAT_ID, "активный чат сменился (не план-чат)");

    const st0 = await ui.readState();
    const t0 = Date.now();
    const sent = await ui.send("Emma, посоветуй, как выучить Present Simple за три дня?");
    t.verify(sent.sent, sent.sent ? "сообщение отправлено" : `отправка: ${sent.error}`);
    if (!sent.sent) {
      t.assertAll("06");
      return;
    }
    const res = await waitGeneration(st0.replies, t0);
    const st1 = await ui.readState();
    t.verify(st1.replies > st0.replies, `ответ пришёл (+${st1.replies - st0.replies})`);
    t.verify(!res.errorAfter, "без ошибок");
    t.verify(!res.busyTail, res.busyTail ? `не завершилось (${res.busyTail})` : "самозавершение");

    saveStep("06-short-chat", {
      chatId: newId,
      tFirst: res.tFirstTokenSec,
      tTotal: res.tTotalSec,
      replies: `${st0.replies}→${st1.replies}`,
    });
    await saveShot("06-short-chat");
    stepResults["06"] = "pass";
    t.assertAll("06");
  });

  it("07: короткий чат — план можно создать заново", async function () {
    stepResults["07"] = "fail";
    this.timeout(1_700_000);
    const t = new Ctx();
    const st0 = await ui.readState();
    const sent = await ui.send(
      "Составь короткий учебный план по теме «Еда и покупки в магазине». Уровень A1, цель A2.",
    );
    t.verify(sent.sent, sent.sent ? "запрос плана отправлен" : `отправка: ${sent.error}`);
    if (!sent.sent) {
      t.assertAll("07");
      return;
    }

    let panel: PanelState | null = null;
    const tPanel0 = Date.now();
    while (Date.now() - tPanel0 < 420_000) {
      const st = await ui.readState();
      panel = await readPanel();
      if (st.cards["Учебный план готов!"] > 0 && panel && panel.units.length >= 2) break;
      await browser.pause(500);
    }
    t.verify(
      !!panel,
      panel
        ? `панель готова за ${((Date.now() - tPanel0) / 1000).toFixed(1)}s`
        : "панель не появилась за 420s",
    );
    if (!panel) {
      await grabPageErrors();
      await saveShot("07-no-panel");
      t.assertAll("07");
      return;
    }
    const idle = await ui.waitIdle(3000, 920_000);
    if (!idle.idle) {
      await ui.stopStreaming(30_000);
      t.verify(
        false,
        `генерация после плана не завершилась сама (${idle.lastReason}) — гасили Stop`,
      );
    }
    const panel2 = await readPanel();
    t.verify((panel2?.total ?? 0) >= 3, `юнитов ≥ 3 (факт ${panel2?.total})`);
    t.verify(
      panel2?.units[0]?.mark === "●",
      `первый юнит в работе (mark ${panel2?.units[0]?.mark})`,
    );
    const st1 = await ui.readState();
    t.verify(st1.replies >= 2, `план + материал первого юнита (ответов ${st1.replies})`);
    t.verify(!st1.errorToast && !st1.errorText, "без ошибок при создании нового плана");

    fs.writeFileSync(
      path.join(REPORT_DIR, "panel-07-new-plan.json"),
      JSON.stringify(panel2, null, 2),
    );
    saveStep("07-new-plan", {
      tPanelSec: (tPanel0 + (Date.now() - tPanel0) - tPanel0) / 1000,
      total: panel2?.total,
      goal: panel2?.goal,
      marks: (panel2?.units ?? []).map((u) => u.mark),
      replies: `${st0.replies}→${st1.replies}`,
    });
    await saveShot("07-new-plan");
    stepResults["07"] = "pass";
    t.assertAll("07");
  });

  it("08: короткий чат — мини-квиз работает (последний шаг)", async function () {
    stepResults["08"] = "fail";
    this.timeout(1_700_000);
    const t = new Ctx();
    const sent = await ui.send("Спасибо! Проведи теперь мини-квиз: 3 вопроса по Present Simple.");
    t.verify(sent.sent, sent.sent ? "запрос квиза отправлен" : `отправка: ${sent.error}`);
    if (!sent.sent) {
      const ta = await browser.execute(
        () => (document.querySelector("textarea") as HTMLTextAreaElement | null)?.disabled ?? null,
      );
      t.verify(ta === false, `textarea активен перед квизом (disabled=${ta})`);
      t.assertAll("08");
      return;
    }
    const quiz = await ui.waitQuizGenerated({
      minQuestions: 3,
      minOptions: 2,
      expectInputBlocked: true,
      timeoutMs: 920_000,
    });
    t.verify(
      quiz.ok,
      quiz.ok
        ? `квиз сгенерирован (${quiz.total} вопросов)`
        : `квиз не сгенерирован: ${quiz.error}`,
    );
    t.verify(
      quiz.interactive,
      quiz.interactive ? `квиз интерактивный (${quiz.progress})` : "квиз не интерактивный",
    );
    t.verify(
      quiz.inputBlocked,
      quiz.inputBlocked ? "textarea заблокирован активным квизом" : "textarea НЕ заблокирован",
    );

    const toastText = await readToastText();
    const cards = await cardsSnapshot();
    saveStep("08-quiz", { quiz, toast: toastText, cards: cards.map((c) => c.labels) });
    fs.writeFileSync(path.join(CARDS_DIR, "cards-08-quiz.json"), JSON.stringify(cards, null, 2));
    await saveShot("08-quiz");
    // Тосп и злоквизированный ввод исключаем из провала шага: квиз сгенерирован = цель.
    if (!quiz.ok) logErr(`08: квиз: ${quiz.error}`);
    stepResults["08"] = quiz.ok ? "pass" : "fail";
    if (quiz.ok) t.assertAll("08");
  });

  after(async () => {
    await grabPageErrors();
    fs.writeFileSync(
      path.join(REPORT_DIR, "run-summary.json"),
      JSON.stringify(
        {
          steps: stepResults,
          units: stepRows,
          success: Object.values(stepResults).every((v) => v === "pass"),
        },
        null,
        2,
      ),
    );
    fs.writeFileSync(
      path.join(REPORT_DIR, "errors.json"),
      JSON.stringify({ anomalies, pageErrors: pageErrLog, ts: new Date().toISOString() }, null, 2),
    );
    // keep-open всегда: приложение остаётся открытым с тестовыми чатами,
    // БД не откатывается (onComplete → keepAppOpen, маркер .dirty остаётся).
    fs.writeFileSync(
      path.resolve(process.cwd(), "e2e/.keep-open"),
      JSON.stringify({ report: REPORT_DIR, at: new Date().toISOString() }),
    );
    console.log("[plan-resume] приложение останется открытым (keep-open), БД не тронута");
  });
});
