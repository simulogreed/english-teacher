// ─────────────────────────────────────────────────────────────────────────────
// Переиспользуемые UI-хелперы e2e-прогона: работа с чатом реального Tauri-приложения.
//
// Селекторы намеренно опираются на стабильные текстовые маркеры приложения
// (label'ы MessageBubble, заголовки карточек, кнопки ChatInput/QuizCard) — их
// контракт описан в DOC/llm/*.md и в src/components/AGENTS.md.
// ─────────────────────────────────────────────────────────────────────────────

import { browser, $ } from "@wdio/globals";
import { CARD_MARKERS, CORRECTION_MARKER_CSS } from "../scenarios";

const NEW_CHAT_BTN = 'button[title="Новый чат"]';
const TEXTAREA = "textarea";
/** Маркеры, которые рендерятся как uppercase-лейблы (см. readState). */
const LABEL_MARKERS = [
  "Грамматика",
  "Практика",
  "Слова и фразы",
  "Мини-квиз",
  "Результат квиза",
  "Ролевая игра — Сцена",
];
/** Фразы TypingIndicator — индикатор «думает». */
const TYPING_PHRASES = [
  "Preparing your lesson",
  "Thinking of grammar rules",
  "Building vocabulary",
  "Creating exercises",
  "Choosing the right examples",
  "Almost ready",
];

export interface UiState {
  /** Сколько ответных bubble ("English Teacher • now") в чате. */
  replies: number;
  /**
   * Сколько сообщений пользователя ("Me • now") в чате. Нужно, чтобы отличить
   * ответ на наше сообщение от авто-сообщения приложения: у ChatCard pending
   * GrammarStart шлёт запрос сам, и его ответ может прийти на любом шаге.
   */
  userMessages: number;
  /** Тексты ответов (обрезаны). */
  replyTexts: string[];
  /** Счётчики карточных маркеров. */
  cards: Record<string, number>;
  correctionCard: boolean;
  errorToast: boolean;
  errorText: boolean;
}

// ── базовые чтения ───────────────────────────────────────────────────────────

/**
 * Потеряна связь с встроенным WebDriver-сервером приложения: порт перестал
 * принимать соединения (сервер упал, процесс жив) либо сокет рвался.
 * Такие ошибки нельзя переживать ретраем — они не пройдут никогда.
 */
export function isConnectionError(e: unknown): boolean {
  const m = String(e);
  return /ECONNREFUSED|ECONNRESET|EPIPE|socket hang up|WebDriverError: Request failed/iu.test(m);
}

export async function bodyText(): Promise<string> {
  return browser.execute(() => document.body.innerText);
}

/**
 * Полное состояние чата: ответы (тексты), карточки, ошибки.
 * Ответ = bubble-контейнер, у которого label совпадает ровно с
 * «English Teacher • now» (MessageBubble.tsx:62-64).
 *
 * Счётчик карточек: маркеры LessonLabel ищем как элементы с классом uppercase,
 * чей textContent равен маркеру ровно (CSS uppercase меняет innerText, но не
 * textContent — иначе «Грамматика» не найдётся; структурный поиск при этом не
 * ловит случайные совпадения в тексте ответов). «Учебный план готов!» — не
 * uppercase-лейбл, ищем в raw textContent.
 */
export async function readState(): Promise<UiState> {
  return browser.execute(
    (markers: readonly string[], labelMarkers: readonly string[], correctionCss: string) => {
      const divs = Array.from(document.querySelectorAll("div"));
      const replyTexts: string[] = [];
      const re = /^\s*English Teacher\s*•\s*now\s*$/u;
      const reUser = /^\s*Me\s*•\s*now\s*$/u;
      let userMessages = 0;
      for (const d of divs) {
        const t = d.innerText ?? "";
        if (re.test(t)) {
          const full = (d.parentElement?.innerText ?? t).replace(/\s+/g, " ").trim();
          replyTexts.push(full.length > 1500 ? full.slice(0, 1500) + "… [обрезано]" : full);
        } else if (reUser.test(t)) {
          userMessages++;
        }
      }
      const body = document.body.innerText;
      const raw = document.body.textContent ?? "";
      const labelTexts = Array.from(document.querySelectorAll('[class*="uppercase"]')).map((e) =>
        (e.textContent ?? "").trim(),
      );
      const cards: Record<string, number> = {};
      for (const m of markers) {
        if (labelMarkers.includes(m)) {
          cards[m] = labelTexts.filter((t) => t === m).length;
        } else {
          let i = 0;
          let n = 0;
          while ((i = raw.indexOf(m, i)) !== -1) {
            n++;
            i += m.length;
          }
          cards[m] = n;
        }
      }
      const correctionCard = !!document.querySelector(correctionCss);
      // Тост ошибки: красный label «Error» (Toast.tsx, color #d32f2f).
      const errorToast = !!document.querySelector('div[class*="d32f2f"]');
      const errorText = /произошла ошибка/i.test(body);
      return {
        replies: replyTexts.length,
        userMessages,
        replyTexts,
        cards,
        correctionCard,
        errorToast,
        errorText,
      };
    },
    CARD_MARKERS,
    LABEL_MARKERS,
    CORRECTION_MARKER_CSS,
  );
}

