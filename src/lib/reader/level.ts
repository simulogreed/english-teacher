/**
 * Уровни graded reader (F1): A1–C2 — таблица уровней и top-N списки NGSL.
 *
 * A2/B1 откалиброваны под живую Qwen3-4B (live 2026-10-27/28). A1 и B2–C2
 * добавлены в переработке reader'а: ученик на любом уровне профиля должен
 * получать книгу своего уровня, а не только A2/B1. Таблица расширяемая:
 * новый уровень — одна запись, промпты и гейт берут лимиты отсюда.
 */

import { NGSL_TOP_WORDS } from "@/data/ngsl";

export const READER_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type ReaderLevel = (typeof READER_LEVELS)[number];

/**
 * Значения, которые роутер/legacy-профиль могут прислать в `level`:
 * CEFR-коды и старые полосы beginner/intermediate/advanced.
 */
export const READER_LEVEL_INPUTS = [
  ...READER_LEVELS,
  "beginner",
  "intermediate",
  "advanced",
] as const;
export type ReaderLevelInput = (typeof READER_LEVEL_INPUTS)[number];

export interface LevelProfile {
  level: ReaderLevel;
  /**
   * Порог coverage по top-N (Nation). Для A2/B1 — калибровка live под
   * Qwen3-4B: сюжетная лексика (mouse, cheese, attic…) отсутствует во всём
   * NGSL-2809, модель держит 0.84–0.88 на текстах жанровых книг. Для B2–C2
   * порог ниже: NGSL покрывает только ~92% общей лексики, и более высокий
   * порог настоит на искусственной простоте. Порог — сигнал качества, а не
   * блок выдачи: гарантию того, что книгу отдаём читателю, даёт
   * delivery-first (нарушения после repair не валят главу).
   */
  coverage: number;
  /**
   * Бюджет новых лемм на главу: 8–12. «Новыми» считаются off-list леммы с
   * частотой ≥2 (введённое слово повторяется — так пишет и промпт); одноразовые
   * сюжетные слова (tail, three…) фоновой лексикой не считаются. Бюджет
   * одинаков для всех уровней, чтобы совпадать с JSON-схемой глоссария
   * (8–12 записей) и не плодить «слова, которых нет в глоссарии».
   */
  newWordsMin: number;
  newWordsMax: number;
  /** Макс. длина / средняя длина предложения: A2 14/10, B1 20/14 (live 4B). */
  sentenceMax: number;
  sentenceAvg: number;
  /**
   * Объём главы: A2/B1 450–750 слов (калибровка под живую Qwen3-4B),
   * A1 короче, B2–C2 длиннее. Значения — окно качества, не жёсткий отказ.
   */
  chapterMin: number;
  chapterMax: number;
  /** Объём книги: 8–10 глав; слова зависят от уровня. */
  bookMinChapters: number;
  bookMaxChapters: number;
  bookMinWords: number;
  bookMaxWords: number;
  /** Размер top-N списка уровня: A1 → 1000, A2 → 1500, B1 → 2500, B2+ → 2809. */
  listSize: number;
  /** Сколько слов верхушки списка уходят в промпт. */
  promptCap: number;
  /** Грамматическая рамка уровня — уходит в промпты плана и главы. */
  grammar: string;
}

const LEVEL_PROFILES: Record<ReaderLevel, LevelProfile> = {
  A1: {
    level: "A1",
    coverage: 0.88,
    newWordsMin: 8,
    newWordsMax: 12,
    sentenceMax: 10,
    sentenceAvg: 7,
    chapterMin: 250,
    chapterMax: 450,
    bookMinChapters: 8,
    bookMaxChapters: 10,
    bookMinWords: 2200,
    bookMaxWords: 4000,
    listSize: 1000,
    promptCap: 800,
    grammar:
      "present simple, be/have, can, very basic past simple and going to; very short, clear sentences with one idea each",
  },
  A2: {
    level: "A2",
    coverage: 0.92,
    newWordsMin: 8,
    newWordsMax: 12,
    sentenceMax: 14,
    sentenceAvg: 10,
    chapterMin: 450,
    chapterMax: 750,
    bookMinChapters: 8,
    bookMaxChapters: 10,
    bookMinWords: 5200,
    bookMaxWords: 6500,
    listSize: 1500,
    promptCap: 1000,
    grammar:
      "present simple, past simple, present perfect (basic), will/going to, first conditional, common modals",
  },
  B1: {
    level: "B1",
    coverage: 0.95,
    newWordsMin: 8,
    newWordsMax: 12,
    sentenceMax: 20,
    sentenceAvg: 14,
    chapterMin: 450,
    chapterMax: 750,
    bookMinChapters: 8,
    bookMaxChapters: 10,
    bookMinWords: 5200,
    bookMaxWords: 6500,
    listSize: 2500,
    promptCap: 1800,
    grammar:
      "past perfect, past continuous, relative clauses, first/second conditional, basic passive",
  },
  B2: {
    level: "B2",
    // Предварительная калибровка по живому Qwen3-4B (2026-12-14): B2-глава
    // дала coverage 0.82 → после repair 0.88. Прежние 0.94 были недостижимы.
    coverage: 0.86,
    newWordsMin: 8,
    newWordsMax: 12,
    sentenceMax: 24,
    sentenceAvg: 16,
    chapterMin: 500,
    chapterMax: 800,
    bookMinChapters: 8,
    bookMaxChapters: 10,
    bookMinWords: 4500,
    bookMaxWords: 7500,
    listSize: 2809,
    promptCap: 2200,
    grammar:
      "all main tenses in context, first/second/third conditionals, passive, reported speech, relative clauses, modals of deduction",
  },
  C1: {
    level: "C1",
    coverage: 0.84,
    newWordsMin: 8,
    newWordsMax: 12,
    sentenceMax: 28,
    sentenceAvg: 18,
    chapterMin: 600,
    chapterMax: 900,
    bookMinChapters: 8,
    bookMaxChapters: 10,
    bookMinWords: 5200,
    bookMaxWords: 8500,
    listSize: 2809,
    promptCap: 2400,
    grammar:
      "complex tenses, inversion, participle clauses, advanced conditionals, hedging, passive constructions, clear idiomatic language",
  },
  C2: {
    level: "C2",
    coverage: 0.82,
    newWordsMin: 8,
    newWordsMax: 12,
    sentenceMax: 32,
    sentenceAvg: 20,
    chapterMin: 650,
    chapterMax: 950,
    bookMinChapters: 8,
    bookMaxChapters: 10,
    bookMinWords: 5600,
    bookMaxWords: 9000,
    listSize: 2809,
    promptCap: 2600,
    grammar:
      "full range of structures, figurative and idiomatic language, nuanced register, complex syntax — still a pleasure to read",
  },
};

