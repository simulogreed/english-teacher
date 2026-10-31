import type { StudentGender } from "./student-profile";

export type OnboardingPhase = "welcome" | "quiz" | "setup" | "result";

export interface OnboardingSetup {
  name: string;
  gender: StudentGender;
  goals: string[];
  lessonsPerWeek: number;
}

export type SkillCategory = "grammar" | "vocabulary" | "reading";

export type CEFRLetter = "A1" | "A2" | "B1" | "B2" | "C1" | "C2";

export interface IRTQuestion {
  id: string;
  cefrLevel: CEFRLetter;
  skill: SkillCategory;
  text: string;
  options: string[];
  correctIndex: number;
  a: number;
  b: number;
  c: number;
}

export interface IRTState {
  theta: number;
  se: number;
  questionsAsked: number;
  totalCorrect: number;
  answeredIds: Set<string>;
  skillBreakdown: Record<SkillCategory, { correct: number; total: number }>;
  thetaHistory: number[];
}

export interface OnboardingResult {
  finalTheta: number;
  cefrLevel: string;
  cefrLevelName: string;
  totalCorrect: number;
  totalAsked: number;
  skillBreakdown: Record<SkillCategory, { correct: number; total: number }>;
}

export interface CEFRLevelInfo {
  code: string;
  name: string;
  nameRu: string;
  minTheta: number;
  maxTheta: number;
}
