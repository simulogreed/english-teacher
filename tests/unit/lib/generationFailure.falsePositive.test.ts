import { describe, it, expect } from "vitest";
import { hasLessonGenerationFailure } from "@/lib/generationFailure";

/**
 * F2 (run-7), независимая проверка на ЛОЖНЫЕ срабатывания.
 * Детектор обязан ловить только маркер сбоя `startLesson`, а не слово
 * «ошибка» в объяснении урока (mistake/error — штатная тема B1).
 */
describe("hasLessonGenerationFailure: ложные срабатывания", () => {
  it("объяснение mistake/error в уроке не считается сбоем", () => {
    expect(
      hasLessonGenerationFailure([
        {
          type: "text",
          text: "Ошибка — это error, не бойся ошибаться: mistake и error — разные слова.",
        },
      ]),
    ).toBe(false);
  });

  it("обычный текст урока внутри tool-startLesson со словом «ошибка» — не сбой", () => {
    expect(
      hasLessonGenerationFailure([
        {
          type: "tool-startLesson",
          state: "output-available",
          input: { topic: "At the airport: check-in" },
          output: {
            parts: [
              {
                type: "tool-generateGrammarLesson",
                state: "output-available",
                output: {
                  title: "Past Simple",
                  ruleSummary: "Типичная ошибка — путать did и was.",
                  rules: [{ rule: "Ошибка в порядке слов:", example: "Did you go?" }],
                },
              },
              {
                type: "text",
                text: "Разберём частую ошибку: «I didn't went» — неверно, правильно «I didn't go».",
              },
              { type: "hidden-summary", text: "Урок собран: Past Simple" },
            ],
          },
        },
      ]),
    ).toBe(false);
  });

  it("пустые/мусорные части не роняют детектор", () => {
    expect(hasLessonGenerationFailure([])).toBe(false);
    expect(
      hasLessonGenerationFailure([
        null,
        undefined,
        42,
        { type: "step-start" },
        { type: "text", text: 7 },
      ]),
    ).toBe(false);
    expect(
      hasLessonGenerationFailure([
        { type: "tool-startLesson", state: "output-available", output: { parts: [] } },
        { type: "tool-startLesson", state: "output-available", output: null },
      ]),
    ).toBe(false);
  });
});
