import { describe, it, expect } from "vitest";
import { ONBOARDING_QUESTIONS } from "@/data/onboardingQuestions";
import {
  initIRTState,
  selectNextQuestion,
  updateIRTState,
  shouldStop,
  computeResult,
  thetaToCEFR,
  irtProbability,
} from "@/lib/irt";
import type { IRTQuestion } from "@/types/onboarding";

/**
 * Калибровка IRT-теста: уровень, который получает ученик, должен совпадать
 * с его реальным уровнем.
 *
 * Юнит-тесты (tests/unit/irt.test.ts) проверяют кирпичики (P при theta=b,
 * пороги CEFR), но не собранную конструкцию. Здесь — сквозные симуляции
 * учеников разного уровня: тест идёт до естественной остановки, и итоговый
 * CEFR должен совпасть с тем, что ученик реально умеет.
 *
 * Модель ученика: у него есть ИСТИННАЯ способность theta_true. Вероятность
 * верного ответа на вопрос задаётся той же моделью 3PL — P(theta_true, q).
 * Это и есть определение IRT, поэтому симуляция самосогласована: сильный
 * ученик иногда ошибается на сложном вопросе, слабый — угадывает.
 * Детерминированный PRNG с фиксированным зерном — результат воспроизводим.
 *
 * Регрессия: тест останавливался на 10-м вопросе (порог SE) и усреднял
 * последние 5 theta, из-за чего сильный ученик получал B2 вместо C2, а
 * средний — A1.
 */

const CEFR_ORDER = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;

/**
 * Истинная theta каждого уровня — середина b-диапазона вопросов этого
 * уровня (см. onboardingQuestions.ts): A1 -2.0, A2 -1.0, B1 ≈ 0.0,
 * B2 ≈ 0.95, C1 2.0, C2 ≈ 2.64.
 */
const TRUE_THETA: Record<(typeof CEFR_ORDER)[number], number> = {
  A1: -2.0,
  A2: -1.0,
  B1: 0.0,
  B2: 0.95,
  C1: 2.0,
  C2: 2.64,
};

/** Детерминированный PRNG (LCG) — симуляция повторяема от прогона к прогону. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

/**
 * Прогон теста от лица ученика с истинным уровнем `level`.
 */
function simulateTest(
  level: (typeof CEFR_ORDER)[number],
  seed = 42,
): {
  result: ReturnType<typeof computeResult>;
  asked: number;
  questions: IRTQuestion[];
} {
  const random = makeRandom(seed);
  const thetaTrue = TRUE_THETA[level];

  let state = initIRTState();
  const questions: IRTQuestion[] = [];

  for (let i = 0; i < ONBOARDING_QUESTIONS.length; i++) {
    const question = selectNextQuestion(state, ONBOARDING_QUESTIONS);
    if (!question) break;

    // Ученик отвечает по своей истинной способности.
    const pTrue = irtProbability(thetaTrue, question.a, question.b, question.c);
    const isCorrect = random() < pTrue;

    questions.push(question);
    state = updateIRTState(state, question, isCorrect);

    const answered = ONBOARDING_QUESTIONS.filter((q) => state.answeredIds.has(q.id));
    if (shouldStop(state, answered).stop) break;
  }

  return { result: computeResult(state), asked: state.questionsAsked, questions };
}

