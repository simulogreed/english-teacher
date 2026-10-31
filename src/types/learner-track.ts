/**
 * Learner-трек (F2): состояние фокуса ошибок и derived-контекст для промптов.
 *
 * `FocusState`/`ReleasedFocus` — персистентное состояние в профиле
 * (опциональные поля: legacy-профили без них валидны, как `gender`).
 * `LearnerContext` — то, что попадает в системный промпт (≤400 символов,
 * см. formatLearnerBlock в prompts/context.ts).
 */

/** Активный фокус: одна конструкция, которую студент обязан употребить. */
export interface FocusState {
  /** Категория ошибок — свободная строка из correctionSchema. */
  category: string;
  /** Правильная форма из последней ошибки категории — материал для repлика. */
  construct: string;
  /** Реплики подряд без ошибок этой категории. */
  successes: number;
}

/** Запись о снятом фокусе — гистерезис, чтобы категория не вернулась сразу. */
export interface ReleasedFocus {
  category: string;
  /** Счётчик ошибок категории на момент снятия; фокус вернётся только при его росте. */
  count: number;
}

/** Derived-данные learner-трека для системного промпта (всё из БД/профиля). */
export interface LearnerContext {
  /** 2–3 категории ошибок за 7 дней, по частоте. */
  recentErrorCategories?: string[];
  /** Фокус активен (не обязателен). */
  focusCategory?: string;
  focusConstruct?: string;
  /** Слово с наступившим сроком SM-2-повторения (не обязательно). */
  recallWord?: string;
  /**
   * CEFR-уровень записи каталога этого слова. `vocabulary_entries` уникальна
   * по (word, cefrLevel), поэтому возвращённое в речь слово обновляется по
   * той же паре (см. detectRecall и touchRecalledWord).
   */
  recallWordLevel?: string;
}
