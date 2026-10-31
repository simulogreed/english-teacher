import { describe, expect, it } from "vitest";

/**
 * Бюджет фокус-блока при экстремальном входе (validation-1, finding 3):
 * категория — произвольный текст модели, поэтому каждая капится как
 * конструкция; иначе 3 длинных категории съедали бюджет 400 и страховочная
 * обрезка отрезала инструкцию «…inside the live conversation itself».
 */

import { compose, type StudentContext } from "@/agents/choreographer/prompts/context";
import type { LearnerContext } from "@/types/learner-track";

const BASE = "You are Emma.";

const profile: StudentContext = {
  cefrLevel: "B1",
  weakAreas: [],
  currentTopicsInProgress: [],
  goals: [],
};

function focusBlock(output: string): string {
  const index = output.indexOf("\n\n## ТЕКУЩИЙ ФОКУС");
  return index === -1 ? "" : output.slice(index + 2);
}

describe("formatProfile: кап категорий держит инструкцию блока", () => {
  it("3 категории по 500 символов → блок ≤400 и инструкция не отрезана", () => {
    const learner: LearnerContext = {
      recentErrorCategories: [
        `${"Very long category description here ".repeat(20)}!`,
        `${"Another extremely verbose mistake category ".repeat(20)}!`,
        `${"Yet another long-winded grammar mistake kind ".repeat(20)}!`,
      ],
    };
    const block = focusBlock(compose(BASE, { profile: { ...profile, learner } }));

    expect(block.length).toBeLessThanOrEqual(400);
    // Требование живой беседы всегда должно доходить до модели.
    expect(block).toContain("live conversation itself");
    expect(block).toContain("never as an exercise");
    // Категории капнуты как конструкция, а не выброшены целиком.
    expect(block).toContain("Very long category description here");
  });

  it("3 длинные категории + конструкт в капе + слово → ≤400 и инструкция цела", () => {
    const learner: LearnerContext = {
      recentErrorCategories: [
        "Category one ".repeat(45),
        "Category two ".repeat(45),
        "Category three ".repeat(45),
      ],
      focusCategory: "Category one",
      focusConstruct: "The construction ".repeat(6) + "end",
      recallWord: "commitment",
    };
    // Блок с «жадным» набором данных, который раньше обрезался по 400 и
    // терял хвост инструкции.
    const block = focusBlock(compose(BASE, { profile: { ...profile, learner } }));
    expect(block.length).toBeLessThanOrEqual(400);
    expect(block).toContain("live conversation itself");
    expect(block).toContain("never as an exercise or a drill");
    expect(block).toContain("commitment");
  });
});
