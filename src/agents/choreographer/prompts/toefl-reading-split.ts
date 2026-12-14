/**
 * TOEFL Reading — разбитая генерация.
 *
 * Один запрос на «пассаж + 10 вопросов» локальная модель 3B–4B не вывозит:
 * обрывает JSON на середине, а `jsonrepair` превращает обрыв в
 * семантически неверный объект (вопрос с одним вариантом ответа вместо
 * четырёх). Один запрос на «10 вопросов» тоже не вывозит: в вопросе
 * «вставь предложение» модель теряет часть позиций [A]..[D], а типы
 * вопросов путает (на месте vocabulary отдаёт basic).
 *
 * Поэтому материал собирается из ПЯТИ независимых запросов:
 *   1) текст пассажа;
 *   2) семь обычных вопросов (Q1-Q7) — одинаковая структура;
 *   3) вопрос на слово (Q8) — одинаковая структура;
 *   4) вопрос «вставь предложение» (Q9) — одинаковая структура;
 *   5) вопрос «три главные мысли» (Q10) — одинаковая структура.
 *
 * В каждой группе у модели нет выбора, куда положить поля, поэтому
 * структурные ошибки уходят, а смысловые (неверный ответ) — нет.
 */

import { CEFR_READING_RULES } from "./toefl-reading";

export interface PassageTextForQuestions {
  title: string;
  paragraphs: string[];
  vocabularyWord: string;
  insertSentence: string;
}

/** Текст пассажа — плоский JSON. */
export function buildPassageTextSystemPrompt(level: string, topicsList: string): string {
  return `You are a TOEFL test writer. Write ONE academic reading passage for CEFR ${level} level.

${CEFR_READING_RULES[level] || ""}

Grammar and vocabulary topics for this level — USE them in the passage:
${topicsList}

Requirements:
- Title: short and informative.
- Body: EXACTLY 4 paragraphs. Each paragraph 90-140 words. Do NOT write more than 4 paragraphs.
- Each paragraph is a PLAIN STRING. Do NOT wrap paragraphs in objects like {"text": "..."}.
- vocabularyWord: ONE word taken from the passage that a B1 student may not know.
- vocabularyContext: ONE sentence from the passage that contains vocabularyWord.
- insertSentence: ONE extra sentence that would fit naturally into the passage.

Output ONLY one JSON object, no markdown, no commentary:
{"id":1,"title":"...","paragraphs":["...","...","...","..."],"vocabularyWord":"...","vocabularyContext":"...","insertSentence":"..."}

IMPORTANT: the "paragraphs" array has EXACTLY 4 items. After the 4th item close the array and finish the JSON. Do not add a 5th paragraph.`;
}

/** Запрос текста пассажа. */
export function buildPassageTextPrompt(level: string, passageNum: number): string {
  return `Write PASSAGE ${passageNum} for a CEFR ${level} TOEFL Reading test. Body: EXACTLY 4 paragraphs, 90-140 words each.`;
}

/** Общая часть промптов с вопросами: сам текст пассажа. */
function passageBody(text: PassageTextForQuestions): string {
  return `TITLE: ${text.title}

PASSAGE:
${text.paragraphs.join("\n\n")}`;
}

/** Семь обычных вопросов (Q1-Q7). */
export function buildBasicQuestionsSystemPrompt(level: string): string {
  return `You are a TOEFL test item writer. Write exactly 7 questions about the given TOEFL Reading passage (CEFR ${level}).

Question types: main idea, specific detail, author's purpose, inference, attitude, organization, application.
HARD RULES:
- "options" holds EXACTLY 4 answer texts. Never 1, never 3, never 5.
- Option texts have NO "A." / "B." prefixes.
- "correctIndex" is the 0-based index (0,1,2,3) of the right option.
- Every question is answerable from the passage.

Output ONLY one JSON object, no markdown:
{"questions":[
 {"questionNumber":1,"question":"...","options":["...","...","...","..."],"correctIndex":0},
 {"questionNumber":2,"question":"...","options":["...","...","...","..."],"correctIndex":1},
 {"questionNumber":3,"question":"...","options":["...","...","...","..."],"correctIndex":2},
 {"questionNumber":4,"question":"...","options":["...","...","...","..."],"correctIndex":3},
 {"questionNumber":5,"question":"...","options":["...","...","...","..."],"correctIndex":0},
 {"questionNumber":6,"question":"...","options":["...","...","...","..."],"correctIndex":1},
 {"questionNumber":7,"question":"...","options":["...","...","...","..."],"correctIndex":2}
]}`;
}

export function buildBasicQuestionsPrompt(level: string, text: PassageTextForQuestions): string {
  return `Here is the passage. Write the 7 questions for it.

${passageBody(text)}

Level: CEFR ${level}.`;
}

/** Вопрос на слово (Q8). */
export function buildVocabularyQuestionSystemPrompt(level: string): string {
  return `You are a TOEFL test item writer. Write ONE vocabulary-in-context question about the given TOEFL Reading passage (CEFR ${level}).

HARD RULES:
- "options" holds EXACTLY 4 synonym texts. Never 1, never 3, never 5.
- Option texts have NO "A." / "B." prefixes.
- "correctIndex" is the 0-based index (0,1,2,3) of the right synonym.
- The question asks which option is closest in meaning to the tested word.

Output ONLY one JSON object, no markdown:
{"questionNumber":8,"word":"...","question":"...","options":["...","...","...","..."],"correctIndex":0}`;
}

export function buildVocabularyQuestionPrompt(
  level: string,
  text: PassageTextForQuestions,
): string {
  return `Here is the passage. Write the vocabulary-in-context question for it.

${passageBody(text)}

The word to test: ${text.vocabularyWord}
Level: CEFR ${level}.`;
}

/** Вопрос «вставь предложение» (Q9). */
export function buildInsertQuestionSystemPrompt(level: string): string {
  return `You are a TOEFL test item writer. Write ONE sentence-insertion question about the given TOEFL Reading passage (CEFR ${level}).

HARD RULES:
- "positions" holds EXACTLY 4 short descriptions of the four candidate gaps, in the order A, B, C, D.
- Each description says WHERE the sentence would fit (for example "after the sentence about X").
- "correctPosition" is ONE of "A", "B", "C", "D".
- "sentenceToInsert" is the sentence to place.

Output ONLY one JSON object, no markdown:
{"questionNumber":9,"sentenceToInsert":"...","positions":["...","...","...","..."],"correctPosition":"A"}`;
}

export function buildInsertQuestionPrompt(level: string, text: PassageTextForQuestions): string {
  return `Here is the passage. Write the sentence-insertion question for it.

${passageBody(text)}

The sentence to place: ${text.insertSentence}
Level: CEFR ${level}.`;
}

/** Вопрос «три главные мысли» (Q10). */
export function buildProseSummarySystemPrompt(level: string): string {
  return `You are a TOEFL test item writer. Write ONE prose-summary question about the given TOEFL Reading passage (CEFR ${level}).

HARD RULES:
- "options" holds EXACTLY 6 summary option texts, in the order A, B, C, D, E, F.
- Exactly 3 of them express the passage's main ideas; the other 3 do NOT.
- "correctLetters" holds EXACTLY 3 letters from A-F naming the right options.

Output ONLY one JSON object, no markdown:
{"questionNumber":10,"introSentence":"...","options":["...","...","...","...","...","..."],"correctLetters":["A","B","C"]}`;
}

export function buildProseSummaryPrompt(level: string, text: PassageTextForQuestions): string {
  return `Here is the passage. Write the prose-summary question for it.

${passageBody(text)}

Level: CEFR ${level}.`;
}
