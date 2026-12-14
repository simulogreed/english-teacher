import { describe, it, expect } from "vitest";
import {
  hasScoreableSections,
  scoreReadingListening,
  sectionToeflScore,
} from "@/components/exam/scoring";
import type { TOEFLListeningBlock, TOEFLPassage, TOEFLReadingTest } from "@/types/toefl";

function basicQuestion(correctIndex: number) {
  return {
    type: "basic" as const,
    questionNumber: 1,
    question: "What is the main idea?",
    options: ["Option A", "Option B", "Option C", "Option D"],
    correctIndex,
  };
}

function makePassage(questions: TOEFLPassage["questions"]): TOEFLPassage {
  return {
    id: 1,
    title: "Urban Transport",
    paragraphs: ["Paragraph one.", "Paragraph two.", "Paragraph three."],
    vocabularyWord: "commute",
    vocabularyContext: "People commute by bus.",
    insertSentence: "This trend accelerated after 1990.",
    questions,
  };
}

function makeTest(passages: TOEFLPassage[]): TOEFLReadingTest {
  return { passages };
}

const MIXED_QUESTIONS: TOEFLPassage["questions"] = [
  basicQuestion(0),
  {
    type: "insert",
    questionNumber: 9,
    sentenceToInsert: "This trend accelerated after 1990.",
    options: [
      { position: "A" as const, description: "after first sentence" },
      { position: "B" as const, description: "paragraph two start" },
      { position: "C" as const, description: "paragraph three start" },
      { position: "D" as const, description: "passage end" },
    ],
    correctPosition: "B",
  },
  {
    type: "proseSummary",
    questionNumber: 10,
    introSentence: "The passage discusses…",
    options: [
      { id: "A", text: "first idea" },
      { id: "B", text: "second idea" },
      { id: "C", text: "third idea" },
      { id: "D", text: "distractor one" },
      { id: "E", text: "distractor two" },
      { id: "F", text: "distractor three" },
    ],
    correctAnswers: ["A", "B", "C"],
  },
];

const LISTENING_BLOCK: TOEFLListeningBlock = {
  block_id: "b1",
  block_type: "lecture",
  level: "B1",
  topic: "topic",
  subject_area: "science",
  audio: {
    title: "Lecture",
    duration_sec: 300,
    speakers: [{ id: "s1", name: "Professor", voice_hint: "male" }],
    transcript: [{ speaker_id: "s1", text: "Hello.", timestamp_s: 0 }],
  },
  questions: [
    {
      question_id: "q1",
      question_type: "detail",
      stem: "What is the lecture about?",
      replay_snippet: null,
      options: [
        { id: "A", text: "option a" },
        { id: "B", text: "option b" },
        { id: "C", text: "option c" },
        { id: "D", text: "option d" },
      ],
      correct_ids: ["A"],
      select_count: 1,
      table: null,
      explanation: "",
    },
    {
      question_id: "q2",
      question_type: "multi_select",
      stem: "Choose two.",
      replay_snippet: null,
      options: [
        { id: "A", text: "option a" },
        { id: "B", text: "option b" },
        { id: "C", text: "option c" },
        { id: "D", text: "option d" },
      ],
      correct_ids: ["A", "B"],
      select_count: 2,
      table: null,
      explanation: "",
    },
    {
      question_id: "q3",
      question_type: "table_match",
      stem: "Match the rows.",
      replay_snippet: null,
      options: [
        { id: "A", text: "option a" },
        { id: "B", text: "option b" },
        { id: "C", text: "option c" },
        { id: "D", text: "option d" },
      ],
      correct_ids: ["A"],
      select_count: 1,
      table: {
        columns: ["X", "Y"],
        rows: [
          { statement: "first", correct_col: "X" },
          { statement: "second", correct_col: "Y" },
        ],
      },
      explanation: "",
    },
  ],
};

