import { describe, expect, it } from "vitest";
import { grammarSchema } from "@/agents/choreographer/schemas";
import { sanitizeGrammarLesson, type GrammarLesson } from "@/lib/lessonQuality";

function lessonWith(mistakes: GrammarLesson["commonMistakes"]): GrammarLesson {
  return {
    title: "Present Simple",
    subtitle: "Разбираем привычки и факты.",
    ruleSummary: "Subject + V1; для he/she/it добавляем -s.",
    rules: [
      {
        label: "Утверждение",
        formula: "Subject + V1",
        explanation: "Глагол стоит в начальной форме.",
        examples: [
          { sentence: "I work here.", translation: "Я работаю здесь." },
          { sentence: "They play tennis.", translation: "Они играют в теннис." },
        ],
      },
      {
        label: "He/she/it",
        formula: "Subject + V1 + s",
        explanation: "В третьем лице добавляем -s.",
        examples: [
          { sentence: "She works here.", translation: "Она работает здесь." },
          { sentence: "He plays tennis.", translation: "Он играет в теннис." },
        ],
      },
      {
        label: "Отрицание",
        formula: "Subject + do/does not + V1",
        explanation: "Используем do или does.",
        examples: [
          { sentence: "I do not work here.", translation: "Я здесь не работаю." },
          { sentence: "She does not work here.", translation: "Она здесь не работает." },
        ],
      },
    ],
    usageScenarios: [
      {
        situation: "Привычки",
        description: "Регулярные действия.",
        examples: [{ sentence: "I read every day.", translation: "Я читаю каждый день." }],
      },
      {
        situation: "Факты",
        description: "Общеизвестные истины.",
        examples: [
          { sentence: "Water boils at 100 degrees.", translation: "Вода кипит при 100 градусах." },
        ],
      },
    ],
    commonMistakes: mistakes,
    memoryHook: "He/she/it — не забудь -s.",
  };
}

describe("sanitizeGrammarLesson: итоговый контракт", () => {
  it("возвращает объект, который проходит grammarSchema", () => {
    const result = sanitizeGrammarLesson(lessonWith([]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(() => grammarSchema.parse(result.lesson)).not.toThrow();
    expect(result.lesson.commonMistakes).toBeUndefined();
  });

  it("не удаляет корректное исправление из-за совпадения по подстроке", () => {
    const result = sanitizeGrammarLesson(
      lessonWith([
        {
          mistake: "She go",
          correction: "She goes",
          why: "В третьем лице нужен -s.",
        },
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lesson.commonMistakes).toHaveLength(1);
  });
});
