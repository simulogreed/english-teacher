/**
 * TOEFL Reading — генерация вопросов в ОБЫЧНОМ ТЕКСТЕ.
 *
 * Почему не JSON: локальная модель 3B–4B в JSON-режиме систематически
 * «забывает» закрыть массив `options` (7 массивов и один `]`), а
 * `jsonrepair` склеивает их в один массив из 6-9 элементов. Такой
 * вопрос ломал экран вопросов ученика и подсчёт баллов.
 *
 * В текстовом формате с метками (`Q1 |`, `A |`, `CORRECT |`) модель
 * пишет стабильно: 5 из 5 прогонов дали ровно 7 вопросов, 28 вариантов
 * ответа и 7 отметок правильного ответа.
 *
 * Разбор ответа — в `src/lib/exam/questionText.ts`.
 */

export interface PassageForQuestions {
  title: string;
  paragraphs: string[];
  vocabularyWord: string;
  insertSentence: string;
}

/** Текст пассажа для вставки в промпт. */
export function passageBlock(text: PassageForQuestions): string {
  return `TITLE: ${text.title}

PASSAGE:
${text.paragraphs.join("\n\n")}`;
}

/** Семь обычных вопросов (Q1-Q7). */
export function buildBasicQuestionsPlainPrompt(level: string, text: PassageForQuestions): string {
  return `You are a TOEFL test item writer. Write exactly 7 questions about the given TOEFL Reading passage (CEFR ${level}).

Output them in EXACTLY this plain-text format (no JSON, no markdown, no bullet points):

Q1 | What is the main idea of the passage?
A | first option text
B | second option text
C | third option text
D | fourth option text
CORRECT | A

Q2 | ...
A | ...
B | ...
C | ...
D | ...
CORRECT | C

... and so on up to Q7.

RULES:
- Exactly 7 questions, labelled Q1 through Q7.
- Each question has exactly 4 options: lines starting with "A |", "B |", "C |", "D |".
- Option text has NO letter prefix of its own.
- The "CORRECT |" line names the letter of the right option. It is REQUIRED for every question.
- Stop after Q7. Do not add anything else.

${passageBlock(text)}

Level: CEFR ${level}.`;
}

/** Вопрос на слово (Q8). */
export function buildVocabularyQuestionPlainPrompt(
  level: string,
  text: PassageForQuestions,
): string {
  return `You are a TOEFL test item writer. Write ONE vocabulary-in-context question about the given TOEFL Reading passage (CEFR ${level}).

Output it in EXACTLY this plain-text format (no JSON, no markdown):

Q8 | Which word is closest in meaning to "the tested word"?
A | first synonym
B | second synonym
C | third synonym
D | fourth synonym
CORRECT | C

RULES:
- Exactly 4 options: lines starting with "A |", "B |", "C |", "D |".
- Option text has NO letter prefix of its own.
- You MUST end with a line "CORRECT | X" where X is the letter of the closest synonym. This line is REQUIRED.
- Do not add any other line after the CORRECT line.

${passageBlock(text)}

The word to test: ${text.vocabularyWord}
Level: CEFR ${level}.`;
}

/** Вопрос «вставь предложение» (Q9). */
export function buildInsertQuestionPlainPrompt(level: string, text: PassageForQuestions): string {
  return `You are a TOEFL test item writer. Write ONE sentence-insertion question about the given TOEFL Reading passage (CEFR ${level}).

Output it in EXACTLY this plain-text format (no JSON, no markdown):

Q9 | Where does the sentence fit best?
A | first position description
B | second position description
C | third position description
D | fourth position description
CORRECT | A

RULES:
- Exactly 4 position descriptions: lines starting with "A |", "B |", "C |", "D |".
- Each description says WHERE in the passage the sentence would fit.
- You MUST end with a line "CORRECT | X" where X is the letter of the right position. This line is REQUIRED.
- Do not add any other line after the CORRECT line.

${passageBlock(text)}

The sentence to place: ${text.insertSentence}
Level: CEFR ${level}.`;
}

/** Вопрос «три главные мысли» (Q10). */
export function buildProseSummaryPlainPrompt(level: string, text: PassageForQuestions): string {
  return `You are a TOEFL test item writer. Write ONE prose-summary question about the given TOEFL Reading passage (CEFR ${level}).

Output it in EXACTLY this plain-text format (no JSON, no markdown):

Q10 | Select three main ideas from the passage.
A | first summary statement
B | second summary statement
C | third summary statement
D | fourth summary statement
E | fifth summary statement
F | sixth summary statement
CORRECT | A, C, E

RULES:
- Exactly 6 statements: lines starting with "A |" through "F |".
- Exactly 3 of them express the passage's main ideas; the other 3 do NOT.
- You MUST end with a line "CORRECT | X, Y, Z" listing the 3 right letters, comma-separated. This line is REQUIRED.
- Do not add any other line after the CORRECT line.

${passageBlock(text)}

Level: CEFR ${level}.`;
}
