import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { WelcomeScreen } from "@/components/onboarding/WelcomeScreen";

describe("WelcomeScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("рендерит заголовок, описание и три фичи", () => {
    render(<WelcomeScreen onStart={vi.fn()} />);

    expect(screen.getByText("Определим твой уровень английского")).toBeInTheDocument();
    expect(screen.getByText(/Адаптивный тест/)).toBeInTheDocument();
    // Тест адаптивный: 18-36 вопросов, 7-12 минут.
    expect(screen.getByText("7–12 минут")).toBeInTheDocument();
    expect(screen.getByText("Адаптивная длина")).toBeInTheDocument();
    expect(screen.getByText("A1 — C2")).toBeInTheDocument();
  });

  it("клик по кнопке вызывает onStart", () => {
    const onStart = vi.fn();
    render(<WelcomeScreen onStart={onStart} />);

    fireEvent.click(screen.getByRole("button", { name: /Начать тест/ }));

    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("кнопка доступна (не disabled)", () => {
    render(<WelcomeScreen onStart={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Начать тест/ })).not.toBeDisabled();
  });
});