/**
 * Что именно считает приложение «занятым»: кнопка Stop (идёт стрим) или
 * конкретная фраза индикатора «думает». Возвращает null, если приложение
 * свободно. Диагностика нужна, потому что «waitIdle: таймаут» сам по себе
 * ничего не говорит: то ли стрим не завершился, то ли индикатор завис.
 */
export async function busyReason(): Promise<string | null> {
  return browser.execute((typing: string[]) => {
    const btns = Array.from(document.querySelectorAll("button"));
    if (btns.some((b) => (b.textContent ?? "").includes("Stop"))) return "кнопка Stop";
    const body = document.body.innerText;
    return typing.find((p) => body.includes(p)) ?? null;
  }, TYPING_PHRASES);
}

/** Busy = идёт стрим (кнопка Stop) или typing-индикатор. */
export async function isBusy(): Promise<boolean> {
  return (await busyReason()) !== null;
}

export interface WaitIdleResult {
  /** Приложение замолчало на quietMs подряд. */
  idle: boolean;
  /** Что удерживало приложение «занятым» в последний тик. */
  lastReason: string | null;
}

/**
 * Пауза между опросами с адаптивным backoff: первые 30с — `fast` (нормальное
 * затишье наступает за секунды, отзывчивость важна), дальше ×2 каждые 30с до `max`.
 *
 * Зачем: `busyReason` и `readState` читают `document.body.innerText`, то есть
 * каждый опрос принудительно пересчитывает layout. Ровные 400мс на семиминутном
 * таймауте — это ~1000 принудительных reflow на длинном чате, и webview от них
 * тормозит (прогон 2026-10-01: `Script execution timed out` и шаг, который на
 * 7-минутном лимите занял 10.4 минуты). Backoff урезает число опросов
 * зависания примерно в 5 раз, не трогая быстрые сценарии.
 */
function backoffPause(elapsedMs: number, fast = 200, max = 800): number {
  if (elapsedMs < 30_000) return fast;
  return Math.min(fast * 2 ** Math.floor((elapsedMs - 30_000) / 30_000), max);
}

/**
 * Ждём, пока приложение «затихнет»: нет busy дольше quietMs подряд.
 * quiet 500мс достаточно: busy-поллинг (кнопка Stop / typing-фразы) видит
 * занятость непрерывно, поэтому 300мс авто-паузы приложения (ChatCard →
 * pendingGrammarStart, паузы между инструментами роутера) не считаются
 * затишьем — прежние 1500мс простоя больше не нужны.
 *
 * Поллинг — через backoffPause (fast 200мс). Встроенный WebDriver-сервер
 * держится на `axum::serve` (tauri-plugin-wdio-webdriver: `start()`), и ошибка
 * accept() завершает его целиком: сервер умирает молча, приложение живёт, а
 * все следующие запросы получают ECONNREFUSED. Наблюдалось в прогоне
 * 2026-10-01 после ~10 минут плотного поллинга. Длинные ожидания дополнительно
 * разрежаются backoff (см. backoffPause).
 */
export async function waitIdle(quietMs = 500, timeoutMs = 420_000): Promise<WaitIdleResult> {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let lastBusy = startedAt;
  let lastReason: string | null = null;
  while (Date.now() < deadline) {
    const reason = await busyReason();
    if (reason) {
      lastReason = reason;
      lastBusy = Date.now();
    } else if (Date.now() - lastBusy >= quietMs) {
      return { idle: true, lastReason };
    }
    await browser.pause(backoffPause(Date.now() - startedAt));
  }
  return { idle: false, lastReason };
}

