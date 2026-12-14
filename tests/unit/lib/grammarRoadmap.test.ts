import { describe, expect, it } from "vitest";
import { buildGrammarPathRoadmap } from "@/lib/grammarRoadmap";

describe("buildGrammarPathRoadmap", () => {
  it("строит предсказуемый каркас из темы профиля", () => {
    const roadmap = buildGrammarPathRoadmap("Глагол to be (Present Simple)");
    expect(roadmap.goal).toContain("Глагол to be");
    expect(roadmap.units).toHaveLength(6);
    expect(roadmap.units[0].type).toBe("intro");
    expect(roadmap.units.slice(1).every((unit) => unit.title.includes("Глагол to be"))).toBe(true);
    expect(roadmap.units.at(-1)?.lessonKind).toBe("review");
    expect(roadmap.units.every((unit) => unit.lessonKind !== "practical")).toBe(true);
  });

  it("включает описание темы в scope юнитов", () => {
    const roadmap = buildGrammarPathRoadmap(
      "Past Simple",
      "A2",
      "Правильные и неправильные глаголы",
    );
    expect(roadmap.units[1].description).toContain("Правильные и неправильные глаголы");
    expect(roadmap.units[1].suggestedTopics).toEqual(["Past Simple", "формы и структура"]);
  });
});
