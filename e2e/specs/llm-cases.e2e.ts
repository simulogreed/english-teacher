// ─────────────────────────────────────────────────────────────────────────────
// LLM AS IS — прогон всех chat-driven кейсов DOC/llm против РЕАЛЬНОГО
// Tauri-приложения (embedded WebDriver, реальная БД, реальная llama-server).
//
// Запуск:  npm run test:e2e
// Отчёт:   e2e/reports/<timestamp>/report.{md,json}
//
// Философия: входы фиксированы (e2e/scenarios.ts), код приложения может
// меняться — тесты остаются и показывают, как изменилось поведение ПО.
// Каждый кейс = новый чат; после всех кейсов — откат localStorage и БД.
// ─────────────────────────────────────────────────────────────────────────────

import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { browser } from "@wdio/globals";
import { scenarios, type Expectation, type Step } from "../scenarios";
import * as ui from "../lib/ui";
import {
  ensureProfile,
  snapshotStorage,
  restoreStorage,
  cleanupTestChats,
  writeRoleplayBackup,
  restoreRoleplayBackup,
  clearRoleplayBackup,
  readLastRun,
  writeLastRun,
} from "../lib/profile";
import {
  run,
  recordCase,
  writeReport,
  truncate,
  type CaseRecord,
  type CheckResult,
  type StepRecord,
} from "../lib/report";

const REPORT_DIR = path.resolve(
  process.cwd(),
  "e2e/reports",
  new Date().toISOString().replace(/[:.]/g, "-"),
);

/**
 * Здоровье локальной модели. Снимается при каждом зависании: «приложение
 * ждёт генерацию» и «llama-server умер/перегружен» выглядят снаружи
 * одинаково (индикатор «думает» не исчезает), а лечатся противоположно.
 */
async function llmHealth(): Promise<string> {
  try {
    const res = await fetch("http://127.0.0.1:8081/health", {
      signal: AbortSignal.timeout(10_000),
    });
    return `HTTP ${res.status}: ${truncate(await res.text(), 120)}`;
  } catch (e) {
    return `недоступен: ${String(e).slice(0, 120)}`;
  }
}

/**
 * Маркер «есть прошедшие кейсы — оставляем приложение открытым для проверки».
 * Пишется в after() (воркер), читается в onComplete (лаунчер): при успехе
 * откат БД/localStorage пропускается, приложение перезапускается detached.
 * Лечение загрязнения — на следующем запуске (onPrepare-маркер +
 * cleanupTestChats по id из .last-run.json). E2E_AUTO_CLOSE=1 принудительно
 * включает обычный откат.
 */
const KEEP_OPEN = path.resolve(process.cwd(), "e2e/.keep-open");

/**
 * Resume: кейсы, прошедшие в прошлом прогоне, не перезапускаются — их чаты
 * защищены от зачистки и остаются в приложении для просмотра. Заполняется в
 * before() из e2e/.last-run.json (chatId жив в localStorage приложения).
 */
const carriedMap = new Map<string, { chatId: string; report: string }>();

/**
 * Разгон focus-хука @wdio/tauri-service: он ждёт window.__wdio_original_core__
 * (в приложении ставит NPM guest-js @wdio/tauri-plugin — тестовый код в прод
 * не тащим) и висит 5с на каждой $/клик. Подставляем ядро Tauri сами.
 * Вызывать ПОСЛЕ каждой reload (страница пересоздаёт window).
 *
 * Важно: вызываем ПОСЛЕ waitForAppReady (UI загружен), focusHook: false
 * в конфиге WDIO убирает 5-секундные задержки.
 */
async function applyWdioShim(): Promise<void> {
  try {
    await browser.execute(() => {
      const w = window as unknown as Record<string, unknown>;
      if (!w.__wdio_original_core__ && w.__TAURI_INTERNALS__) {
        w.__wdio_original_core__ = w.__TAURI_INTERNALS__;
      }
    });
  } catch {
    // Страница может быть в процессе загрузки — игнорируем, применится позже
  }
}

function verdict(checks: CheckResult[]): boolean {
  return checks.every((c) => (c.status ?? (c.ok ? "ok" : "fail")) !== "fail");
}

