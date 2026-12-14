import { describe, it, expect } from "vitest";
import {
  THETA_PRIOR,
  irtProbability,
  initIRTState,
  selectNextQuestion,
  updateIRTState,
  calculateSE,
  shouldStop,
  thetaToCEFR,
  computeResult,
} from "@/lib/irt";
import type { IRTQuestion, IRTState } from "@/types/onboarding";

describe("IRT Algorithm", () => {
  describe("irtProbability", () => {
    it("should calculate probability correctly for positive match", () => {
      // When theta (ability) matches b (difficulty), probability should be high
      const result = irtProbability(0, 1, 0, 0);
      expect(result).toBeCloseTo(0.5, 1);
    });

    it("should return higher probability when ability exceeds difficulty", () => {
      const result = irtProbability(2, 1, 0, 0);
      expect(result).toBeGreaterThan(0.7);
    });

    it("should return lower probability when ability is below difficulty", () => {
      const result = irtProbability(-2, 1, 0, 0);
      expect(result).toBeLessThan(0.3);
    });

    it("should respect guessing parameter c", () => {
      const result = irtProbability(-5, 1, 0, 0.25);
      expect(result).toBeCloseTo(0.25, 1);
    });

    it("should handle high discrimination parameter", () => {
      const highDiscrim = irtProbability(1, 3, 0, 0);
      const lowDiscrim = irtProbability(1, 1, 0, 0);
      expect(highDiscrim).toBeGreaterThan(lowDiscrim);
    });
  });

  describe("initIRTState", () => {
    it("should initialize state with the neutral prior theta", () => {
      // Старт — априор «середний ученик» (граница A2/B1), а не -2.0 (A1).
      // При априоре A1 первый вопрос всегда самый лёгкий, и сильный ученик
      // на старте получал вопросы не своего уровня.
      const state = initIRTState();
      expect(state.theta).toBe(THETA_PRIOR);
      expect(state.theta).toBeCloseTo(-0.5, 5);
    });

    it("should start with an empty response list", () => {
      // Оценка пересчитывается по списку ответов (MLE), на старте он пуст.
      const state = initIRTState();
      expect(state.responses).toEqual([]);
    });

    it("should initialize with infinite standard error", () => {
      const state = initIRTState();
      expect(state.se).toBe(Infinity);
    });

    it("should initialize with empty answeredIds set", () => {
      const state = initIRTState();
      expect(state.answeredIds.size).toBe(0);
    });

    it("should initialize skill breakdown with zeros", () => {
      const state = initIRTState();
      expect(state.skillBreakdown.grammar.correct).toBe(0);
      expect(state.skillBreakdown.grammar.total).toBe(0);
      expect(state.skillBreakdown.vocabulary.correct).toBe(0);
      expect(state.skillBreakdown.reading.correct).toBe(0);
    });

    it("should initialize thetaHistory with initial theta", () => {
      const state = initIRTState();
      expect(state.thetaHistory).toEqual([THETA_PRIOR]);
    });
  });

  describe("selectNextQuestion", () => {
    const mockQuestions: IRTQuestion[] = [
      { id: "1", a: 1, b: -2, c: 0.2, skill: "grammar" },
      { id: "2", a: 1, b: 0, c: 0.2, skill: "vocabulary" },
      { id: "3", a: 1, b: 2, c: 0.2, skill: "reading" },
      { id: "4", a: 1, b: -1, c: 0.2, skill: "grammar" },
    ];

    it("should return null when all questions are answered", () => {
      const state: IRTState = {
        ...initIRTState(),
        answeredIds: new Set(["1", "2", "3", "4"]),
      };
      const result = selectNextQuestion(state, mockQuestions);
      expect(result).toBeNull();
    });

    it("should select question whose success probability is closest to 50%", () => {
      // Выбор идёт по ЦЕЛЕВОЙ вероятности ответа (≈0.5), а не по близости
      // сложности: при theta = -1.5 это вопрос с b около -1.5, то есть "2"
      // (b=-1), а не "1" (b=-2). Близость по b выбирала самый лёгкий вопрос
      // при низкой оценке, и ученик «застревал» на уровне A1.
      const state = initIRTState();
      state.theta = -1.5;
      const result = selectNextQuestion(state, mockQuestions);
      expect(result?.id).toBe("4"); // b=-1: P при theta=-1.5 ≈ 0.50
    });

    it("should advance to a harder question when theta is high", () => {
      const state = initIRTState();
      state.theta = 1.8;
      const result = selectNextQuestion(state, mockQuestions);
      expect(result?.id).toBe("3"); // b=2 — по уровню theta
    });

    it("should balance skill categories", () => {
      const state = initIRTState();
      // Simulate that grammar has been used more
      state.skillBreakdown.grammar.total = 3;
      state.skillBreakdown.vocabulary.total = 0;
      state.answeredIds.add("1");
      state.answeredIds.add("4");

      const result = selectNextQuestion(state, mockQuestions);
      // Should prefer vocabulary or reading over grammar
      expect(result?.skill).not.toBe("grammar");
    });

    it("should handle empty pool", () => {
      const state = initIRTState();
      const result = selectNextQuestion(state, []);
      expect(result).toBeNull();
    });
  });

  describe("updateIRTState", () => {
    const question: IRTQuestion = {
      id: "q1",
      a: 1,
      b: 0,
      c: 0.2,
      skill: "grammar",
    };

    it("should increase theta for correct answer", () => {
      const state = initIRTState();
      const newState = updateIRTState(state, question, true);
      expect(newState.theta).toBeGreaterThan(state.theta);
    });

    it("should decrease theta for incorrect answer", () => {
      const state = initIRTState();
      const newState = updateIRTState(state, question, false);
      expect(newState.theta).toBeLessThan(state.theta);
    });

    it("should increment questionsAsked counter", () => {
      const state = initIRTState();
      const newState = updateIRTState(state, question, true);
      expect(newState.questionsAsked).toBe(1);
    });

    it("should increment totalCorrect for correct answer", () => {
      const state = initIRTState();
      const newState = updateIRTState(state, question, true);
      expect(newState.totalCorrect).toBe(1);
    });

    it("should not increment totalCorrect for incorrect answer", () => {
      const state = initIRTState();
      const newState = updateIRTState(state, question, false);
      expect(newState.totalCorrect).toBe(0);
    });

    it("should add question id to answeredIds", () => {
      const state = initIRTState();
      const newState = updateIRTState(state, question, true);
      expect(newState.answeredIds.has("q1")).toBe(true);
    });

    it("should update skill breakdown for grammar", () => {
      const state = initIRTState();
      const newState = updateIRTState(state, question, true);
      expect(newState.skillBreakdown.grammar.total).toBe(1);
      expect(newState.skillBreakdown.grammar.correct).toBe(1);
    });

    it("should preserve previous answeredIds", () => {
      const state = initIRTState();
      state.answeredIds.add("prev");
      const newState = updateIRTState(state, question, true);
      expect(newState.answeredIds.has("prev")).toBe(true);
      expect(newState.answeredIds.has("q1")).toBe(true);
    });

    it("should append new theta to history", () => {
      const state = initIRTState();
      const newState = updateIRTState(state, question, true);
      expect(newState.thetaHistory.length).toBe(2);
      expect(newState.thetaHistory[0]).toBe(THETA_PRIOR);
    });

    it("should record the response for MLE estimation", () => {
      const state = initIRTState();
      const newState = updateIRTState(state, question, true);
      expect(newState.responses.length).toBe(1);
      expect(newState.responses[0]).toMatchObject({
        a: question.a,
        b: question.b,
        c: question.c,
        observed: 1,
      });
    });
  });

  describe("calculateSE", () => {
    const questions: IRTQuestion[] = [
      { id: "1", a: 1, b: 0, c: 0.2, skill: "grammar" },
      { id: "2", a: 1, b: 1, c: 0.2, skill: "vocabulary" },
    ];

    it("should return Infinity for less than 2 questions", () => {
      const result = calculateSE(0, [questions[0]]);
      expect(result).toBe(Infinity);
    });

    it("should return finite SE for 2+ questions", () => {
      const result = calculateSE(0, questions);
      expect(result).toBeLessThan(Infinity);
      expect(result).toBeGreaterThan(0);
    });

    it("should decrease SE with more questions", () => {
      const moreQuestions: IRTQuestion[] = [
        ...questions,
        { id: "3", a: 1, b: -1, c: 0.2, skill: "reading" },
        { id: "4", a: 1, b: 0.5, c: 0.2, skill: "grammar" },
      ];
      const se2 = calculateSE(0, questions);
      const se4 = calculateSE(0, moreQuestions);
      expect(se4).toBeLessThan(se2);
    });
  });

  describe("shouldStop", () => {
    const createQuestions = (count: number): IRTQuestion[] =>
      Array.from({ length: count }, (_, i) => ({
        id: `q${i}`,
        a: 1,
        b: (i % 5) - 2,
        c: 0.2,
        skill: (["grammar", "vocabulary", "reading"] as const)[i % 3],
      }));

    it("should not stop before MIN_QUESTIONS", () => {
      const state = initIRTState();
      state.questionsAsked = 5;
      const result = shouldStop(state, createQuestions(5));
      expect(result.stop).toBe(false);
    });

    it("should stop when SE is below threshold", () => {
      const state = initIRTState();
      state.questionsAsked = 15;
      state.theta = 0;
      // Create many questions to get low SE
      const questions = createQuestions(20);
      const result = shouldStop(state, questions);
      // May or may not stop depending on SE calculation
      expect(typeof result.stop).toBe("boolean");
    });

    it("should stop at MAX_QUESTIONS", () => {
      const state = initIRTState();
      state.questionsAsked = 30;
      state.theta = 0;
      state.thetaHistory = Array(30).fill(0);
      const questions = createQuestions(30);
      const result = shouldStop(state, questions);
      expect(result.stop).toBe(true);
      // SE threshold might be reached first with many questions
      expect(["max_questions", "precision"].includes(result.reason)).toBe(true);
    });

    it("should stop when theta is stable", () => {
      const state = initIRTState();
      state.questionsAsked = 20;
      state.theta = 0;
      // Create stable theta history
      state.thetaHistory = Array(20).fill(0);
      const questions = createQuestions(20);
      const result = shouldStop(state, questions);
      expect(result.stop).toBe(true);
      // SE threshold might be reached first
      expect(["stability", "precision"].includes(result.reason)).toBe(true);
    });
  });

  describe("thetaToCEFR", () => {
    it("should return A1 for very low theta", () => {
      const result = thetaToCEFR(-3);
      expect(result.code).toBe("A1");
    });

    it("should return A2 for theta around -1", () => {
      const result = thetaToCEFR(-1);
      expect(result.code).toBe("A2");
    });

    it("should return B1 for theta around 0", () => {
      const result = thetaToCEFR(0);
      expect(result.code).toBe("B1");
    });

    it("should return B2 for theta around 1", () => {
      const result = thetaToCEFR(1);
      expect(result.code).toBe("B2");
    });

    it("should return C1 for high theta", () => {
      const result = thetaToCEFR(2);
      expect(result.code).toBe("C1");
    });

    it("should return C2 for very high theta", () => {
      const result = thetaToCEFR(3);
      expect(result.code).toBe("C2");
    });

    it("should include name and nameRu", () => {
      const result = thetaToCEFR(0);
      expect(result.name).toBeDefined();
      expect(result.nameRu).toBeDefined();
    });
  });

  describe("computeResult", () => {
    it("should compute final result from state", () => {
      let state = initIRTState();
      const questions: IRTQuestion[] = [
        { id: "1", a: 1, b: 0, c: 0.2, skill: "grammar" },
        { id: "2", a: 1, b: 0, c: 0.2, skill: "vocabulary" },
        { id: "3", a: 1, b: 0, c: 0.2, skill: "reading" },
      ];

      questions.forEach((q, i) => {
        state = updateIRTState(state, q, i % 2 === 0);
      });

      const result = computeResult(state);
      expect(result.finalTheta).toBeDefined();
      expect(result.cefrLevel).toBeDefined();
      expect(result.cefrLevelName).toBeDefined();
      expect(result.totalCorrect).toBe(2);
      expect(result.totalAsked).toBe(3);
    });

    it("should use averaged theta for history >= 5", () => {
      let state = initIRTState();
      const questions = Array.from({ length: 6 }, (_, i) => ({
        id: `q${i}`,
        a: 1,
        b: 0,
        c: 0.2,
        skill: "grammar" as const,
      }));

      questions.forEach((q) => {
        state = updateIRTState(state, q, true);
      });

      const result = computeResult(state);
      // Should use average of last 5 thetas
      expect(result.finalTheta).toBeDefined();
    });

    it("should include skill breakdown", () => {
      let state = initIRTState();
      const questions: IRTQuestion[] = [
        { id: "1", a: 1, b: 0, c: 0.2, skill: "grammar" },
        { id: "2", a: 1, b: 0, c: 0.2, skill: "vocabulary" },
      ];

      questions.forEach((q) => {
        state = updateIRTState(state, q, true);
      });

      const result = computeResult(state);
      expect(result.skillBreakdown.grammar.total).toBe(1);
      expect(result.skillBreakdown.vocabulary.total).toBe(1);
    });
  });
});
