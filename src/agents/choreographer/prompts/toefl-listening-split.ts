/**
 * TOEFL Listening — разбитая генерация (транскрипт → вопросы).
 *
 * Один запрос на «транскрипт + 5-6 вопросов» локальная модель 3B–4B
 * не вывозит: обрывает JSON, и вопросы приходят без части вариантов
 * ответа (экран Listening потом не показывает, что нажать). Поэтому блок
 * собирается из двух независимых запросов, а вопросы получают ГОТОВЫЙ
 * транскрипт — так они действительно по аудио.
 */

import { LISTENING_CEFR_RULES } from "./toefl-listening";

/** Системный промпт для транскрипта. */
export function buildListeningAudioSystemPrompt(
  level: string,
  blockType: "lecture" | "conversation",
) {
  const kind =
    blockType === "lecture"
      ? "a university lecture given by a professor"
      : "a conversation between two students (or a student and a staff member)";
  return `You are a TOEFL iBT audio script writer. Write ${kind} for CEFR ${level} level.

${LISTENING_CEFR_RULES[level] || LISTENING_CEFR_RULES.B1}

Requirements:
- 8 to 12 utterances of natural spoken English, each 15-40 words.
- Timestamps increase steadily from 0.
- Use 1 speaker for a lecture, 2 speakers for a conversation.
- Speaker ids must match the "speakers" array.

Output ONLY one JSON object, no markdown:
{"title":"...","topic":"...","subject_area":"...","duration_sec":180,"speakers":[{"id":"professor","name":"Professor Chen","voice_hint":"male"}],"transcript":[{"speaker_id":"professor","text":"...","timestamp_s":0}]}`;
}

/** Запрос транскрипта. */
export function buildListeningAudioPrompt(
  level: string,
  blockType: "lecture" | "conversation",
  topic: string,
) {
  const kind = blockType === "lecture" ? "lecture" : "conversation";
  return `Write a TOEFL iBT Listening ${kind} for CEFR ${level} level on the topic "${topic}".`;
}

/** Системный промпт для вопросов к готовому транскрипту. */
export function buildListeningQuestionsSystemPrompt(
  level: string,
  blockType: "lecture" | "conversation",
) {
  const qCount = blockType === "lecture" ? 6 : 5;
  const types =
    blockType === "lecture"
      ? "gist_content, detail, function, attitude, detail, gist_purpose"
      : "gist_content, detail, function, attitude, detail";
  return `You are a TOEFL iBT item writer. Write exactly ${qCount} questions for the given Listening ${blockType} (CEFR ${level}).

Question types to use (in this order): ${types}.
"multi_select" is allowed for at most ONE question, and then select_count is 2.

HARD RULES:
- "option_texts" holds EXACTLY 4 answer texts, in the order A, B, C, D. No "A." prefixes.
- "correct_ids" holds the ids of the correct options: ONE id when select_count is 1, TWO ids when select_count is 2.
- "select_count" is 1 or 2.
- Every question must be answerable from the transcript you are given.

Output ONLY one JSON object, no markdown:
{"questions":[
 {"question_id":"q1","question_type":"gist_content","stem":"...","option_texts":["...","...","...","..."],"correct_ids":["A"],"select_count":1,"explanation":"..."}
]}`;
}

/** Запрос вопросов: в промпт уходит готовый транскрипт. */
export function buildListeningQuestionsPrompt(
  level: string,
  blockType: "lecture" | "conversation",
  transcript: { speaker_id: string; text: string; timestamp_s: number }[],
) {
  const lines = transcript.map((u) => `[${u.timestamp_s}s] ${u.speaker_id}: ${u.text}`).join("\n");
  return `Here is the transcript. Write the questions for it.

TRANSCRIPT:
${lines}

Level: CEFR ${level}. Type: ${blockType}.`;
}
