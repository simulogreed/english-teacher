/**
 * Промпты graded reader (F3): план книги, текст главы (plain prose) и JSON
 * главы (глоссарий + вопросы) — три отдельных вызова.
 *
 * Текст и JSON разделены намеренно: 600 слов внутри JSON дают 1.5–2k вывода и
 * риск обрезки (research.md §4). Лимиты уровня берутся из F1-таблицы
 * (`getLevelProfile`), список известных слов — `getPromptWords(level)`.
 */

import { getLevelProfile, getPromptWords, type ReaderLevel } from "@/lib/reader/level";
import type { Reader, ReaderChapter, ReaderChapterPlan, ReaderPerson } from "@/types/reader";

export interface ReaderPlanPromptVars {
  topic: string;
  level: ReaderLevel;
}

export function buildReaderPlanPrompt({ topic, level }: ReaderPlanPromptVars): string {
  return `You are an author of graded readers for English learners. Write an ORIGINAL story plan.
Topic / genre: "${topic}". Target level: ${level}.

## STORY
- Cozy crime or light adventure: a small mystery, a likeable amateur detective, a safe community, no graphic violence.
- Original characters and plot. Do NOT retell an existing book, do NOT use existing titles or publisher names.
- The story must be completable in 8-10 short chapters; every chapter moves the mystery forward.

## OUTPUT (JSON)
- title: English title of the book.
- blurb: 1-2 English sentences for the back cover.
- people: 2-6 main characters, each with name and role (e.g. "retired teacher", "detective").
- chapters: 8-10 chapters in order, each with number (1-based), title and a 1-2 sentence summary of what happens.
- Use simple English; chapter summaries stay short.

## LEVEL
${
  level === "A2"
    ? "A2: present simple, past simple, present perfect (basic), will/going to, first conditional, common modals. Short, clear sentences."
    : "B1: past perfect, past continuous, relative clauses, first/second conditional, basic passive. Natural but simple sentences."
}
No commentary outside the JSON.`;
}

export interface ReaderChapterTextPromptVars {
  plan: {
    title: string;
    blurb: string;
    people: ReaderPerson[];
    chapters: ReaderChapterPlan[];
  };
  chapter: ReaderChapterPlan;
  level: ReaderLevel;
  /** Слова предыдущих глав (F5): их стоит повторять, но F3 их не требует. */
  previousGlossary?: readonly string[];
  /** Краткое содержание предыдущей главы (F5): связность сюжета. */
  previousSummary?: string;
  /** Причина repair-вызова (≤6 записей), уже отформатированная. */
  repairNote?: string;
}

export function buildReaderChapterTextPrompt({
  plan,
  chapter,
  level,
  previousGlossary,
  previousSummary,
  repairNote,
}: ReaderChapterTextPromptVars): string {
  const profile = getLevelProfile(level);
  const knownWords = getPromptWords(level).join(", ");
  const people = plan.people.map((person) => `${person.name} (${person.role ?? "character"})`);
  const outline = plan.chapters
    .map((item) => `${item.number}. ${item.title} — ${item.summary}`)
    .join("\n");
  const previous =
    previousGlossary && previousGlossary.length > 0
      ? `\n## WORDS FROM PREVIOUS CHAPTERS (reuse at least 3)\n${previousGlossary.join(", ")}`
      : "";
  const previousSummarySection = previousSummary
    ? `\n## PREVIOUS CHAPTER SUMMARY\n${previousSummary}\n`
    : "";

  return `Write chapter ${chapter.number} of the graded reader "${plan.title}" as PLAIN ENGLISH PROSE.

## BOOK
Blurb: ${plan.blurb}
People: ${people.join(", ")}
Outline:
${outline}

## THIS CHAPTER
Title: ${chapter.title}
What happens: ${chapter.summary}
Write ONLY the prose of this chapter. Do not add the chapter title, a chapter number, headings, markdown or JSON.
${previousSummarySection}
## LEVEL LIMITS (${level})
- CRITICAL: Length MUST be between ${profile.chapterMin} and ${profile.chapterMax} words. Write ONLY ${profile.chapterMin}-${profile.chapterMax} words. STOP when you reach ${profile.chapterMax} words.
- At least ${Math.round(profile.coverage * 100)}% of the running words must come from the known-word list below. Use ONLY words from the known-word list except the ${profile.newWordsMin}-${profile.newWordsMax} NEW words you introduce. Do not use other unknown words.
- Introduce exactly ${profile.newWordsMin}-${profile.newWordsMax} NEW words (lemmas) in this chapter; repeat each new word 2-3 times in context. Do not introduce more than ${profile.newWordsMax} new words. Do not invent new words.
- Maximum sentence length: ${profile.sentenceMax} words. Average sentence length: at most ${profile.sentenceAvg} words. Keep every sentence short.
- Character names (${plan.people.map((person) => person.name).join(", ")}) are proper nouns: they are not new words.
${
  level === "A2"
    ? "- A2 grammar: present simple, past simple, present perfect (basic), will/going to, first conditional, common modals. Keep sentences short."
    : "- B1 grammar: past perfect, past continuous, relative clauses, first/second conditional, basic passive. Keep sentences clear."
}

## KNOWN WORDS (use these freely)
${knownWords}
${previous}${repairNote ?? ""}

IMPORTANT: If you see REPAIR notes above, follow them exactly. Fix all issues mentioned. Do not make the chapter longer than 750 words. Do not add more than 15 new words. Keep sentences short (max 16 words).`;
}

