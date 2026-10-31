import { useState, useCallback } from "react";
import type {
  OnboardingPhase,
  OnboardingResult,
  OnboardingSetup,
  IRTQuestion,
  IRTState,
} from "@/types/onboarding";
import { ONBOARDING_QUESTIONS } from "@/data/onboardingQuestions";
import {
  initIRTState,
  selectNextQuestion,
  updateIRTState,
  shouldStop,
  computeResult,
} from "@/lib/irt";
import { WelcomeScreen } from "./WelcomeScreen";
import { QuizScreen } from "./QuizScreen";
import { ResultScreen } from "./ResultScreen";
import { SetupScreen } from "./SetupScreen";

const EARLY_EXIT_WRONG = 5;

interface OnboardingOverlayProps {
  onComplete: (result: OnboardingResult, setup: OnboardingSetup) => void;
}

export function OnboardingOverlay({ onComplete }: OnboardingOverlayProps) {
  const [phase, setPhase] = useState<OnboardingPhase>("welcome");
  const [irtState, setIrtState] = useState<IRTState>(initIRTState);
  const [currentQuestion, setCurrentQuestion] = useState<IRTQuestion | null>(null);
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [hasAnswered, setHasAnswered] = useState(false);
  const [result, setResult] = useState<OnboardingResult | null>(null);
  const [setupData, setSetupData] = useState<OnboardingSetup | null>(null);
  const [questionKey, setQuestionKey] = useState(0);

  const startTest = useCallback(() => {
    const state = initIRTState();
    setIrtState(state);
    setSelectedAnswer(null);
    setHasAnswered(false);

    const first = selectNextQuestion(state, ONBOARDING_QUESTIONS);
    setCurrentQuestion(first);
    setQuestionKey((k) => k + 1);
    setPhase("quiz");
  }, []);

  const handleSelectAnswer = useCallback(
    (index: number) => {
      if (hasAnswered || !currentQuestion) return;
      setSelectedAnswer(index);
      setHasAnswered(true);
    },
    [hasAnswered, currentQuestion],
  );

  const handleNext = useCallback(() => {
    if (!currentQuestion || selectedAnswer === null) return;

    const isCorrect = selectedAnswer === currentQuestion.correctIndex;
    const newState = updateIRTState(irtState, currentQuestion, isCorrect);
    setIrtState(newState);

    // Early exit: first N questions all wrong
    if (newState.questionsAsked >= EARLY_EXIT_WRONG && newState.totalCorrect === 0) {
      const forcedResult: OnboardingResult = {
        finalTheta: newState.theta,
        cefrLevel: "A1",
        cefrLevelName: "Beginner · Начальный",
        totalCorrect: 0,
        totalAsked: newState.questionsAsked,
        skillBreakdown: { ...newState.skillBreakdown },
      };
      setResult(forcedResult);
      setPhase("setup");
      return;
    }

    const answeredQuestions = ONBOARDING_QUESTIONS.filter((q) => newState.answeredIds.has(q.id));

    const stop = shouldStop(newState, answeredQuestions);
    if (stop.stop) {
      const finalResult = computeResult(newState);
      setResult(finalResult);
      setPhase("setup");
      return;
    }

    const next = selectNextQuestion(newState, ONBOARDING_QUESTIONS);
    if (!next) {
      const finalResult = computeResult(newState);
      setResult(finalResult);
      setPhase("setup");
      return;
    }

    setCurrentQuestion(next);
    setSelectedAnswer(null);
    setHasAnswered(false);
    setQuestionKey((k) => k + 1);
  }, [currentQuestion, selectedAnswer, irtState]);

  return (
    <div className="fixed inset-0 z-50 bg-white overflow-y-auto">
      <div className="max-w-[480px] mx-auto px-4 pt-8 pb-12">
        {phase === "welcome" && <WelcomeScreen onStart={startTest} />}

        {phase === "quiz" && currentQuestion && (
          <QuizScreen
            key={questionKey}
            question={currentQuestion}
            questionNumber={irtState.questionsAsked + 1}
            selectedAnswer={selectedAnswer}
            hasAnswered={hasAnswered}
            onSelectAnswer={handleSelectAnswer}
            onNext={handleNext}
          />
        )}

        {phase === "setup" && result && (
          <SetupScreen
            onComplete={(setup) => {
              setSetupData(setup);
              setPhase("result");
            }}
          />
        )}

        {phase === "result" && result && setupData && (
          <ResultScreen result={result} onComplete={() => onComplete(result, setupData)} />
        )}
      </div>
    </div>
  );
}
