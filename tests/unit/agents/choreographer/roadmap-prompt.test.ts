import { describe, expect, it } from "vitest";
import { buildRoadmapPrompt } from "@/agents/choreographer/prompts/roadmap";

const prompt = buildRoadmapPrompt({
  goal: "улучшить навыки путешествий для достижения B1",
  level: "beginner",
  cefrLevel: "A2",
}).replace(/\s+/g, " ");

describe("buildRoadmapPrompt: структура, CEFR и домен цели (AC-F4-2)", () => {
  it("передаёт фактический CEFR и различает его с целевым уровнем", () => {
    expect(prompt).toContain("CEFR A2");
    expect(prompt).toMatch(/cefrLevel .*CURRENT level/i);
    expect(prompt).toMatch(/NOT the target level/i);
    expect(prompt).toMatch(/Never write "beginner" in cefrLevel/i);
  });

  it("требует ровно один intro первым, 5-8 юнитов и последний юнит — lesson", () => {
    expect(prompt).toMatch(/exactly 5-8 units/i);
    expect(prompt).toMatch(/EXACTLY ONE "intro" FIRST/i);
    expect(prompt).toMatch(/There is no final test unit/i);
    expect(prompt).toMatch(/The LAST unit is a regular "lesson"/i);
    expect(prompt).not.toMatch(/EXACTLY ONE "test" LAST/i);
  });

  it("требует реальную тему цели, а не чистую грамматику", () => {
    expect(prompt).toMatch(/GOAL DOMAIN/i);
    expect(prompt).toMatch(/airport, hotel, directions, tickets, cafe/i);
    expect(prompt).toMatch(/at most HALF/i);
  });

  it("для темы из Grammar Path запрещает подменять её другими целями", () => {
    const sourcePrompt = buildRoadmapPrompt({
      goal: "изучить грамматическую тему «Глагол to be»",
      level: "A1",
      cefrLevel: "A1",
      sourceTopic: "Глагол to be (Present Simple)",
    }).replace(/\s+/g, " ");
    expect(sourcePrompt).toContain("SOURCE GRAMMAR TOPIC");
    expect(sourcePrompt).toContain("ALL lesson units must stay inside this exact grammar topic");
    expect(sourcePrompt).toContain("Do NOT replace this topic with travel");
  });

  it("требует русское описание и короткий title без дублей", () => {
    expect(prompt).toMatch(/description .*IN RUSSIAN/i);
    expect(prompt).toMatch(/No duplicate or overlapping topics/i);
  });
});