/**
 * Перезагрузка страницы приложения. Не используем browser.reload() — он не
 * типизирован и не проверен для embedded WebKit; location.reload() из execute
 * работает всегда. Ждём появления НОВОЙ страницы (маркер исчезает) и её
 * готовности; ошибки команд во время навигации пережидаем в try/catch.
 */
export async function reloadApp(timeoutMs = 60_000): Promise<void> {
  try {
    await browser.execute(() => {
      (window as unknown as Record<string, unknown>).__e2eReloading = Date.now();
      location.reload();
    });
  } catch {
    /* навигация уже началась */
  }
  await browser.waitUntil(
    async () => {
      try {
        return await browser.execute(
          () => !("__e2eReloading" in window) && document.readyState === "complete",
        );
      } catch {
        return false;
      }
    },
    { timeout: timeoutMs, timeoutMsg: "reload приложения не завершился", interval: 200 },
  );
}

// ── навигация по чату ────────────────────────────────────────────────────────

/** id активного чата приложения (localStorage «kaginari_active_chat»). */
export async function getActiveChatId(): Promise<string | null> {
  return browser.execute((k: string) => localStorage.getItem(k), "kaginari_active_chat");
}

/** Существует ли чат с этим id в localStorage приложения. */
export async function chatExistsInStorage(chatId: string): Promise<boolean> {
  return browser.execute(
    (chatsKey: string, id: string) => {
      try {
        const raw = localStorage.getItem(chatsKey);
        if (!raw) return false;
        return (JSON.parse(raw) as Array<{ id: string }>).some((c) => c.id === id);
      } catch {
        return false;
      }
    },
    "kaginari_chats",
    chatId,
  );
}

export async function hasOnboardingOverlay(): Promise<boolean> {
  return browser.execute(() => !!document.querySelector('div[class*="inset-0"][class*="z-50"]'));
}

/**
 * Ждём полной готовности приложения: сайдбар, поле ввода, нет онбординг-оверлея.
 * Первый boot медленный — llama-server поднимается и грузит модель (до 4 мин).
 */
export async function waitForAppReady(
  timeoutMs = 300_000,
): Promise<{ ok: boolean; error?: string }> {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "";
  while (Date.now() < deadline) {
    try {
      const sidebar = await $(NEW_CHAT_BTN).isExisting();
      const input = await $(TEXTAREA).isExisting();
      const overlay = await hasOnboardingOverlay();
      if (sidebar && input && !overlay) return { ok: true };
      lastErr = `sidebar=${sidebar} input=${input} onboardingOverlay=${overlay}`;
    } catch (e) {
      lastErr = String(e);
    }
    await browser.pause(100);
  }
  return { ok: false, error: `приложение не готово: ${lastErr}` };
}

/**
 * Новый чат (Sidebar «Новый чат»); ждём пустой активный ввод.
 *
 * Перед переключением гасим стрим, если он ещё идёт: handleNewChat делает
 * clear() (список сообщений обнуляется), но не останавливает генерацию — и
 * остатки стрима предыдущего кейса дописались бы в пустой новый чат.
 * Также снимается блокировка ввода от незавершённого квиза (useTeacherChat:640).
 *
 * Возвращает ok только если новый чат не только активен в Sidebar, но и реально
 * пуст — см. проверку списка сообщений ниже.
 */
export async function newChat(timeoutMs = 60_000): Promise<{ ok: boolean; error?: string }> {
  try {
    if (await isBusy()) await stopStreaming();
    const btn = $(NEW_CHAT_BTN);
    await btn.waitForDisplayed({ timeout: 15_000 });
    await btn.click();
    const ta = $(TEXTAREA);
    await ta.waitForEnabled({ timeout: timeoutMs });

    // Ждём, пока в Sidebar появится активный чат (с bg-[#f2f2f2]).
    // createChat вставляет новый чат в начало и делает его активным.
    await browser.waitUntil(
      async () => {
        try {
          const item = $(ACTIVE_CHAT_ITEM);
          return await item.isDisplayed();
        } catch {
          return false;
        }
      },
      { timeout: 15_000, timeoutMsg: "активный чат не появился в Sidebar", interval: 150 },
    );

    // И проверяем, что список сообщений реально пуст. Один только активный чат
    // в Sidebar ничего не доказывает: если приложение занято зависшим стримом,
    // handleNewChat не отрабатывает и старые сообщения остаются на экране —
    // следующий `send` потом 15 секунд не может дождаться своего сообщения.
    // Именно на этом сломался mixed-20 в прогоне 2026-10-01 (newChat отрапортовал
    // «ok» за 330с, а в чате всё ещё лежал урок Past Simple из 02-lesson).
    await browser.waitUntil(
      async () => {
        try {
          const st = await readState();
          return st.replies === 0 && st.userMessages === 0;
        } catch {
          return false;
        }
      },
      {
        timeout: Math.min(timeoutMs, 30_000),
        timeoutMsg: "новый чат не очистил список сообщений",
        interval: 500,
      },
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `новый чат недоступен: ${String(e).slice(0, 300)}` };
  }
}

