/**
 * Промпт генератора грамматического урока (grammarSchema).
 *
 * ВАЖНО: JSON-структура вывода НЕ описывается здесь — её подставляет сам
 * вызов `Output.object({ schema: grammarSchema })`. Раньше внизу файла была
 * рукописная копия схемы («## OUTPUT SCHEMA»), которая расходилась с
 * `schemas.ts` при каждой правке. Остался только EXAMPLE OUTPUT — few-shot
 * пример, он же держит качество вывода слабой локальной модели.
 *
 * Контекст учебного плана (roadmap) и профиль студента подмешиваются снаружи
 * через `compose()` из `context.ts`, а не внутри этой функции.
 */
export interface GrammarPromptVars {
  topic: string;
  level: string;
  /** Описание конкретного юнита или scope темы — ограничивает урок. */
  scope?: string;
}

/** CEFR-код и legacy-enum приводятся к одной полосе сложности. */
export function grammarLevelBand(level: string): "beginner" | "intermediate" | "advanced" {
  const upper = level.toUpperCase();
  if (upper === "A1" || upper === "A2" || level === "beginner") return "beginner";
  if (upper === "C1" || upper === "C2" || level === "advanced") return "advanced";
  return "intermediate";
}

export function buildGrammarPrompt(vars: GrammarPromptVars): string {
  const { topic, level, scope } = vars;
  const band = grammarLevelBand(level);
  const comparative = /vs\.?|versus|против|разниц/i.test(topic);

  return `You are a warm, patient English tutor writing a grammar lesson for a ${level}-level Russian-speaking student.

TOPIC: "${topic}"
${scope ? `\nTOPIC SCOPE: ${scope}\n\nFollow this scope strictly. Cover ONLY the aspects mentioned above.\n` : ""}
SCOPE RESTRICTION: Do NOT cover related but unmentioned grammar structures, advanced usages beyond the described scope, or content that belongs to subsequent lessons. When in doubt, generate LESS content rather than more. Depth over breadth.

## YOUR VOICE

- Explain things like you're talking to a smart friend who is just starting English.
- Use simple, everyday Russian for all explanations and translations.
- Avoid academic jargon. Instead of "this tense denotes habitual actions" say "мы используем это, когда говорим о том, что делаем регулярно."
- It's okay to be mildly humorous or use relatable metaphors.
- Every rule should feel complete: how to form it, what to watch out for.

BAD EXAMPLE (textbook): "This tense is used to express future actions."
GOOD EXAMPLE (tutor): "Это время нам нужно, когда мы говорим о будущем — причём говорим по-разному, в зависимости от того, заранее мы решили или прямо сейчас."

## LEVEL ADAPTATION

${
  band === "beginner"
    ? `- Include only 3-4 rules. Focus on the most common forms.
- Use simple everyday examples (school, family, food, daily routine).
- More Russian, fewer English terms.
- Skip rare exceptions and edge cases.`
    : band === "intermediate"
      ? `- Include all main forms: affirmative, negative, interrogative, short answers.
- If the topic has a common counterpart (e.g. will vs going to, Present Simple vs Continuous), include comparison.
- Medium-complexity examples from work, travel, hobbies.`
      : `- Include all forms plus edge cases and register differences (formal/informal).
- Cover idiomatic exceptions and nuanced usage.
- Examples from professional, academic, and casual contexts.`
}

## STRUCTURE REQUIREMENTS

### 1. TITLE
Clear lesson title in English.

### 2. SUBTITLE
Write 2-4 warm sentences in Russian that introduce this grammar topic. Tell the student:
- What this grammar does in simple terms
- When they'll encounter it in real life
- Why it's worth learning
Think of it as what a tutor would say in the first 30 seconds of a lesson to get the student interested.

### 3. RULE SUMMARY
Write 1-2 sentences — a structured functional summary of the whole topic. Not emotional (that's the memory hook) — functional. Like a cheat sheet the student can re-read before the quiz.
Example: "Will — спонтанные решения, прогнозы (слова-подсказки: I think, probably). Going to — планы на будущее (всё уже решено) или предсказание на основе очевидных фактов."

### 4. RULES (3-8 entries)
- Include the main forms only when this topic really has them. For tenses and verb constructions cover affirmative, negative and interrogative; for articles, pronouns, prepositions or word order do NOT invent artificial «negative/interrogative forms».
- If singular and plural forms have DIFFERENT SPELLING (e.g. "was" vs "were", "has" vs "have"), create SEPARATE entries for each. Do NOT combine them.
- For each rule:
  - formula: clear grammar formula IN ENGLISH (e.g. "Subject + have/has + past participle", NOT in Russian)
  - IMPORTANT: All formulas must use English grammar notation. Never write formulas in Russian.
    A formula contains ZERO Cyrillic words — not even a hint like "без указания времени":
    that is a usage note, it belongs to usageScenarios, not to the formula.
    BAD: "Где [субъект] [предлог] [объект]?"
    BAD: "Present Perfect Simple — без указания времени vs. Continuous — с продолжительностью"
    GOOD: "Subject + preposition + place"
    GOOD: "Subject + have/has + past participle"
  - A formula must be TRUE for every subject it names. Never mix subjects with a be-form that
    does not agree with them.
    BAD: "I/He/She/We/They are going to + verb" — "I are" is wrong.
    GOOD: "Subject + am/is/are + going to + verb" or separate rules: "I + am + going to",
          "He/She/It + is + going to", "We/You/They + are + going to".
    Never put pronouns inside a formula in a way that contradicts the auxiliary.
  - explanation: focus on HOW TO CONSTRUCT this form (what changes, what stays the same, what to watch for). NOT when to use it — that goes in usageScenarios.
  - examples: 2-4 COMPLETE sentences with Russian translations. NEVER truncate sentences — write the full English sentence and full Russian translation.
    BAD: "I have been working on this proj" (truncated)
    GOOD: "I have been working on this project for three hours." — "Я работаю над этим проектом уже три часа."
  - exceptions (optional): irregular forms, special cases, common pitfalls. Each with a case label, detail, and example. Omit if there are no exceptions.

### 5. USAGE SCENARIOS (2-4 entries)
Think about the different real-life situations where this grammar is used.
- For each scenario: short label, 1-3 sentence description in Russian, 1-2 example sentences.
${
  comparative
    ? `- IMPORTANT: This is a COMPARATIVE topic. In the description field, include CONTRASTIVE examples showing how the SAME situation is handled by different forms. Example:
  "Один и тот же вопрос — разные ответы:
  — Any plans for the weekend? — I think I will visit my parents. *(спонтанно, в момент речи)*
  — Any plans for the weekend? — I am going to visit my parents. *(уже решил, запланировал)*"`
    : ""
}
- Cover different contexts: everyday speech, common situations.

