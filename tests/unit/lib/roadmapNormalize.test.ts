import { describe, expect, it } from "vitest";
import {
  inferRoadmapLessonKind,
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

describe("normalizeRoadmapUnits: формат практических юнитов", () => {
  it("сохраняет lessonKind от модели", () => {
    const units = normalizeRoadmapUnits([
      { title: "Введение", description: "Обзор", type: "intro", suggestedTopics: [] },
      {
        title: "At the airport: check-in",
        description: "Регистрация и вопросы на стойке.",
        type: "lesson",
        lessonKind: "practical",
        suggestedTopics: ["questions with can I", "polite requests"],
      },
      {
        title: "Итоговое повторение",
        description: "Смешанная практика.",
        type: "lesson",
        lessonKind: "review",
        suggestedTopics: ["airport", "hotel"],
      },
    ]);
    expect(units.map((u) => u.lessonKind)).toEqual(["grammar", "practical", "review"]);
  });

  it("выводит kind для старых планов: грамматика vs практическая ситуация", () => {
    expect(inferRoadmapLessonKind({ title: "Present Perfect", type: "lesson" })).toBe("grammar");
    expect(
      inferRoadmapLessonKind({
        title: "At the hotel: requests and problems",
        description: "Просим другой номер и решаем проблему.",
        suggestedTopics: ["polite requests", "complaints"],
        type: "lesson",
      }),
    ).toBe("practical");
    expect(
      inferRoadmapLessonKind({
        title: "Final review",
        description: "Повторяем весь курс.",
        suggestedTopics: ["mixed practice"],
        type: "lesson",
      }),
    ).toBe("review");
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

// ─── F8: аудит структуры плана ─────────────────────────────────
import { auditRoadmapStructure, isGrammarGoal } from "@/lib/roadmapNormalize";

const intro = () => ({
  title: "Введение",
  description: "Обзор",
  type: "intro" as const,
  suggestedTopics: [],
});
const practicalLesson = (title: string) => ({
  title,
  description: `Ситуация: ${title}`,
  type: "lesson" as const,
  lessonKind: "practical" as const,
  suggestedTopics: ["phrases"],
});
const grammarLesson = (title: string) => ({
  title,
  description: `Правило: ${title}`,
  type: "lesson" as const,
  lessonKind: "grammar" as const,
  suggestedTopics: ["rule"],
});
const reviewLesson = () => ({
  title: "Повторение",
  description: "Смешанная практика",
  type: "lesson" as const,
  lessonKind: "review" as const,
  suggestedTopics: ["review"],
});

describe("auditRoadmapStructure (F8)", () => {
  it("принимает сбалансированный план практической цели", () => {
    const issues = auditRoadmapStructure("improve travel skills", [
      intro(),
      practicalLesson("At the airport"),
      practicalLesson("At the hotel"),
      practicalLesson("Buying tickets"),
      practicalLesson("Cafe"),
      reviewLesson(),
    ]);
    expect(issues).toEqual([]);
  });

  it("бракует план без intro, короче 5 юнитов и без практики", () => {
    const issues = auditRoadmapStructure("improve travel skills", [
      practicalLesson("At the airport"),
      practicalLesson("At the hotel"),
    ]);
    expect(issues.join(" ")).toContain("intro");
    expect(issues.join(" ")).toContain("нужно 5–8");
  });

  it("бракует план, где грамматика занимает больше половины при практической цели", () => {
    const issues = auditRoadmapStructure("improve travel skills", [
      intro(),
      grammarLesson("Present Simple"),
      grammarLesson("Past Simple"),
      grammarLesson("Articles"),
      practicalLesson("At the airport"),
      reviewLesson(),
    ]);
    expect(issues.join(" ")).toContain("больше половины уроков");
  });

  it("не запрещает грамматику, когда цель сама грамматическая", () => {
    expect(isGrammarGoal("изучить Present Perfect")).toBe(true);
    const issues = auditRoadmapStructure("grammar for work: tenses", [
      intro(),
      grammarLesson("Present Perfect"),
      grammarLesson("Past Simple"),
      grammarLesson("Articles"),
      reviewLesson(),
    ]);
    expect(issues.join(" ")).not.toContain("больше половины");
  });
});

describe("normalizeRoadmapUnits: заголовок intro (F8)", () => {
  it("заменяет служебную метку intro на «Введение»", () => {
    const units = normalizeRoadmapUnits([
      { title: "intro", description: "Обзор цели", type: "intro", suggestedTopics: [] },
      lesson("At the airport", ["check-in"]),
    ]);
    expect(units[0].title).toBe("Введение");
  });

  it("превращает «intro: тема» в «Введение: тема»", () => {
    const units = normalizeRoadmapUnits([
      {
        title: "intro: Обзор путешествий",
        description: "Обзор цели",
        type: "intro",
        suggestedTopics: [],
      },
      lesson("At the airport", ["check-in"]),
    ]);
    expect(units[0].title).toBe("Введение: Обзор путешествий");
  });

  it("не трогает осмысленный заголовок intro", () => {
    const units = normalizeRoadmapUnits([
      {
        title: "Ваш план: путешествия",
        description: "Обзор цели",
        type: "intro",
        suggestedTopics: [],
      },
      lesson("At the airport", ["check-in"]),
    ]);
    expect(units[0].title).toBe("Ваш план: путешествия");
  });
});
