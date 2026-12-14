// Регрессы экзамена CEFR: баги, найденные при прогоне реального приложения.
//
// Каждый тест — на конкретный симптом, который видел ученик (или который
// ломал подсчёт баллов).

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { scoreReadingListening } from "@/components/exam/scoring";
import { passageOffsets, stripOptionLetter } from "@/components/exam/answerKeys";
import { formatClock } from "@/components/exam/TOEFLTestScreen";
import { normalizeSpeakingScore } from "@/components/exam/SpeakingSectionScreen";
import { normalizeWritingScore } from "@/components/exam/WritingSectionScreen";
import { pickTopic, LECTURE_TOPICS } from "@/agents/choreographer/prompts/toefl-listening";
import type { TOEFLPassage, TOEFLReadingTest } from "@/types/toefl";
import type { SpeakingScore, WritingScore } from "@/types/toefl";

function basicQuestion(correctIndex: number) {
  return {
    type: "basic" as const,
    questionNumber: 1,
    question: "Question?",
    options: ["Option A", "Option B", "Option C", "Option D"],
    correctIndex,
  };
}

function makePassage(questions: TOEFLPassage["questions"]): TOEFLPassage {
  return {
    id: 1,
    title: "Passage",
    paragraphs: ["p1", "p2", "p3"],
    vocabularyWord: "word",
    vocabularyContext: "ctx",
    insertSentence: "sent",
    questions,
  };
}

describe("ключи ответов Reading", () => {
  it("смещения считаются по фактической длине пассажей", () => {
    const offsets = passageOffsets([
      { questions: [1, 2, 3] },
      { questions: [1, 2] },
      { questions: [1] },
    ]);
    expect(offsets).toEqual([0, 3, 5]);
  });

  it("ответы пассажей не пересекаются при разной длине (регресс pIdx * 10)", () => {
    const test: TOEFLReadingTest = {
      passages: [
        makePassage([basicQuestion(0)]),
        makePassage([basicQuestion(0), basicQuestion(1), basicQuestion(2)]),
      ],
    };

    // Ключи: пассаж 1 → 0, пассаж 2 → 1,2,3.
    const scores = scoreReadingListening(test, { 0: "A", 1: "A", 2: "B", 3: "C" }, [], {});
    expect(scores.reading).toEqual({ correct: 4, total: 4 });
  });

  it("ответ на второй пассаж не засчитывается за первый (регресс)", () => {
    const test: TOEFLReadingTest = {
      passages: [makePassage([basicQuestion(0)]), makePassage([basicQuestion(0)])],
    };

    // Ключ 1 — это первый вопрос ВТОРОГО пассажа; ответ "B" неверен.
    const scores = scoreReadingListening(test, { 0: "A", 1: "B" }, [], {});
    expect(scores.reading).toEqual({ correct: 1, total: 2 });
  });
});

describe("шкала оценок Speaking/Writing", () => {
  it("toefl_equivalent из рубрики 1-4 пересчитывается в 0-30 (регресс)", () => {
    const raw = {
      scores: { delivery: 4, language_use: 4, topic_dev: 4 },
      total: 12,
      toefl_equivalent: 4,
      feedback: { strengths: [], improvements: [], model_sentence: "" },
      coverage: { point_1: true, point_2: true, point_3: true },
    } as unknown as SpeakingScore;

    const normalized = normalizeSpeakingScore(raw);
    // Рубрика 4/4 → ~25 из 30, а не 4.
    expect(normalized.toefl_equivalent).toBeGreaterThan(20);
    expect(normalized.toefl_equivalent).toBeLessThanOrEqual(30);
  });

  it("корректный toefl_equivalent 0-30 не искажается", () => {
    const raw = {
      scores: { delivery: 3, language_use: 3, topic_dev: 3 },
      total: 9,
      toefl_equivalent: 18,
      feedback: { strengths: [], improvements: [], model_sentence: "" },
      coverage: { point_1: true, point_2: true, point_3: true },
    } as unknown as SpeakingScore;

    expect(normalizeSpeakingScore(raw).toefl_equivalent).toBe(18);
  });

  it("toefl_score из рубрики 1-5 пересчитывается в 0-30 (регресс)", () => {
    const raw = {
      task_type: "integrated",
      scores: { content_accuracy: 5, content_completeness: 5, language_use: 5, organization: 5 },
      total_raw: 20,
      toefl_score: 5,
      word_count: 200,
      key_points_covered: {},
      feedback: {
        strengths: [],
        improvements: [],
        rewritten_sentence: "",
        vocabulary_suggestions: [],
      },
    } as unknown as WritingScore;

    const normalized = normalizeWritingScore(raw, "integrated");
    expect(normalized.toefl_score).toBeGreaterThan(20);
    expect(normalized.toefl_score).toBeLessThanOrEqual(30);
  });

  it("выход за 0-30 обрезается", () => {
    const raw = {
      task_type: "academic_discussion",
      scores: { position_clarity: 3, argument_quality: 3, engagement: 3, language_use: 3 },
      total_raw: 12,
      toefl_score: 99,
      word_count: 120,
      key_points_covered: {},
      feedback: {
        strengths: [],
        improvements: [],
        rewritten_sentence: "",
        vocabulary_suggestions: [],
      },
    } as unknown as WritingScore;

    expect(normalizeWritingScore(raw, "academic_discussion").toefl_score).toBe(30);
  });
});

describe("текст варианта ответа", () => {
  it("убирает повторную букву, добавленную моделью (регресс: «AA. Текст»)", () => {
    expect(stripOptionLetter("A. Climate change reduces yields")).toBe(
      "Climate change reduces yields",
    );
    expect(stripOptionLetter("B) Photosynthesis")).toBe("Photosynthesis");
    expect(stripOptionLetter("C: The Arctic warms")).toBe("The Arctic warms");
    expect(stripOptionLetter("D")).toBe("D");
    expect(stripOptionLetter("Climate change reduces yields")).toBe(
      "Climate change reduces yields",
    );
  });
});

describe("таймер экзамена", () => {
  it("форматирует mm:ss и не уходит в минус", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(59)).toBe("0:59");
    expect(formatClock(60)).toBe("1:00");
    expect(formatClock(125)).toBe("2:05");
    expect(formatClock(-10)).toBe("0:00");
  });
});

describe("подбор темы для Listening", () => {
  it("не пропускает темы и не повторяет использованные (регресс)", () => {
    const pool = ["a", "b", "c"];
    const first = pickTopic(pool, []);
    const second = pickTopic(pool, [first]);
    const third = pickTopic(pool, [first, second]);

    expect(second).not.toBe(first);
    expect(third).not.toBe(first);
    expect(third).not.toBe(second);
    // Порядок pool сохраняется — темы не перепрыгивают.
    expect([first, second, third]).toEqual(["a", "b", "c"]);
  });

  it("чужая тема из другого пула не сдвигает выбор (регресс)", () => {
    const topic = pickTopic(LECTURE_TOPICS, ["a topic from conversation pool"]);
    expect(LECTURE_TOPICS).toContain(topic);
    expect(LECTURE_TOPICS[0]).toBe(topic);
  });
});
