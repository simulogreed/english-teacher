import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PracticeHub } from "@/components/lesson/practice/PracticeHub";
import type { ActiveQuiz, QuizQuestion } from "@/types/quiz";
import type { LessonPracticeContext } from "@/lib/decomposeMessage";

vi.mock("@/lib/llm/client", () => ({
  llmGenerateObject: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { llmGenerateObject } from "@/lib/llm/client";
const generateMock = vi.mocked(llmGenerateObject);

const QUESTIONS: QuizQuestion[] = Array.from({ length: 10 }, (_, i) => ({
  question: `Вопрос ${i + 1}`,
  options: ["a", "b", "c", "d"],
  correctIndex: i % 4,
  explanation: "потому что",
}));

const CONTEXT: LessonPracticeContext = {
  topic: "Present Simple",
  level: "beginner",
  ruleSummary: "V + s для he/she/it",
  words: [
    { word: "usually", translation: "обычно" },
    { word: "to work", translation: "работать" },
  ],
};

const noop = vi.fn();

function activeQuiz(messageId = "m1", overrides: Partial<ActiveQuiz> = {}): ActiveQuiz {
  return {
    messageId,
    questions: QUESTIONS,
    currentQuestion: 0,
    score: 0,
    userAnswers: new Array(10).fill(null),
    retryCount: 0,
    isCompleted: false,
    isPassed: false,
    answeredCurrent: false,
    ...overrides,
  };
}

function renderHub(overrides: Partial<Parameters<typeof PracticeHub>[0]> = {}) {
  return render(
    <PracticeHub
      messageId="m1"
      quiz={{ questions: QUESTIONS }}
      context={CONTEXT}
      activeQuiz={null}
      completedQuizStates={[]}
      onQuizAnswer={noop}
      onQuizAdvance={noop}
      onQuizRetry={noop}
      onQuizComplete={noop}
      modelId="local"
      {...overrides}
    />,
  );
}

describe("PracticeHub: сетка карточек практики", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("со словами урока показывает все 6 активностей", () => {
    renderHub();

    for (const key of ["reading", "quiz", "writing", "translation", "dialogue", "flashcards"]) {
      expect(screen.getByTestId(`practice-card-${key}`)).toBeInTheDocument();
    }
  });

  it("без слов урока карточка флеш-карт не показывается (нет мёртвых карточек)", () => {
    renderHub({ context: { topic: "Present Simple", level: "beginner" } });

    expect(screen.queryByTestId("practice-card-flashcards")).not.toBeInTheDocument();
    expect(screen.getByTestId("practice-card-quiz")).toBeInTheDocument();
  });

  it("карточка «Квиз» раскрывает QuizCard, повторный клик сворачивает", () => {
    renderHub();

    // До клика вопрос квиза скрыт.
    expect(screen.queryByText("Вопрос 1")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("practice-card-quiz"));
    expect(screen.getByText(/Вопрос 1/)).toBeVisible();

    fireEvent.click(screen.getByTestId("practice-card-quiz"));
    expect(screen.getByText(/Вопрос 1/)).not.toBeVisible();
  });

  it("активный квиз этого сообщения раскрывается автоматически", () => {
    renderHub({ activeQuiz: activeQuiz() });

    expect(screen.getByText(/Вопрос 1/)).toBeInTheDocument();
  });

  it("кнопка панели открывает флеш-карты: слово → переворот → перевод", () => {
    renderHub();

    fireEvent.click(screen.getByTestId("practice-card-flashcards"));
    expect(screen.getByText("usually")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Слово usually — показать перевод" }));
    expect(screen.getByText("обычно")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Перевод обычно — показать слово" }),
    ).toBeInTheDocument();
  });

  it("сворачивание открытого квиза не пере-раскрывается эффектом (toggle-off)", () => {
    renderHub({ activeQuiz: activeQuiz() });

    // Авто-раскрытие сработало.
    expect(screen.getByText(/Вопрос 1/)).toBeVisible();

    // Клик по активной карточке сворачивает квиз...
    fireEvent.click(screen.getByTestId("practice-card-quiz"));
    expect(screen.getByText(/Вопрос 1/)).not.toBeVisible();

    // ...эффект авто-раскрытия НЕ возвращает его обратно...
    expect(screen.getByText(/Вопрос 1/)).not.toBeVisible();

    // ...повторный клик снова открывает.
    fireEvent.click(screen.getByTestId("practice-card-quiz"));
    expect(screen.getByText(/Вопрос 1/)).toBeVisible();
  });

  it("«Чтение» генерирует текст со словами урока при открытии", async () => {
    generateMock.mockResolvedValue({
      title: "Morning Person",
      text: "She usually works at home. He usually works too. They usually start at nine and finish late, but they usually walk in the park after dinner.",
      translation: "Она обычно работает дома.",
      wordsUsed: ["usually", "to work"],
    } as never);

    renderHub();
    fireEvent.click(screen.getByTestId("practice-card-reading"));

    await waitFor(() => expect(screen.getByText("Morning Person")).toBeInTheDocument());
    expect(generateMock).toHaveBeenCalledWith(
      "local",
      "readingTextSchema",
      expect.stringContaining("Present Simple"),
    );
    // Слова урока подсвечены как совпадения.
    expect(screen.getAllByText("usually").length).toBeGreaterThan(0);
  });

  it("ошибка генерации показывает повтор, успех — после повтора", async () => {
    generateMock.mockRejectedValueOnce(new Error("llm down") as never).mockResolvedValue({
      title: "Диалог",
      lines: [{ speaker: "tutor", text: "Hello!", translation: "Привет!" }],
    } as never);

    renderHub();
    fireEvent.click(screen.getByTestId("practice-card-dialogue"));

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(generateMock).toHaveBeenCalledTimes(1);

    generateMock.mockResolvedValue({
      title: "Диалог",
      lines: [
        { speaker: "tutor", text: "Hello!", translation: "Привет!" },
        { speaker: "student", text: "Hi!", translation: "Привет!" },
      ],
    } as never);
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));

    await waitFor(() => expect(screen.getByText("Hello!")).toBeInTheDocument());
  });

  it("переключение активностей не теряет открытую панель", () => {
    renderHub();
    fireEvent.click(screen.getByTestId("practice-card-flashcards"));
    fireEvent.click(screen.getByTestId("practice-card-quiz"));

    // Флеш-карты скрыты, но живы: возврат к ним не перегенерирует ничего.
    fireEvent.click(screen.getByTestId("practice-card-flashcards"));
    expect(screen.getByText("usually")).toBeInTheDocument();
    expect(generateMock).not.toHaveBeenCalled();
  });
});