describe("scoreReadingListening", () => {
  it("counts the selected Reading answers into a non-zero readingCorrect", () => {
    const test = makeTest([makePassage([basicQuestion(0)]), makePassage([basicQuestion(2)])]);

    // Ключи — по фактической длине пассажей: первый пассаж занимает
    // вопросы 0..0, второй начинается с 1. Раньше ключ был pIdx * 10,
    // и при пассаже из одного вопроса ответы пассажей пересекались.
    const scores = scoreReadingListening(test, { 0: "A", 1: "C" }, [], {});

    expect(scores.reading).toEqual({ correct: 2, total: 2 });
  });

  it("не смешивает ответы пассажей разной длины (регресс: ключ pIdx * 10)", () => {
    // Пассажи разной длины: 1 и 3 вопроса. Со старой схемой (pIdx * 10)
    // второй пассаж начинался бы с ключа 10, а здесь — с ключа 1.
    const test = makeTest([
      makePassage([basicQuestion(0)]),
      makePassage([basicQuestion(0), basicQuestion(1), basicQuestion(2)]),
    ]);

    // Ключи: пассаж 1 — вопрос 0 (верный A), пассаж 2 — вопросы 1, 2, 3
    // (верные A, B, C). Схема pIdx * 10 дала бы пассажу 2 ключи 10..12,
    // и ответы не нашли бы своих вопросов.
    const scores = scoreReadingListening(test, { 0: "A", 1: "A", 2: "B", 3: "C" }, [], {});

    expect(scores.reading).toEqual({ correct: 4, total: 4 });
  });

  it("treats a wrong or missing Reading answer as incorrect", () => {
    const test = makeTest([makePassage([basicQuestion(0)])]);

    const scores = scoreReadingListening(test, { 0: "D" }, [], {});

    expect(scores.reading).toEqual({ correct: 0, total: 1 });
  });

  it("uses the real generated question count as readingTotal, not a hardcoded 20", () => {
    const partialTest = makeTest([makePassage(MIXED_QUESTIONS)]);

    const scores = scoreReadingListening(partialTest, {}, [], {});

    // Один пассаж = 10 (здесь 3 вопроса), даже если формат теста — два пассажа.
    expect(scores.reading.total).toBe(3);
    expect(scores.reading.total).not.toBe(20);
  });

  it("scores insert and proseSummary questions with partial credit", () => {
    const test = makeTest([makePassage(MIXED_QUESTIONS)]);

    const scores = scoreReadingListening(test, { 0: "A", 1: "B", 2: ["A", "C", "F"] }, [], {});

    // basic верный (+1), insert верный (+1), summary: A и C верные, F — нет (+2).
    expect(scores.reading).toEqual({ correct: 4, total: 3 });
  });

  it("scores single-choice, multi-select and table Listening answers", () => {
    const answers = { 0: { 0: "A", 1: ["A", "C"], 2: { 0: "X", 1: "Z" } } };

    const scores = scoreReadingListening(null, {}, [LISTENING_BLOCK], answers);

    // single +1, multi-select только A (+1), table первая строка (+1).
    expect(scores.listening).toEqual({ correct: 3, total: 3 });
  });

  it("counts every generated Listening question as unanswered when answers are missing", () => {
    const scores = scoreReadingListening(null, {}, [LISTENING_BLOCK, LISTENING_BLOCK], {});

    expect(scores.listening).toEqual({ correct: 0, total: 6 });
  });
});

describe("sectionToeflScore", () => {
  it("returns 0 instead of NaN when the section total is zero", () => {
    expect(sectionToeflScore({ correct: 0, total: 0 }, 30)).toBe(0);
    expect(Number.isNaN(sectionToeflScore({ correct: 0, total: 0 }, 30))).toBe(false);
  });

  it("never divides even by an inconsistent zero total", () => {
    expect(sectionToeflScore({ correct: 5, total: 0 }, 30)).toBe(0);
  });

  it("scales a healthy section to the requested maximum", () => {
    expect(sectionToeflScore({ correct: 15, total: 20 }, 30)).toBe(23);
    expect(sectionToeflScore({ correct: 20, total: 20 }, 30)).toBe(30);
  });

  it("keeps the combined score finite when one section is empty", () => {
    const scores = scoreReadingListening(
      makeTest([makePassage([basicQuestion(0)])]),
      { 0: "A" },
      [],
      {},
    );

    const overall = sectionToeflScore(scores.reading, 30) + sectionToeflScore(scores.listening, 30);

    expect(Number.isFinite(overall)).toBe(true);
    expect(overall).toBe(30);
  });
});

describe("hasScoreableSections", () => {
  it("is true only when both sections have generated questions", () => {
    const test = makeTest([makePassage([basicQuestion(0)])]);

    expect(
      hasScoreableSections(scoreReadingListening(test, { 0: "A" }, [LISTENING_BLOCK], {})),
    ).toBe(true);
    expect(hasScoreableSections(scoreReadingListening(test, { 0: "A" }, [], {}))).toBe(false);
    expect(hasScoreableSections(scoreReadingListening(null, {}, [LISTENING_BLOCK], {}))).toBe(
      false,
    );
    expect(hasScoreableSections(scoreReadingListening(null, {}, [], {}))).toBe(false);
  });
});
