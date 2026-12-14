/**
 * TOEFL Reading — генерация текста пассажа в ОБЫЧНОМ ТЕКСТЕ.
 *
 * Почему не JSON: локальная модель 3B–4B в JSON-режиме «разъезжается»:
 * забывает закрыть массив абзацев (в ответе остаются незакрытые "{"),
 * пишет абзацы объектами {"text": "..."} и не закрывает их, обрывает
 * объект на середине. `jsonrepair` такое «чинит» в СЕМАНТИЧЕСКИ неверный
 * объект — например, с вопросом, у которого один вариант ответа вместо
 * четырёх, — и ученик получает сломанный экран вопросов.
 *
 * В обычном тексте с метками (`P1:`, `WORD:`, …) модель пишет стабильно:
 * 6 из 6 прогонов дали ровно 4 абзаца. Разбор ответа — в
 * `src/lib/exam/passageText.ts`.
 */

import { CEFR_READING_RULES } from "./toefl-reading";

/** Системный промпт: пассаж обычным текстом с метками. */
export function buildPassagePlainSystemPrompt(level: string, topicsList: string): string {
  return `You are a TOEFL test writer. Write ONE academic reading passage for CEFR ${level} level.

${CEFR_READING_RULES[level] || ""}

Grammar and vocabulary topics for this level — USE them in the passage:
${topicsList}

Output the passage in EXACTLY this plain-text format (no JSON, no markdown, no bullet points):

TITLE: <short title>

P1: <paragraph of 90-140 words>
P2: <paragraph of 90-140 words>
P3: <paragraph of 90-140 words>
P4: <paragraph of 90-140 words>

WORD: <one word from the passage that a B1 student may not know>
CONTEXT: <one sentence from the passage containing that word>
INSERT: <one extra sentence that would fit naturally into the passage>

RULES:
- Write EXACTLY 4 paragraphs, labelled P1, P2, P3, P4. Never 3, never 5.
- Each value goes on the line AFTER its label.
- Stop after the INSERT paragraph. Do not add anything else.`;
}

/** Запрос текста пассажа. */
export function buildPassagePlainPrompt(level: string, passageNum: number): string {
  return `Write PASSAGE ${passageNum} for a CEFR ${level} TOEFL Reading test.`;
}
