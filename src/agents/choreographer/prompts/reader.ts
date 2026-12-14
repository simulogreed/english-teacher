/**
 * Промпты graded reader: план книги, текст главы (plain prose) и JSON
 * главы (глоссарий + вопросы) — три отдельных вызова.
 *
 * Текст и JSON разделены намеренно: 600 слов внутри JSON дают 1.5–2k вывода и
 * риск обрезки (research.md §4). Лимиты уровня берутся из F1-таблицы
 * (`getLevelProfile`), список известных слов — `getPromptWords(level)`.
 * Учебный фокус (темы в работе/освоенные) — из `learningFocus.ts`.
 */

import { getLevelProfile, getPromptWords, type ReaderLevel } from "@/lib/reader/level";
import type { ReaderLearningFocus } from "@/lib/reader/learningFocus";
import type { Reader, ReaderChapter, ReaderChapterPlan, ReaderPerson } from "@/types/reader";

export interface ReaderPlanPromptVars {
  topic: string;
  level: ReaderLevel;
  /** Учебный фокус из профиля (темы в работе/освоенные/слабые места). */
  learning?: ReaderLearningFocus | null;
}

/**
 * Блок LEARNER CONTEXT. Пустой профиль/отсутствие тем → пустая строка, книга
 * строится только по уровню. Текст по-английски: основной промпт тоже EN.
 */
function buildLearningBlock(learning: ReaderLearningFocus | null | undefined): string {
  if (!learning || !learning.hasProfile) return "";
  const lines: string[] = [];

  if (learning.activeTargets.length > 0) {
    lines.push(
      `- Recycle these learner targets naturally in the story (at most 2, distributed across the book): ${learning.activeTargets.join(", ")}.`,
    );
  }
  if (learning.currentTopics.length > 0) {
    lines.push(
      `- Topics the learner is currently studying: ${learning.currentTopics.join(", ")}. Use them for natural recycling, never as a grammar drill.`,
    );
  }
  if (learning.masteredTopics.length > 0) {
    lines.push(
      `- Topics already learned (safe to reuse; do NOT explain them again): ${learning.masteredTopics.join(", ")}.`,
    );
  }
  if (learning.weakAreas.length > 0) {
    lines.push(`- Weak areas to reinforce gently: ${learning.weakAreas.join(", ")}.`);
  }
  if (learning.goals.length > 0) {
    lines.push(`- Learner goals (for flavor/plot context only): ${learning.goals.join(", ")}.`);
  }
  if (learning.omittedCurrentTopics > 0) {
    lines.push(
      `- The learner has ${learning.omittedCurrentTopics} more topic(s) in progress. Do NOT try to cover everything — keep the selected focus; the rest stays for other lessons.`,
    );
  }

  if (lines.length === 0) return "";
  return `\n## LEARNER CONTEXT\n${lines.join("\n")}\n`;
}

export function buildReaderPlanPrompt({ topic, level, learning }: ReaderPlanPromptVars): string {
  const profile = getLevelProfile(level);
  return `You are an author of graded readers for English learners. Write an ORIGINAL story plan.
Topic / genre: "${topic}". Target level: ${level}.

## STORY
- Cozy crime or light adventure: a small mystery, a likeable amateur detective, a safe community, no graphic violence.
- Original characters and plot. Do NOT retell an existing book, do NOT use existing titles or publisher names.
- The story must be completable in ${profile.bookMinChapters}-${profile.bookMaxChapters} short chapters; every chapter moves the mystery forward.
- The plan should create natural openings for the learner's current grammar target(s), if any are given below, without turning the story into an exercise.
- Keep the requested topic as the centre of the plot; learner goals/topics are context, not a replacement for the story topic.

## LEVEL
${level}: ${profile.grammar}. ${
    level === "A1" || level === "A2"
      ? "Keep every chapter summary short and concrete."
      : "Natural but readable prose; chapter summaries stay short."
  }${buildLearningBlock(learning)}
## OUTPUT (JSON)
- title: English title of the book.
- blurb: 1-2 English sentences for the back cover.
- people: 2-6 main characters, each with name and role (e.g. "retired teacher", "detective").
- chapters: ${profile.bookMinChapters}-${profile.bookMaxChapters} chapters in order, each with number (1-based), title and a 1-2 sentence summary of what happens.
- Use simple English; chapter summaries stay short.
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
  /** Учебный фокус: перерабатывать пройденное, не перегружать новым. */
  learning?: ReaderLearningFocus | null;
  /** Причина repair-вызова (≤6 записей), уже отформатированная. */
  repairNote?: string;
}

export function buildReaderChapterTextPrompt({
  plan,
  chapter,
  level,
  previousGlossary,
  previousSummary,
  learning,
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
- ${level} grammar: ${profile.grammar}. Stay within this range; do not introduce grammar far above the level.${buildLearningBlock(learning)}

## KNOWN WORDS (use these freely)
${knownWords}
${previous}${repairNote ?? ""}

IMPORTANT: If you see REPAIR notes above, follow them exactly. Fix all issues mentioned. Respect the LEVEL LIMITS above (${profile.chapterMin}-${profile.chapterMax} words, max ${profile.sentenceMax} words per sentence, ${profile.newWordsMin}-${profile.newWordsMax} new words).`;
}

