/**
 * TOEFL Listening — генерация транскрипта в ОБЫЧНОМ ТЕКСТЕ.
 *
 * Как и в Reading, JSON с вложенными массивами локальная модель пишет
 * неустойчиво. Транскрипт в текстовом формате с метками выходит
 * стабильнее, а разбор ответа — в src/lib/exam/listeningText.ts.
 */

import { LISTENING_CEFR_RULES } from "./toefl-listening";

/** Системный промпт: транскрипт обычным текстом. */
export function buildListeningPlainSystemPrompt(
  level: string,
  blockType: "lecture" | "conversation",
) {
  const kind =
    blockType === "lecture"
      ? "a university lecture given by a professor"
      : "a conversation between two students (or a student and a staff member)";
  return `You are a TOEFL iBT audio script writer. Write ${kind} for CEFR ${level} level.

${LISTENING_CEFR_RULES[level] || LISTENING_CEFR_RULES.B1}

Output the script in EXACTLY this plain-text format (no JSON, no markdown, no bullet points):

TITLE: <short title>
TOPIC: <the topic in a few words>
AREA: <the subject area, e.g. Biology>
DURATION: <approximate seconds, a number>
SPEAKER: <id> | <full name> | <male or female>
SPEAKER: <id> | <full name> | <male or female>

0 | <speaker id> | <utterance of 15-40 words>
20 | <speaker id> | <utterance of 15-40 words>
40 | <speaker id> | <utterance of 15-40 words>
60 | <speaker id> | <utterance of 15-40 words>
80 | <speaker id> | <utterance of 15-40 words>
100 | <speaker id> | <utterance of 15-40 words>
120 | <speaker id> | <utterance of 15-40 words>
140 | <speaker id> | <utterance of 15-40 words>

RULES:
- Write EXACTLY 8 utterances, with the speaker id from the SPEAKER lines.
- Timestamps start at 0 and increase by 20 seconds.
- For a lecture use ONE speaker; for a conversation use TWO speakers.
- Stop after the last utterance. Do not add anything else.`;
}

/** Запрос транскрипта. */
export function buildListeningPlainPrompt(
  level: string,
  blockType: "lecture" | "conversation",
  topic: string,
) {
  const kind = blockType === "lecture" ? "lecture" : "conversation";
  return `Write a TOEFL iBT Listening ${kind} for CEFR ${level} level on the topic "${topic}".`;
}
