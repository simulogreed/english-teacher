import { describe, expect, it } from "vitest";
import {
  normalizeCefrLevel,
  normalizeRoadmap,
  normalizeRoadmapUnits,
  toRoadmapLevel,
} from "@/lib/roadmapNormalize";

const lesson = (title: string, suggestedTopics: string[] = []) => ({
  title,
  description: `Описание: ${title}`,
  type: "lesson" as const,
  suggestedTopics,
});

describe("normalizeRoadmapUnits: структура плана (AC-F4-1)", () => {
  it("без intro добавляет «Введение» первым, с пустыми topics и in_progress", () => {
    const units = normalizeRoadmapUnits([
      lesson("At the airport", ["check-in"]),
      lesson("At the hotel", ["requests"]),
    ]);

    expect(units).toHaveLength(3);
    expect(units[0]).toMatchObject({
      type: "intro",
      title: "Введение",
      suggestedTopics: [],
      order: 0,
      status: "in_progress",
    });
  });

  it("не добавляет итоговый тест: последний юнит — обычный lesson", () => {
    const units = normalizeRoadmapUnits([
      { title: "Введение", description: "Обзор", type: "intro", suggestedTopics: [] },
      lesson("At the airport", ["check-in"]),
      lesson("At the hotel", ["requests"]),
    ]);

    expect(units).toHaveLength(3);
    expect(units.map((u) => u.type)).toEqual(["intro", "lesson", "lesson"]);
    expect(units.at(-1)).toMatchObject({
      title: "At the hotel",
      order: 2,
      status: "pending",
    });
  });

  it("выбрасывает уже существующий test-юнит (старые планы после reload)", () => {
    const units = normalizeRoadmapUnits([
      { title: "Введение", description: "Обзор", type: "intro", suggestedTopics: [] },
      lesson("At the airport", ["check-in"]),
      { title: "Итоговый тест", description: "Тест", type: "test", suggestedTopics: ["airport"] },
    ]);

    expect(units.map((u) => u.title)).toEqual(["Введение", "At the airport"]);
    expect(units.some((u) => u.type === "test")).toBe(false);
  });

  it("без единого юнита всё равно оставляет ровно один intro", () => {
    const units = normalizeRoadmapUnits([
      { title: "Итоговый тест", description: "Тест", type: "test", suggestedTopics: [] },
    ]);

    expect(units).toHaveLength(1);
    expect(units[0].type).toBe("intro");
  });

  it("удаляет дубли lesson по нормализованному title", () => {
    const units = normalizeRoadmapUnits([
      { title: "Введение", description: "Обзор", type: "intro", suggestedTopics: [] },
      lesson("Hotel: check-in"),
      lesson("hotel check in"),
      lesson("Directions"),
    ]);

    const titles = units.map((u) => u.title);
    expect(titles.filter((t) => /hotel/i.test(t))).toHaveLength(1);
    expect(titles).toEqual(["Введение", "Hotel: check-in", "Directions"]);
  });

  it("обрезает план до 8 юнитов: intro + до 7 lessons", () => {
    const units = normalizeRoadmapUnits(
      Array.from({ length: 10 }, (_, i) => lesson(`Topic ${i + 1}`)),
    );

    expect(units).toHaveLength(8);
    expect(units[0].type).toBe("intro");
    expect(units[1].title).toBe("Topic 1");
    expect(units.at(-1)?.title).toBe("Topic 7");
    expect(units.at(-1)?.type).toBe("lesson");
  });

  it("перенумеровывает order и оставляет in_progress только у первого", () => {
    const units = normalizeRoadmapUnits([
      { title: "Введение", description: "Обзор", type: "intro", suggestedTopics: [] },
      lesson("A"),
      lesson("B"),
    ]);

    expect(units.map((u) => u.order)).toEqual([0, 1, 2]);
    expect(units.map((u) => u.status)).toEqual(["in_progress", "pending", "pending"]);
  });

  it("оставляет ровно один intro даже при дублях", () => {
    const units = normalizeRoadmapUnits([
      { title: "Введение", description: "Обзор", type: "intro", suggestedTopics: ["x"] },
      lesson("A"),
      { title: "Введение 2", description: "Ещё", type: "intro", suggestedTopics: [] },
      { title: "Тест", description: "Тест", type: "test", suggestedTopics: ["A"] },
    ]);

    expect(units.filter((u) => u.type === "intro")).toHaveLength(1);
    expect(units.some((u) => u.type === "test")).toBe(false);
    expect(units[0].suggestedTopics).toEqual([]);
  });
});

describe("normalizeRoadmap: CEFR (AC-F4-1)", () => {
  it("приводит cefrLevel к коду CEFR и не оставляет beginner", () => {
    const roadmap = normalizeRoadmap({
      goal: "Travel B1",
      level: "beginner" as const,
      cefrLevel: "beginner",
      units: [lesson("At the airport")],
    });

    expect(roadmap.cefrLevel).toBe("A2");
    expect(roadmap.units[0].type).toBe("intro");
  });

  it("нормализует строчный код и мусор вокруг него", () => {
    expect(normalizeCefrLevel("a2")).toBe("A2");
    expect(normalizeCefrLevel("current: b1")).toBe("B1");
    expect(normalizeCefrLevel("unknown")).toBeUndefined();
  });

  it("toRoadmapLevel детерминированно маппит CEFR в enum", () => {
    expect(toRoadmapLevel(undefined, "A2")).toBe("beginner");
    expect(toRoadmapLevel(undefined, "B1")).toBe("intermediate");
    expect(toRoadmapLevel(undefined, "C1")).toBe("advanced");
    expect(toRoadmapLevel("advanced", "A2")).toBe("advanced");
  });
});
