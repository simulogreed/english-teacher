import { describe, it, expect } from "vitest";
import {
  alignTranslationResults,
  sanitizeReading,
  sanitizeTranslationPack,
  sanitizeWritingFeedback,
  type ReadingTextData,
  type WritingFeedbackData,
} from "@/lib/practiceQuality";

/**
 * Гейт практик (F9): `wordsUsed` пересчитывается по тексту, число результатов
 * перевода выравнивается по числу предложений, выдуманные ошибки письма и
 * штраф за них отбрасываются. Тесты проверяют контракт AC-F9-2, а не
 * внутренние хелперы.
 */

const LESSON_WORDS = [
  { word: "usually", translation: "обычно" },
  { word: "to work", translation: "работать" },
];

const READING_TEXT =
  "Anna usually works at home. She starts at nine and finishes late, so she walks in the park after dinner.";

function reading(overrides: Partial<ReadingTextData> = {}): ReadingTextData {
  return {
    title: "Anna's day",
    text: READING_TEXT,
    translation: "Анна обычно работает дома и гуляет вечером.",
    wordsUsed: ["usually", "to work"],
    ...overrides,
  };
}

function feedback(overrides: Partial<WritingFeedbackData> = {}): WritingFeedbackData {
  return {
    score: 80,
    verdict: "Хороший текст.",
    errors: [],
    praised: "Ты верно используешь Present Simple.",
    usedWords: ["usually"],
    ...overrides,
  };
}

describe("sanitizeReading: wordsUsed ⊆ текста", () => {
  it("выбрасывает слова, которых нет в тексте, и оставляет реальное словоформой", () => {
    const result = sanitizeReading(
      reading({ wordsUsed: ["usually", "to work", "travel", "airport"] }),
      [...LESSON_WORDS, { word: "travel", translation: "путешествовать" }],
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // «to work» → works (словоформа), «travel» в тексте нет.
    expect(result.data.wordsUsed).toEqual(["usually", "to work"]);
  });

  it("дубли слов урока схлопываются", () => {
    const result = sanitizeReading(reading(), [LESSON_WORDS[0], LESSON_WORDS[0], LESSON_WORDS[1]]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.wordsUsed).toEqual(["usually", "to work"]);
  });

  it("меньше двух слов урока в тексте → ok:false", () => {
    const result = sanitizeReading(reading(), [
      { word: "travel", translation: "путешествовать" },
      { word: "airport", translation: "аэропорт" },
    ]);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(/слов урока/);
  });

  it("слишком короткий текст или пересказ без кириллицы → ok:false", () => {
    expect(sanitizeReading(reading({ text: "Anna works here." }), LESSON_WORDS).ok).toBe(false);
    expect(sanitizeReading(reading({ translation: "Anna works at home." }), LESSON_WORDS).ok).toBe(
      false,
    );
  });

  it("валидный текст без изменений", () => {
    const result = sanitizeReading(reading(), LESSON_WORDS);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.wordsUsed).toEqual(["usually", "to work"]);
    expect(result.data.text).toBe(READING_TEXT);
  });

  it("без словаря урока список модели всё равно сверяется с текстом", () => {
    const result = sanitizeReading(reading({ wordsUsed: ["usually", "airport"] }), []);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.wordsUsed).toEqual(["usually"]);
  });
});

describe("sanitizeTranslationPack", () => {
  const sentence = (n: number) => ({ ru: `Предложение ${n}.`, en: `Sentence ${n}.` });

  it("принимает 4 и 5 однозначных предложений", () => {
    expect(sanitizeTranslationPack({ sentences: [1, 2, 3, 4].map(sentence) }).ok).toBe(true);
    expect(sanitizeTranslationPack({ sentences: [1, 2, 3, 4, 5].map(sentence) }).ok).toBe(true);
  });

  it("3 предложения или дубль на русском → ok:false", () => {
    expect(sanitizeTranslationPack({ sentences: [1, 2, 3].map(sentence) }).ok).toBe(false);
    expect(
      sanitizeTranslationPack({
        sentences: [sentence(1), sentence(2), sentence(3), sentence(1)],
      }).ok,
    ).toBe(false);
  });

  it("предложение без латиницы в эталоне → ok:false", () => {
    const result = sanitizeTranslationPack({
      sentences: [sentence(1), sentence(2), sentence(3), { ru: "Ещё раз.", en: "" }],
    });

    expect(result.ok).toBe(false);
  });
});

describe("alignTranslationResults: ровно по числу предложений", () => {
  const result = (n: number) => ({ isCorrect: n % 2 === 0, corrected: `S${n}`, comment: `c${n}` });

  it("лишние результаты отброшены", () => {
    expect(alignTranslationResults([result(1), result(2), result(3)], 2)).toEqual([
      result(1),
      result(2),
    ]);
  });

  it("недостающие заменены на null", () => {
    expect(alignTranslationResults([result(1)], 3)).toEqual([result(1), null, null]);
  });

  it("ровное число результатов не меняется", () => {
    expect(alignTranslationResults([result(1), result(2)], 2)).toEqual([result(1), result(2)]);
  });
});

describe("sanitizeWritingFeedback", () => {
  const studentText = "I usually work at home and I drink tea.";

  it("выдуманная ошибка выброшена, реальная оставлена", () => {
    const result = sanitizeWritingFeedback(
      feedback({
        errors: [
          { wrong: "I drink tea", correct: "I drinks tea", explanation: "нет" },
          { wrong: "He go", correct: "He goes", explanation: "нет такого места" },
        ],
      }),
      studentText,
      LESSON_WORDS,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.errors.map((e) => e.wrong)).toEqual(["I drink tea"]);
  });

  it("wrong === correct и пустой список не ломают ответ", () => {
    const result = sanitizeWritingFeedback(
      feedback({ errors: [{ wrong: "usually", correct: "Usually", explanation: "регистр" }] }),
      studentText,
      LESSON_WORDS,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.errors).toEqual([]);
  });

  it("score приводится к целому в диапазоне 0..100", () => {
    const high = sanitizeWritingFeedback(feedback({ score: 150 }), studentText, LESSON_WORDS);
    const low = sanitizeWritingFeedback(
      feedback({
        score: -4.6,
        errors: [{ wrong: "I drink tea", correct: "I drink coffee", explanation: "смысл" }],
      }),
      studentText,
      LESSON_WORDS,
    );

    expect(high.ok && high.data.score).toBe(100);
    expect(low.ok && low.data.score).toBe(0);
  });

  it("usedWords — пересечение со словами урока в тексте", () => {
    const result = sanitizeWritingFeedback(
      feedback({ usedWords: ["usually", "to work", "travel"] }),
      studentText,
      [...LESSON_WORDS, { word: "travel", translation: "путешествовать" }],
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.usedWords).toEqual(["usually", "to work"]);
  });

  it("нет ошибок при низком score → 60 и причина для лога", () => {
    const result = sanitizeWritingFeedback(feedback({ score: 30 }), studentText, LESSON_WORDS);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.score).toBe(60);
    expect(result.reason).toMatch(/выдуман|поднята/i);
  });

  it("пустая похвала или вердикт → ok:false", () => {
    expect(sanitizeWritingFeedback(feedback({ praised: " " }), studentText, LESSON_WORDS).ok).toBe(
      false,
    );
    expect(sanitizeWritingFeedback(feedback({ verdict: "" }), studentText, LESSON_WORDS).ok).toBe(
      false,
    );
  });
});
