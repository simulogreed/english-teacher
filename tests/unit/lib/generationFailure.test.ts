import { describe, it, expect } from "vitest";
import { hasLessonGenerationFailure } from "@/lib/generationFailure";

/**
 * F2 (run-7): сбой генерации урока определяется по тексту-заглушке, в том
 * числе внутри вложенных частей tool-startLesson.
 */

const FAILURE = "Извините, произошла ошибка при генерации урока: No output generated.";

describe("hasLessonGenerationFailure", () => {
  it("текст-заглушка верхнего уровня → сбой", () => {
    expect(hasLessonGenerationFailure([{ type: "text", text: FAILURE }])).toBe(true);
  });

  it("текст-заглушка внутри output.parts tool-startLesson → сбой", () => {
    expect(
      hasLessonGenerationFailure([
        {
          type: "tool-startLesson",
          state: "output-available",
          output: { parts: [{ type: "text", text: FAILURE }] },
        },
      ]),
    ).toBe(true);
  });

  it("текст про отозванный квиз — не сбой урока (F5-путь)", () => {
    expect(
      hasLessonGenerationFailure([
        {
          type: "text",
          text: "Не удалось собрать корректный квиз по уроку — нажмите «Пройти тест», чтобы попробовать ещё раз.",
        },
      ]),
    ).toBe(false);
  });

  it("обычный урок и посторонние части → не сбой", () => {
    expect(
      hasLessonGenerationFailure([
        { type: "text", text: "Отлично! Урок по Present Perfect готов! Начнём!" },
        { type: "tool-generateGrammarLesson", state: "output-available", output: { rules: [] } },
        { type: "step-start" },
        null,
      ]),
    ).toBe(false);
  });
});
