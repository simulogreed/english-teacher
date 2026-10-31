import { describe, expect, it } from "vitest";
import { MIN_VALID_QUIZ_QUESTIONS, sanitizeQuizQuestions } from "@/lib/quizValidation";
import type { QuizQuestion } from "@/types/quiz";

const question = (overrides: Partial<QuizQuestion> = {}): QuizQuestion => ({
  question: "She ___ to school every day.",
  options: ["goes", "go", "going", "gone"],
  correctIndex: 0,
  explanation: "С he/she/it в Present Simple глагол получает -s: she goes.",
  ...overrides,
});

const validQuiz = (): QuizQuestion[] =>
  Array.from({ length: 10 }, (_, index) =>
    question({ question: `Item ${index + 1}: She ___ to school every day.` }),
  );

describe("sanitizeQuizQuestions (AC-F5-1)", () => {
  it("отбрасывает вопрос с дублирующимися вариантами (после пунктуации и регистра)", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({ options: ["goes", "Goes!", "go", "gone"] }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toMatch(/дубль варианта/);
  });

  it("отбрасывает вопрос, где не ровно 4 варианта, и пустые варианты", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({ options: ["goes", "go", "going"] }),
      question({ question: "Another one.", options: ["goes", "   ", "going", "gone"] }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected.map((item) => item.reason)).toEqual(["не 4 варианта", "пустой вариант"]);
  });

  it("отбрасывает дробный, отрицательный и выходящий за диапазон correctIndex", () => {
    const { questions } = sanitizeQuizQuestions([
      question({ correctIndex: 1.5 }),
      question({ question: "Second.", correctIndex: -1 }),
      question({ question: "Third.", correctIndex: 4 }),
    ]);

    expect(questions).toHaveLength(0);
  });

  it("отбрасывает нормализованный дубль вопроса", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question(),
      question({ question: "she ___ to school every day?" }),
    ]);

    expect(questions).toHaveLength(1);
    expect(rejected[0].reason).toBe("дубль вопроса");
  });

  it("отбрасывает варианты all/none of the above и «все вышеперечисленное»", () => {
    const { questions } = sanitizeQuizQuestions([
      question({ options: ["goes", "go", "going", "None of the above."] }),
      question({ question: "Second.", options: ["goes", "go", "All of the above", "gone"] }),
      question({
        question: "Third.",
        options: ["goes", "go", "going", "Все вышеперечисленное"],
      }),
    ]);

    expect(questions).toHaveLength(0);
  });

  it("отбрасывает противоречивые short answers в объяснении и вопросе", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({ explanation: "Правильно: Yes, she doesn't." }),
      question({ question: "No, she does — верно?", explanation: "Короткий ответ выше." }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected.every((item) => item.reason === "противоречивый короткий ответ")).toBe(true);
  });

  it("принимает согласованные short answers", () => {
    const { questions } = sanitizeQuizQuestions([
      question({ explanation: "Короткий ответ: Yes, she does. Полный: she goes to school." }),
      question({
        question: "Second: she ___ to school every day.",
        explanation: "Короткий ответ: No, she doesn't. Полный: she does not go.",
      }),
    ]);

    expect(questions).toHaveLength(2);
  });

  it("принимает валидный квиз целиком", () => {
    const quiz = validQuiz();
    const { questions, rejected } = sanitizeQuizQuestions(quiz);

    expect(rejected).toEqual([]);
    expect(questions).toHaveLength(10);
    expect(questions).toEqual(quiz);
    expect(questions.length).toBeGreaterThanOrEqual(MIN_VALID_QUIZ_QUESTIONS);
  });

  it("сохраняет 8 валидных вопросов из 10", () => {
    const quiz = validQuiz();
    quiz[3] = question({ question: "Bad one.", options: ["goes", "goes", "going", "gone"] });
    quiz[7] = question({ question: "Bad two.", explanation: "Да." });

    const { questions, rejected } = sanitizeQuizQuestions(quiz);

    expect(questions).toHaveLength(8);
    expect(rejected).toHaveLength(2);
    expect(questions.length).toBeGreaterThanOrEqual(MIN_VALID_QUIZ_QUESTIONS);
  });

  it("отбрасывает объяснение короче 10 символов или повторяющее вопрос", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({ explanation: "Так надо." }),
      question({ explanation: "She ___ to school every day." }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected.map((item) => item.reason)).toEqual([
      "слишком короткое объяснение",
      "объяснение повторяет вопрос",
    ]);
  });
});

describe("sanitizeQuizQuestions: контракт принятых вопросов (AC-F5-2)", () => {
  it("у каждого принятого вопроса 4 варианта, один correctIndex и объяснение", () => {
    const quiz = validQuiz();
    quiz[0] = question({ explanation: "No, she does." });

    const { questions } = sanitizeQuizQuestions(quiz);

    expect(questions).toHaveLength(9);
    for (const item of questions) {
      expect(item.options).toHaveLength(4);
      expect(Number.isInteger(item.correctIndex)).toBe(true);
      expect(item.correctIndex).toBeGreaterThanOrEqual(0);
      expect(item.correctIndex).toBeLessThanOrEqual(3);
      expect(item.explanation.trim().length).toBeGreaterThanOrEqual(10);
      expect(item.explanation).not.toBe(item.question);
    }
  });
});
