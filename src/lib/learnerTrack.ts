/**
 * Learner-трек (F2): переходы фокуса конструкций и сборка контекста промпта.
 *
 * Никаких вызовов модели — всё считается детерминированно из DB
 * (error_events, user_vocabulary_progress) и профиля. Правила:
 *  - фокус появляется при ≥2 ошибках одной категории за 7 дней;
 *  - снимается после ≥2 реплик подряд без ошибок этой категории
 *    (прокси «успешного употребления»: проверять употребление без
 *    модельного вызова нельзя, отсутствие новых ошибок — ближайший сигнал);
 *  - после снятия категория вернётся в фокус только при НОВЫХ ошибках
 *    (счётчик вырос с момента снятия) — гистерезис releasedFocus.
 */

import type { ErrorCategoryStat } from "@/lib/db/queries";
import { getDueVocabWords, getRecentErrorCategoryStats } from "@/lib/db/queries";
import { logger } from "@/lib/logger";
import type { SrsRating } from "@/lib/srs";
import type { FocusState, LearnerContext, ReleasedFocus } from "@/types/learner-track";

/** События одной реплики, дошедшие из correctionSchema через колбэк. */
export interface ErrorObservation {
  category: string;
  /** Правильная форма — из неё собирается конструкция фокуса. */
  correct: string;
}

interface FocusStateHolder {
  focus?: FocusState | null;
  releasedFocus?: ReleasedFocus | null;
}

/** Изменение фокуса; null — состояние не меняется, updateProfile не вызывается. */
export interface FocusPatch {
  focus: FocusState | null;
  releasedFocus?: ReleasedFocus | null;
}

const errKey = (category: string): string => category.trim().toLowerCase();

/**
 * Применяет события одной реплики к состоянию фокуса. Чистая функция:
 * зависит только от аргументов — AC-3 проверяется без БД и без рендера.
 *
 * `stats` — частоты категорий за 7 дней (requests читает таблицу error_events),
 * отсортированы по частоте по убыванию (см. getRecentErrorCategoryStats).
 */
export function applyErrorTurn(
  current: FocusStateHolder,
  events: ErrorObservation[],
  stats: ErrorCategoryStat[],
): FocusPatch | null {
  const focus = current.focus ?? null;

  if (focus?.category.trim()) {
    const errored = events.some((e) => errKey(e.category) === errKey(focus.category));
    if (errored) {
      // Цепочка чистых реплик прервана — счётчик успешных употреблений обнуляем.
      return focus.successes > 0 ? { focus: { ...focus, successes: 0 } } : null;
    }
    const successes = focus.successes + 1;
    if (successes < 2) return { focus: { ...focus, successes } };
    // Фокус снят: категория вернётся, только когда ошибок станет больше,
    // чем было на момент снятия.
    //
    // Поиск частоты — БЕЗ УЧЁТА РЕГИСТРА: категория приходит от модели как
    // свободная строка и её написание меняется от вызова к вызову
    // ("Present Perfect" / "present perfect"). Точное равенство давало count = 0,
    // и снятый фокус возвращался при ЛЮБЫХ двух новых ошибках — гистерезис
    // не работал.
    const count = stats.find((s) => errKey(s.category) === errKey(focus.category))?.count ?? 0;
    return { focus: null, releasedFocus: { category: focus.category, count } };
  }

  for (const stat of stats) {
    if (stat.count < 2) break; // отсортировано по count desc — дальше порога нет
    const construct = stat.latestCorrect.trim();
    if (!construct) continue; // без материала конструкции фокус не собирается
    const released = current.releasedFocus ?? null;
    // Сравнение с releasedFocus — тоже без учёта регистра: иначе фокус
    // возвращался сразу после снятия, просто из-за другого написания
    // той же категории.
    if (
      released &&
      errKey(released.category) === errKey(stat.category) &&
      stat.count <= released.count
    ) {
      continue; // снятый фокус: новых ошибок этой категории не было
    }
    return {
      focus: { category: stat.category, construct, successes: 0 },
      releasedFocus: null,
    };
  }
  return null;
}

/**
 * Собирает learner-контекст для системного промпта одной реплики: частоты
 * категорий из БД, активный фокус из профиля и одно due-слово SM-2.
 * Возвращает null, если собирать нечего — блока в промпте не будет вовсе.
 * Ошибка БД не роняет отправку сообщения: читается в лог, контекст пропускается.
 */
export async function buildLearnerContext(
  base: FocusStateHolder | undefined | null,
  now: Date = new Date(),
): Promise<LearnerContext | null> {
  try {
    const [stats, dueWords] = await Promise.all([
      getRecentErrorCategoryStats(undefined, undefined, now),
      getDueVocabWords(undefined, 1, now),
    ]);
    const recentErrorCategories = stats.slice(0, 3).map((s) => s.category);
    const focus = base?.focus ?? null;
    const due = dueWords[0];
    const context: LearnerContext = {
      recentErrorCategories,
      ...(focus ? { focusCategory: focus.category, focusConstruct: focus.construct } : {}),
      ...(due?.word ? { recallWord: due.word, recallWordLevel: due.cefrLevel } : {}),
    };
    const empty =
      recentErrorCategories.length === 0 && !context.focusConstruct && !context.recallWord;
    return empty ? null : context;
  } catch (error) {
    logger.error("[learnerTrack]", "не удалось собрать learner-контекст", error);
    return null;
  }
}

// ─── F7: возвращённое в речь слово ───────────────────────────

/** Событие разбора реплики в том виде, в котором его отдаёт correctionSchema. */
export interface RecallEvidence {
  wrong?: string;
  correct?: string;
}

/** Слово, возвращённое в речь, и оценка его повторения SM-2. */
export interface RecallHit {
  word: string;
  cefrLevel: string;
  rating: SrsRating;
}

/** Отдельная словоформа: commit → commit, commits, committed, committing. */
function wordPattern(word: string): RegExp {
  const stem = word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${stem}(?:s|es|d|ed|ing|ted|ting)?\\b`, "i");
}

function mentionsWord(text: string, pattern: RegExp): boolean {
  return pattern.test(text);
}

/**
 * Слово, возвращённое в речь ученика (F7, AC-12). Правило детекции:
 *  1. засчитывается ТОЛЬКО `recallWord` текущего learner-контекста — любое
 *     другое упоминание слова прогресс повторения не двигает;
 *  2. слово должно встретиться в реплике ученика как отдельная словоформа
 *     (регистр не важен, простейшие окончания допускаются);
 *  3. без уровня записи каталога засчитывать нечего — null (в БД пишет
 *     touchRecalledWord, который ищет пару (word, cefrLevel)).
 *
 * Оценка повторения детерминированная, новых вызовов модели не делает:
 * разбор реплики указал на это слово в wrong/correct → «again» (слово было
 * исправлено), иначе «good» (употреблено без замечаний разбора).
 */
export function detectRecall(
  learner: Pick<LearnerContext, "recallWord" | "recallWordLevel"> | null | undefined,
  studentText: string,
  evidence: readonly RecallEvidence[],
): RecallHit | null {
  const word = learner?.recallWord?.trim();
  const cefrLevel = learner?.recallWordLevel?.trim();
  if (!word || !cefrLevel || !studentText.trim()) return null;

  const pattern = wordPattern(word);
  if (!mentionsWord(studentText, pattern)) return null;

  const corrected = evidence.some(
    (e) => mentionsWord(e.wrong ?? "", pattern) || mentionsWord(e.correct ?? "", pattern),
  );

  return { word, cefrLevel, rating: corrected ? "again" : "good" };
}