export interface ReaderChapterJsonPromptVars {
  plan: {
    title: string;
    people: ReaderPerson[];
  };
  chapter: ReaderChapterPlan;
  text: string;
  level: ReaderLevel;
  /**
   * Off-list леммы с частотой ≥2, посчитанные детерминированно по тексту.
   * Модель не видит top-N список уровня, поэтому без этого списка она
   * регулярно кладёт в глоссарий «известные» слова (live B2: investigation,
   * secure, problem). Кандидаты резко сужают пространство выбора.
   */
  newWords?: readonly string[];
  /** Причина evidence/glossary-only repair: текст главы уже прошёл gate. */
  repairNote?: string;
}

export function buildReaderChapterJsonPrompt({
  plan,
  chapter,
  text,
  level,
  newWords,
  repairNote,
}: ReaderChapterJsonPromptVars): string {
  const profile = getLevelProfile(level);
  const candidates =
    newWords && newWords.length > 0
      ? `\n## NEW WORDS IN THIS CHAPTER (computed from the text)\n${newWords.join(", ")}\n- The glossary MUST choose its 8-12 words ONLY from this list. These are the off-list lemmas of the chapter; do not add any other word (especially not known/base words) to the glossary.\n`
      : "";
  return `You are preparing the learning material for chapter ${chapter.number} ("${chapter.title}") of the graded reader "${plan.title}". Level: ${level}.

## CHAPTER TEXT
${text}
${candidates}
## OUTPUT (JSON)
- title: chapter title (English).
- summary: 1-2 English sentences about what happens in this chapter.
- glossary: exactly ${profile.newWordsMin}-${profile.newWordsMax} NEW words from this chapter, each with:
  - word: base form of the word as it appears in the text;
  - translation: Russian translation;
  - definition: optional simple English definition;
  - example: optional EXACT sentence copied from the chapter that uses the word.
  Do not include character names (${plan.people.map((person) => person.name).join(", ")}) and do not include very common words. Every glossary word must actually be a new word in this chapter and appear at least twice.
- questions: 2-3 comprehension questions in English, each with:
  - question: the question;
  - answer: a short reference answer;
  - acceptIf: optional array of other acceptable answers;
  - evidence: an EXACT substring copied from the chapter text that proves the answer.
- Do NOT return a "paragraphs" field. No commentary outside the JSON.${repairNote ?? ""}`;
}

/**
 * Причина JSON-only repair: текст главы прошёл level gate, сломаны только
 * evidence (подстрока) или глоссарий (слово не из текста/из числа известных).
 * Прозу не перегенерируем — просим исправить материалы по тому же тексту.
 */
export function buildReaderJsonRepairNote(violations: readonly string[]): string {
  const entries = violations
    .slice(0, 6)
    .map((violation) => `- ${violation}`)
    .join("\n");
  return `\n\n## REPAIR\nYour previous chapter materials were rejected by the checker:\n${entries}\n\nKeep the same questions, glossary and answers, but fix every listed problem. Copy every "evidence" EXACTLY from the chapter text above: same words, same punctuation, same order. Every glossary word must be a new word that appears at least twice in the chapter text above.`;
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