/** Применяет Expectation шага к состоянию «до/после». */
/**
 * Флаг «ввод заблокирован квизом, который сценарий не заказывал». Ставится в
 * runStep и сбрасывается перед каждым кейсом; по нему цикл кейса решает, что
 * оставшиеся шаги заведомо провалятся, и останавливает прогон кейса.
 */
let blockedByQuiz = false;

/** Краткое human-readable описание шага для сообщения об ошибке. */
function stepText(step: Step): string {
  return "input" in step && step.input ? step.input : step.kind;
}

/** Шаги, после которых квиз — ожидаемое состояние, а не авария. */
function stepIsQuizCheck(step: Step): boolean {
  return step.kind === "quizGenerated";
}

function applyExpectation(
  expect: Expectation | undefined,
  before: ui.UiState,
  after: ui.UiState,
  rec: StepRecord,
): void {
  if (!expect) return;
  const newReplies = after.replies - before.replies;

  if (expect.minReplies !== undefined) {
    rec.checks.push({
      name: "новые ответы ассистента",
      expected: `≥ ${expect.minReplies}`,
      actual: String(newReplies),
      ok: newReplies >= expect.minReplies,
    });
  }
  for (const card of expect.cards ?? []) {
    const n = after.cards[card] ?? 0;
    rec.checks.push({
      name: `карточка «${card}» появилась`,
      expected: "в DOM есть маркер карточки",
      actual: `встреч ${n}`,
      ok: n > 0,
    });
  }
  for (const card of expect.cardsAbsent ?? []) {
    const n = after.cards[card] ?? 0;
    rec.checks.push({
      name: `карточки «${card}» нет`,
      expected: "маркер отсутствует",
      actual: `встреч ${n}`,
      ok: n === 0,
    });
  }
  if (expect.correctionCard) {
    rec.checks.push({
      name: "карточка исправлений (correction)",
      expected: "CorrectionCard с заголовком «N ошибки»",
      actual: after.correctionCard ? "найдена" : "не найдена",
      ok: after.correctionCard,
    });
  }
  if (expect.forbidErrors !== false) {
    rec.checks.push({
      name: "без ошибок (тост Error / «произошла ошибка»)",
      expected: "нет тоста и текста ошибки",
      actual: after.errorToast
        ? "тост Error виден"
        : after.errorText
          ? "в чате есть «произошла ошибка»"
          : "ошибок нет",
      ok: !after.errorToast && !after.errorText,
    });
  }
  if (expect.replyContains?.length) {
    const joined = after.replyTexts.slice(before.replies).join("\n").toLowerCase();
    for (const needle of expect.replyContains) {
      const found = joined.includes(needle.toLowerCase());
      rec.checks.push({
        name: `ответ содержит «${needle}»`,
        expected: `подстрока «${needle}» есть в новых ответах`,
        actual: found ? "найдено" : `не найдено (новых ответов: ${after.replies - before.replies})`,
        ok: found,
      });
    }
  }
  if (expect.note) rec.notes.push(expect.note);
}

