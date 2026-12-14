import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QuizCard } from "@/components/lesson/QuizCard";
import type { ActiveQuiz, QuizQuestion } from "@/types/quiz";
import type { CompletedQuizState } from "@/types/chat";

/**
 * Кнопка при проваленном квизе — «Пройти заново»: локальный перезапуск того же
 * квиза (раньше — «Попробовать ещё раз», уходивший в модель за новыми
 * вопросами). Плюс два соседних случая:
 *  - историческая карточка (не активный квиз) показывает только результат;
 *  - рестарт сбрасывает фидбек прошлой попытки даже у квиза из одного вопроса,
 *    где индекс вопроса не меняется и обычный сброс «по смене вопроса» не бьёт.
 */

const QUESTIONS: QuizQuestion[] = [
  {
    question: "2+2?",
    options: ["4", "5"],
    correctIndex: 0,
    explanation: "Два плюс два — четыре.",
  },
];

const onAnswer = vi.fn();
const onAdvance = vi.fn();
const onRetry = vi.fn();
const onComplete = vi.fn();

function activeQuiz(patch: Partial<ActiveQuiz> = {}): ActiveQuiz {
  return {
    messageId: "quiz-1",
    questions: QUESTIONS,
    currentQuestion: 0,
    score: 0,
    userAnswers: [null],
    retryCount: 0,
    isCompleted: false,
    isPassed: false,
    answeredCurrent: false,
    ...patch,
  };
}

function cardProps(active: ActiveQuiz | null, completed: CompletedQuizState[] = []) {
  return {
    messageId: "quiz-1",
    quiz: { questions: QUESTIONS },
    activeQuiz: active,
    completedQuizStates: completed,
    onAnswer,
    onAdvance,
    onRetry,
    onComplete,
  };
}

describe("QuizCard: перезапуск квиза", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("активный проваленный квиз предлагает «Пройти заново»", () => {
    render(
      <QuizCard
        {...cardProps(activeQuiz({ isCompleted: true, userAnswers: [1], retryCount: 1 }))}
      />,
    );

    expect(screen.getByText("Не получилось...")).toBeTruthy();
    expect(screen.getByText("0 из 1")).toBeTruthy();
    expect(screen.getByText("(попытка 2)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Пройти заново" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("свежий активный квиз показывает 0 / N (итоговый тест стартовал)", () => {
    render(<QuizCard {...cardProps(activeQuiz())} />);

    expect(screen.getByText("0 / 1")).toBeTruthy();
    expect(screen.getByText("2+2?")).toBeTruthy();
  });

  it("сданному квизу — «Продолжить →», кнопки повтора нет", () => {
    render(
      <QuizCard
        {...cardProps(
          activeQuiz({ isCompleted: true, isPassed: true, score: 1, userAnswers: [0] }),
        )}
      />,
    );

    expect(screen.getByText("Отлично!")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Продолжить →" }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Пройти заново" })).toBeNull();
  });

  it("историческая карточка завершённого квиза — только результат, без кнопок", () => {
    const completed: CompletedQuizState = {
      messageId: "quiz-1",
      score: 0,
      isPassed: false,
      retryCount: 2,
      questionsCount: 1,
    };

    render(<QuizCard {...cardProps(null, [completed])} />);

    expect(screen.getByText("Не получилось...")).toBeTruthy();
    expect(screen.getByText("(попытка 3)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Пройти заново" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Продолжить →" })).toBeNull();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("перезапуск сбрасывает выбор и фидбек прошлой попытки (квиз из 1 вопроса)", () => {
    const { rerender } = render(<QuizCard {...cardProps(activeQuiz())} />);

    // Отвечаем неверно — выбор и фидбек живут в локальном стейте карточки.
    fireEvent.click(screen.getByRole("button", { name: "5" }));
    expect(onAnswer).toHaveBeenCalledWith(1);

    rerender(<QuizCard {...cardProps(activeQuiz({ answeredCurrent: true }))} />);
    fireEvent.click(screen.getByRole("button", { name: "Дальше →" }));
    expect(onAdvance).toHaveBeenCalledTimes(1);

    // Квиз завершён: результат показан, выбор НЕ сброшен (индекс не менялся).
    rerender(<QuizCard {...cardProps(activeQuiz({ isCompleted: true, userAnswers: [1] }))} />);
    expect(screen.getByText("Не получилось...")).toBeTruthy();

    // «Пройти заново» → родитель перезапускает тот же квиз.
    fireEvent.click(screen.getByRole("button", { name: "Пройти заново" }));
    rerender(<QuizCard {...cardProps(activeQuiz())} />);

    // Старый фидбек не должен пережить рестарт.
    expect(screen.queryByText("Два плюс два — четыре.")).toBeNull();
    expect(screen.getByText("2+2?")).toBeTruthy();

    // Выбор тоже сброшен: клик по варианту снова уходит в родителя.
    fireEvent.click(screen.getByRole("button", { name: "4" }));
    expect(onAnswer).toHaveBeenLastCalledWith(0);
  });
});

describe("QuizCard: «Продолжить →» и следующий юнит плана (F8)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("у активного сданного квиза roadmap-юнита «Продолжить» открывает следующий юнит", () => {
    const onContinueLesson = vi.fn();
    render(
      <QuizCard
        {...cardProps(
          activeQuiz({ isCompleted: true, isPassed: true, score: 1, userAnswers: [0] }),
        )}
        onContinueLesson={onContinueLesson}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Продолжить →" }));
    expect(onContinueLesson).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("без roadmap-юнита «Продолжить» просто закрывает результат", () => {
    render(
      <QuizCard
        {...cardProps(
          activeQuiz({ isCompleted: true, isPassed: true, score: 1, userAnswers: [0] }),
        )}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Продолжить →" }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("историческая карточка сданного квиза не показывает действий", () => {
    const completed: CompletedQuizState = {
      messageId: "quiz-1",
      score: 1,
      isPassed: true,
      retryCount: 0,
      questionsCount: 1,
    };

    render(
      <QuizCard {...cardProps(null, [completed])} onContinueLesson={vi.fn()} />,
    );

    expect(screen.getByText("Отлично!")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Продолжить →" })).toBeNull();
  });
});
