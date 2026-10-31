import { describe, it, expect, vi, beforeEach, act, act } from "vitest";
import { render, screen, fireEvent, act, act } from "@testing-library/react";
import { QuizScreen } from "@/components/onboarding/QuizScreen";
import type { IRTQuestion } from "@/types/onboarding";

const makeQuestion = (overrides: Partial<IRTQuestion> = {}): IRTQuestion => ({
  id: "q1",
  text: "Choose the correct form",
  options: ["has gone", "have gone", "had gone", "having gone"],
  correctIndex: 0,
  cefrLevel: "B1",
  skill: "grammar",
  a: 1.2,
  b: -0.5,
  c: 0.2,
  ...overrides,
});

describe("QuizScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("рендерит вопрос, варианты и CEFR-бейдж", () => {
    const q = makeQuestion();
    render(
      <QuizScreen
        question={q}
        questionNumber={1}
        selectedAnswer={null}
        hasAnswered={false}
        onSelectAnswer={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(screen.getByText("Вопрос 1")).toBeInTheDocument();
    expect(screen.getByText("B1 · Средний")).toBeInTheDocument();
    expect(screen.getByText("Choose the correct form")).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /has gone|have gone|had gone|having gone/ }).length,
    ).toBe(4);
  });

  it("клик по варианту до ответа вызывает onSelectAnswer с индексом", () => {
    const onSelect = vi.fn();
    const q = makeQuestion();
    render(
      <QuizScreen
        question={q}
        questionNumber={1}
        selectedAnswer={null}
        hasAnswered={false}
        onSelectAnswer={onSelect}
        onNext={vi.fn()}
      />,
    );

    act(() => fireEvent.click(screen.getByText("have gone")));

    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it("после ответа (hasAnswered=true) варианты некликабельны и показывают правильный/неправильный", () => {
    const q = makeQuestion();
    render(
      <QuizScreen
        question={q}
        questionNumber={1}
        selectedAnswer={1}
        hasAnswered={true}
        onSelectAnswer={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    // Правильный ответ (индекс 0) — зелёный (класс на кнопке)
    const correctBtn = screen.getByRole("button", { name: "has gone" });
    expect(correctBtn).toHaveClass("bg-[#EAF5E9]");
    // Выбранный неправильный (индекс 1) — красный
    const wrongBtn = screen.getByRole("button", { name: "have gone" });
    expect(wrongBtn).toHaveClass("bg-[#FDF0EF]");
    // Кнопки disabled
    expect(correctBtn).toBeDisabled();
    expect(wrongBtn).toBeDisabled();
  });

  it("кнопка 'Далее' неактивна до выбора ответа", () => {
    const q = makeQuestion();
    render(
      <QuizScreen
        question={q}
        questionNumber={1}
        selectedAnswer={null}
        hasAnswered={false}
        onSelectAnswer={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /Далее/ })).toBeDisabled();
  });

  it("после ответа кнопка 'Далее' становится активной и вызывает onNext", () => {
    const onNext = vi.fn();
    const q = makeQuestion();
    render(
      <QuizScreen
        question={q}
        questionNumber={1}
        selectedAnswer={0}
        hasAnswered={true}
        onSelectAnswer={vi.fn()}
        onNext={onNext}
      />,
    );

    const nextBtn = screen.getByRole("button", { name: /Далее/ });
    expect(nextBtn).not.toBeDisabled();

    act(() => fireEvent.click(nextBtn));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("radio-индикатор отображается правильно для выбранного/правильного", () => {
    const q = makeQuestion();
    // до ответа — выбранный вариант имеет белую точку внутри
    render(
      <QuizScreen
        question={q}
        questionNumber={1}
        selectedAnswer={2}
        hasAnswered={false}
        onSelectAnswer={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    const buttons = screen.getAllByRole("button", {
      name: /has gone|have gone|had gone|having gone/,
    });
    // Кнопка с индексом 2 (had gone) — должна иметь белую закраску radio
    const selectedBtn = buttons[2];
    const radio = selectedBtn.querySelector("span > span");
    expect(radio).toHaveClass("bg-white");
  });
});
