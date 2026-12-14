/**
 * TOEFL Reading — промпты генерации пассажей и вопросов (toeflPassageSchema).
 *
 * Раньше жили прямо в `ExamDashboard.tsx`.
 */

/** Правила текстов и вопросов по каждому CEFR-уровню. */
export const CEFR_READING_RULES: Record<string, string> = {
  A1: "TOEFL Reading Section rules for A1 level: Texts use basic vocabulary and simple sentence structures. Present Simple, basic adjectives, common nouns. Short sentences (8-15 words average). Questions test basic comprehension of explicit information.",
  A2: "TOEFL Reading Section rules for A2 level: Texts use everyday vocabulary and simple past tense. Present/Past Simple, basic comparatives, common connectors (and, but, because). Questions test main ideas and specific details.",
  B1: "TOEFL Reading Section rules for B1 level: Texts include some complex structures. Present Perfect, Past Continuous, Future (going to/will). Passive voice introduction, relative clauses. Questions test main idea, details, author's purpose.",
  B2: "TOEFL Reading Section rules for B2 level: Academic-style passages with complex sentences. All tenses, advanced connectors (however, therefore, although). Passive voice, complex noun phrases. Questions test inference, author attitude, text organization.",
  C1: "TOEFL Reading Section rules for C1 level: Dense academic passages with sophisticated vocabulary. Complex subordinate clauses, nominalization. Questions test subtle inference, logical structure.",
  C2: "TOEFL Reading Section rules for C2 level: Highly complex academic prose. Complex discourse structures, nuanced arguments. Questions test sophisticated inference, evaluation.",
};

export function buildReadingSystemPrompt(level: string, topicsList: string): string {
  return `You are a TOEFL test creator. Generate a single TOEFL iBT Reading passage with 10 questions for CEFR ${level} level.

${CEFR_READING_RULES[level] || ""}

Grammar and vocabulary topics for this level — USE them in the passage:
${topicsList}

Generate ONE academic passage (~400-600 words, 3-5 paragraphs) with 10 questions using the grammar topics above.

For this passage generate exactly 10 questions:
- Questions 1-7: Basic comprehension — main idea, specific details, purpose (4 options, 1 correct each)
- Question 8: Vocabulary in Context — a word highlighted in the passage, 4 synonym options
- Question 9: Insert a Sentence — a sentence to insert, 4 position markers [A], [B], [C], [D] in the passage text (choose correct position). CRITICAL: You MUST insert [A], [B], [C], [D] directly into the paragraph strings at logical sentence breaks.
- Question 10: Prose Summary — select 3 main ideas from 6 options (3 correct, 3 distractors)

Format rules:
- The "options" array holds ONLY the option text, without a leading letter or marker.
  Correct: "Climate change reduces crop yields". Wrong: "A. Climate change reduces crop yields".
- "correctIndex" is the 0-based index of the correct option (0, 1, 2 or 3).

You MUST output ONLY valid JSON. No markdown, no code blocks, no text before or after.`;
}

export function buildReadingPrompt(level: string, passageNum: number): string {
  return `Generate PASSAGE ${passageNum} with 10 questions for CEFR ${level} level TOEFL Reading test. The passage must be ~400-600 words (3-5 paragraphs) of substantial academic text.`;
}
