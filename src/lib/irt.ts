import type { IRTQuestion, IRTState, OnboardingResult, SkillCategory } from "@/types/onboarding";

export function irtProbability(theta: number, a: number, b: number, c: number): number {
  return c + (1 - c) / (1 + Math.exp(-a * (theta - b)));
}

export function initIRTState(): IRTState {
  return {
    theta: -2.0,
    se: Infinity,
    questionsAsked: 0,
    totalCorrect: 0,
    answeredIds: new Set(),
    skillBreakdown: {
      grammar: { correct: 0, total: 0 },
      vocabulary: { correct: 0, total: 0 },
      reading: { correct: 0, total: 0 },
    },
    thetaHistory: [-2.0],
  };
}

export function selectNextQuestion(state: IRTState, pool: IRTQuestion[]): IRTQuestion | null {
  const available = pool.filter((q) => !state.answeredIds.has(q.id));
  if (available.length === 0) return null;

  const skills = Object.keys(state.skillBreakdown) as SkillCategory[];
  const skillTotals = skills.map((s) => state.skillBreakdown[s].total);
  const minTotal = Math.min(...skillTotals);
  const leastUsedSkills = skills.filter((s) => state.skillBreakdown[s].total === minTotal);

  const candidates =
    leastUsedSkills.length < skills.length
      ? available.filter((q) => leastUsedSkills.includes(q.skill))
      : available;

  const poolToUse = candidates.length > 0 ? candidates : available;

  poolToUse.sort((a, b) => Math.abs(a.b - state.theta) - Math.abs(b.b - state.theta));

  return poolToUse[0];
}

export function updateIRTState(
  state: IRTState,
  question: IRTQuestion,
  isCorrect: boolean,
): IRTState {
  const P = irtProbability(state.theta, question.a, question.b, question.c);

  const delta = isCorrect ? 1.0 * (1 - P) : -1.0 * P;
  const newTheta = state.theta + delta;

  const skillBreakdown = { ...state.skillBreakdown };
  const skill = { ...skillBreakdown[question.skill] };
  skill.total += 1;
  if (isCorrect) skill.correct += 1;
  skillBreakdown[question.skill] = skill;

  const answeredIds = new Set(state.answeredIds);
  answeredIds.add(question.id);

  return {
    theta: newTheta,
    se: state.se,
    questionsAsked: state.questionsAsked + 1,
    totalCorrect: state.totalCorrect + (isCorrect ? 1 : 0),
    answeredIds,
    skillBreakdown,
    thetaHistory: [...state.thetaHistory, newTheta],
  };
}

export function calculateSE(theta: number, answeredQuestions: IRTQuestion[]): number {
  if (answeredQuestions.length < 2) return Infinity;
  let totalInfo = 0;
  for (const q of answeredQuestions) {
    const P = irtProbability(theta, q.a, q.b, q.c);
    const Q = 1 - P;
    const numerator = (P - q.c) ** 2 * q.a ** 2;
    const denominator = (1 - q.c) ** 2 * P * Q;
    if (denominator > 1e-6) {
      totalInfo += numerator / denominator;
    }
  }
  return totalInfo > 0 ? 1 / Math.sqrt(totalInfo) : Infinity;
}

const MIN_QUESTIONS = 10;
const MAX_QUESTIONS = 30;
const SE_THRESHOLD = 0.5;
const STABILITY_WINDOW = 6;
const STABILITY_THRESHOLD = 0.15;

export function shouldStop(
  state: IRTState,
  answeredQuestions: IRTQuestion[],
): { stop: boolean; reason: string } {
  if (state.questionsAsked < MIN_QUESTIONS) return { stop: false, reason: "" };

  const se = calculateSE(state.theta, answeredQuestions);
  if (se < SE_THRESHOLD) return { stop: true, reason: "precision" };

  // Theta stability: stop if estimate isn't changing much
  if (state.questionsAsked >= 15 && state.thetaHistory.length >= STABILITY_WINDOW) {
    const recent = state.thetaHistory.slice(-STABILITY_WINDOW);
    const min = Math.min(...recent);
    const max = Math.max(...recent);
    if (max - min < STABILITY_THRESHOLD) return { stop: true, reason: "stability" };
  }

  if (state.questionsAsked >= MAX_QUESTIONS) return { stop: true, reason: "max_questions" };

  return { stop: false, reason: "" };
}

const CEFR_THRESHOLDS = [
  { code: "A1", name: "Beginner", nameRu: "Начальный", min: -Infinity },
  { code: "A2", name: "Elementary", nameRu: "Элементарный", min: -1.5 },
  { code: "B1", name: "Intermediate", nameRu: "Средний", min: -0.5 },
  { code: "B2", name: "Upper-Intermediate", nameRu: "Выше среднего", min: 0.5 },
  { code: "C1", name: "Advanced", nameRu: "Продвинутый", min: 1.5 },
  { code: "C2", name: "Proficient", nameRu: "Свободный", min: 2.5 },
];

export function thetaToCEFR(theta: number): { code: string; name: string; nameRu: string } {
  let result = CEFR_THRESHOLDS[0];
  for (const level of CEFR_THRESHOLDS) {
    if (theta >= level.min) result = level;
  }
  return { code: result.code, name: result.name, nameRu: result.nameRu };
}

export function computeResult(state: IRTState): OnboardingResult {
  const adjustedTheta =
    state.thetaHistory.length >= 5
      ? state.thetaHistory.slice(-5).reduce((s, v) => s + v, 0) / 5
      : state.theta;

  const { code, name, nameRu } = thetaToCEFR(adjustedTheta);

  return {
    finalTheta: adjustedTheta,
    cefrLevel: code,
    cefrLevelName: `${name} · ${nameRu}`,
    totalCorrect: state.totalCorrect,
    totalAsked: state.questionsAsked,
    skillBreakdown: { ...state.skillBreakdown },
  };
}
