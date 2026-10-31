import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { RoadmapPanel } from "@/components/RoadmapPanel";
import type { Roadmap } from "@/types/roadmap";

/**
 * RoadmapPanel: план в боковой панели — цель, прогресс, юниты в порядке
 * order, кнопки действий только у активного юнита.
 */

function makeRoadmap(patch: Partial<Roadmap> = {}): Roadmap {
  const now = new Date().toISOString();
  return {
    id: "r1",
    chatId: "c1",
    goal: "Свободный английский",
    level: "intermediate",
    createdAt: now,
    updatedAt: now,
    units: [
      {
        id: "u1",
        title: "Введение",
        description: "Зачем нужен план",
        suggestedTopics: [],
        order: 0,
        status: "completed",
        type: "intro",
      },
      {
        id: "u2",
        title: "Tenses",
        description: "Времена глагола",
        suggestedTopics: ["present perfect"],
        order: 1,
        status: "in_progress",
        type: "lesson",
      },
      {
        id: "u3",
        title: "Итоговое повторение",
        description: "Практика по цели",
        suggestedTopics: ["review"],
        order: 2,
        status: "pending",
        type: "lesson",
      },
    ],
    ...patch,
  };
}

const noop = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
});

function renderPanel(props: Partial<Parameters<typeof RoadmapPanel>[0]> = {}) {
  return render(
    <RoadmapPanel
      roadmap={makeRoadmap()}
      activeUnitId="u2"
      collapsed={false}
      onToggleCollapse={noop}
      {...props}
    />,
  );
}

describe("RoadmapPanel: содержимое", () => {
  it("показывает цель, прогресс и все юниты в порядке order", () => {
    renderPanel();

    expect(screen.getByText("Свободный английский")).toBeInTheDocument();
    expect(screen.getByText("1/3 завершено")).toBeInTheDocument();
    expect(screen.getByText(/1\. Введение/)).toBeInTheDocument();
    expect(screen.getByText(/2\. Tenses/)).toBeInTheDocument();
    expect(screen.getByText(/3\. Итоговое повторение/)).toBeInTheDocument();
    expect(screen.getByText("Времена глагола")).toBeInTheDocument();
  });

  it("юниты сортируются по order, а не по порядку в массиве", () => {
    const scrambled = makeRoadmap();
    scrambled.units = [scrambled.units[2], scrambled.units[0], scrambled.units[1]];
    renderPanel({ roadmap: scrambled });

    const texts = screen.getAllByText(/^\d+\.\s/).map((el) => el.textContent);
    expect(texts[0]).toContain("1. Введение");
    expect(texts[1]).toContain("2. Tenses");
    expect(texts[2]).toContain("3. Итоговое повторение");
  });
});

describe("RoadmapPanel: свёрнутая панель", () => {
  it("в свёрнутом виде — только кнопка разворота, юниты скрыты", () => {
    renderPanel({ collapsed: true });

    expect(screen.queryByText(/Tenses/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Развернуть план"));
    expect(noop).toHaveBeenCalledTimes(1);
  });

  it("развёрнутая панель сворачивается кнопкой", () => {
    renderPanel();

    fireEvent.click(screen.getByTitle("Свернуть план"));
    expect(noop).toHaveBeenCalledTimes(1);
  });
});

describe("RoadmapPanel: кнопки действий активного юнита", () => {
  it("у урока кнопка «Следующий юнит →» зовёт onAdvanceLesson", () => {
    const onAdvanceLesson = vi.fn();
    renderPanel({ onAdvanceLesson });

    fireEvent.click(screen.getByRole("button", { name: "Следующий юнит →" }));
    expect(onAdvanceLesson).toHaveBeenCalledTimes(1);
  });

  it("у intro-юнита кнопка «Далее →» зовёт onAdvanceFromIntro", () => {
    const onAdvanceFromIntro = vi.fn();
    const roadmap = makeRoadmap();
    roadmap.units = roadmap.units.map((u) =>
      u.id === "u1" ? { ...u, status: "in_progress" as const } : u,
    );
    renderPanel({ roadmap, activeUnitId: "u1", onAdvanceFromIntro });

    fireEvent.click(screen.getByRole("button", { name: "Далее →" }));
    expect(onAdvanceFromIntro).toHaveBeenCalledTimes(1);
  });

  it("все кнопки действий имеют видимый focus-ring (DESIGN.md §4)", () => {
    const cases: Array<{ name: string; unitId: string }> = [
      { name: "Далее →", unitId: "u1" },
      { name: "Следующий юнит →", unitId: "u2" },
    ];
    for (const { name, unitId } of cases) {
      const roadmap = makeRoadmap();
      roadmap.units = roadmap.units.map((u) =>
        u.id === unitId ? { ...u, status: "in_progress" as const } : u,
      );
      const { unmount } = render(
        <RoadmapPanel
          roadmap={roadmap}
          activeUnitId={unitId}
          collapsed={false}
          onToggleCollapse={noop}
          onAdvanceFromIntro={noop}
          onAdvanceLesson={noop}
        />,
      );
      const button = screen.getByRole("button", { name });
      expect(button.className).toContain("focus-visible:outline-2");
      expect(button.className).toContain("focus-visible:outline-offset-2");
      expect(button.className).toContain("focus-visible:outline-accent");
      unmount();
    }
  });

  it("неактивные юниты не показывают кнопок действий", () => {
    renderPanel({ onAdvanceLesson: noop });

    // Кнопки действий есть только у активного u2; u1 и u3 молчат.
    expect(screen.queryByRole("button", { name: "Далее →" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Следующий юнит →" })).toHaveLength(1);
  });

  it("у урока кнопка «Следующий юнит →» всегда активна", () => {
    const onAdvanceLesson = vi.fn();
    renderPanel({ onAdvanceLesson });

    const button = screen.getByRole("button", { name: "Следующий юнит →" });
    expect(button).toBeEnabled();
    expect(button.className).not.toContain("disabled:cursor-not-allowed");

    fireEvent.click(button);
    expect(onAdvanceLesson).toHaveBeenCalledTimes(1);
  });
});
