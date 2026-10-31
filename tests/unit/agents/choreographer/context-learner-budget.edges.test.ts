import { describe, expect, it } from "vitest";

/**
 * Крайние входы бюджета фокус-блока (AC-2, validation-1 finding 3) сверх уже
 * закрытых «3 категории по 500 символов»: 10 категорий (лимит 3) вперемешку с
 * пустыми строками и одним длинным полем — инструкция блока обязана выжить,
 * блок обязан уложиться в 400 символов.
 */

import { compose, type StudentContext } from "@/agents/choreographer/prompts/context";
import type { LearnerContext } from "@/types/learner-track";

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

describe("formatProfile: крайние входы фокус-блока", () => {
  it("10 категорий с пустыми строками → ≤3 категорий, блок ≤400, инструкция цела", () => {
    const learner: LearnerContext = {
      recentErrorCategories: [
        "",
        "   ",
        "Irregular verb",
        "",
        `${"Long tailing category text ".repeat(15)}`,
        "Third past simple",
        "",
        "Articles",
        "  ",
        "Prepositions",
      ],
      focusConstruct: "I went to school",
      recallWord: "commitment",
    };
    const block = focusBlock(compose("You are Emma.", { profile: { ...profile, learner } }));

    expect(block.length).toBeLessThanOrEqual(400);
    expect(block).toContain("live conversation itself");
    expect(block).toContain("never as an exercise or a drill");
    expect(block).toContain("Irregular verb");
    expect(block).toContain("`I went to school`");
    expect(block).toContain("commitment");
    // Никакой пустой элемент не попал в блок как строка «, ,».
    expect(block).not.toMatch(/,\s*,/);
    expect(block).not.toMatch(/:\s*,/);
  });

  it("только пустые категории → блока нет, инструкция не появляется «из воздуха»", () => {
    const learner: LearnerContext = { recentErrorCategories: ["", "   ", "\n"] };
    const output = compose("You are Emma.", { profile: { ...profile, learner } });
    expect(focusBlock(output)).toBe("");
  });
});
