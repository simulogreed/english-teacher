import { describe, expect, it } from "vitest";

/**
 * Learner-контекст в системном промпте (F2), AC-2: блок `## ТЕКУЩИЙ ФОКУС`
 * при 10 разных категориях содержит не более 3 категорий и не более 400
 * символов; данных нет — блока нет вовсе (ни заголовка, ни «нет данных»).
 * Проверяется на выходе compose, как его видит модель.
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

/** Хвост промпта после STUDENT CONTEXT — собственно добавленный блок (если есть). */
function focusBlock(output: string): string {
  const index = output.indexOf("\n\n## ТЕКУЩИЙ ФОКУС");
  return index === -1 ? "" : output.slice(index + 2);
}

describe("formatProfile: блок ТЕКУЩИЙ ФОКУС (AC-2)", () => {
  it("10 разных категорий → не более 3 категорий и ≤400 символов", () => {
    const learner: LearnerContext = {
      recentErrorCategories: Array.from({ length: 10 }, (_, i) => `Category ${i + 1}`),
    };
    const output = compose(BASE, { profile: { ...profile, learner } });

    const block = focusBlock(output);
    expect(block).toContain("## ТЕКУЩИЙ ФОКУС");
    for (let i = 1; i <= 3; i++) {
      expect(block).toContain(`Category ${i}`);
    }
    for (let i = 4; i <= 10; i++) {
      expect(block).not.toContain(`Category ${i}`);
    }
    expect(block.length).toBeLessThanOrEqual(400);
  });

  it("нет learner-данных → блока нет вовсе", () => {
    const output = compose(BASE, { profile });
    expect(output).not.toContain("ТЕКУЩИЙ ФОКУС");
    expect(output).not.toContain("no data");
    expect(output).not.toContain("нет данных");
  });

  it("пустой learner (категории []) → блока нет вовсе", () => {
    const output = compose(BASE, {
      profile: { ...profile, learner: { recentErrorCategories: [] } },
    });
    expect(focusBlock(output)).toBe("");
  });

  it("фокус и due-слово попадают в блок с требованием живой беседы", () => {
    const learner: LearnerContext = {
      recentErrorCategories: ["Irregular verb"],
      focusCategory: "Irregular verb",
      focusConstruct: "I went to school",
      recallWord: "commit",
    };
    const block = focusBlock(compose(BASE, { profile: { ...profile, learner } }));

    expect(block).toContain("`I went to school`");
    expect(block).toContain('"commit"');
    // Сквозное требование: верни в разговор естественно, а не «прогони упражнение».
    expect(block).toContain("live conversation itself");
    expect(block).toContain("never as an exercise");
  });

  it("реалистичный полный блок (3 категории + длинная конструкция + слово) ≤400 и инструкция цела", () => {
    // Граница бюджета по слоям: кап конструкции (90) + 3 категории от модели.
    // Страховка-обрезка не должна съедать требование «вплести в живой разговор».
    const learner: LearnerContext = {
      recentErrorCategories: [
        "Third person singular verb form",
        "Definite and indefinite articles",
        "Past simple irregular verbs",
      ],
      focusCategory: "Past simple irregular verbs",
      focusConstruct: "I went to the café after work and met my old classmate there",
      recallWord: "commitment",
    };
    const block = focusBlock(compose(BASE, { profile: { ...profile, learner } }));

    expect(block.length).toBeLessThanOrEqual(400);
    expect(block).not.toContain("…");
    expect(block).toContain("live conversation itself");
  });

  it("длинная конструкция укорачивается, но бюджет блока держится", () => {
    const learner: LearnerContext = {
      focusConstruct: "correct ".repeat(40) + "end",
    };
    const block = focusBlock(compose(BASE, { profile: { ...profile, learner } }));
    expect(block.length).toBeLessThanOrEqual(400);
    expect(block).toContain("…");
  });

  it("студенческий контекст без learner не менялся (F1-инвариант)", () => {
    const output = compose(BASE, { profile: { ...profile, gender: "male" } });
    expect(output).toContain("STUDENT CONTEXT: Student is at B1 level.");
    expect(output).toContain("Student gender: male");
  });
});
