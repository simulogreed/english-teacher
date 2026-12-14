/**
 * Промпт практического урока (practicalLessonSchema).
 *
 * Отличие от grammar.ts: здесь цель — не объяснить парадигму, а подготовить
 * ученика к реальной ситуации. Грамматика допустима только как опора для
 * фраз, а центральные элементы — scenario, keyPhrases, dialogue и
 * productionTask.
 */
export interface PracticalPromptVars {
  topic: string;
  level: string;
  /** Scope юнита из roadmap: конкретная функция/ситуация. */
  scope?: string;
  /** Для review-юнитов: смешать пройденное, не вводить новую теорию. */
  review?: boolean;
}

function practicalLevelBand(level: string): "beginner" | "intermediate" | "advanced" {
  const upper = level.toUpperCase();
  if (upper === "A1" || upper === "A2" || level === "beginner") return "beginner";
  if (upper === "C1" || upper === "C2" || level === "advanced") return "advanced";
  return "intermediate";
}

export function buildPracticalLessonPrompt({
  topic,
  level,
  scope,
  review = false,
}: PracticalPromptVars): string {
  const band = practicalLevelBand(level);
  const levelRules =
    band === "beginner"
      ? `- Use short high-frequency phrases and simple sentence frames.
- Translate every English phrase and dialogue line into simple Russian.
- Keep the dialogue to 4-6 short turns.`
      : band === "advanced"
        ? `- Include register, politeness and natural alternatives (formal/neutral/informal).
- Use nuanced functional language, but keep every phrase reusable outside the lesson.
- The dialogue may have 6-10 turns and realistic complications.`
        : `- Use natural everyday/work phrases, 1-2 useful alternatives per function.
- The dialogue should sound like a real conversation, not a textbook drill.
- Include one common misunderstanding or repair phrase.`;

  return `You are a practical English coach preparing a ${level}-level Russian-speaking learner (CEFR band: ${band}) for a real-life situation.

TOPIC: "${topic}"
${scope ? `UNIT SCOPE: ${scope}\nFollow this scope strictly. Do not turn the lesson into a general grammar overview.\n` : ""}
${review ? `MODE: REVIEW. Recycle language from the course, mix functions and do not introduce a large new theory block. The student should retrieve and use what they already know.\n` : ""}

## WHAT THE LESSON MUST DELIVER

1. A concrete situation the student can rehearse mentally and aloud.
2. 4-8 key phrases/chunks that solve communicative tasks in that situation.
3. A short model dialogue showing those phrases in action.
4. A production task where the student speaks/writes their own response.
5. A short memory hook, not a grammar lecture.

## LEVEL ADAPTATION

${levelRules}

## STRUCTURE REQUIREMENTS

### 1. TITLE
Short English title, e.g. "At the Airport: Check-in".

### 2. SUBTITLE
2-4 warm Russian sentences: what situation we rehearse and why these phrases matter.

### 3. OBJECTIVES
1-4 observable can-do outcomes in Russian. Start with an action:
«Сказать, где находится выход», «Вежливо попросить другой номер», etc.

### 4. SCENARIO
- title — short situation name;
- setting — place, time, context in Russian;
- goal — what the student needs to achieve in Russian;
- roles — 2-3 roles, each with a short task in Russian.

### 5. KEY PHRASES (4-8)
For every item:
- phrase — a complete usable English chunk, not a single abstract grammar label;
- translation — natural Russian;
- whenToUse — one sentence in Russian explaining the communicative purpose;
- example — one short English sentence using the phrase in this situation.

Do NOT include phrases like "Present Simple" or "Subject + verb". Phrases must be things a person can actually say.

### 6. DIALOGUE (4-10 lines)
- Write a realistic exchange between the roles.
- Every line has speaker, English line and Russian translation.
- Reuse at least 3 key phrases exactly or in a natural inflected form.
- End with a turn where the student could respond.

### 7. COMMON MISTAKES (optional, 1-3)
Typical Russian-L1 interference in THIS situation:
wrong phrase → correct phrase → short Russian explanation.

### 8. PRODUCTION TASK
- prompt — what the student should say/write in the situation, in Russian;
- checklist — 2-5 concrete things a good answer should include.

### 9. MEMORY HOOK
One short memorable phrase that helps remember the core functional language.

## ACCURACY & USABILITY (CRITICAL)

- Every English phrase and dialogue line must be natural and grammatical.
- Translations must be natural Russian and match the English exactly.
- No invented cultural facts, prices, gate numbers or names unless needed by the scene.
- Do not introduce grammar rules from other topics.
- Do not repeat the same phrase in keyPhrases.
- Prefer "Could you…?", "I'd like…", "Sorry, I didn't catch that" and other reusable chunks over long literary sentences.
- The production task must be answerable using the lesson's phrases.

Output a single JSON object matching the requested schema.`;
}
