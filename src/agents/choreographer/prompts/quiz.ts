/**
 * Промпт генератора квиза (quizSchema).
 *
 * F6: добавлены anti-template instructions, explicit option format rules,
 * explanation diversity requirements, language enforcement.
 */
export interface QuizPromptVars {
  topic: string;
  level: string;
  /** Слова, которые ученик прошёл в этом уроке (WORD — без перевода). */
  words?: string[];
  /** Выжимка правила урока из grammar-карточки. */
  ruleSummary?: string;
  /** Описание конкретного юнита roadmap: фокус урока. */
  scope?: string;
  /** Название/фокус юнита, например «вопросы и отрицания». */
  focus?: string;
}

function focusInstruction(focus: string): string {
  const value = focus.toLowerCase();
  if (/вопрос|отриц|question|negative/u.test(value)) {
    return "FOCUS: at least 5 of 10 questions must test question forms, negatives or short answers. Do not make the whole quiz affirmative gap-fill.";
  }
  if (/ошиб|ловуш|mistake/u.test(value)) {
    return "FOCUS: at least 3 questions must ask to find/correct a typical mistake (e.g. 'I is ready.' → 'I am ready.').";
  }
  if (/форм|структур|form|образу/u.test(value)) {
    return "FOCUS: at least 5 questions must test choosing the correct form (Simple vs Continuous, or correct verb form).";
  }
  if (/употреб|когда использовать|usage|ситуац/u.test(value)) {
    return "FOCUS: at least 4 questions must test choosing the correct tense in a real-life situation, not just isolated forms.";
  }
  if (/практик|повтор|review/u.test(value)) {
    return "FOCUS: mix at least 4 task types: gap-fill, question/negative, correction and translation.";
  }
  return "";
}

export function buildQuizPrompt({
  topic,
  level,
  words,
  ruleSummary,
  scope,
  focus,
}: QuizPromptVars): string {
  const lessonWords = (words ?? []).map((word) => word.trim()).filter(Boolean);
  const minWords = Math.min(4, lessonWords.length);
  const lessonContext =
    lessonWords.length > 0
      ? `\nLESSON WORDS: ${lessonWords.join(", ")}\nUse at least ${minWords} of these lesson words in the questions or options.`
      : "";
  const ruleContext = ruleSummary ? `\nLESSON RULE: ${ruleSummary}` : "";
  const scopeContext = scope ? `\nLESSON SCOPE: ${scope}` : "";
  const focusContext = focus ? `\n${focusInstruction(focus)}` : "";

  return `Generate a 10-question multiple-choice quiz on "${topic}" for ${level}-level Russian-speaking English learners.
${ruleContext}${scopeContext}${focusContext}${lessonContext}

RULES:
- Exactly 10 questions, each with exactly 4 options.
- Test ONLY the lesson rule and the lesson material: no outside grammar, no questions about other topics.
- correctIndex is 0-based (0=a, 1=b, 2=c, 3=d).
- Each question must have exactly ONE correct answer that is grammatically indisputable.
- Distractors must be plausible but clearly wrong.

OPTION FORMAT (CRITICAL):
- Options must contain ONLY the answer text. Do NOT prefix with "a)", "b)" etc.
  BAD:  "a) has worked"  → the "a)" is added by the UI, you must not include it
  GOOD: "has worked"
- No option may be a duplicate of another after trimming punctuation.
  BAD: "I'm not", "I'm not", "I'm not", "I'm not"
  GOOD: "I'm not", "I amn't", "I aren't", "I isn't"
- NEVER use "all of the above", "none of the above" or "все вышеперечисленное" as an option.
- Do not build the quiz only from yes/no questions (at most 2). Prefer gap-fill, choice and word-order tasks.
- Short answers must be consistent: "Yes, she does" / "No, she doesn't". Never mix them.
- EVERY question must test a DIFFERENT point. Never ask the same thing twice in other words.
  BAD: three questions that all ask "which option uses the Present Perfect Continuous?"
  GOOD: one question about the form, one about a situation, one about a typical mistake.

UNAMBIGUOUS OPTIONS (CRITICAL):
- Exactly ONE option may be correct. A distractor that is the correct answer plus an
  extra acceptable phrase is ALSO correct — never use it.
  BAD: correct "I have been reading" + distractor "I have been reading for a long time" — both are correct.
  GOOD: correct "I have been reading" + distractor "I have read" — only one is Present Perfect Continuous.
- Time expressions do not make an option a different answer: if an option only adds
  "for two hours", "since morning", "all day" to the correct one, it is also correct — remove it.
- If the stem says "Which sentence…", every option must be a COMPLETE sentence, not a bare form
  ("has finished" is not a sentence).

LANGUAGE RULE (CRITICAL):
- Questions MUST be written in ENGLISH.
- Options MUST be written in ENGLISH.
- ONLY explanations are in Russian.
  BAD question: "Что нужно сделать в аэропорту?"
  GOOD question: "What should you do when you arrive at the airport?"

EXPLANATION DIVERSITY (CRITICAL):
- Vary your explanation approach across the 10 questions, rotating among:
  • reference the grammar rule and when it applies;
  • explain why the distractors are wrong;
  • give a real-life mini-example of how a native speaker says this;
  • contrast with a typical Russian-speaker mistake.
- NEVER print the internal style names (Style A, Style B, etc.) — just write the explanation text.
- NEVER start an explanation with "Правильный ответ —", "Правильный ответ:" or "Correct answer".
- Do NOT start more than 3 explanations with the name of the tense. Begin with something else:
  the situation, the mistake, the distractor, a usage example.
- No two explanations may share the same opening words.

VERIFICATION (CRITICAL):
For EACH question, before finalizing:
1. Re-read the question and the correct option together. Does the correct option actually answer the question?
2. The explanation MUST explicitly state the correct option and explain WHY it is correct.
3. Test EVERY option against the stem. If a second option would also satisfy the stem, the
   question is ambiguous — replace that option with a clearly wrong form.
4. NEVER set an option as correct if the explanation contradicts it. A sentence like
   "the second option is similar but less formal" means the question is broken — rewrite it.
5. Check that all 4 options are different strings. If any two are identical, replace the duplicate.
6. NEVER make the correct answer a restatement of the question.
   BAD: Q="What does 'I stayed' mean?" A="I stayed at the hotel" — TAUTOLOGY
   GOOD: Q="What does 'I stayed' mean?" A="The person spent time at the hotel"
7. The explanation MUST be written in RUSSIAN (English words only inside quotes).
   Never start it with "Правильный ответ —" or "Correct answer".

Example of what NOT to do:
- Question: "What is the contraction for 'I am not'?" correctIndex=1 (isn't), explanation: "isn't is for she/he/it" — CONTRADICTORY.
- All options identical: "I'm not", "I'm not", "I'm not", "I'm not" — INVALID.
- Option with letter prefix: "a) has worked" — WRONG FORMAT, use "has worked" instead.

Format: questions in English, explanations in Russian.`;
}

