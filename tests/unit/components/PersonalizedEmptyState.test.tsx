import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  PersonalizedEmptyState,
  buildPersonalizedSuggestions,
} from "@/components/PersonalizedEmptyState";
import { createProfileFromOnboarding } from "@/contexts/StudentProfileContext";
import type { StudentProfile } from "@/types/student-profile";

/**
 * Первый экран после онбординга: подсказки должны быть выведены из
 * профиля (уровень, цели, путь по грамматике), а не быть общими.
 */

function makeProfile(overrides: Partial<StudentProfile> = {}): StudentProfile {
  const base = createProfileFromOnboarding(
    {
      finalTheta: 0.2,
      cefrLevel: "B1",
      cefrLevelName: "Intermediate · Средний",
      totalCorrect: 7,
      totalAsked: 12,
      skillBreakdown: {
        grammar: { correct: 2, total: 4 },
        vocabulary: { correct: 3, total: 4 },
        reading: { correct: 2, total: 4 },
      },
    },
    { name: "Иван Петров", gender: "male", goals: ["ielts"], lessonsPerWeek: 3 },
  );
  return { ...base, ...overrides } as StudentProfile;
}

describe("buildPersonalizedSuggestions", () => {
  it("подсказка про грамматику содержит тему текущего уровня", () => {
    const profile = makeProfile();
    const suggestions = buildPersonalizedSuggestions(profile);

    const current = profile.grammarPath.find((l) => l.state === "current");
    expect(current).toBeDefined();
    const topic = current!.topics.find((t) => t.status === "none");
    expect(topic).toBeDefined();

    expect(suggestions.some((s) => s.includes(topic!.name))).toBe(true);
    expect(suggestions.some((s) => s.includes(current!.code))).toBe(true);
  });

  it("подсказка про цель упоминает цель обучения", () => {
    const profile = makeProfile();
    const suggestions = buildPersonalizedSuggestions(profile);
    const goal = profile.goals[0];
    expect(goal).toBeDefined();
    expect(suggestions.some((s) => s.includes(goal!.name.toLowerCase()))).toBe(true);
  });

  it("все подсказки упоминают уровень ученика", () => {
    const profile = makeProfile();
    const suggestions = buildPersonalizedSuggestions(profile);
    for (const suggestion of suggestions) {
      expect(suggestion).toContain(profile.cefr.current);
    }
  });

  it("подсказки не пустые и их не больше четырёх", () => {
    const profile = makeProfile();
    const suggestions = buildPersonalizedSuggestions(profile);
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.length).toBeLessThanOrEqual(4);
  });

  it("работает и без целей (профиль без goals)", () => {
    const profile = makeProfile({ goals: [] });
    const suggestions = buildPersonalizedSuggestions(profile);
    expect(suggestions.length).toBeGreaterThan(0);
  });
});

describe("PersonalizedEmptyState", () => {
  it("приветствует ученика по имени и показывает его уровень", () => {
    const profile = makeProfile();
    render(<PersonalizedEmptyState profile={profile} onSuggestionSelect={vi.fn()} />);

    expect(screen.getByText(/Привет, Иван!/)).toBeInTheDocument();
    // Уровень назван во вводном абзаце («Твой уровень — B1. …»).
    expect(
      screen.getByText(new RegExp(`Твой уровень — ${profile.cefr.current}`)),
    ).toBeInTheDocument();
  });

  it("клик по подсказке подставляет её в поле ввода", () => {
    const profile = makeProfile();
    const onSelect = vi.fn();
    render(<PersonalizedEmptyState profile={profile} onSuggestionSelect={onSelect} />);

    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBeGreaterThan(0);
    fireEvent.click(buttons[0]);

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(typeof onSelect.mock.calls[0][0]).toBe("string");
    expect(onSelect.mock.calls[0][0].length).toBeGreaterThan(0);
  });

  it("подсказки персонализированы: содержат тему грамматики, а не общий текст", () => {
    const profile = makeProfile();
    render(<PersonalizedEmptyState profile={profile} onSuggestionSelect={vi.fn()} />);

    // Общая подсказка из старого EmptyState
    expect(screen.queryByText("Explain Present Perfect tense")).not.toBeInTheDocument();

    const current = profile.grammarPath.find((l) => l.state === "current")!;
    const topic = current.topics.find((t) => t.status === "none")!;
    expect(
      screen.getByText(new RegExp(topic.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))),
    ).toBeInTheDocument();
  });
});
