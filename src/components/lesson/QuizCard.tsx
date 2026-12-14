import { useState, useEffect, useRef } from "react";
import { LessonLabel } from "./LessonLabel";
import type { ActiveQuiz, QuizQuestion } from "@/types/quiz";
import type { CompletedQuizState } from "@/types/chat";

interface QuizCardProps {
  messageId: string;
  quiz: { questions: QuizQuestion[] };
  activeQuiz: ActiveQuiz | null;
  completedQuizStates?: CompletedQuizState[];
  onAnswer: (index: number) => void;
  onAdvance: () => void;
  onRetry: () => void;
  onComplete: () => void;
  /**
   * «Продолжить →» активного квиза в roadmap-юните: закрыть юнит и открыть
   * следующий. Для исторической карточки не передаётся — там только результат.
   */
  onContinueLesson?: () => void;
  /** Внутри PracticeHub: без собственной рамки/фона и метки-тега. */
  embedded?: boolean;
}

export function QuizCard({
  messageId,
  quiz,
  activeQuiz,
  completedQuizStates,
  onAnswer,
  onAdvance,
  onRetry,
  onComplete,
  onContinueLesson,
  embedded = false,
}: QuizCardProps) {
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const pendingAnswerRef = useRef<number | null>(null);

  const isActiveQuiz = activeQuiz?.messageId === messageId;
  const currentIdx = isActiveQuiz && activeQuiz ? activeQuiz.currentQuestion : 0;
  const prevIdxRef = useRef(currentIdx);

  // Look up this quiz's completed state independently of global activeQuiz
  const myCompletedState = completedQuizStates?.find((s) => s.messageId === messageId);

  // Synchronously reset selection when question changes
  // (not in useEffect — avoids flash of incorrect styling between questions)
  if (currentIdx !== prevIdxRef.current) {
    prevIdxRef.current = currentIdx;
    setSelectedAnswer(null);
    pendingAnswerRef.current = null;
  }

  const isInteractive = isActiveQuiz && activeQuiz !== null;

  // Replay pending answer when quiz becomes interactive
  useEffect(() => {
    if (isInteractive && pendingAnswerRef.current !== null) {
      onAnswer(pendingAnswerRef.current);
      pendingAnswerRef.current = null;
    }
  }, [isInteractive, onAnswer]);
  const questions = isActiveQuiz && activeQuiz ? activeQuiz.questions : quiz.questions;
  const score = isActiveQuiz ? activeQuiz!.score : (myCompletedState?.score ?? 0);
  const isCompleted = isActiveQuiz ? activeQuiz!.isCompleted : !!myCompletedState;
  const isPassed = isActiveQuiz ? activeQuiz!.isPassed : (myCompletedState?.isPassed ?? false);
  const retryCount = isActiveQuiz ? activeQuiz!.retryCount : (myCompletedState?.retryCount ?? 0);
  const answered = isActiveQuiz ? activeQuiz!.answeredCurrent : false;
  const showAnswerFeedback = selectedAnswer !== null;

  /**
   * Сброс выбора при перезапуске того же квиза («Пройти заново»): индекс
   * вопроса может не смениться — у квиза из одного вопроса currentIdx = 0 и
   * до, и после рестарта — поэтому полагаемся на переход completed → active,
   * иначе на первом вопросе висел бы фидбек прошлой попытки.
   */
  const wasCompletedRef = useRef(isCompleted);
  if (isCompleted !== wasCompletedRef.current) {
    wasCompletedRef.current = isCompleted;
    if (!isCompleted) {
      setSelectedAnswer(null);
      pendingAnswerRef.current = null;
    }
  }

  const shell = embedded
    ? "w-full"
    : "bg-[#fafafa] border border-[#f0f0f0] rounded-[4px_14px_14px_14px] p-3.5 w-full";

  if (isCompleted) {
    return (
      <div className={shell}>
        {embedded ? (
          <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-[#888]">
            Результат квиза
          </div>
        ) : (
          <LessonLabel color="purple" text="Результат квиза" />
        )}
        <div className="text-center py-5">
          <div className="text-[28px] mb-2">{isPassed ? "🎉" : "📚"}</div>
          <div className="text-[16px] font-semibold text-[#1a1a1a] mb-1">
            {isPassed ? "Отлично!" : "Не получилось..."}
          </div>
          <div className="text-[13px] text-[#888] mb-3">
            Правильных ответов:{" "}
            <span className="font-semibold text-[#8b6fe8]">
              {score} из {questions.length}
            </span>
            {retryCount > 0 && <span className="text-[#aaa]"> (попытка {retryCount + 1})</span>}
          </div>
          {isPassed
            ? // Кнопка только у активного квиза: историческая карточка показывает
              // результат без действий (как и проваленная), иначе «Продолжить»
              // на старом квизе мог бы продвинуть текущий юнит плана.
              isActiveQuiz && (
                <button
                  onClick={() => {
                    // Активный квиз roadmap-юнита: «Продолжить» = следующий юнит.
                    if (onContinueLesson) onContinueLesson();
                    else onComplete();
                  }}
                  className="bg-[#1a1a1a] text-white border-none rounded-lg py-2 px-4 text-[13px] cursor-pointer font-[inherit]"
                >
                  Продолжить →
                </button>
              )
            : // Перезапуск — только для активного квиза: он сбрасывает прогресс
              // именно этого квиза. Для исторической карточки (другой, уже
              // завершённый квиз) кнопки нет — там показывается только результат.
              isActiveQuiz && (
                <button
                  onClick={onRetry}
                  className="bg-[#1a1a1a] text-white border-none rounded-lg py-2 px-4 text-[13px] cursor-pointer font-[inherit]"
                >
                  Пройти заново
                </button>
              )}
        </div>
      </div>
    );
  }

  const currentQuestion = questions[currentIdx];
  if (!currentQuestion) return null;

  const correctAnswer =
    selectedAnswer !== null ? selectedAnswer === currentQuestion.correctIndex : null;

  const handlePick = (idx: number) => {
    if (selectedAnswer !== null) return;
    setSelectedAnswer(idx);
    if (isInteractive) {
      onAnswer(idx);
    } else {
      pendingAnswerRef.current = idx;
    }
  };

  const total = questions.length;
  const pct = isInteractive ? ((currentIdx + (answered ? 1 : 0)) / total) * 100 : 0;

  return (
    <div className={shell}>
      {!embedded && <LessonLabel color="purple" text="Мини-квиз" />}

      {/* Progress bar */}
      <div className="flex items-center gap-2 mb-3.5">
        <div className="flex-1 h-1 bg-[#f0f0f0] rounded-[3px]">
          <div
            className="h-1 bg-[#8b6fe8] rounded-[3px] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="text-[11px] text-[#bbb] whitespace-nowrap">
          {isInteractive ? `${currentIdx + (answered ? 1 : 0)} / ${total}` : `${total} вопросов`}
        </span>
      </div>

      {/* Question */}
      <div className="text-[14px] font-medium text-[#1a1a1a] mb-3.5 leading-[1.5]">
        {isInteractive && <span className="text-[#8b6fe8]">{currentIdx + 1}. </span>}
        {currentQuestion.question}
      </div>

      {/* Options */}
      <div className="flex flex-col gap-[7px]">
        {currentQuestion.options.map((opt, i) => {
          let cls =
            "border-[1.5px] border-[#e8e8e8] rounded-[10px] py-2.5 px-3.5 text-[13px] text-[#333] cursor-pointer bg-white text-left font-[inherit] transition-colors";

          if (showAnswerFeedback) {
            if (i === currentQuestion.correctIndex) {
              cls =
                "border-[1.5px] border-[#52b788] rounded-[10px] py-2.5 px-3.5 text-[13px] text-[#1a6642] bg-[#f0faf5] text-left font-[inherit] cursor-default";
            } else if (i === selectedAnswer && !correctAnswer) {
              cls =
                "border-[1.5px] border-[#e57373] rounded-[10px] py-2.5 px-3.5 text-[13px] text-[#a02020] bg-[#fff5f5] text-left font-[inherit] cursor-default";
            } else {
              cls =
                "border-[1.5px] border-[#e8e8e8] rounded-[10px] py-2.5 px-3.5 text-[13px] text-[#999] bg-white text-left font-[inherit] cursor-default opacity-50";
            }
          }

          return (
            <button key={i} className={cls} onClick={() => handlePick(i)}>
              {opt}
            </button>
          );
        })}
      </div>

      {/* Feedback + Дальше button */}
      {showAnswerFeedback && (
        <>
          <div
            className={`text-[12.5px] mt-2.5 py-2 px-3 rounded-lg ${
              correctAnswer ? "bg-[#f0faf5] text-[#1a6642]" : "bg-[#fff5f5] text-[#a02020]"
            }`}
          >
            {currentQuestion.explanation}
          </div>
          {isInteractive && answered && (
            <div className="flex justify-end mt-3">
              <button
                onClick={onAdvance}
                className="bg-[#1a1a1a] text-white border-none rounded-lg py-2 px-4 text-[13px] cursor-pointer font-[inherit]"
              >
                Дальше →
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
