import { describe, expect, it } from "vitest";
import { buildPracticalLessonPrompt } from "@/agents/choreographer/prompts/practical";
import { buildPracticalQuizPrompt } from "@/agents/choreographer/prompts/quiz";

describe("buildPracticalLessonPrompt", () => {
  it("требует фразы, диалог и продуктивное задание, а не грамматическую лекцию", () => {
    const prompt = buildPracticalLessonPrompt({
      topic: "airport check-in",
      level: "A2",
      scope: "Register for a flight and answer check-in questions",
    });
    expect(prompt).toContain("KEY PHRASES (4-8)");
    expect(prompt).toContain("DIALOGUE (4-10 lines)");
    expect(prompt).toContain("PRODUCTION TASK");
    expect(prompt).toContain("Do not turn the lesson into a general grammar overview");
    expect(prompt).toContain("Register for a flight and answer check-in questions");
  });

  it("понимает CEFR-код и включает подходящую сложность", () => {
    expect(buildPracticalLessonPrompt({ topic: "hotel", level: "A1" })).toContain(
      "short high-frequency phrases",
    );
    expect(buildPracticalLessonPrompt({ topic: "negotiation", level: "C1" })).toContain(
      "register, politeness and natural alternatives",
    );
  });

  it("поддерживает режим review", () => {
    const prompt = buildPracticalLessonPrompt({
      topic: "travel review",
      level: "B1",
      review: true,
    });
    expect(prompt).toContain("MODE: REVIEW");
    expect(prompt).toContain("do not introduce a large new theory block");
  });
});

describe("buildPracticalQuizPrompt", () => {
  it("проверяет выбор фразы в ситуации, а не формулы", () => {
    const prompt = buildPracticalQuizPrompt({
      topic: "airport check-in",
      level: "A2",
      scope: "check-in desk",
      scenario: "At the check-in desk",
      phrases: ["Could I have a window seat?", "Here is my passport."],
    });
    expect(prompt).toContain("communicative choices in the situation");
    expect(prompt).toContain("Could I have a window seat?");
    expect(prompt).toContain("Do NOT ask about grammar formulas");
  });
});
