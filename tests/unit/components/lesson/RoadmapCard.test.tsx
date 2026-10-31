import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { RoadmapCard } from "@/components/lesson/RoadmapCard";

/**
 * RoadmapCard: карточка «план создан», рисуемая в чате после createRoadmap.
 */

describe("RoadmapCard: карточка созданного плана", () => {
  it("показывает цель, уровень и число юнитов", () => {
    render(
      <RoadmapCard
        goal="Свободный английский"
        level="intermediate"
        units={[
          { title: "Введение", description: "Зачем нужен план" },
          { title: "Tenses", description: "Времена глагола" },
          { title: "Итоговый тест", description: "Проверка знаний" },
        ]}
      />,
    );

    expect(screen.getByText("Учебный план готов!")).toBeInTheDocument();
    expect(screen.getByText("Свободный английский")).toBeInTheDocument();
    expect(screen.getByText(/Уровень: intermediate/)).toBeInTheDocument();
    expect(screen.getByText(/3 юнитов/)).toBeInTheDocument();
  });

  it("указывает, где посмотреть полный план", () => {
    render(
      <RoadmapCard goal="Grammar" level="A1" units={[{ title: "Intro", description: "Начало" }]} />,
    );

    expect(screen.getByText(/в панели справа/)).toBeInTheDocument();
  });
});
