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
  /**
   * Стоп-маркеры: если тема содержит один из них, reference не применяется.
   *
   * Keyword-матчинг был слишком широким: «Present Perfect vs Past Simple»
   * получал лист Past Simple, а «Модальные глаголы: could, might, may» —
   * лист вежливых просьб. Reference — это готовый учебный материал, поэтому
   * ложное совпадение хуже отсутствия reference.
   */
  exclude?: readonly string[];
}

/** Порядок = приоритет: первое точное/безопасное совпадение выигрывает. */
const GRAMMAR_ENTRIES: readonly ReferenceEntry[] = [
  {
    id: "to-be-present",
    keywords: ["to be", "глагол to be"],
    exclude: [
      "past",
      "прошл",
      "future",
      "будущ",
      "going to",
      "used to",
      "have to",
      "passive",
      "пассив",
      "modal",
      "модальн",
    ],
  },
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
    exclude: [
      "present perfect",
      "to be",
      "глагол to be",
      "passive",
      "пассив",
      "modal",
      "модальн",
      "future",
      "будущ",
      "condition",
      "условн",
    ],
  },
  {
    id: "polite-requests",
    // Не используем одиночные could/may: они встречаются в темах о модальности.
    // Матчим только явные маркеры вежливой просьбы или вопросительные фразы.
    keywords: ["polite", "request", "вежлив", "просьб", "could i", "could you", "may i"],
    exclude: ["modal", "модальн"],
  },
];

const VOCAB_ENTRIES: readonly ReferenceEntry[] = [
  {
    id: "vocab-to-be",
    keywords: ["to be", "глагол to be", "am is are", "am/is/are"],
    exclude: ["past", "прошл", "future", "будущ", "going to", "passive", "пассив"],
  },
  {
    id: "vocab-airport",
    keywords: ["airport", "flight", "check-in", "boarding", "аэропорт", "рейс", "регистрац"],
  },
  {
    id: "vocab-hotel",
    keywords: ["hotel", "room", "reception", "towel", "отель", "номер", "полотен", "checkout"],
    exclude: ["word order", "порядок слов"],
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
    // «Order» в «word order / adjective order» — грамматика, а не кафе.
    exclude: ["word order", "adjective order", "порядок слов", "порядок прилагательных"],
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

function hasExcludedKeyword(topic: string, keyword: string): boolean {
  // Для кириллицы используем основу слова, для латиницы — границу слова.
  return hasKeyword(topic, keyword);
}

function findSheet<T>(
  topic: string,
  entries: readonly ReferenceEntry[],
  sheets: Record<string, T>,
): T | null {
  const normalized = normalizeTopic(topic);
  if (!normalized) return null;

  for (const entry of entries) {
    const excluded = entry.exclude?.some((keyword) => hasExcludedKeyword(normalized, keyword));
    if (excluded) continue;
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

/**
 * Адаптирует полный reference-лист под фокус конкретного roadmap-юнита.
 * Один и тот же to be нельзя пять раз показывать целиком: для «вопросов и
 * отрицаний» нужны question/negative rules, для «типичных ошибок» — mistakes,
 * для «форм» — базовые формы. Карточка остаётся проверенной, но перестаёт
 * быть дословным повтором предыдущего юнита.
 */
export function adaptReferenceLesson(
  sheet: GrammarLesson,
  focusText: string | undefined,
): GrammarLesson {
  if (!focusText?.trim()) return sheet;
  const focus = focusText.toLowerCase();
  const cloned = structuredClone(sheet);

  const pickRules = (predicate: (text: string) => boolean): GrammarLesson["rules"] => {
    const selected = cloned.rules.filter((rule) =>
      predicate(`${rule.label} ${rule.formula} ${rule.explanation}`.toLowerCase()),
    );
    if (selected.length >= 3) return selected;
    // Добираем базовыми правилами, сохраняя порядок и не дублируя.
    for (const rule of cloned.rules) {
      if (selected.includes(rule)) continue;
      selected.push(rule);
      if (selected.length === 3) break;
    }
    return selected;
  };

  if (/вопрос|отриц|question|negative/u.test(focus)) {
    cloned.title = `${cloned.title}: вопросы и отрицания`;
    cloned.subtitle =
      "В этом юните тренируем вопрос и отрицание с to be: форма выходит вперёд, а not ставится после am/is/are. Do/does здесь не нужны.";
    cloned.rules = pickRules((text) =>
      /вопрос|отриц|not|am\/is\/are \+ subject|am\/is\/are \+ not/u.test(text),
    );
    cloned.usageScenarios = cloned.usageScenarios.filter((scenario) =>
      /вопрос|ответ|уточн/u.test(`${scenario.situation} ${scenario.description}`.toLowerCase()),
    );
    if (cloned.usageScenarios.length === 0) cloned.usageScenarios = sheet.usageScenarios.slice(-1);
    return cloned;
  }

  if (/ошиб|ловуш|mistake/u.test(focus)) {
    cloned.title = `${cloned.title}: типичные ошибки`;
    cloned.subtitle =
      "Разбираем самые частые ошибки русскоязычных учеников: am/is/are по подлежащему, отрицание без do и вопрос без do/does.";
    cloned.rules = pickRules((text) => /отриц|вопрос|not/u.test(text));
    cloned.commonMistakes = cloned.commonMistakes ?? [];
    return cloned;
  }

  if (/практик|повтор|review|смешан/u.test(focus)) {
    cloned.title = `${cloned.title}: повторение`;
    cloned.subtitle =
      "Смешанная практика по всей теме: формы, вопрос, отрицание и типичные ошибки. Новых правил здесь нет.";
    return cloned;
  }

  if (/когда использовать|употреб|usage|ситуац/u.test(focus)) {
    cloned.title = `${cloned.title}: когда использовать`;
    cloned.subtitle =
      "Показываем to be в живых ситуациях: представиться, сказать где вы находитесь, описать состояние и задать простой вопрос.";
    // Для употребления важнее сценарии, а не пересказ всех формул.
    cloned.rules = cloned.rules.slice(0, 3);
    return cloned;
  }

  if (/форм|структур|form|образу/u.test(focus)) {
    cloned.title = `${cloned.title}: формы и структура`;
    cloned.subtitle =
      "Собираем базу: I am, he/she/it is, you/we/they are. Форма зависит от подлежащего, а не от смыслового глагола.";
    cloned.rules = cloned.rules.slice(0, 3);
    cloned.usageScenarios = cloned.usageScenarios.slice(0, 1);
    return cloned;
  }

  return cloned;
}