export interface PracticalQuizPromptVars {
  topic: string;
  level: string;
  scope?: string;
  phrases: string[];
  scenario?: string;
}

/**
 * Квиз для практического урока проверяет не формулу, а выбор уместной фразы
 * в ситуации: что сказать на стойке регистрации, как вежливо попросить,
 * как переспросить и т.п.
 */
export function buildPracticalQuizPrompt({
  topic,
  level,
  scope,
  phrases,
  scenario,
}: PracticalQuizPromptVars): string {
  const lessonPhrases = phrases
    .map((phrase) => phrase.trim())
    .filter(Boolean)
    .slice(0, 8);
  return `Generate a 10-question multiple-choice quiz for a practical English lesson on "${topic}" for a ${level}-level Russian-speaking learner.
${scope ? `LESSON SCOPE: ${scope}` : ""}
${scenario ? `SCENARIO: ${scenario}` : ""}
KEY PHRASES: ${lessonPhrases.length > 0 ? lessonPhrases.join(" | ") : "use the phrases from the lesson"}

RULES:
- Exactly 10 questions, each with exactly 4 options.
- Test communicative choices in the situation: choose the best phrase, complete a short dialogue, choose a polite request, identify the right reply.
- Use at least 5 of the key phrases in questions or options.
- Do NOT ask about grammar formulas, definitions or unrelated grammar.
- Each question must have exactly ONE correct answer and no duplicate options.
- Distractors must be plausible but clearly less appropriate or grammatically wrong.

OPTION FORMAT (CRITICAL):
- Options must contain ONLY the answer text. Do NOT prefix with "a)", "b)" etc.
  BAD: "a) Could I have a room?"  GOOD: "Could I have a room?"

LANGUAGE RULE (CRITICAL):
- Questions MUST be in ENGLISH. Options MUST be in ENGLISH.
- ONLY explanations are in Russian.
  BAD: "Что сказать на стойке регистрации?"
  GOOD: "What should you say at the reception desk?"

EXPLANATION LANGUAGE (CRITICAL):
- EVERY explanation MUST be written in RUSSIAN. English is allowed only inside quotes.
  BAD explanation: "This phrase is polite and directly asks for the location."
  GOOD explanation: "Фраза вежливо уточняет, где находится стойка: в аэропорту так спрашивают."

EXPLANATION DIVERSITY (CRITICAL):
- Rotate among approaches: why the phrase fits the situation; why other options are
  inappropriate; a real-life context; a typical learner mistake.
- NEVER print internal style names (Style A/B/C/D). NEVER start an explanation with
  "Правильный ответ —". No two explanations may share the same opening words.

ONE CORRECT ANSWER (CRITICAL):
- Only ONE option may be appropriate in the situation.
- Do NOT put another lesson key phrase into the options of a "what should you say"
  question: it is also appropriate, so the question has two correct answers.
  BAD: correct "Could you repeat the flight number, please?" + distractor
       "I didn't catch that. Could you say it again?" — both are fine in the situation.
  GOOD distractors: a phrase with the wrong function, the wrong object, or the wrong register.
- Prefer unambiguous task types: complete a short dialogue, choose the reply the agent
  expects, identify what a phrase means. At most 4 "what should you say" questions.
- EVERY question must test a DIFFERENT point, never the same point twice in other words.

- Do not use "all/none of the above".
- At most 2 yes/no questions.

EXAMPLE OF ONE GOOD QUESTION (copy this style; JSON inside the real answer is an array of 10):
{
  "question": "A staff member asks: 'What is your flight number?' You did not hear it. What do you say?",
  "options": [
    "Could you repeat that, please?",
    "I'd like a coffee, please.",
    "My suitcase is blue.",
    "Here is my passport, thank you."
  ],
  "correctIndex": 0,
  "explanation": "«Could you repeat that, please?» — вежливая просьба повторить: остальные фразы не связаны с просьбой повторить и не подходят в этой ситуации."
}
Notice: all options are English phrases, exactly one is appropriate, and the explanation is RUSSIAN.

Format: questions and options in English, explanations in RUSSIAN.`;
}