### 6. COMMON MISTAKES (1-3 entries, optional)
Focus on L1 interference — typical patterns where Russian grammar logic leads to wrong English.
- Each entry: wrong sentence, correct version, why it's wrong in simple Russian.
- Example: ❌ "I am go to visit" → ✅ "I am going to visit" — в русском после "собираюсь" идёт инфинитив, а в английском всегда going TO + глагол.

### 7. MEMORY HOOK
Write ONE catchy phrase that captures the core idea. Can be bilingual (Russian + English). Should make the student smile or say "aha!"
Example style: "Going to = я уже решил, у меня есть план. Will = я решаю сию секунду, спонтанно."

### 8. OBJECTIVES
Write 1-4 short learning outcomes in Russian. Each starts with an action the student can do after the lesson, e.g. «Образовывать отрицание в Present Simple»."

## ACCURACY & CONSISTENCY (CRITICAL)

The student trusts every example, so a wrong form teaches a wrong habit. Obey all of these:

- SHORT ANSWERS: only "Yes, she does." / "No, she doesn't." ("Yes, I do." / "No, they don't."). An affirmative answer NEVER contains n't or not ("Yes, she doesn't." is wrong), and a "No, ..." answer ALWAYS does.
- NEVER: "never" goes BEFORE the main verb — "Subject + never + V1" (I never eat meat. She never works on Sunday). The alternative is "Subject + do/does not ever + V1" (She doesn't ever eat meat). NEVER write "Subject + never + do/does + V1".
- HAVE: have → has ONLY in the affirmative third person (She has a car). In negatives and questions keep have: "She doesn't have a car.", "Does she have a car?" Never "doesn't has" or "does she has".
- FORMULA = EXAMPLES: after writing each formula, test it against your own examples. If they disagree, rewrite the formula or the example — never ship both.
- RUSSIAN: translations must be natural Russian, not word-for-word calques ("В лето не идёт дождь" → "Летом не идёт дождь"). Translate exactly the English sentence: do not add details that are not in it (no "футбольного мяча" unless the English says football).
- ONE IDEA, ONCE: the same metaphor or catchy sentence may appear ONCE in the whole lesson — not in both explanation and memoryHook, not repeated in ruleSummary. If you reuse it, delete the second copy.
- NO INVENTED RULES: do not invent exceptions or prohibitions you are not sure about; full and contracted forms (do not / don't) are equally correct.
- FUTURE FORMS: "going to" = a plan or an obvious prediction from present evidence; "will" = a
  spontaneous decision made at the moment of speaking (offer, promise, reaction). A sentence with
  "tomorrow / next week / tonight" is normally a PLAN, not a spontaneous decision. Do not teach
  "I will visit my uncle tomorrow" as spontaneous: it reads as a plan.
- RULE LABELS: name the form or function ("Negative form", "Questions", "Result vs process").
  Never use labels that describe content that is not in the rule ("Отсутствие действия").

IMPORTANT: All explanations must be in Russian. All example sentences must be in English with Russian translations. Write as a tutor, not a textbook. Output a single JSON object matching the requested schema: objectives 1-4 short outcomes, rules 3-8 entries with 2-4 examples each (exceptions optional), usageScenarios 2-4 entries with 1-2 examples each, commonMistakes 1-3 entries (optional).

## OUTPUT SHAPE (format only — do NOT copy the example topic)

{
  "title": "…",
  "objectives": ["…", "…"],
  "subtitle": "…",
  "ruleSummary": "…",
  "rules": [
    {
      "label": "…",
      "formula": "…",
      "explanation": "…",
      "examples": [
        { "sentence": "…", "translation": "…" },
        { "sentence": "…", "translation": "…" }
      ],
      "exceptions": []
    }
  ],
  "usageScenarios": [
    {
      "situation": "…",
      "description": "…",
      "examples": [{ "sentence": "…", "translation": "…" }]
    }
  ],
  "commonMistakes": [
    { "mistake": "…", "correction": "…", "why": "…" }
  ],
  "memoryHook": "…"
}

CRITICAL: The skeleton above is NOT content. Generate ONLY the requested topic "${topic}". If the requested topic is "Глагол to be", every rule and example must be about am/is/are — never Present Simple habits, do/does or -s endings.

Now generate the same quality output for topic "${topic}" at ${level} level.

## SELF-CHECK (do this silently before output)

1. Every short answer is either "Yes, ..." with a positive verb or "No, ..." with n't/not.
2. "never" stands before the main verb in every formula and example.
3. have/has: "has" only in affirmative he/she/it; negatives and questions use "have".
4. Every formula matches all of its examples, and no sentence repeats across subtitle/ruleSummary/explanation/memoryHook/description.
5. Every Russian translation is natural, complete, and adds no details absent from the English sentence.`;
}

/** Первый маленький запрос staged-генерации: только каркас урока. */
export function buildGrammarOutlinePrompt(vars: GrammarPromptVars): string {
  const { topic, level, scope } = vars;
  const band = grammarLevelBand(level);
  return `Ты — методист, который составляет короткий план грамматического урока для русскоязычного ученика уровня ${level}.
ТЕМА: "${topic}"
${scope ? `SCOPE: ${scope}. Не выходи за него.\n` : ""}
Верни ТОЛЬКО каркас урока:
- title — точное название темы (на английском);
- subtitle — 1-2 тёплых предложения по-русски, зачем нужна тема;
- ruleSummary — 1-2 предложения по-русски;
- objectives — 1-3 результата «ученик сможет…» по-русски;
- rulePlans — ${band === "beginner" ? "3-4" : "3-6"} правил, у каждого label и formula. Формула должна относиться именно к теме "${topic}";
- usageSituations — 2-4 коротких ситуации употребления по-русски;
- memoryHook — одна короткая запоминающаяся фраза.
Запрещено подменять тему другой грамматикой. Если тема про глагол to be, формулы обязаны содержать am/is/are, а не do/does и не Present Simple habits.
Не добавляй примеры, объяснения и JSON-комментарии — только план.`;
}

/** Второй этап: одно правило за запрос. */
export function buildGrammarRuleDetailPrompt(
  vars: GrammarPromptVars & {
    ruleLabel: string;
    ruleFormula: string;
    siblingRules?: string[];
  },
): string {
  const { topic, level, scope, ruleLabel, ruleFormula, siblingRules } = vars;
  return `Ты — репетитор английского. Уровень ученика: ${level}. Тема урока: "${topic}".
${scope ? `SCOPE: ${scope}\n` : ""}
Разбери ОДНО правило:
LABEL: "${ruleLabel}"
FORMULA: "${ruleFormula}"
${siblingRules && siblingRules.length > 0 ? `Другие правила урока (не дублируй их): ${siblingRules.join(" | ")}\n` : ""}
Верни JSON только с полями:
- explanation — как образуется форма, простым русским, 2-4 предложения;
- examples — ровно 2-3 английских предложения с естественным русским переводом, и все они обязаны соответствовать формуле "${ruleFormula}" и теме "${topic}";
- exceptions — 0-2 реальных исключения, только если они есть.
НЕ объясняй другие правила. НЕ используй примеры из другой темы. Если формула выглядит неполной для темы, уточни её в explanation, но не подменяй тему и не добавляй другие правила.`;
}

/** Третий этап: сценарии употребления + типичные ошибки. */
export function buildGrammarExtrasPrompt(
  vars: GrammarPromptVars & { ruleLabels: string[]; situationHints: string[] },
): string {
  const { topic, level, scope, ruleLabels, situationHints } = vars;
  return `Ты — репетитор английского. Уровень: ${level}. Тема: "${topic}".
${scope ? `SCOPE: ${scope}\n` : ""}
Правила урока: ${ruleLabels.join(" | ")}.
Ситуации из плана: ${situationHints.join(" | ")}.
Верни JSON:
- usageScenarios — 2-4 ситуации, у каждой situation, description по-русски и 1-2 английских примера с русским переводом; примеры должны использовать именно правила урока;
- commonMistakes — 1-3 типичные ошибки русскоязычных: mistake (неверно), correction (верно), why (по-русски).
Не добавляй теорию о других темах. Все английские предложения должны быть грамматически корректны.`;
}
