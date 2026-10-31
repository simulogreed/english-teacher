import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { ResultScreen } from "@/components/onboarding/ResultScreen";
import type { OnboardingResult, SkillCategory } from "@/types/onboarding";

const makeResult = (overrides: Partial<OnboardingResult> = {}): OnboardingResult => ({
  finalTheta: -0.5,
  cefrLevel: "B1",
  cefrLevelName: "Intermediate · Средний",
  totalCorrect: 7,
  totalAsked: 10,
  skillBreakdown: {
    grammar: { correct: 3, total: 4 },
    vocabulary: { correct: 2, total: 3 },
    reading: { correct: 2, total: 3 },
  },
  ...overrides,
});

describe("ResultScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("рендерит уровень, название и процент", () => {
    const r = makeResult();
    render(<ResultScreen result={r} onComplete={vi.fn()} />);

    expect(screen.getByText("Intermediate · Средний")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText("70%")).toBeInTheDocument();
    // B1 appears multiple times (level display + CEFR scale) - use getAllByText to avoid warning
    expect(screen.getAllByText("B1").length).toBeGreaterThan(0);
  });

  it("CEFR-шкала подсвечивает текущий уровень", () => {
    const r = makeResult({ cefrLevel: "B2" });
    render(<ResultScreen result={r} onComplete={vi.fn()} />);

    // CEFR scale items are divs - find B2 and verify it has highlight classes
    const b2Elements = screen.getAllByText("B2");
    // Check each B2 and its ancestors for highlight classes (Tailwind !important variant uses !bg-...)
    let found = false;
    for (const el of b2Elements) {
      let current = el;
      for (let i = 0; i < 5; i++) {
        if (current) {
          const cls = current.classList;
          if (cls.contains("bg-[#1A1A1A]") || cls.contains("!bg-[#1A1A1A]")) {
            found = true;
            break;
          }
          current = current.parentElement;
        }
      }
      if (found) break;
    }
    expect(found).toBe(true);
  });

  it("скилл-брейкдаун показывает проценты по категориям", () => {
    const r = makeResult();
    render(<ResultScreen result={r} onComplete={vi.fn()} />);

    // grammar: 3/4 = 75%
    expect(screen.getByText("Грамматика")).toBeInTheDocument();
    expect(screen.getByText("75%")).toBeInTheDocument();
    // vocabulary: 2/3 = 67% (round)
    expect(screen.getByText("Словарный запас")).toBeInTheDocument();
    const vocabContainer = screen.getByText("Словарный запас").parentElement;
    expect(vocabContainer?.textContent).toContain("67%");
    // reading: 2/3 = 67%
    expect(screen.getByText("Чтение")).toBeInTheDocument();
  });

  it("клик по 'Продолжить' вызывает onComplete", () => {
    const onComplete = vi.fn();
    const r = makeResult();
    render(<ResultScreen result={r} onComplete={onComplete} />);

    act(() => fireEvent.click(screen.getByRole("button", { name: /Продолжить/ })));

    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("при totalAsked = 0 процент показывается как 0%", () => {
    const r = makeResult({ totalCorrect: 0, totalAsked: 0 });
    render(<ResultScreen result={r} onComplete={vi.fn()} />);

    expect(screen.getByText("0%")).toBeInTheDocument();
  });

  it("анимация баров запускается после монтирования (таймер в эффекте)", () => {
    vi.useFakeTimers();
    const r = makeResult();
    render(<ResultScreen result={r} onComplete={vi.fn()} />);

    // После таймера эффект запустится (не проверяем ширину, только что не упало)
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByText("75%")).toBeInTheDocument(); // grammar percent rendered
    vi.useRealTimers();
  });
});