// ── отправка сообщения ───────────────────────────────────────────────────────

/** Кнопка Send (когда не идёт стрим — вместо неё Stop). */
const SEND_BTN = '//button[contains(., "Send")]';

export interface SendResult {
  sent: boolean;
  error?: string;
  /** Причина, по которой перед отправкой пришлось остановить чужой стрим. */
  killedStaleStream?: string;
}

/**
 * Вводит текст и ждёт появления нового user-сообщения («Me • now»).
 *
 * Перед вводом гасим стрим, если приложение ещё считает себя занятым.
 * `isLoading = chat.status === "submitted" | "streaming"`, а у запроса к
 * llama-server нет таймаута — зависшая генерация держит индикатор «думает»
 * вечно, и без Stop кнопка Send вообще не появляется. Наблюдалось в прогоне
 * 2026-10-01: один стрим завис на 7+ минут и утащил за собой два кейса.
 */
export async function send(text: string, timeoutMs = 60_000): Promise<SendResult> {
  try {
    const ta = $(TEXTAREA);
    await ta.waitForDisplayed({ timeout: 20_000 });
    // Незавершённый квиз отключает textarea (useTeacherChat:626). Раньше это
    // выглядело как «сообщение не отправилось» после 5 минут ожидания; теперь
    // падаем сразу и с внятной причиной — порядок шагов в сценарии нарушен.
    if ((await ta.isExisting()) && !(await ta.isEnabled())) {
      return {
        sent: false,
        error:
          "ввод заблокирован активным квизом — quizGenerated должен быть последним шагом сценария",
      };
    }
    const stale = (await isBusy()) ? await busyReason() : null;
    if (stale !== null) await stopStreaming();
    await ta.waitForEnabled({ timeout: timeoutMs });
    await ta.setValue(text);

    const sendBtn = $(SEND_BTN);
    await sendBtn.waitForClickable({ timeout: 20_000 });
    const before = (await bodyText()).match(/Me\s*•\s*now/gu)?.length ?? 0;
    await sendBtn.click();

    await browser.waitUntil(
      async () => ((await bodyText()).match(/Me\s*•\s*now/gu)?.length ?? 0) > before,
      { timeout: 15_000, timeoutMsg: "user-сообщение не появилось в чате", interval: 150 },
    );
    return stale !== null ? { sent: true, killedStaleStream: stale } : { sent: true };
  } catch (e) {
    return { sent: false, error: String(e).slice(0, 400) };
  }
}

// ── квиз: только проверка генерации, без прохождения ─────────────────────────
//
// Прогон НЕ проходит квиз. Мы проверяем ровно одно: LLM сгенерировал квиз —
// карточка «Мини-квиз» отрисована, у неё есть вопрос, варианты ответа и
// интерактивный счётчик «N / M». Как только это случилось — кейс закрыт и
// начинается новый чат (handleNewChat → clear() сбрасывает activeQuiz).
//
// Почему не проходим: незавершённый квиз блокирует ввод чата
// (isInputBlocked = activeQuiz !== null && !isCompleted, useTeacherChat:626),
// а прохождение = 10 ответов + «Дальше →» на каждом + новая генерация на
// «Попробовать ещё раз». Это проверка нашего собственного кликера, а не LLM.

