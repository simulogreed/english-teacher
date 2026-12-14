import { describe, expect, it } from "vitest";
import { buildQuizPrompt } from "@/agents/choreographer/prompts/quiz";

describe("buildQuizPrompt: фокус roadmap-юнита", () => {
  it("для вопросов и отрицаний требует минимум 5 соответствующих заданий", () => {
    const prompt = buildQuizPrompt({
      topic: "Глагол to be (Present Simple), вопросы и отрицания",
      level: "A1",
      words: ["be ready"],
      ruleSummary: "I am; he is; they are",
      scope: "Тренируем вопросительные и отрицательные формы",
      focus: "вопросы и отрицания",
    });
    expect(prompt).toContain("FOCUS");
    expect(prompt).toContain("at least 5");
    expect(prompt).toContain("question forms, negatives or short answers");
    expect(prompt).toContain("LESSON SCOPE");
  });

  it("для типичных ошибок требует correction-задания", () => {
    const prompt = buildQuizPrompt({
      topic: "Глагол to be (Present Simple), типичные ошибки",
      level: "A1",
      focus: "типичные ошибки",
    });
    expect(prompt).toContain("at least 3 questions");
    expect(prompt).toContain("correct a typical mistake");
  });

  it("для повторения требует смешать типы заданий", () => {
    const prompt = buildQuizPrompt({
      topic: "Глагол to be (Present Simple), смешанная практика",
      level: "A1",
      focus: "смешанная практика",
    });
    expect(prompt).toContain("mix at least 4 task types");
  });
});