export function getLevelProfile(level: ReaderLevel): LevelProfile {
  return LEVEL_PROFILES[level];
}

/** Top-N список уровня: первые `listSize` лемм NGSL (SFI rank order). */
export function getTopNWords(level: ReaderLevel): string[] {
  return NGSL_TOP_WORDS.slice(0, LEVEL_PROFILES[level].listSize);
}

/** Список, который уходит в промпт: верхняя часть top-N, в пределах `promptCap`. */
export function getPromptWords(level: ReaderLevel): string[] {
  return getTopNWords(level).slice(0, LEVEL_PROFILES[level].promptCap);
}

export function promptWordCap(level: ReaderLevel): number {
  return LEVEL_PROFILES[level].promptCap;
}

/**
 * Бюджет токенов на проза-вызов главы. Раньше глава 1 (tools.ts) имела 2000
 * токенов, а следующие главы (generateChapter.ts) — 1500: при зацикливании
 * слабой модели первая глава жгла лишние ~25% времени. Теперь бюджет один
 * и растёт с уровнем; 1.8×chapterMax покрывает даже C2 (950 слов) с запасом.
 */
export function readerTextTokenBudget(level: ReaderLevel): number {
  return Math.ceil(getLevelProfile(level).chapterMax * 1.8);
}

/** CEFR-код из свободной строки; legacy-полосы тоже понимаем. */
export function normalizeReaderLevel(value?: string | null): ReaderLevel | undefined {
  const code = value?.toUpperCase().match(/\b(A1|A2|B1|B2|C1|C2)\b/)?.[1];
  if (code) return code as ReaderLevel;
  switch (value?.trim().toLowerCase()) {
    case "beginner":
      return "A2";
    case "intermediate":
      return "B1";
    case "advanced":
      return "C1";
    default:
      return undefined;
  }
}

/** Соседние уровни в порядке CEFR — для допуска ±1 к профилю. */
const LEVEL_INDEX = new Map<ReaderLevel, number>(READER_LEVELS.map((level, index) => [level, index]));

export function readerLevelDistance(a: ReaderLevel, b: ReaderLevel): number {
  return Math.abs((LEVEL_INDEX.get(a) ?? 0) - (LEVEL_INDEX.get(b) ?? 0));
}

export type ReaderLevelSource = "profile" | "requested" | "clamped" | "fallback";

export interface ResolveReaderLevelInput {
  /** Уровень из явной просьбы ученика (роутер/аргумент tool). */
  requested?: string | null;
  /** Текущий CEFR ученика из профиля. */
  profileLevel?: string | null;
}

export interface ResolvedReaderLevel {
  level: ReaderLevel;
  /** Запрошенный уровень после нормализации (если был). */
  requestedLevel?: ReaderLevel;
  /** Уровень профиля после нормализации (если был). */
  profileLevel?: ReaderLevel;
  source: ReaderLevelSource;
  /** Запрос пришлось подтянуть к профилю на ±1 — UI/лог может объяснить. */
  adjustedFrom?: ReaderLevel;
}

/**
 * Уровень книги (решение учителя, не роутера):
 *  - ученик не назвал уровень → текущий уровень профиля;
 *  - назвал → его просьба уважается, но не дальше ±1 от профиля: книга на
 *    три ступени выше — фрустрация, на три ниже — скука и недоучение;
 *  - профиль/запрос неизвестны (legacy) → A2 (исторический дефолт фичи).
 */
export function resolveReaderLevel({
  requested,
  profileLevel,
}: ResolveReaderLevelInput): ResolvedReaderLevel {
  const requestedLevel = normalizeReaderLevel(requested);
  const profile = normalizeReaderLevel(profileLevel);

  if (profile) {
    if (!requestedLevel) {
      return { level: profile, profileLevel: profile, source: "profile" };
    }
    const distance = readerLevelDistance(requestedLevel, profile);
    if (distance <= 1) {
      return {
        level: requestedLevel,
        requestedLevel,
        profileLevel: profile,
        source: "requested",
      };
    }
    const profileIndex = LEVEL_INDEX.get(profile) ?? 0;
    const step = (LEVEL_INDEX.get(requestedLevel) ?? profileIndex) > profileIndex ? 1 : -1;
    const clamped = READER_LEVELS[
      Math.min(READER_LEVELS.length - 1, Math.max(0, profileIndex + step))
    ];
    return {
      level: clamped,
      requestedLevel,
      profileLevel: profile,
      source: "clamped",
      adjustedFrom: requestedLevel,
    };
  }

  if (requestedLevel) {
    return { level: requestedLevel, requestedLevel, source: "requested" };
  }
  return { level: "A2", source: "fallback" };
}
