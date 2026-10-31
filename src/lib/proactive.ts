/**
 * Проактивная инициация (F5): правила подавления и детерминированная сборка
 * инициатора. Ни одного вызова модели: трек читается из профиля и БД, текст
 * собирается шаблоном, реплика тьютора уходит только по явному «Да».
 *
 * Подавление проверяется на монтировании ChatCard одним вызовом
 * evaluateProactive: не чаще раза в календарный день, не в тихие часы,
 * не раньше 10 минут после последнего ввода ученика, не в окно «Не сейчас».
 */

import { localDateKey } from "@/lib/dates";
import { buildLearnerContext } from "@/lib/learnerTrack";
import type { StudentProfile } from "@/types/student-profile";

/** Локальная дата последней показанной инициативы (YYYY-MM-DD). */
export const LAST_PROACTIVE_KEY = "kaginari_last_proactive";
/** Локальная дата «Не сейчас» — с неё тишина SNOOZE_DAYS дней. */
export const SNOOZE_KEY = "kaginari_proactive_snooze";
/** Момент последнего ввода ученика (epoch ms) — отсчёт 10-минутного буфера. */
export const LAST_INPUT_KEY = "kaginari_last_student_input";

/** Тихие часы: с 23:00 до 08:00 тьютор разговор не начинает. */
export const QUIET_HOURS = { from: 23, to: 8 };
/** Буфер после последнего ввода: ученик только что говорил — не перебиваем. */
export const MIN_INPUT_GAP_MS = 10 * 60 * 1000;
/** «Не сейчас» — тишина на 3 календарных дня. */
export const SNOOZE_DAYS = 3;

export type ProactiveGate =
  "ok" | "disabled" | "already-today" | "snoozed" | "quiet-hours" | "recent-input";

export interface ProactiveState {
  /** Профиль без поля proactiveEnabled (legacy) → инициатива включена. */
  enabled?: boolean;
  lastProactive?: string | null;
  snoozedAt?: string | null;
  lastInputAt?: number | null;
}

export function isQuietHour(now: Date = new Date()): boolean {
  const hour = now.getHours();
  return hour >= QUIET_HOURS.from || hour < QUIET_HOURS.to;
}

/**
 * Полных суток от календарной даты `dateKey` (YYYY-MM-DD) до `now`.
 * Мусор в хранилище даёт бесконечность — инициатива не замалчивается навсегда.
 */
function daysSinceDateKey(dateKey: string, now: Date): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  if (!year || !month || !day) return Number.POSITIVE_INFINITY;
  const then = new Date(year, month - 1, day).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((today - then) / 86_400_000);
}

export function evaluateProactive(state: ProactiveState, now: Date = new Date()): ProactiveGate {
  if (state.enabled === false) return "disabled";
  if (state.lastProactive === localDateKey(now)) return "already-today";
  if (state.snoozedAt && daysSinceDateKey(state.snoozedAt, now) < SNOOZE_DAYS) return "snoozed";
  if (isQuietHour(now)) return "quiet-hours";
  if (state.lastInputAt && now.getTime() - state.lastInputAt < MIN_INPUT_GAP_MS) {
    return "recent-input";
  }
  return "ok";
}

function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Приватный режим/переполнение: инициатива повторится, чат не падает.
  }
}

export function readProactiveState(enabled?: boolean): ProactiveState {
  const lastInput = Number(readItem(LAST_INPUT_KEY));
  return {
    enabled,
    lastProactive: readItem(LAST_PROACTIVE_KEY),
    snoozedAt: readItem(SNOOZE_KEY),
    lastInputAt: Number.isFinite(lastInput) && lastInput > 0 ? lastInput : null,
  };
}

/** День засчитан в момент показа инициативы — второй запуск сегодня молчит. */
export function markProactiveShown(now: Date = new Date()): void {
  writeItem(LAST_PROACTIVE_KEY, localDateKey(now));
}

export function snoozeProactive(now: Date = new Date()): void {
  writeItem(SNOOZE_KEY, localDateKey(now));
}

export function markStudentInput(now: Date = new Date()): void {
  writeItem(LAST_INPUT_KEY, String(now.getTime()));
}

/** Трек, из которого собирается инициатор (всё детерминированно, без модели). */
export interface ProactiveDraft {
  /** Тема грамматики в процессе (status "prog"). */
  topic: string | null;
  /** Топ-категория ошибок трека F1 (error_events за 7 дней). */
  errorCategory: string | null;
  /** Слово с наступившим сроком повторения SM-2. */
  recallWord: string | null;
}

/** Первая тема в процессе — за что тьютору есть зацепиться. */
export function pickTopicInProgress(profile: StudentProfile): string | null {
  for (const level of profile.grammarPath) {
    for (const topic of level.topics) {
      if (topic.status === "prog") return topic.name;
    }
  }
  return null;
}

export async function buildProactiveDraft(
  profile: StudentProfile,
  now: Date = new Date(),
): Promise<ProactiveDraft> {
  const context = await buildLearnerContext(profile, now);
  return {
    topic: pickTopicInProgress(profile),
    errorCategory: context?.recentErrorCategories?.[0] ?? null,
    recallWord: context?.recallWord ?? null,
  };
}

/** Трек пуст — продолжать нечего, кнопка «Да» не рендерится. */
export const EMPTY_TRACK_TEXT =
  "Пока нечего продолжать: у нас ещё нет трека разговоров — поговорим, и я вернусь завтра.";

/** Плашка смонтирована, трек ещё собирается: решения принимать не с чем. */
export const LOADING_TEXT = "Собираю наш разговор — секунду, к чему хочу вернуться…";

/**
 * Текст плашки, когда локальная модель спит или недоступна. Формулировка
 * намеренно не совпадает с офлайн-баннером над чатом: это реплика тьютора,
 * а не состояние приложения.
 */
export const LLM_OFFLINE_TEXT =
  "Хочу вернуться к нашему разговору, но локальная модель сейчас спит — подними её, и я продолжу.";

/** Текст плашки в боевом состоянии — по тому же треку, что и реплика. */
export function buildProactiveBadgeText(draft: ProactiveDraft): string {
  const cues: string[] = [];
  if (draft.topic) cues.push(`тема «${draft.topic}»`);
  if (draft.errorCategory) cues.push(`самое сложное — «${draft.errorCategory}»`);
  if (draft.recallWord) cues.push(`пора вернуть слово «${draft.recallWord}»`);
  return `Хочу вернуться к нашему разговору: ${cues.join(", ")}. Начнём?`;
}

/**
 * Живая реплика тьютора по треку: видно, что он помнит контекст, и видно
 * зацепку, на которую можно ответить — без «Good job! / Now let's practice».
 */
export function buildProactivePrompt(draft: ProactiveDraft): string {
  const lines: string[] = [
    "Это ты, Emma, пишешь ученику первой — он сегодня ещё не отвечал.",
    "Продолжи живую беседу сама: поздоровайся по-человечески, вспомни конкретную деталь,",
    "из-за которой вы остановились, и закончи ОДНИМ вопросом-заданием, на которое ученику есть",
    "что ответить. Никаких списков ошибок, разборов и поучений.",
  ];
  if (draft.topic) lines.push(`Сейчас вы в процессе по теме «${draft.topic}».`);
  if (draft.errorCategory) {
    lines.push(`Чаще всего у него идёт ошибка в категории «${draft.errorCategory}».`);
  }
  if (draft.recallWord) {
    lines.push(`К тому же пора вернуть слово «${draft.recallWord}» — спроси его по ходу.`);
  }
  lines.push("Отвечай по-русски, 2–4 предложения.");
  return lines.join(" ");
}
