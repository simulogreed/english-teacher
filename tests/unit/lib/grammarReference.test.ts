import { describe, expect, it } from "vitest";
import {
  adaptReferenceLesson,
  findGrammarReference,
  findVocabularyReference,
} from "@/lib/grammarReference";
import { sanitizeGrammarLesson } from "@/lib/lessonQuality";
import { sanitizeVocabulary } from "@/lib/vocabularyQuality";

/** Темы-триггеры для каждого листа: используются и в матчере, и в проверках данных. */
const GRAMMAR_TOPICS = ["Глагол to be (Present Simple)", "Past Simple", "Polite requests"] as const;
const VOCAB_TOPICS = [
  "Глагол to be (Present Simple)",
  "At the airport",
  "At the hotel",
  "At the cafe",
] as const;

describe("findGrammarReference: matcher", () => {
  it.each([
    ["Глагол to be (Present Simple)", "to-be-present"],
    ["to be", "to-be-present"],
    ["Past Simple", "past-simple"],
    ["past tense", "past-simple"],
    ["Questions with did", "past-simple"],
    ["Didn’t in negatives", "past-simple"],
    ["Прошедшее время", "past-simple"],
    ["was/were", "past-simple"],
    ["Irregular verbs", "past-simple"],
    ["Polite requests", "polite-requests"],
    ["request", "polite-requests"],
    ["Вежливые просьбы", "polite-requests"],
    ["Could I have the bill?", "polite-requests"],
    ["May I come in?", "polite-requests"],
  ])("%s → %s", (topic, id) => {
    const sheet = findGrammarReference(topic);
    expect(sheet).not.toBeNull();
    // title/id не связаны жёстко: сверяем по уникальному правилу листа.
    expect(sheet?.title).toBe(
      id === "to-be-present"
        ? "Глагол to be: am / is / are"
        : id === "past-simple"
          ? "Past Simple: законченное прошлое"
          : "Polite Requests: вежливые просьбы",
    );
  });

  it("приоритет: past-simple важнее polite-requests", () => {
    expect(findGrammarReference("Past Simple: polite requests")?.title).toContain("Past Simple");
  });

  it("нормализует регистр и лишние пробелы", () => {
    expect(findGrammarReference("  PAST   SIMPLE  ")?.title).toContain("Past Simple");
  });

  it.each(["Can / Can't", "Present Perfect", "Directions"])("%s — листа нет", (topic) => {
    expect(findGrammarReference(topic)).toBeNull();
  });

  /**
   * Регрессия: широкие keywords раньше подменяли тему. Reference — готовый
   * материал, поэтому при сомнении лучше вернуть null и сгенерировать урок.
   */
  it.each([
    "Present Perfect vs. Past Simple: углублённо",
    "Модальные глаголы: could, might, may",
    "Пассивный залог: Present и Past Simple",
    "Модальные глаголы в прошедшем",
    "Глагол to be в Past Simple",
    "Future: going to",
  ])("не подменяет соседнюю тему reference-листом: %s", (topic) => {
    expect(findGrammarReference(topic)).toBeNull();
  });

  it("не подставляет кафе-лексику для темы word order", () => {
    expect(findVocabularyReference("Word order")).toBeNull();
    expect(findVocabularyReference("Порядок слов")).toBeNull();
  });
});

// Лист фиксированный: первое и последнее слово не зависят от темы,
// поэтому маркеры сверяются по id листа, а не по теме триггера.
const VOCAB_FIRST_BY_SHEET: Record<string, string> = {
  "vocab-to-be": "be ready",
  "vocab-airport": "check-in",
  "vocab-hotel": "reservation",
  "vocab-cafe": "menu",
};
const VOCAB_LAST_BY_SHEET: Record<string, string> = {
  "vocab-airport": "carry-on",
  "vocab-hotel": "Wi-Fi",
  "vocab-cafe": "recommend",
  "vocab-to-be": "be at work",
};