export interface QuizState {
  /** Карточка «Мини-квиз» (незавершённая) отрисована в DOM. */
  found: boolean;
  /** Счётчик прогресса: «0 / 10» у интерактивного квиза, «10 вопросов» у пассивного. */
  progress: string | null;
  /** Квиз интерактивен (счётчик вида «N / M», а не «M вопросов»). */
  interactive: boolean;
  /**
   * Число слева в счётчике = сколько вопросов уже отвечено. До первого
   * ответа «0 / M», после ответа на первый — «1 / M» (QuizCard.tsx:152).
   */
  answered: number | null;
  /** Число вопросов в квизе. */
  total: number | null;
  /** Отрисовано вариантов ответа текущего вопроса. */
  options: number;
  /** Текст вопроса (обрезан). */
  questionText: string | null;
  /** Показана карточка «Результат квиза» (квиз уже пройден). */
  result: boolean;
  /** Ввод чата заблокирован активным квизом (textarea disabled). */
  inputBlocked: boolean;
}

/**
 * Состояние квиза в DOM — только чтение, ни одного клика.
 *
 * Активная карточка = последний div с лейблом «Мини-квиз» (LessonLabel
 * рендерится прямым потомком карточки, QuizCard.tsx:141). Прогресс лежит в
 * span рядом с полосой (QuizCard.tsx:151-153), варианты — кнопки с
 * rounded-[10px] (QuizCard.tsx:167).
 */