export interface ReaderChapterJsonPromptVars {
  plan: {
    title: string;
    people: ReaderPerson[];
  };
  chapter: ReaderChapterPlan;
  text: string;
  level: ReaderLevel;
  /** Причина evidence-only repair: текст главы уже прошёл gate. */
  repairNote?: string;
}

export function buildReaderChapterJsonPrompt({
  plan,
  chapter,
  text,
  level,
  repairNote,
}: ReaderChapterJsonPromptVars): string {
  return `You are preparing the learning material for chapter ${chapter.number} ("${chapter.title}") of the graded reader "${plan.title}". Level: ${level}.

## CHAPTER TEXT
${text}

## OUTPUT (JSON)
- title: chapter title (English).
- summary: 1-2 English sentences about what happens in this chapter.
- glossary: exactly 8-12 NEW words from this chapter, each with:
  - word: base form of the word as it appears in the text;
  - translation: Russian translation;
  - definition: optional simple English definition;
  - example: optional EXACT sentence copied from the chapter that uses the word.
  Do not include character names (${plan.people.map((person) => person.name).join(", ")}) and do not include very common words.
- questions: 2-3 comprehension questions in English, each with:
  - question: the question;
  - answer: a short reference answer;
  - acceptIf: optional array of other acceptable answers;
  - evidence: an EXACT substring copied from the chapter text that proves the answer.
- Do NOT return a "paragraphs" field. No commentary outside the JSON.${repairNote ?? ""}

IMPORTANT: If you see REPAIR notes above, follow them exactly. Fix all issues mentioned. Do not make the chapter longer than 750 words. Do not add more than 15 new words. Keep sentences short (max 16 words).`;
}

/**
 * Причина evidence-only repair: текст главы прошёл level gate, сломаны только
 * evidence в вопросах — перегенерировать прозу не нужно (один repair, тот же
 * текст, новый JSON вопросов).
 */
export function buildReaderJsonRepairNote(violations: readonly string[]): string {
  const entries = violations
    .slice(0, 6)
    .map((violation) => `- ${violation}`)
    .join("\n");
  return `\n\n## REPAIR\nYour previous questions were rejected by the checker:\n${entries}\n\nKeep the same questions, glossary and answers, but copy every "evidence" EXACTLY from the chapter text above: same words, same punctuation, same order.`;
}

/**
 * Причина repair-вызова: ≤6 записей — длинный список хуже сфокусирован
 * (как в grammarRepairNote, tools.ts).
 */
export function buildReaderRepairNote(violations: readonly string[]): string {
  const entries = violations
    .slice(0, 6)
    .map((violation) => `- ${violation}`)
    .join("\n");
  return `\n\n## REPAIR\nYour previous chapter was rejected by the level checker. Fix exactly these problems:\n${entries}\n\nRewrite the WHOLE chapter as plain prose with the same plot, same characters and the same level limits.`;
}

export interface ReaderAfterReadingPromptVars {
  reader: Reader;
  chapters: readonly ReaderChapter[];
}

/**
 * After-reading (F6): упражнения по всей книге. Модель видит полный текст
 * книги, чтобы каждое evidence было точной подстрокой, а задания — по фактам.
 */
export function buildReaderAfterReadingPrompt({
  reader,
  chapters,
}: ReaderAfterReadingPromptVars): string {
  const people = reader.people.map((person) => `${person.name} (${person.role ?? "character"})`);
  const outline = reader.plan.chapters
    .map((item) => `${item.number}. ${item.title} — ${item.summary}`)
    .join("\n");
  const bookText = chapters.map((chapter) => `## ${chapter.title}\n\n${chapter.text}`).join("\n\n");

  return `You are preparing AFTER-READING exercises for the graded reader "${reader.title}". Level: ${reader.level}.

## BOOK
People: ${people.join(", ")}
Chapter summaries:
${outline}

## FULL BOOK TEXT
${bookText}

## OUTPUT (JSON)
- gapFill: 4-6 sentences in English copied or lightly adapted from the book, each with one word replaced by ___.
  - answer: the missing word or phrase;
  - acceptIf: optional array of other acceptable answers;
  - evidence: an EXACT substring copied from the book text that contains the missing word.
- matching: 4-6 pairs, each with:
  - left: a character, place or object from the book;
  - right: what it matches (role, place, detail);
  - evidence: an EXACT substring copied from the book text that supports the pair.
- discussion: 2-3 discussion or writing prompts in English about the book, each with:
  - question: the prompt;
  - answer: a sample answer or the key points;
  - evidence: an EXACT substring copied from the book text that supports it.

## RULES
- Use only facts from the book. Do not retell the book, do not add new events or characters.
- All exercise text is in English.
- Every "evidence" MUST be an exact substring of the full book text above (same words, same order).
- No commentary outside the JSON.`;
}

/**
 * Причина repair-вызова after-reading: ≤6 записей. Просит переписать ВСЕ
 * упражнения, а не только сломанные — так evidence остаётся согласованным.
 */
export function buildReaderAfterReadingRepairNote(violations: readonly string[]): string {
  const entries = violations
    .slice(0, 6)
    .map((violation) => `- ${violation}`)
    .join("\n");
  return `\n\n## REPAIR\nYour previous exercises were rejected because some evidence was not found in the book text:\n${entries}\n\nRewrite ALL exercises (gapFill, matching, discussion), keep the book facts and fix every evidence so that it is an EXACT substring of the book text.`;
}