async function runStep(step: Step): Promise<StepRecord> {
  const started = new Date().toISOString();
  const t0 = Date.now();
  const rec: StepRecord = {
    kind: step.kind,
    startedAt: started,
    durationMs: 0,
    replies: [],
    cards: {},
    checks: [],
    notes: [],
  };

  if (step.kind === "message") {
    rec.input = step.input;
    const limit = step.timeoutMs ?? 420_000;
    const before = await ui.readState();
    const sent = await ui.send(step.input, Math.min(limit, 300_000));
    if (!sent.sent) {
      if ((sent.error ?? "").includes("заблокирован активным квизом")) blockedByQuiz = true;
      rec.checks.push({
        name: "сообщение отправлено",
        expected: "user-сообщение появилось в чате",
        actual: sent.error ?? "неизвестная ошибка",
        ok: false,
      });
    } else {
      if (sent.killedStaleStream) {
        rec.notes.push(
          `перед отправкой остановлен стрим, оставшийся от прошлого шага ` +
            `(${sent.killedStaleStream}) — вероятно, генерация зависла`,
        );
      }
      const idle = await ui.waitIdle(1500, limit);
      if (!idle.idle) {
        // Гасим стрим сразу: у запроса к llama-server нет таймаута, и пока он
        // висит, приложение не реагирует на клики — следующий кейс платит за
        // это минутами (в прогоне 2026-10-01 newChat следующего кейса занял
        // 330с и не очистил чат). Кнопка Stop — штатный способ прервать стрим.
        const tStop = Date.now();
        const stopped = await ui.stopStreaming(30_000);
        rec.notes.push(
          `waitIdle: таймаут затишья — приложение осталось занятым ` +
            `(${idle.lastReason ?? "причина неизвестна"}); llama-server: ${await llmHealth()}. ` +
            `Стрим остановлен: ${stopped ? "да" : "нет"} ` +
            `за ${((Date.now() - tStop) / 1000).toFixed(0)}с`,
        );
      }
    }

    let after = await ui.readState();
    // Приложение иногда принимает сообщение, запускает стрим и завершает его
    // без единого ответа (Stop появляется на ~3с и пропадает, ответа нет, тоста
    // об ошибке тоже нет — прогоны 2026-10-01T16-48: 04-vocabulary за 4с,
    // 05-quiz за 9с). Повторяем отправку один раз: контракт шага — «тьютор
    // отвечает», а потерянный запрос — дефект приложения, который всё равно
    // фиксируется в отчёте этой заметкой.
    if (after.replies <= before.replies && !after.errorToast) {
      rec.notes.push(
        `приложение приняло сообщение, но стрим завершился без ответа ` +
          `(${Math.round(limit / 1000)}с, ответов не прибавилось) — повторяем отправку`,
      );
      const again = await ui.send(step.input, Math.min(limit, 300_000));
      if (again.sent) {
        const idle2 = await ui.waitIdle(1500, limit);
        if (!idle2.idle) {
          await ui.stopStreaming(30_000);
          rec.notes.push(
            `повтор: waitIdle снова таймаут (${idle2.lastReason ?? "?"}); ` +
              `llama-server: ${await llmHealth()}`,
          );
        }
        after = await ui.readState();
      } else {
        rec.notes.push(`повтор не отправлен: ${again.error ?? "неизвестная ошибка"}`);
      }
    }

    rec.replies = after.replyTexts.slice(before.replies);
    rec.cards = after.cards;
    applyExpectation(step.expect, before, after, rec);
  } else if (step.kind === "waitAuto") {
    // Проверка без гонки: мы отправили ровно одно сообщение, ответов стало ≥ 2 —
    // значит приложение само сгенерировало запрос и получило на него ответ.
    const before = await ui.readState();
    const res = await ui.waitAutoMessage({
      minReplies: step.minReplies,
      timeoutMs: step.timeoutMs ?? 300_000,
    });
    const after = res.state ?? (await ui.readState());
    if (res.ok) {
      const idle = await ui.waitIdle();
      if (!idle.idle) {
        rec.notes.push(`waitIdle после авто-сообщения: таймаут (${idle.lastReason ?? "?"})`);
      }
    } else {
      rec.notes.push(
        `${res.error}; приложение занято: ${(await ui.busyReason()) ?? "нет"}; ` +
          `llama-server: ${await llmHealth()}`,
      );
    }
    rec.replies = after.replyTexts.slice(before.replies);
    rec.cards = after.cards;
    rec.checks.push({
      name: "авто-сообщение приложения",
      expected: `≥ 2 сообщения пользователя (наше + авто) и ≥ ${step.minReplies ?? 2} ответов`,
      actual: res.ok
        ? `user-сообщений ${after.userMessages}, ответов ${after.replies}` +
          (res.ok && after.replies > before.replies
            ? ` (+${after.replies - before.replies} на этом шаге)`
            : " (авто-ответ пришёл раньше, на шаге message)")
        : (res.error ?? "ответ не пришёл за таймаут"),
      ok: res.ok,
    });
    applyExpectation(step.expect, before, after, rec);
  } else if (step.kind === "quizGenerated") {
    // Только чтение DOM: ждём, что LLM сгенерировал квиз, и закрываем кейс.
    // Ни одного клика по вариантам — прохождение квиза здесь не проверяется
    // (см. комментарий к Step в e2e/scenarios.ts).
    const before = await ui.readState();
    const res = await ui.waitQuizGenerated({
      minQuestions: step.minQuestions,
      minOptions: step.minOptions,
      expectInputBlocked: step.expectInputBlocked,
      timeoutMs: step.timeoutMs ?? 300_000,
    });
    const after = await ui.readState();
    rec.replies = after.replyTexts.slice(before.replies);
    rec.cards = after.cards;
    rec.checks.push({
      name: "карточка «Мини-квиз» с вариантами ответа",
      expected: `≥ ${step.minOptions ?? 2} вариантов у текущего вопроса`,
      actual: res.found
        ? `вариантов ${res.options}${res.questionText ? `, вопрос: «${truncate(res.questionText, 120)}»` : ""}`
        : (res.error ?? "карточка не найдена"),
      ok: res.ok,
    });
    rec.checks.push({
      name: "счётчик прогресса квиза «N / M»",
      expected: `≥ ${step.minQuestions ?? 1} вопрос(ов) всего, вид «N / M»`,
      actual: res.progress ?? "счётчик не найден",
      ok: res.interactive && (res.total ?? 0) >= (step.minQuestions ?? 1),
    });
    if (step.expectInputBlocked !== undefined) {
      rec.checks.push({
        name: "ввод чата заблокирован активным квизом",
        expected: `textarea ${step.expectInputBlocked ? "недоступен" : "доступен"}`,
        actual: res.inputBlocked ? "textarea disabled" : "textarea активен",
        ok: res.inputBlocked === step.expectInputBlocked,
      });
    }
    if (res.progress) {
      rec.notes.push(
        `счётчик «${res.progress}» — отвечено ${res.answered ?? 0} из ${res.total ?? "?"}; квиз оставлен незавершённым`,
      );
    }
    if (res.error && !res.ok) rec.notes.push(res.error);
    applyExpectation(step.expect, before, after, rec);
  } else if (step.kind === "roleplayEnter") {
    const res = await ui.roleplayEnter(step.timeoutMs ?? 30_000);
    rec.checks.push({
      name: "сцена открыта (экран ролеплея)",
      expected: "roleplay-ввод появился после «Войти в сцену»",
      actual: res.ok ? "открыта" : (res.error ?? "неизвестная ошибка"),
      ok: res.ok,
    });
  } else if (step.kind === "roleplaySend") {
    rec.input = step.input;
    const res = await ui.roleplaySend(step.input, step.timeoutMs ?? 180_000);
    if (res.reply) rec.replies.push(res.reply);
    rec.checks.push({
      name: "ответ персонажа получен",
      expected: "новая реплика персонажа в экране сцены",
      actual: res.ok ? truncate(res.reply ?? "", 200) : (res.error ?? "неизвестная ошибка"),
      ok: res.ok,
    });
  } else if (step.kind === "roleplayExit") {
    const res = await ui.roleplayExit(step.timeoutMs ?? 30_000);
    rec.checks.push({
      name: "выход из сцены в чат",
      expected: "«Завершить сцену» вернул в обычный чат",
      actual: res.ok ? "вернулись" : (res.error ?? "неизвестная ошибка"),
      ok: res.ok,
    });
  }

  rec.durationMs = Date.now() - t0;
  return rec;
}

