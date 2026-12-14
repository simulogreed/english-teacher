import { describe, expect, it } from "vitest";
import { TOPIC_TEMPLATES, findTopicDescription } from "@/lib/topicDescriptions";

describe("findTopicDescription: точный scope без ложных подстрок", () => {
  it("находит точное описание темы", () => {
    const topic = TOPIC_TEMPLATES.B1.find((t) => t.name === "Present Perfect: введение")!;
    expect(findTopicDescription("Present Perfect: введение", "B1")).toBe(topic.description);
  });

  it("не сужает generic Past Simple до темы про -ed", () => {
    // «Past Simple» — не «Past Simple: правильные глаголы». Два подходящих
    // подпункта делают выбор неоднозначным, поэтому scope не подставляется.
    expect(findTopicDescription("Past Simple", "A2")).toBeUndefined();
    expect(findTopicDescription("Past Simple")).toBeUndefined();
  });

  it("понимает однозначный prefix «Тема: подтема»", () => {
    expect(findTopicDescription("Present Perfect", "B1")).toContain("Связь прошлого с настоящим");
  });

  it("учитывает CEFR/enum-уровень", () => {
    expect(findTopicDescription("Past Continuous", "B1")).toContain("Действие в процессе");
    // Неоднозначный generic-запрос не подтягивает тему из другого уровня.
    expect(findTopicDescription("Present Perfect", "C1")).toBeUndefined();
  });

  it("исправляет опечатку и дубликат описания C1/C2", () => {
    const all = Object.values(TOPIC_TEMPLATES).flat();
    expect(all.some((t) => t.name.includes("Исчисляемые и неисчисляемые"))).toBe(true);
    const c1 = all.find((t) => t.name === "Видо-временная система: комплексный обзор")!;
    const c2 = all.find((t) => t.name === "Аспектуальные нюансы")!;
    expect(c1.description).not.toBe(c2.description);
  });
});
