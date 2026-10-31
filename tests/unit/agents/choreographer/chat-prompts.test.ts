import { describe, expect, it } from "vitest";

/**
 * Сквозное требование к персоне Emma (F3, AC-9/AC-13/AC-14): промпт должен
 * нести смысловые инварианты «живого собеседника», а не дословные фразы.
 * Проверяем наличие правила, а не формулировку: пробелы/переносы нормализуем.
 */

import { CHAT_PERSONALITY_PROMPT } from "@/agents/choreographer/prompts/chat";

const prompt = CHAT_PERSONALITY_PROMPT.replace(/\s+/g, " ");

describe("CHAT_PERSONALITY_PROMPT: живая беседа", () => {
  it("требует один вопрос-задание в конце и запрещает второй (AC-9)", () => {
    expect(prompt).toMatch(/exactly ONE/i);
    expect(prompt).toMatch(/question/i);
    expect(prompt).toMatch(/no second question/i);
  });

  it("требует вопрос не короче 4 слов (AC-9)", () => {
    expect(prompt).toMatch(/at least 4 words/i);
  });

  it("требует самостоятельного шага при пассивном ученике (AC-13)", () => {
    expect(prompt).toMatch(/passive/i);
    expect(prompt).toMatch(/YOU take the next step/i);
    // Встречная заглушка «что хочешь делать?» — только как запрещённый пример.
    expect(prompt).toMatch(/never with "What would you like to do\?"/i);
  });

  it("реакция на содержание прежде учебности (AC-14)", () => {
    expect(prompt).toMatch(/React to WHAT the student said first/i);
    expect(prompt).toMatch(/and only then/i);
  });

  it("коррекция через recast, без блока «ошибка → правило» (AC-14)", () => {
    expect(prompt).toMatch(/recast/i);
    expect(prompt).toMatch(/No "mistake.*rule" blocks/i);
  });

  it("ограничивает длину: ≤3 абзаца и один абзац-объяснение (AC-14)", () => {
    expect(prompt).toMatch(/at most 3 paragraphs/i);
    expect(prompt).toMatch(/one sentence at most/i);
  });

  it("опора на детали текущего чата, а не «с чистого листа» (AC-14)", () => {
    expect(prompt).toMatch(/You remember THIS chat/i);
    expect(prompt).toMatch(/reuse details the student already shared/i);
  });

  it("запрещает шаблонные учительские маркеры (AC-14)", () => {
    for (const marker of [
      '"Great job!"',
      '"Now, let\'s practice"',
      '"Let\'s move on to"',
      '"As an AI assistant..."',
    ]) {
      expect(prompt).toContain(marker);
    }
    expect(prompt).toMatch(/numbered grammar lists/);
  });

  it("вплетает ТЕКУЩИЙ ФОКУС в разговор, не выдаёт его за упражнение", () => {
    expect(prompt).toMatch(/ТЕКУЩИЙ ФОКУС/);
    expect(prompt).toMatch(/never as an exercise/i);
  });

  it("сохраняет прежние инварианты: ответ на последнее сообщение, markdown, документы", () => {
    expect(prompt).toMatch(/Respond only to the student's most recent message/i);
    expect(/\*\*bold\*\*/.test(prompt)).toBe(true);
    expect(prompt).toMatch(/Attached file/);
  });
});