export async function quizState(): Promise<QuizState> {
  return browser.execute(() => {
    const textarea = document.querySelector<HTMLTextAreaElement>(
      'textarea[placeholder="Ask anything..."], textarea[placeholder="Пройдите квиз, чтобы продолжить..."]',
    );
    const empty = (): QuizState => ({
      found: false,
      progress: null,
      interactive: false,
      answered: null,
      total: null,
      options: 0,
      questionText: null,
      result: document.body.innerText.includes("Результат квиза"),
      inputBlocked: !!textarea?.disabled,
    });

    const cards = Array.from(document.querySelectorAll<HTMLElement>("div")).filter((d) => {
      const cls = d.getAttribute("class") ?? "";
      if (!cls.includes("bg-[#fafafa]") || !cls.includes("border-[#f0f0f0]")) return false;
      return Array.from(d.children).some(
        (ch) =>
          (ch.getAttribute("class") ?? "").includes("uppercase") &&
          (ch.textContent ?? "").trim() === "Мини-квиз",
      );
    });
    const card = cards[cards.length - 1];
    if (!card) return empty();

    const progress =
      Array.from(card.querySelectorAll("span"))
        .map((s) => (s.textContent ?? "").trim())
        .find((t) => /^\d+\s*\/\s*\d+$/u.test(t) || /^\d+\s+вопросов?$/u.test(t)) ?? null;
    const live = progress?.match(/^(\d+)\s*\/\s*(\d+)$/u) ?? null;
    const passive = progress?.match(/^(\d+)\s+вопросов?$/u) ?? null;
    const question = card.querySelector<HTMLElement>(
      'div[class*="text-[14px]"][class*="font-medium"]',
    );
    const options = Array.from(card.querySelectorAll("button")).filter((b) =>
      (b.getAttribute("class") ?? "").includes("rounded-[10px]"),
    ).length;

    return {
      found: true,
      progress,
      interactive: !!live,
      answered: live ? Number(live[1]) : null,
      total: live ? Number(live[2]) : passive ? Number(passive[1]) : null,
      options,
      questionText: (question?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null,
      result: document.body.innerText.includes("Результат квиза"),
      inputBlocked: !!textarea?.disabled,
    };
  });
}

export interface WaitQuizResult extends QuizState {
  ok: boolean;
  error?: string;
}

export interface WaitQuizOptions {
  /** Минимальное число вопросов в сгенерированном квизе (по умолчанию 1). */
  minQuestions?: number;
  /** Ожидаемое состояние блокировки ввода; не задано — не проверяем. */
  expectInputBlocked?: boolean;
  /** Минимум вариантов ответа (по умолчанию 2 — «да/нет»-квиз не считаем). */
  minOptions?: number;
  timeoutMs?: number;
}

/**
 * Ждёт, пока LLM сгенерирует квиз, и возвращает его состояние. Ничего не
 * кликает: кейс на этом шаге заканчивается, квиз остаётся незавершённым.
 *
 * Ошибки чтения DOM (карточка перерисовывается между тиками) переживаем, но
 * потерю связи с приложением — нет: если WebDriver-сервер умер, «квиз не
 * сгенерирован за Nс» — ложь, которая замаскирует причину на 5 минут.
 */
export async function waitQuizGenerated(opts: WaitQuizOptions = {}): Promise<WaitQuizResult> {
  const minTotal = opts.minQuestions ?? 1;
  const minOptions = opts.minOptions ?? 2;
  const timeoutMs = opts.timeoutMs ?? 180_000;
  const deadline = Date.now() + timeoutMs;
  let last: QuizState = await quizState();
  while (Date.now() < deadline) {
    try {
      last = await quizState();
      const totalOk = (last.total ?? 0) >= minTotal;
      const blockedOk =
        opts.expectInputBlocked === undefined || last.inputBlocked === opts.expectInputBlocked;
      if (last.found && last.options >= minOptions && totalOk && blockedOk) {
        return { ...last, ok: true };
      }
    } catch (e) {
      if (isConnectionError(e)) throw e;
      /* карточка перерисовывается между тиками — пробуем ещё */
    }
    await browser.pause(150);
  }
  return {
    ...last,
    ok: false,
    error:
      `квиз не сгенерирован за ${(timeoutMs / 1000).toFixed(0)}с ` +
      `(карточка=${last.found}, прогресс=${last.progress ?? "—"}, вопросов=${last.total ?? "—"}, ` +
      `вариантов=${last.options}, ввод заблокирован=${last.inputBlocked})`,
  };
}

/** Кликает «Stop», если стрим ещё идёт. Страховка перед сменой чата. */
export async function stopStreaming(timeoutMs = 20_000): Promise<boolean> {
  try {
    const clicked = await browser.execute(() => {
      const btn = Array.from(document.querySelectorAll("button")).find((b) =>
        (b.textContent ?? "").includes("Stop"),
      );
      if (!btn) return false;
      btn.click();
      return true;
    });
    if (!clicked) return false;
    await browser
      .waitUntil(async () => !(await isBusy()), {
        timeout: timeoutMs,
        timeoutMsg: "стрим не остановился после Stop",
        interval: 400,
      })
      .catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

// ── переименование активного чата ────────────────────────────────────────────

/**
 * Переименовывает активный чат через Sidebar: контекстное меню «…» →
 * «Переименовать» → ввод → Enter. Активный чат = первый элемент списка
 * (createChat вставляет новый чат в начало) с подсветкой bg-[#f2f2f2];
 * Sidebar в DOM раньше основной области (ChatCard.tsx:500 < 519).
 *
 * Весь флоу кликается из JS, а не через WDIO-клики. Причина: кнопка «…»
 * скрыта до наведения (`opacity-0 group-hover:opacity-100`, Sidebar.tsx:276),
 * а WebKit-драйвер считает кликабельность через elementFromPoint — на узком
 * сайдбаре центр кнопки перекрыт, и `waitForClickable` вечно падает с
 * «element still not clickable» (таким был каждый кейс прогона 2026-10-01).
 * JS-клик попадает в тот же React-обработчик, но без проверок видимости.
 *
 * Название ставится ДО первого сообщения, иначе generateTitle (useChats:192)
 * перезапишет его первыми словами входа.
 */
const ACTIVE_CHAT_ITEM =
  '//div[contains(@class,"bg-[#f2f2f2]") and contains(@class,"cursor-pointer")]';

export async function renameActiveChat(
  title: string,
  timeoutMs = 20_000,
): Promise<{ ok: boolean; error?: string }> {
  /**
   * Выполняет `body` над активным элементом списка чатов. Скрипт строкой
   * (не функцией), потому что поиск элемента и тело должны жить в одном
   * контексте страницы, а `new Function` заблокирован CSP webview.
   * Переданный title доступен как `arguments[0]`.
   */
  const onItem = (body: string) =>
    browser.execute(
      `var item = document.evaluate(${JSON.stringify(ACTIVE_CHAT_ITEM)}, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
if (!item) return null;
${body}`,
      title,
    );

  const RENAME =
    'Array.from(item.querySelectorAll("button")).filter((b) => (b.textContent || "").trim() === "Переименовать")';

  try {
    await $(ACTIVE_CHAT_ITEM).waitForDisplayed({ timeout: 15_000 });

    const opened = await onItem(`
      var btn = item.querySelector("button");
      if (!btn) return "кнопка «…» не найдена";
      btn.click();
      return "ok";`);
    if (opened !== "ok") {
      return { ok: false, error: `меню чата не открылось: ${String(opened)}` };
    }

    // Ждём появления пункта и кликаем ОТДЕЛЬНЫМ вызовом: клик внутри условия
    // waitUntil открыл бы input и убрал кнопку — условие не стало бы истинным.
    await browser.waitUntil(async () => onItem(`return ${RENAME}.length > 0;`), {
      timeout: 10_000,
      timeoutMsg: "пункт «Переименовать» не появился в меню чата",
      interval: 150,
    });
    await onItem(`
      var btn = ${RENAME}[0];
      if (!btn) return false;
      btn.click();
      return true;`);

    // React-controlled input не реагирует на `input.value = …` — нужен
    // нативный setter + событие input.
    await browser.waitUntil(async () => onItem(`return !!item.querySelector("input");`), {
      timeout: 10_000,
      timeoutMsg: "поле переименования не появилось",
      interval: 150,
    });
    await onItem(`
      var input = item.querySelector("input");
      if (!input) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, arguments[0]);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;`);

    // Ждём, пока значение вернётся в DOM: это доказывает, что onChange
    // отработал и saveEdit возьмёт именно новое значение (а не значение
    // предыдущего рендера — иначе React батчит и сохранит старое).
    await browser.waitUntil(
      async () => onItem(`return item.querySelector("input")?.value === arguments[0];`),
      {
        timeout: 5_000,
        timeoutMsg: "значение не записалось в поле переименования",
        interval: 100,
      },
    );
    await onItem(`
      var input = item.querySelector("input");
      if (!input) return false;
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      return true;`);

    await browser.waitUntil(async () => (await bodyText()).includes(title), {
      timeout: timeoutMs,
      timeoutMsg: `название чата «${title}» не отобразилось`,
      interval: 150,
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 300) };
  }
}

// ── общие клики по тексту ───────────────────────────────────────────────────

/**
 * Ждёт кнопку с точным текстом и кликает её через JS. JS-клик нужен потому,
 * что WebKit-плагин отдаёт `isClickable` по elementFromPoint, и кнопки под
 * оверлеями/в невидимых состояниях он считает «не кликабельными» — а клик
 * через execute попадает прямо в React-обработчик.
 */
async function clickButtonByExactText(text: string, timeoutMs: number): Promise<boolean> {
  try {
    await browser.waitUntil(
      async () =>
        browser.execute(
          (t: string) =>
            Array.from(document.querySelectorAll("button")).some(
              (b) => (b.textContent ?? "").trim() === t,
            ),
          text,
        ),
      { timeout: timeoutMs, timeoutMsg: `кнопка «${text}» не появилась`, interval: 150 },
    );
    return browser.execute((t: string) => {
      const btn = Array.from(document.querySelectorAll("button")).find(
        (b) => (b.textContent ?? "").trim() === t,
      );
      if (!btn) return false;
      btn.click();
      return true;
    }, text);
  } catch {
    return false;
  }
}

// ── ролеплей-диалог (экран сцены) ────────────────────────────────────────────

/** Поле ввода сцены (RoleplayInput) — отдельный от чата textarea. */
const ROLEPLAY_TEXTAREA = 'textarea[placeholder="Type your response in English..."]';

export async function roleplayEnter(timeoutMs = 30_000): Promise<{ ok: boolean; error?: string }> {
  try {
    const clicked = await clickButtonByExactText("Войти в сцену", timeoutMs);
    if (!clicked) return { ok: false, error: "кнопка «Войти в сцену» не найдена" };
    await browser.waitUntil(
      async () =>
        browser.execute((sel: string) => !!document.querySelector(sel), ROLEPLAY_TEXTAREA),
      {
        timeout: timeoutMs,
        timeoutMsg: "экран сцены не открылся (нет roleplay-ввода)",
        interval: 150,
      },
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 300) };
  }
}

export interface RoleplayState {
  /** Ответы персонажа (пузыри с зелёной левой каймой — RoleplayMessageBubble). */
  characterReplies: number;
  /** Тексты ответов персонажа (обрезаны). */
  texts: string[];
  /** Индикатор «Думает...». */
  loading: boolean;
  /** Сцена завершена (ввод заблокирован). */
  completed: boolean;
}

export async function roleplayState(): Promise<RoleplayState> {
  return browser.execute(() => {
    const chars = Array.from(
      document.querySelectorAll<HTMLDivElement>('div[class*="border-l-[#5DCAA5]"]'),
    );
    const texts = chars.map((c) => {
      const t = (c.innerText ?? "").replace(/\s+/g, " ").trim();
      return t.length > 1200 ? t.slice(0, 1200) + "… [обрезано]" : t;
    });
    const body = document.body.innerText;
    return {
      characterReplies: chars.length,
      texts,
      loading: body.includes("Думает..."),
      completed: !!document.querySelector('textarea[placeholder="Сценарий завершён"]'),
    };
  });
}

/**
 * Отправляет реплику в ролеплей-диалог (Enter в roleplay-вводе) и ждёт ответ
 * персонажа. Возвращает новый текст ответа для отчёта.
 */
export async function roleplaySend(
  text: string,
  timeoutMs = 180_000,
): Promise<{ ok: boolean; reply?: string; error?: string }> {
  try {
    const before = await roleplayState();
    const ta = $(ROLEPLAY_TEXTAREA);
    await ta.waitForDisplayed({ timeout: 20_000 });
    await ta.waitForEnabled({ timeout: 20_000 });
    await ta.setValue(text);
    // focus в roleplay-вводе после setValue — Enter отправляет (RoleplayInput).
    await browser.keys("Enter");

    await browser.waitUntil(
      async () => (await roleplayState()).characterReplies > before.characterReplies,
      { timeout: timeoutMs, timeoutMsg: "ответ персонажа не пришёл", interval: 300 },
    );
    // Ждём затишья (снимается «Думает...»).
    await browser
      .waitUntil(async () => !(await roleplayState()).loading, {
        timeout: 60_000,
        timeoutMsg: "индикатор «Думает...» не исчез",
        interval: 150,
      })
      .catch(() => undefined);
    const after = await roleplayState();
    const reply = after.texts[after.texts.length - 1] ?? "";
    return { ok: true, reply };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 400) };
  }
}