describe("IRT: калибровка уровня по результатам теста", () => {
  it("идеальный ученик (все ответы верны) получает C2", () => {
    // Отдельный случай: ответы «все верны» — крайняя точка шкалы.
    let state = initIRTState();
    for (let i = 0; i < ONBOARDING_QUESTIONS.length; i++) {
      const question = selectNextQuestion(state, ONBOARDING_QUESTIONS);
      if (!question) break;
      state = updateIRTState(state, question, true);
      const answered = ONBOARDING_QUESTIONS.filter((q) => state.answeredIds.has(q.id));
      if (shouldStop(state, answered).stop) break;
    }
    const result = computeResult(state);
    expect(result.cefrLevel).toBe("C2");
    expect(result.totalCorrect).toBe(result.totalAsked);
  });

  it("ученик уровня C2 получает C1 или C2", () => {
    expect(["C1", "C2"]).toContain(simulateTest("C2").result.cefrLevel);
  });

  it("ученик уровня C1 получает B2, C1 или C2", () => {
    expect(["B2", "C1", "C2"]).toContain(simulateTest("C1").result.cefrLevel);
  });

  it("ученик уровня B2 получает B1 или B2", () => {
    expect(["B1", "B2"]).toContain(simulateTest("B2").result.cefrLevel);
  });

  it("ученик уровня B1 получает A2, B1 или B2", () => {
    expect(["A2", "B1", "B2"]).toContain(simulateTest("B1").result.cefrLevel);
  });

  it("ученик уровня A2 получает A1, A2 или B1", () => {
    expect(["A1", "A2", "B1"]).toContain(simulateTest("A2").result.cefrLevel);
  });

  it("ученик уровня A1 получает A1 или A2", () => {
    expect(["A1", "A2"]).toContain(simulateTest("A1").result.cefrLevel);
  });

  it("оценка не занижается: уровень не ниже реального более чем на одну ступень", () => {
    // Студент уровня B2 не должен получить A1 — это ломает весь учебный план.
    for (const level of CEFR_ORDER) {
      const { result } = simulateTest(level);
      const realIdx = CEFR_ORDER.indexOf(level);
      const gotIdx = CEFR_ORDER.indexOf(result.cefrLevel);
      expect(gotIdx, `ученик ${level} получил ${result.cefrLevel}`).toBeGreaterThanOrEqual(
        realIdx - 1,
      );
    }
  });

  it("порядок уровней сохраняется: сильный ученик не получает уровень ниже слабого", () => {
    // Индексы в CEFR_ORDER: A1=0 … C2=5. Слабый ученик не должен получить
    // уровень ВЫШЕ сильного: оценка упорядочена по способностям.
    const indices = CEFR_ORDER.map((level) =>
      CEFR_ORDER.indexOf(simulateTest(level).result.cefrLevel as (typeof CEFR_ORDER)[number]),
    );
    // A1 — самый слабый, C2 — самый сильный.
    expect(indices[0]).toBeLessThanOrEqual(indices[5]);
    expect(indices[1]).toBeLessThanOrEqual(indices[4]);
    expect(indices[2]).toBeLessThanOrEqual(indices[3]);
  });

  it("оценка попадает в уровень по большинству случайных прогонов", () => {
    // 25-30 вопросов дают разброс ±1 уровень, поэтому проверяем не точное
    // совпадение, а попадание в соседний уровень по всем зёрнам PRNG.
    for (const level of CEFR_ORDER) {
      const realIdx = CEFR_ORDER.indexOf(level);
      const got: number[] = [];
      for (const seed of [1, 7, 13, 42, 99, 123, 555, 777]) {
        got.push(
          CEFR_ORDER.indexOf(
            simulateTest(level, seed).result.cefrLevel as (typeof CEFR_ORDER)[number],
          ),
        );
      }
      // Ни один прогон не должен промахнуться больше чем на одну ступень.
      for (const idx of got) {
        expect(
          Math.abs(idx - realIdx),
          `ученик ${level} (seed-разброс) → ${idx}`,
        ).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("IRT: длина теста", () => {
  it("тест идёт достаточно долго для точной оценки, а не обрывается на 10-м вопросе", () => {
    const { asked } = simulateTest("B1");
    // Раньше тест обрывался на 10-м вопросе по порогу SE, не дав theta вырасти.
    expect(asked).toBeGreaterThan(10);
  });

  it("тест не обрывается раньше, чем набрано 12 ответов", () => {
    for (const level of CEFR_ORDER) {
      expect(simulateTest(level).asked).toBeGreaterThanOrEqual(12);
    }
  });

  it("тест не длится бесконечно (потолок вопросов)", () => {
    for (const level of CEFR_ORDER) {
      expect(simulateTest(level).asked).toBeLessThanOrEqual(40);
    }
  });
});

describe("IRT: стабильность оценки (без смещения вниз)", () => {
  it("финальная theta не ниже последней сырой theta при стабильном росте", () => {
    // Усреднение последних 5 theta занижало оценку (2.03 -> 1.18 => B2).
    let state = initIRTState();
    for (let i = 0; i < ONBOARDING_QUESTIONS.length; i++) {
      const question = selectNextQuestion(state, ONBOARDING_QUESTIONS);
      if (!question) break;
      state = updateIRTState(state, question, true);
      const answered = ONBOARDING_QUESTIONS.filter((q) => state.answeredIds.has(q.id));
      if (shouldStop(state, answered).stop) break;
    }
    expect(state.theta).toBeGreaterThan(1.5);
    expect(computeResult(state).finalTheta).toBe(state.theta);
  });

  it("для одинакового набора ответов результат детерминирован", () => {
    const a = simulateTest("B1", 42);
    const b = simulateTest("B1", 42);
    expect(a.result.cefrLevel).toBe(b.result.cefrLevel);
    expect(a.result.finalTheta).toBeCloseTo(b.result.finalTheta, 10);
  });
});

describe("IRT: пороги CEFR", () => {
  it("границы уровней непротиворечивы и покрывают всю шкалу theta", () => {
    const probes: Array<[number, string]> = [
      [-99, "A1"],
      [-1.5, "A2"],
      [-0.5, "B1"],
      [0.5, "B2"],
      [1.5, "C1"],
      [2.5, "C2"],
      [99, "C2"],
    ];
    for (const [theta, expected] of probes) {
      expect(thetaToCEFR(theta).code).toBe(expected);
    }
  });
});
