import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { RoadmapPanel } from "@/components/RoadmapPanel";
import type { Roadmap } from "@/lib/roadmap";

/**
 * F2 (run-7): после сбоя генерации юнит получает status "failed" — ученику
 * нужен видимый путь повтора, иначе план застревает без выхода.
 * Проверяем панель напрямую: реальный ChatCard-мок useRoadmap не
 * перерисовывается от мутации стора, поэтому цепочку «settle → failed →
 * кнопка» проверяем на уровне панели + wiring в ChatCard.
 */
function roadmapWith(status: "in_progress" | "failed"): Roadmap {
  return {
    id: "rm-retry",
    chatId: "chat-retry",
    goal: "Свободный английский",
    level: "intermediate",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    units: [
      {
        id: "u1",
        title: "At the airport: check-in",
        description: "Лексика аэропорта",
        suggestedTopics: ["check-in"],
        order: 0,
        status,
        type: "lesson",
      },
    ],
  } as Roadmap;
}

function renderPanel(status: "in_progress" | "failed", onRetryUnit = vi.fn()) {
  render(
    <RoadmapPanel
      roadmap={roadmapWith(status)}
      activeUnitId="u1"
      onAdvanceFromIntro={vi.fn()}
      onAdvanceLesson={vi.fn()}
      onRetryUnit={onRetryUnit}
      collapsed={false}
      onToggleCollapse={vi.fn()}
    />,
  );
  return onRetryUnit;
}

describe("RoadmapPanel: retry после сбоя генерации (F2)", () => {
  it("failed-юнит показывает «Генерация не удалась» и кнопку «Повторить»", () => {
    const onRetry = renderPanel("failed");

    expect(screen.getByText("Генерация не удалась")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Повторить" });
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("in_progress-юнит кнопки повтора не показывает", () => {
    renderPanel("in_progress");
    expect(screen.queryByRole("button", { name: "Повторить" })).toBeNull();
  });
});