/** Выход из сцены («Завершить сцену») → возврат к обычному чату. */
export async function roleplayExit(timeoutMs = 30_000): Promise<{ ok: boolean; error?: string }> {
  try {
    const clicked = await clickButtonByExactText("Завершить сцену", timeoutMs);
    if (!clicked) return { ok: false, error: "кнопка «Завершить сцену» не найдена" };
    await browser.waitUntil(
      async () => browser.execute((sel: string) => !document.querySelector(sel), ROLEPLAY_TEXTAREA),
      { timeout: timeoutMs, timeoutMsg: "экран сцены не закрылся", interval: 150 },
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 300) };
  }
}

// ── наблюдение (авто-сообщение) ──────────────────────────────────────────────

/**
 * Ждём авто-сообщение приложения: user-bubble ≥ 2 (наше + отправленное самим
 * приложением) и ответов ассистента ≥ minReplies.
 *
 * Именно «сообщений пользователя 2», а не «ответов стало больше»: авто-запрос
 * `pendingGrammarStart` уходит через 300мс после создания плана
 * (ChatCard.tsx:233) и рисуется в чате обычным user-bubble, так что его ответ
 * почти всегда приходит ДО конца шага `message` — `waitIdle` там уже дожидается
 * его тишины. Считать «новый ответ» от предыдущего шага — гонка: в прогоне
 * 2026-10-01 авто-ответ пришёл на шаге message, и `waitAuto` затем 300 секунд
 * ждал несуществующий третий ответ.
 */
export async function waitAutoMessage(
  opts: { minUserMessages?: number; minReplies?: number; timeoutMs?: number } = {},
): Promise<{ ok: boolean; state: UiState | null; error?: string }> {
  const minUser = opts.minUserMessages ?? 2;
  const minReplies = opts.minReplies ?? 2;
  const timeoutMs = opts.timeoutMs ?? 300_000;
  const startedAt = Date.now();
  let state: UiState | null = null;
  try {
    do {
      state = await readState();
      if (state.userMessages >= minUser && state.replies >= minReplies) {
        return { ok: true, state };
      }
      await browser.pause(backoffPause(Date.now() - startedAt, 150));
    } while (Date.now() - startedAt < timeoutMs);
    return {
      ok: false,
      state,
      error:
        `авто-сообщение не подтверждено за ${Math.round(timeoutMs / 1000)}с: ` +
        `сообщений пользователя ${state.userMessages}, ответов ${state.replies} ` +
        `(ожидалось ≥ ${minUser} и ≥ ${minReplies})`,
    };
  } catch (e) {
    if (isConnectionError(e)) throw e;
    return { ok: false, state, error: String(e).slice(0, 300) };
  }
}
