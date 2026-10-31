/**
 * Уровни graded reader (F1): A2 / B1 — таблица уровней и top-N списки NGSL.
 *
 * Таблица соответствует research.md §5 (Bookworms stages, CEFR) и contract.md
 * (AC-F1-1..AC-F1-8). A1/B2 не входят в первый релиз, но таблица расширяемая.
 */

import { NGSL_TOP_WORDS } from "@/data/ngsl";

export type ReaderLevel = "A2" | "B1";

export interface LevelProfile {
  level: ReaderLevel;
  /**
   * Порог coverage по top-N (Nation). Калибровка live 2026-10-27/28 под
   * живую Qwen3-4B: сюжетная лексика (mouse, cheese, attic…) отсутствует во
   * всём NGSL-2809, модель держит 0.84–0.88 на текстах жанровых книг →
   * порог откалиброван под неё: A2 0.92, B1 0.95. Порог — сигнал качества, а не блок выдачи: гарантию
   * того, что книгу отдаём читателю, даёт delivery-first (нарушения после
   * repair не валят главу), а не ослабление gate.
   */
  coverage: number;
  /**
   * Бюджет новых лемм на главу: 8–12. «Новыми» считаются off-list леммы с
   * частотой ≥2 (введённое слово повторяется — так пишет и промпт); одноразовые
   * сюжетные слова (tail, three…) фоновой лексикой не считаются.
   */
  newWordsMin: number;
  newWordsMax: number;
  /** Макс. длина / средняя длина предложения: A2 14/10, B1 20/14 (live 4B). */
  sentenceMax: number;
  sentenceAvg: number;
  /**
   * Объём главы: 450–750 слов. Значение откалибровано под живую Qwen3-4B —
   * она стабильно пишет 450–800 слов на главу и промахивается реже в узкое
   * окно 400–850, чем в перекрывающийся идеал. Проходимость фичи гарантирует
   * delivery-first: глава, не прошедшая gate после одного repair, всё равно
   * сохраняется, поэтому порог — сигнал, а не причина отказа в книге.
   */
  chapterMin: number;
  chapterMax: number;
  /** Объём книги: 8–10 глав, 5 200–6 500 слов. */
  bookMinChapters: number;
  bookMaxChapters: number;
  bookMinWords: number;
  bookMaxWords: number;
  /** Размер top-N списка уровня: A2 → 1500, B1 → 2500. */
  listSize: number;
  /** Сколько слов верхушки списка уходят в промпт: A2 → 1000, B1 → 1800. */
  promptCap: number;
}

const LEVEL_PROFILES: Record<ReaderLevel, LevelProfile> = {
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
