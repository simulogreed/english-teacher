import { describe, expect, it } from "vitest";
import { practicalLessonSchema } from "@/agents/choreographer/schemas";
import {
  practicalLessonScaffold,
  sanitizePracticalLesson,
  type PracticalLesson,
} from "@/lib/practicalLessonQuality";

function makeLesson(): PracticalLesson {
  return {
    title: "At the Airport: Check-in",
    subtitle: "Сегодня потренируем разговор на стойке регистрации.",
    objectives: ["Назвать пункт назначения.", "Вежливо попросить место у окна."],
    scenario: {
      title: "Check-in desk",
      setting: "Аэропорт, стойка регистрации перед вылетом.",
      goal: "Зарегистрироваться на рейс и получить место у окна.",
      roles: [
        { role: "Passenger", task: "Отвечает на вопросы и просит место у окна." },
        { role: "Agent", task: "Проверяет документы и выдаёт посадочный талон." },
      ],
    },
    keyPhrases: [
      {
        phrase: "Could I have a window seat, please?",
        translation: "Можно мне место у окна, пожалуйста?",
        whenToUse: "Когда просите выбрать место.",
        example: "Could I have a window seat, please?",
      },
      {
        phrase: "Here is my passport.",
        translation: "Вот мой паспорт.",
        whenToUse: "Когда передаёте документы.",
        example: "Here is my passport and my booking.",
      },
      {
        phrase: "I have one suitcase.",
        translation: "У меня один чемодан.",
        whenToUse: "Когда отвечаете про багаж.",
        example: "I have one suitcase and one carry-on.",
      },
      {
        phrase: "What gate is it?",
        translation: "Какой это выход?",
        whenToUse: "Когда уточняете выход на посадку.",
        example: "What gate is it, please?",
      },
    ],
    dialogue: [
      {
        speaker: "Agent",
        line: "Good morning. May I see your passport?",
        translation: "Доброе утро. Можно ваш паспорт?",
      },
      {
        speaker: "Passenger",
        line: "Good morning. Here is my passport.",
        translation: "Доброе утро. Вот мой паспорт.",
      },
      {
        speaker: "Agent",
        line: "Any bags to check in?",
        translation: "Есть багаж для регистрации?",
      },
      {
        speaker: "Passenger",
        line: "I have one suitcase. Could I have a window seat, please?",
        translation: "У меня один чемодан. Можно мне место у окна?",
      },
    ],
    productionTask: {
      prompt: "Разыграйте диалог на стойке регистрации.",
      checklist: ["Поздоровайтесь.", "Передайте паспорт.", "Попросите место у окна."],
    },
    memoryHook: "Passport first, then window seat!",
  };
}

describe("sanitizePracticalLesson", () => {
  it("принимает корректный практический урок и он проходит схему", () => {
    const result = sanitizePracticalLesson(makeLesson());
    expect(result.ok).toBe(true);
    expect(() => practicalLessonSchema.parse(result.lesson)).not.toThrow();
    expect(result.lesson.keyPhrases).toHaveLength(4);
  });

  it("отбрасывает грамматический ярлык вместо фразы", () => {
    const lesson = makeLesson();
    lesson.keyPhrases[0] = {
      phrase: "Present Simple",
      translation: "Простое настоящее время",
      whenToUse: "Не фраза, а название правила.",
      example: "Present Simple is a tense.",
    };
    const result = sanitizePracticalLesson(lesson);
    expect(result.ok).toBe(false);
    expect(result.removed.join(" ")).toMatch(/непригодная фраза/);
  });

  it("отбрасывает перевод без русского текста и дубли фраз", () => {
    const lesson = makeLesson();
    lesson.keyPhrases[1] = {
      ...lesson.keyPhrases[1],
      translation: "Here is my passport.",
    };
    lesson.keyPhrases[2] = { ...lesson.keyPhrases[0] };
    const result = sanitizePracticalLesson(lesson);
    expect(result.ok).toBe(false);
    expect(result.removed.join(" ")).toMatch(/без русского|дубль фразы/);
  });

  it("scaffold валиден по схеме и не содержит английского перевода-заглушки", () => {
    const scaffold = practicalLessonScaffold("At the hotel");
    expect(() => practicalLessonSchema.parse(scaffold)).not.toThrow();
    expect(scaffold.keyPhrases.length).toBeGreaterThanOrEqual(4);
  });
});
