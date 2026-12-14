/**
 * Учебный фокус книги: какие темы ученик проходит сейчас, какие уже освоил,
 * какие слабые места и цели взять в историю.
 *
 * Зачем отдельный слой, а не просто «вся грамматика уровня»: историю читают
 * ради удовольствия, а не ради конспекта. Если вплести все текущие темы сразу,
 * текст превращается в перегруженный учебник. Поэтому фокус детерминированно
 * ограничивается:
 *  - в работе — не больше MAX_CURRENT_TOPICS (3), в тексте главы активно
 *    перерабатываются только MAX_ACTIVE_TARGETS (2) конструкции;
 *  - освоенные — не больше MAX_MASTERED_TOPICS (8) как «безопасный» recycling;
 *  - слабые места — до MAX_WEAK_AREAS (5), цели — до MAX_GOALS (3).
 *
 * Краевые случаи:
 *  - профиля нет / legacy без тем → пустой фокус, книга строится по уровню;
 *  - тем в работе нет → активными целями становятся слабые места;
 *  - тем очень много → приоритет темам, пересекающимся со слабыми местами,
 *    остальные не теряются в данных, но в промпт уходит только выборка;
 *  - все темы завершены → они идут в mastered, новых активных целей нет.
 */

export interface ReaderLearningProfile {
  cefrLevel?: string;
  currentTopicsInProgress?: readonly string[];
  completedTopics?: readonly string[];
  weakAreas?: readonly string[];
  goals?: readonly string[];
}

export interface ReaderLearningFocus {
  /** Темы в работе, приоритизированные и ограниченные. */
  currentTopics: string[];
  /** Освоенные темы для безопасного повторения. */
  masteredTopics: string[];
  weakAreas: string[];
  goals: string[];
  /** Что активно перерабатывать в тексте этой книги (≤2). */
  activeTargets: string[];
  /** Сколько тем не поместилось в промпт — чтобы было видно на аудите. */
  omittedCurrentTopics: number;
  omittedMasteredTopics: number;
  /** Был ли профиль доступен (иначе level fallback). */
  hasProfile: boolean;
}

export const MAX_CURRENT_TOPICS = 3;
export const MAX_ACTIVE_TARGETS = 2;
export const MAX_MASTERED_TOPICS = 8;
export const MAX_WEAK_AREAS = 5;
export const MAX_GOALS = 3;

const MAX_TOPIC_CHARS = 100;

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/** Чистит список: trim, схлопывает пробелы, убирает пустые/дубли/слишком короткие. */
function cleanList(items: readonly string[] | undefined, limit?: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items ?? []) {
    if (typeof raw !== "string") continue;
    const value = normalizeText(raw).slice(0, MAX_TOPIC_CHARS).trim();
    if (value.length < 2) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
    if (limit !== undefined && result.length >= limit) break;
  }
  return result;
}

function lower(value: string): string {
  return value.toLowerCase();
}

/**
 * Тема считается связанной со слабым местом, если одно входит в другое
 * (без регистра). Слабое место приходит свободной строкой из профиля, поэтому
 * точное совпадение было бы слишком строгим.
 */
function isWeakRelated(topic: string, weakAreas: readonly string[]): boolean {
  const t = lower(topic);
  return weakAreas.some((weak) => {
    const w = lower(normalizeText(weak));
    if (w.length < 3) return false;
    return w.includes(t) || t.includes(w);
  });
}

export function selectReaderLearningFocus(
  profile: ReaderLearningProfile | null | undefined,
): ReaderLearningFocus {
  if (!profile) {
    return {
      currentTopics: [],
      masteredTopics: [],
      weakAreas: [],
      goals: [],
      activeTargets: [],
      omittedCurrentTopics: 0,
      omittedMasteredTopics: 0,
      hasProfile: false,
    };
  }

  const weakAreas = cleanList(profile.weakAreas, MAX_WEAK_AREAS);
  const goals = cleanList(profile.goals, MAX_GOALS);
  const rawCurrent = cleanList(profile.currentTopicsInProgress);
  const currentKeys = new Set(rawCurrent.map(lower));
  // Освоенное не должно одновременно считаться «в работе»: если профиль
  // противоречив, приоритет у статуса prog (сейчас учим).
  const rawMastered = cleanList(profile.completedTopics).filter(
    (topic) => !currentKeys.has(lower(topic)),
  );

  const related = rawCurrent.filter((topic) => isWeakRelated(topic, weakAreas));
  const unrelated = rawCurrent.filter((topic) => !isWeakRelated(topic, weakAreas));
  const prioritizedCurrent = [...related, ...unrelated];

  const currentTopics = prioritizedCurrent.slice(0, MAX_CURRENT_TOPICS);
  const masteredTopics = rawMastered.slice(0, MAX_MASTERED_TOPICS);

  const activeTargets = currentTopics.slice(0, MAX_ACTIVE_TARGETS);
  // Если сейчас ничего не изучается, активной целью становится слабое место —
  // иначе книга не связана с учебным процессом вовсе.
  if (activeTargets.length === 0) {
    activeTargets.push(...weakAreas.slice(0, MAX_ACTIVE_TARGETS));
  }

  return {
    currentTopics,
    masteredTopics,
    weakAreas,
    goals,
    activeTargets,
    omittedCurrentTopics: Math.max(0, processedCount(rawCurrent) - currentTopics.length),
    omittedMasteredTopics: Math.max(0, processedCount(rawMastered) - masteredTopics.length),
    hasProfile: true,
  };
}

/** Число уникальных осмысленных тем после очистки (до ограничения). */
function processedCount(items: readonly string[]): number {
  return cleanList(items).length;
}