describe("findVocabularyReference: matcher", () => {
  it.each([
    ["Глагол to be (Present Simple)", "vocab-to-be"],
    ["At the airport", "vocab-airport"],
    ["My flight is delayed", "vocab-airport"],
    ["Check-in desk", "vocab-airport"],
    ["Boarding time", "vocab-airport"],
    ["Аэропорт", "vocab-airport"],
    ["Рейс", "vocab-airport"],
    ["Регистрация на рейс", "vocab-airport"],
    ["Hotel room", "vocab-hotel"],
    ["Reception", "vocab-hotel"],
    ["Extra towel", "vocab-hotel"],
    ["Отель", "vocab-hotel"],
    ["Номер в отеле", "vocab-hotel"],
    ["Полотенце", "vocab-hotel"],
    ["Checkout", "vocab-hotel"],
    ["Cafe", "vocab-cafe"],
    ["Café", "vocab-cafe"],
    ["Restaurant", "vocab-cafe"],
    ["Menu", "vocab-cafe"],
    ["Order", "vocab-cafe"],
    ["Bill", "vocab-cafe"],
    ["Кафе", "vocab-cafe"],
    ["Ресторан", "vocab-cafe"],
    ["Меню", "vocab-cafe"],
    ["Еда", "vocab-cafe"],
  ])("%s → %s", (topic, id) => {
    const words = findVocabularyReference(topic);
    expect(words).not.toBeNull();
    expect(words).toHaveLength(10);
    expect(words?.[0]?.word).toBe(VOCAB_FIRST_BY_SHEET[id]);
    // Последнее слово листа — маркер, что вернулся нужный набор.
    expect(words?.at(-1)?.word).toBe(VOCAB_LAST_BY_SHEET[id]);
  });

  it("первое совпадение выигрывает: airport раньше hotel", () => {
    expect(findVocabularyReference("airport hotel")?.[0]?.word).toBe("check-in");
  });

  it.each(["Can / Can't", "Present Perfect", "Directions"])("%s — листа нет", (topic) => {
    expect(findVocabularyReference(topic)).toBeNull();
  });
});

describe("данные листов проходят программные гейты", () => {
  it.each(GRAMMAR_TOPICS)("%s: sanitizeGrammarLesson без замечаний", (topic) => {
    const sheet = findGrammarReference(topic);
    expect(sheet).not.toBeNull();
    const check = sanitizeGrammarLesson(sheet!);
    expect(check.ok).toBe(true);
    expect(check.removed).toEqual([]);
  });

  it.each(VOCAB_TOPICS)("%s: sanitizeVocabulary, ровно 10 слов", (topic) => {
    const words = findVocabularyReference(topic);
    expect(words).not.toBeNull();
    expect(words).toHaveLength(10);
    const check = sanitizeVocabulary(words!);
    expect(check.ok).toBe(true);
    expect(check.removed).toEqual([]);
    expect(check.words).toHaveLength(10);
  });

  it.each(VOCAB_TOPICS)("%s: переводы без baseline-ошибок", (topic) => {
    const words = findVocabularyReference(topic) ?? [];
    for (const { translation } of words) {
      expect(translation).not.toMatch(/политический запрос/i);
      expect(translation).not.toMatch(/chicken.*говядин/i);
      expect(translation).not.toMatch(/clean.*очистить/i);
    }
  });
});

describe("adaptReferenceLesson: reference под фокус юнита", () => {
  it("не повторяет один и тот же полный to be во всех юнитах", () => {
    const sheet = findGrammarReference("Глагол to be (Present Simple)");
    expect(sheet).not.toBeNull();
    if (!sheet) return;

    const forms = adaptReferenceLesson(sheet, "Разбираем основные формы и структуру");
    const questions = adaptReferenceLesson(sheet, "Тренируем вопросы и отрицания");
    const mistakes = adaptReferenceLesson(sheet, "Разбираем типичные ошибки");
    const usage = adaptReferenceLesson(sheet, "Учимся выбирать в ситуациях");

    expect(forms.title).toContain("формы");
    expect(questions.title).toContain("вопросы");
    expect(mistakes.title).toContain("ошибки");
    expect(usage.title).toContain("когда использовать");

    expect(questions.rules.some((rule) => /вопрос|отриц/iu.test(rule.label))).toBe(true);
    expect(questions.rules.length).toBeGreaterThanOrEqual(3);
    expect(sanitizeGrammarLesson(questions).ok).toBe(true);
    expect(sheet.title).not.toBe(questions.title);
  });
});
