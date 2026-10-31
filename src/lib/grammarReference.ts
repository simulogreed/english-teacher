/**
 * Проверенные rule-sheets для частых тем (P0-C).
 *
 * Локальная 4B-модель выдаёт фактические ошибки в грамматике и переводах
 * (F6) и мусор в лексике (F7). Для тем, которые уже проверены по Cambridge /
 * British Council / Swan, урок берётся из `src/data/grammarReference.json`
 * без вызова модели. Остальные темы по-прежнему генерируются LLM.
 */
import type { z } from "zod";
import type { vocabularySchema } from "@/agents/choreographer/schemas";
import referenceData from "@/data/grammarReference.json";
import type { GrammarLesson } from "./lessonQuality";

/** Форма словаря из LLM-схемы: слово, часть речи, перевод, пример. */
export type VocabWord = z.infer<typeof vocabularySchema>["words"][number];

const GRAMMAR_SHEETS = referenceData as unknown as Record<string, GrammarLesson>;
const VOCAB_SHEETS = referenceData as unknown as Record<string, { words: VocabWord[] }>;

interface ReferenceEntry {
  id: string;
  keywords: readonly string[];
}

/** Порядок = приоритет: первое совпадение выигрывает. */
const GRAMMAR_ENTRIES: readonly ReferenceEntry[] = [
  {
    id: "past-simple",
    keywords: [
      "past simple",
      "past tense",
      "did",
      "didn't",
      "прошл",
      "прошедш",
      "was/were",
      "irregular",
    ],
  },
  {
    id: "polite-requests",
    keywords: ["polite", "request", "вежлив", "просьб", "could", "may"],
  },
];

const VOCAB_ENTRIES: readonly ReferenceEntry[] = [
  {
    id: "vocab-airport",
    keywords: ["airport", "flight", "check-in", "boarding", "аэропорт", "рейс", "регистрац"],
  },
  {
    id: "vocab-hotel",
    keywords: ["hotel", "room", "reception", "towel", "отель", "номер", "полотен", "checkout"],
  },
  {
    id: "vocab-cafe",
    keywords: [
      "cafe",
      "café",
      "restaurant",
      "menu",
      "order",
      "bill",
      "кафе",
      "ресторан",
      "меню",
      "еда",
    ],
  },
];

/** lowercase, прямые апострофы, одиночные пробелы. */
function normalizeTopic(topic: string): string {
  return topic
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Латиница — целым словом (`did` не должен срабатывать на «candidate»),
 * кириллица — основой (`прошл` покрывает «прошлое/прошлом»).
 */
function hasKeyword(topic: string, keyword: string): boolean {
  if (!/[a-z]/.test(keyword)) return topic.includes(keyword);
  return new RegExp(`(?:^|[^a-z])${escapeRegExp(keyword)}(?:[^a-z]|$)`).test(topic);
}

function findSheet<T>(
  topic: string,
  entries: readonly ReferenceEntry[],
  sheets: Record<string, T>,
): T | null {
  const normalized = normalizeTopic(topic);
  if (!normalized) return null;
  for (const entry of entries) {
    if (entry.keywords.some((keyword) => hasKeyword(normalized, keyword))) {
      return sheets[entry.id] ?? null;
    }
  }
  return null;
}

export function findGrammarReference(topic: string): GrammarLesson | null {
  return findSheet(topic, GRAMMAR_ENTRIES, GRAMMAR_SHEETS);
}

export function findVocabularyReference(topic: string): VocabWord[] | null {
  return findSheet(topic, VOCAB_ENTRIES, VOCAB_SHEETS)?.words ?? null;
}
