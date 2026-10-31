/**
 * SM-2 (SuperMemo 2), адаптированный под 4 градации ответа:
 * again / hard / good / easy.
 *
 * Модуль чистый: никакого IO и никакого `Date.now()` внутри — момент времени
 * всегда приходит параметром `now`, поэтому расписание детерминировано и
 * легко тестируется. Состояние хранится в `user_vocabulary_progress`
 * (ease_factor / interval_days / repetitions / due_at), mastery 0–5
 * остаётся пользовательской шкалой: mastery = min(5, repetitions),
 * т.е. MASTERED_MASTERY (5) достигается после 5 успешных повторений подряд.
 *
 * Правила (все интервалы в целых днях, ease зажат в [1.3, 2.8]):
 *  - again — провал: repetitions → 0, интервал 1 день, ease −0.2, mastery 0;
 *  - hard  — интервал × 1.2 (минимум 1 день), ease −0.05;
 *  - good  — классическая лесенка SM-2: 1 день, 6 дней, дальше × ease;
 *  - easy  — интервал «good» × 1.3 (бонус), ease +0.15.
 */

export type SrsRating = "again" | "hard" | "good" | "easy";

export interface SrsState {
  /** Фактор лёгкости (EF), классическое стартовое значение 2.5. */
  easeFactor: number;
  /** Текущий интервал между повторениями в целых днях. */
  intervalDays: number;
  /** Число успешных повторений подряд (серия). */
  repetitions: number;
  /** ISO-timestamp следующего повторения; null — карточка не расписана. */
  dueAt: string | null;
  /** Пользовательская шкала 0–5, производная от repetitions. */
  mastery: number;
}

export const DEFAULT_EASE_FACTOR = 2.5;
export const MIN_EASE_FACTOR = 1.3;
export const MAX_EASE_FACTOR = 2.8;

const MASTERY_MAX = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

const AGAIN_EASE_PENALTY = 0.2;
const HARD_EASE_PENALTY = 0.05;
const EASY_EASE_BONUS = 0.15;
const HARD_INTERVAL_MULTIPLIER = 1.2;
const EASY_BONUS_MULTIPLIER = 1.3;
const FIRST_INTERVAL_DAYS = 1;
const SECOND_INTERVAL_DAYS = 6;

export function clampEase(ease: number): number {
  return Math.min(MAX_EASE_FACTOR, Math.max(MIN_EASE_FACTOR, ease));
}

/** Лесенка «good» для n-го успешного повторения: 1 день, 6 дней, дальше × ease. */
function goodLadderInterval(
  repetitionsAfter: number,
  prevIntervalDays: number,
  easeFactor: number,
): number {
  if (repetitionsAfter <= 1) return FIRST_INTERVAL_DAYS;
  if (repetitionsAfter === 2) return SECOND_INTERVAL_DAYS;
  return Math.max(1, Math.round(prevIntervalDays * easeFactor));
}

function dueAtAfter(now: Date, intervalDays: number): string {
  return new Date(now.getTime() + intervalDays * DAY_MS).toISOString();
}

/**
 * Пересчитывает состояние карточки по ответу пользователя.
 * Детерминирована: зависит только от аргументов.
 */
export function reviewCard(prev: SrsState, rating: SrsRating, now: Date): SrsState {
  const prevEase = clampEase(prev.easeFactor);

  if (rating === "again") {
    return {
      easeFactor: clampEase(prevEase - AGAIN_EASE_PENALTY),
      intervalDays: FIRST_INTERVAL_DAYS,
      repetitions: 0,
      dueAt: dueAtAfter(now, FIRST_INTERVAL_DAYS),
      mastery: 0,
    };
  }

  const easeFactor = clampEase(
    prevEase + (rating === "hard" ? -HARD_EASE_PENALTY : rating === "easy" ? EASY_EASE_BONUS : 0),
  );
  const repetitions = prev.repetitions + 1;
  const goodInterval = goodLadderInterval(repetitions, prev.intervalDays, easeFactor);

  const intervalDays =
    rating === "hard"
      ? Math.max(1, Math.round(prev.intervalDays * HARD_INTERVAL_MULTIPLIER))
      : rating === "easy"
        ? Math.ceil(goodInterval * EASY_BONUS_MULTIPLIER)
        : goodInterval;

  return {
    easeFactor,
    intervalDays,
    repetitions,
    dueAt: dueAtAfter(now, intervalDays),
    mastery: Math.min(MASTERY_MAX, repetitions),
  };
}

/** SRS-поля строки `user_vocabulary_progress` (null — колонка ещё не заполнена). */
export interface StoredSrsFields {
  easeFactor: number | null;
  intervalDays: number | null;
  repetitions: number | null;
  dueAt: string | null;
  mastery: number | null;
}

/**
 * Приводит сохранённые колонки к SrsState. Строки, созданные до SRS
 * (и свежесохранённые слова без полей расписания), переносят накопленный
 * mastery в repetitions — так прогресс не обнуляется на первом расписанном
 * повторении, а карточка получает интервал по лесенке для своей серии.
 */
export function toSrsState(stored: StoredSrsFields): SrsState {
  const mastery = Math.min(MASTERY_MAX, Math.max(0, Math.round(stored.mastery ?? 0)));
  const isUnscheduled =
    (stored.repetitions ?? 0) === 0 && (stored.intervalDays ?? 0) === 0 && stored.dueAt === null;

  if (isUnscheduled) {
    return {
      easeFactor: DEFAULT_EASE_FACTOR,
      intervalDays: 0,
      repetitions: mastery,
      dueAt: null,
      mastery,
    };
  }

  return {
    easeFactor: clampEase(stored.easeFactor ?? DEFAULT_EASE_FACTOR),
    intervalDays: Math.max(0, Math.round(stored.intervalDays ?? 0)),
    repetitions: Math.max(0, Math.round(stored.repetitions ?? 0)),
    dueAt: stored.dueAt ?? null,
    mastery,
  };
}

/** Карточка должна повториться сейчас или была просрочена. */
export function isDue(dueAt: string | null, now: Date): boolean {
  if (dueAt === null) return false;
  const time = Date.parse(dueAt);
  return Number.isFinite(time) && time <= now.getTime();
}
