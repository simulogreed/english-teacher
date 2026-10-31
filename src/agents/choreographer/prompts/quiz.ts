/**
 * Промпт генератора квиза (quizSchema).
 *
 * Раньше жил инлайном в `tools.ts` (там же, где инструменты), из-за чего
 * текст квиза было невозможно найти и править отдельно от логики.
 */
export interface QuizPromptVars {
  topic: string;
  level: string;
  /** Слова, которые ученик прошёл в этом уроке (WORD — без перевода). */
  words?: string[];
  /** Выжимка правила урока из grammar-карточки. */
  ruleSummary?: string;
}

export function buildQuizPrompt({ topic, level, words, ruleSummary }: QuizPromptVars): string {
  const lessonWords = (words ?? []).map((word) => word.trim()).filter(Boolean);
  const minWords = Math.min(4, lessonWords.length);
  const lessonContext =
    lessonWords.length > 0
      ? `\nLESSON WORDS: ${lessonWords.join(", ")}\nUse at least ${minWords} of these lesson words in the questions or options.`
      : "";
  const ruleContext = ruleSummary ? `\nLESSON RULE: ${ruleSummary}` : "";

  return `Generate a 10-question multiple-choice quiz on "${topic}" for ${level}-level Russian-speaking English learners.
${ruleContext}${lessonContext}

RULES:
- Exactly 10 questions, each with exactly 4 options (a, b, c, d).
- Test ONLY the lesson rule and the lesson material: no outside grammar, no questions about other topics.
- correctIndex is 0-based (0=a, 1=b, 2=c, 3=d).
- Each question must have exactly ONE correct answer that is grammatically indisputable.
- Distractors must be plausible but clearly wrong.
- No option may be a duplicate of another after trimming punctuation.
  BAD: a) I'm not  b) I'm not  c) I'm not  d) I'm not
  GOOD: a) I'm not  b) I amn't  c) I aren't  d) I isn't
- NEVER use "all of the above", "none of the above" or "все вышеперечисленное" as an option.
- Do not build the quiz only from yes/no questions (at most 2). Prefer gap-fill, choice and word-order tasks.
- Short answers must be consistent: "Yes, she does" / "No, she doesn't". Never mix them: "Yes, she doesn't" and "No, I aren't" are wrong.

VERIFICATION (CRITICAL):
For EACH question, before finalizing:
1. Re-read the question and the correct option together. Does the correct option actually answer the question?
2. The explanation MUST explicitly state the correct option and explain WHY it is correct.
3. If the explanation would also justify a different option, the question is ambiguous — rewrite it.
4. NEVER set an option as correct if the explanation contradicts it.
5. Check that all 4 options are different strings. If any two are identical, replace the duplicate.

Example of what NOT to do:
- Question: "What is the contraction for 'I am not'?" correctIndex=1 (isn't), explanation: "isn't is for she/he/it" — CONTRADICTORY.
- All options identical: a) I'm not b) I'm not c) I'm not d) I'm not — INVALID.

Format: questions in English, explanations in Russian.`;
}
