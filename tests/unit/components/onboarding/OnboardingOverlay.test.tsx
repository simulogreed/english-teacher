import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { OnboardingOverlay } from "@/components/onboarding/OnboardingOverlay";
import { ONBOARDING_QUESTIONS } from "@/data/onboardingQuestions";
import type { OnboardingResult, OnboardingSetup } from "@/types/onboarding";

describe("OnboardingOverlay — полный флоу", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("welcome -> startTest -> quiz -> answer -> next (3 вопроса)", async () => {
    render(<OnboardingOverlay onComplete={vi.fn()} />);

    // 1. Welcome screen
    expect(screen.getByText(/Определим твой уровень/)).toBeInTheDocument();

    // 2. Нажать "Начать тест"
    act(() => fireEvent.click(screen.getByRole("button", { name: /Начать тест/ })));

    // 3. Quiz screen появляется
    await waitFor(() => expect(screen.getByText("Вопрос 1")).toBeInTheDocument());

    // 4. Отвечаем на 3 вопроса
    for (let i = 0; i < 3; i++) {
      const qNum = i + 1;
      await waitFor(() => expect(screen.getByText(`Вопрос ${qNum}`)).toBeInTheDocument());

      const optionButtons = screen.getAllByRole("button", { name: /./ });
      const answerButtons = optionButtons.filter((b) => !b.textContent?.includes("Далее"));
      expect(answerButtons.length).toBeGreaterThan(0);
      act(() => fireEvent.click(answerButtons[0]));
      act(() => fireEvent.click(screen.getByRole("button", { name: /Далее/ })));
    }

    // После 3-х вопросов мы всё ещё в квизе
    await waitFor(() => expect(screen.getByText("Вопрос 4")).toBeInTheDocument());
  });

  it("quiz flow: отвечаем на вопросы и переходим к следующему", async () => {
    const onComplete = vi.fn();
    render(<OnboardingOverlay onComplete={onComplete} />);

    act(() => fireEvent.click(screen.getByRole("button", { name: /Начать тест/ })));

    // Отвечаем на 3 вопроса
    for (let i = 0; i < 3; i++) {
      await waitFor(() => expect(screen.getByText(`Вопрос ${i + 1}`)).toBeInTheDocument());
      const optionButtons = screen.getAllByRole("button", { name: /./ });
      const answerButtons = optionButtons.filter((b) => !b.textContent?.includes("Далее"));
      expect(answerButtons.length).toBeGreaterThan(0);
      act(() => fireEvent.click(answerButtons[0]));
      act(() => fireEvent.click(screen.getByRole("button", { name: /Далее/ })));
    }

    // После 3-х вопросов мы всё ещё в квизе (early exit не сработал за 3 вопроса)
    await waitFor(() => expect(screen.getByText("Вопрос 4")).toBeInTheDocument());
  });
});
