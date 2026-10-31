import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { VocabularyStats } from "@/components/vocabulary/VocabularyStats";

const stats = (dueToday: number) => ({
  total: 10,
  mastered: 3,
  inProgress: 4,
  toReview: 5,
  addedThisWeek: 2,
  dueToday,
});

describe("VocabularyStats: карточка «К повторению»", () => {
  it("показывает счётчик due-слов и кнопку запуска повторения", () => {
    const onStartDuePractice = vi.fn();

    render(<VocabularyStats stats={stats(6)} onStartDuePractice={onStartDuePractice} />);

    const card = screen.getByText("К повторению").parentElement!;
    expect(card.textContent).toContain("6words");
    expect(screen.getByText("Пора повторить сегодня")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(onStartDuePractice).toHaveBeenCalledTimes(1);
  });

  it("без due-слов — «Всё повторено» и без кнопки", () => {
    render(<VocabularyStats stats={stats(0)} onStartDuePractice={() => {}} />);

    expect(screen.getByText("Всё повторено")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Повторить" })).toBeNull();
  });

  it("без обработчика кнопка не рендерится, карточка остаётся", () => {
    render(<VocabularyStats stats={stats(3)} />);

    expect(screen.getByText("К повторению")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Повторить" })).toBeNull();
  });
});