/**
 * Фильтр сценариев: `E2E_ONLY="05-quiz,mixed-20" npm run test:e2e`.
 * Полный прогон — 13 кейсов и 40–70 минут реальной генерации; проверка
 * правки одного шага не должна стоить столько. Неизвестные id — ошибка,
 * иначе опечатка в фильтре тихо превратит прогон в «0 кейсов».
 */
const ONLY = (process.env.E2E_ONLY ?? "").split(/[\s,]+/u).filter(Boolean);
const selectedScenarios = ONLY.length ? scenarios.filter((sc) => ONLY.includes(sc.id)) : scenarios;

describe("LLM AS IS — реальный Tauri-приложение + реальная llama-server", () => {
  let storageSnap: Record<string, string> | null = null;

  before(async () => {
    if (ONLY.length) {
      const unknown = ONLY.filter((id) => !scenarios.some((sc) => sc.id === id));
      if (unknown.length) throw new Error(`E2E_ONLY: неизвестные сценарии: ${unknown.join(", ")}`);
      console.log(`[e2e] фильтр E2E_ONLY: ${selectedScenarios.map((s) => s.id).join(", ")}`);
    }

    // Свежий файл диагностики — хвост относится к текущему прогону.
    try {
      const diag = path.join(os.tmpdir(), "english-teacher-e2e-diag.log");
      if (fs.existsSync(diag)) fs.rmSync(diag);
    } catch {
      /* не критично */
    }

    // Ждём готовность UI (sidebar + textarea). focusHook: false убран — нет 5с задержек.
    const ready = await ui.waitForAppReady(300_000);
    if (!ready.ok) throw new Error(`приложение не готово: ${ready.error}`);

    // Подменяем __wdio_original_core__ сразу после готовности UI.
    await applyWdioShim();

    const prof = await ensureProfile();
    if (prof.error) throw new Error(prof.error);
    run.profileSource = prof.source;
    if (prof.source === "seeded") {
      await applyWdioShim();
      const ready2 = await ui.waitForAppReady(180_000);
      if (!ready2.ok) throw new Error(`после сида профиля приложение не готово: ${ready2.error}`);
    }

    // Лечение прошлых прогонов, упавших до отката:
    // 1) ролеплей-сессии — из файла-бэкапа (записан в before прошлого прогона);
    // 2) тестовые чаты/роадмапы — по id из .last-run.json (плюс эвристики по
    //    названию/эпохе для прогонов без журнала), защищённые чаты
    //    перенесённых кейсов не трогаем.
    // Оба шага могут перезагружать страницу — после любого из них возвращаем
    // focus-shim и дожидаемся готовности.
    const rpRestored = restoreRoleplayBackup();

    // Resume: кейс переносится, если он прошёл в прошлом прогоне, его чат
    // ещё жив и прогон не требует полного перезапуска (E2E_FRESH) и не
    // выбирает кейсы явно (E2E_ONLY = «прогнать эти»).
    const last = readLastRun();
    const resumeEnabled = !!last && !process.env.E2E_FRESH && ONLY.length === 0;
    if (last && !resumeEnabled) {
      console.log(
        "[e2e] resume отключён (E2E_FRESH или E2E_ONLY) — выбранные кейсы пойдут заново, чаты прошедших сохраняем",
      );
    }
    // Прошедшие кейсы с живым чатом защищены от зачистки ВСЕГДА — в том
    // числе при E2E_ONLY: перепроверка одного кейса не должна стирать чаты
    // остальных прошедших (issue 3). Удаляются чаты проваленных кейсов и
    // тех, что сейчас перезапускаются явным выбором.
    const protectedIds: string[] = [];
    if (last && !process.env.E2E_FRESH) {
      for (const c of last.cases) {
        if (c.status !== "pass" || !c.chatId) continue;
        if (!scenarios.some((sc) => sc.id === c.id)) continue;
        if (ONLY.includes(c.id)) continue; // выбранный кейс перезапускается
        if (await ui.chatExistsInStorage(c.chatId)) {
          protectedIds.push(c.chatId);
          if (resumeEnabled) {
            carriedMap.set(c.id, { chatId: c.chatId, report: last.report });
          }
        }
      }
    }
    if (carriedMap.size) {
      console.log(
        `[e2e] перенесены из прогона ${last!.report}: ${[...carriedMap.keys()].join(", ")}`,
      );
    } else if (protectedIds.length && !resumeEnabled) {
      console.log(
        `[e2e] чаты ${protectedIds.length} прошедших кейсов прошлого прогона сохранены (не перезапускаются)`,
      );
    }

    const recordedIds = (last?.cases ?? []).flatMap((c) => (c.chatId ? [c.chatId] : []));
    const removed = await cleanupTestChats(protectedIds, recordedIds); // сам делает reload, если что-то удалил
    if (removed.length) {
      console.log(`[e2e] удалены тестовые чаты прошлых прогонов: ${removed.join("; ")}`);
    }
    if (rpRestored || removed.length) {
      if (rpRestored && !removed.length) await ui.reloadApp();
      await applyWdioShim();
      const ready2 = await ui.waitForAppReady(180_000);
      if (!ready2.ok) throw new Error(`после зачистки приложение не готово: ${ready2.error}`);
    }

    storageSnap = await snapshotStorage();
    writeRoleplayBackup(storageSnap);

    try {
      const res = await fetch("http://127.0.0.1:8081/health");
      run.env.llmHealth = `HTTP ${res.status}: ${truncate(await res.text(), 300)}`;
    } catch (e) {
      run.env.llmHealth = `недоступен: ${String(e).slice(0, 200)}`;
    }
    console.log(`[e2e] llama-server: ${run.env.llmHealth}`);

    const binary = path.resolve(process.cwd(), "src-tauri/target/debug/english-teacher");
    run.env.binary = binary;
    try {
      run.env.binaryMtime = new Date(fs.statSync(binary).mtimeMs).toISOString();
    } catch {
      /* бинарь недоступен — поле останется пустым */
    }
    const git = process.env.GIT_REV ?? "";
    run.env.gitRev = git || undefined;
  });

  after(async () => {
    // Диагностика смерти приложения: статус процесса + [e2e-diag]-лог
    // (Destroy окна / сигнал / panic — см. src-tauri/src/lib.rs e2e_diag).
    try {
      const alive = spawnSync("pgrep", ["-x", "english-teacher"]).status === 0;
      console.log(`[e2e-diag] процесс english-teacher жив: ${alive}`);
      const diag = path.join(os.tmpdir(), "english-teacher-e2e-diag.log");
      if (fs.existsSync(diag)) {
        const tail = fs.readFileSync(diag, "utf8").trim().split("\n").slice(-15);
        console.log(`[e2e-diag] последних строк: ${tail.length}`);
        for (const l of tail) console.log(`[e2e-diag]   ${l}`);
      } else {
        console.log("[e2e-diag] файл диагностики пуст — из exit-путей приложение не выходило");
      }
    } catch (e) {
      console.error("[e2e-diag] не удалось собрать диагностику:", e);
    }

    // Любой прошедший кейс оставляет приложение открытым: его чат —
    // evidence для ручной проверки, следующий прогон перенесёт кейс
    // (resume) вместо того, чтобы стирать чат и гонять генерацию заново.
    const anyPass = run.cases.some((c) => c.status === "pass");
    const keepOpen = anyPass && process.env.E2E_AUTO_CLOSE !== "1";

    // Журнал для следующего прогона: детерминированная зачистка по id
    // (включая строки БД, оставшиеся после keep-open) и resume прошедших.
    writeLastRun({
      at: run.startedAt,
      report: REPORT_DIR,
      cases: run.cases.map((c) => ({
        id: c.id,
        title: c.title,
        status: c.status,
        chatId: c.chatId,
      })),
    });

    if (storageSnap && !keepOpen) {
      try {
        await restoreStorage(storageSnap);
        // Откат прошёл — файл-бэкап прошлого прогона больше не нужен.
        clearRoleplayBackup();
      } catch (e) {
        console.error(
          "[e2e] не удалось откатить localStorage — бэкап ролеплея останется,",
          "тестовые чаты уберёт cleanupTestChats при следующем запуске:",
          e,
        );
      }
    } else if (storageSnap && keepOpen) {
      try {
        fs.writeFileSync(
          KEEP_OPEN,
          JSON.stringify({ report: REPORT_DIR, at: new Date().toISOString() }),
        );
        console.log(
          "[e2e] есть прошедшие кейсы — откат НЕ делаем, приложение остаётся для проверки",
        );
      } catch (e) {
        console.error("[e2e] не удалось записать маркер keep-open:", e);
      }
    }
    try {
      const { md, json } = writeReport(REPORT_DIR);
      console.log(`\n[e2e] Отчёт (MD):  ${md}`);
      console.log(`[e2e] Отчёт (JSON): ${json}\n`);
    } catch (e) {
      console.error("[e2e] не удалось записать отчёт:", e);
    }
  });

  for (const sc of selectedScenarios) {
    it(`${sc.id}: ${sc.title}`, async function (this: Mocha.Context) {
      // Кейс уже прошёл в прошлом прогоне, чат цел — не перезапускаем:
      // генерация занимает минуты, а чат с ответами нужен пользователю
      // нетронутым (иначе «тест прошёл, открываю чат — а он пустой»).
      const carry = carriedMap.get(sc.id);
      if (carry) {
        recordCase({
          id: sc.id,
          title: sc.title,
          doc: sc.doc,
          status: "pass",
          durationMs: 0,
          steps: [],
          chatId: carry.chatId,
          carried: true,
          carriedFrom: carry.report,
        });
        console.log(
          `[e2e] ${sc.id}: перенесён из прогона ${carry.report} (чат ${carry.chatId} сохранён)`,
        );
        this.skip();
        return;
      }

      const t0 = Date.now();
      const record: CaseRecord = {
        id: sc.id,
        title: sc.title,
        doc: sc.doc,
        status: "pass",
        durationMs: 0,
        steps: [],
      };
      try {
        blockedByQuiz = false;
        // Новый чат — тоже шаг с записью: если он завис (незавершённый квиз
        // предыдущего кейса, занятый стрим) это должно быть видно в отчёте,
        // а не всплывать через 10 минут как «ответ не пришёл».
        const tNew = Date.now();
        const nc = await ui.newChat();
        const newMs = Date.now() - tNew;
        record.steps.push({
          kind: "newChat",
          startedAt: new Date(tNew).toISOString(),
          durationMs: newMs,
          replies: [],
          cards: {},
          notes: nc.ok ? [] : [`newChat: ${nc.error ?? "неизвестная ошибка"}`],
          checks: [
            {
              name: "новый чат открыт, ввод разблокирован",
              expected: "textarea активна, Sidebar показывает активный чат",
              actual: nc.ok ? `готово за ${(newMs / 1000).toFixed(1)}с` : (nc.error ?? "?"),
              ok: nc.ok,
            },
          ],
        });
        if (!nc.ok) throw new Error(nc.error);

        // Фиксируем чат кейса: журнал .last-run.json даст следующему прогону
        // точечную зачистку (localStorage + БД) и защиту при переносе кейса.
        record.chatId = (await ui.getActiveChatId()) ?? undefined;

        // Название чата = суть теста (до первого сообщения, иначе generateTitle
        // перезапишет его первыми словами входа).
        const chatTitle = sc.chatTitle ?? `${sc.id} — ${sc.title}`;
        const tRename = Date.now();
        const rr = await ui.renameActiveChat(chatTitle);
        console.log(
          `[e2e] renameActiveChat("${chatTitle}") -> ok=${rr.ok}, error=${rr.error ?? "none"}`,
        );
        record.steps.push({
          kind: "rename",
          input: chatTitle,
          startedAt: new Date(tRename).toISOString(),
          durationMs: Date.now() - tRename,
          replies: [],
          cards: {},
          notes: [],
          checks: [
            {
              name: "название чата в Sidebar = суть теста",
              expected: chatTitle,
              actual: rr.ok ? chatTitle : (rr.error ?? "неизвестная ошибка"),
              ok: rr.ok,
            },
          ],
        });

        for (const [i, step] of sc.steps.entries()) {
          record.steps.push(await runStep(step));
          if (blockedByQuiz && !stepIsQuizCheck(step)) {
            // Незапланированный квиз посреди свободного диалога блокирует ввод
            // (useTeacherChat:626), а снять блокировку, не пройдя квиз, в UI
            // нельзя — только новый чат. Дальнейшие шаги заведомо провалятся
            // одинаковым «ввод заблокирован», поэтому останавливаем кейс с
            // одной внятной причиной вместо десятка одинаковых падений.
            record.status = "fail";
            record.error =
              `шаг ${i + 1} («${truncate(stepText(step), 60)}»): приложение само сгенерировало ` +
              `квиз посреди диалога — ввод заблокирован, сценарий не может продолжиться ` +
              `без прохождения квиза. Остальные ${sc.steps.length - i - 1} шагов пропущены.`;
            break;
          }
        }
        if (record.status !== "fail") {
          record.status = verdict(record.steps.flatMap((s) => s.checks)) ? "pass" : "fail";
        }
      } catch (e) {
        record.status = "error";
        const msg = String(e);
        record.error = msg.includes("ECONNREFUSED")
          ? `${msg.slice(0, 400)} — встроенный WebDriver-сервер приложения перестал слушать порт ` +
            `(axum::serve завершился ошибкой accept; приложение при этом живо). ` +
            `Обычно следствие плотного поллинга: снижай частоту запросов в e2e/lib/ui.ts.`
          : msg.slice(0, 500);
      } finally {
        record.durationMs = Date.now() - t0;
        recordCase(record);
      }
      if (record.status !== "pass") {
        const bad = record.steps
          .flatMap((s) => s.checks)
          .filter((c) => !c.ok && c.status !== "skip")
          .map((c) => c.name);
        throw new Error(
          `${sc.id}: ${record.error ?? ""} ${bad.length ? `— не прошли: ${bad.join(", ")}` : ""}`.trim(),
        );
      }
    });
  }
});
