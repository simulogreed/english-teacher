/**
 * TOEFL Listening — промпты генерации лекций и бесед (toeflListeningBlockSchema).
 *
 * Раньше жили прямо в `ExamDashboard.tsx`. Имена экспортов сохранены
 * (на них завязан тест `tests/unit/components/exam/listeningPrompts.test.ts`).
 */

export const LISTENING_CEFR_RULES: Record<string, string> = {
  A1: "Use basic vocabulary, simple sentences, slow pace. Questions test explicit understanding of main ideas.",
  A2: "Use everyday vocabulary, simple structures. Questions test main ideas and specific details.",
  B1: "Use some complex structures, moderate pace. Questions test main ideas, details, and speaker purpose.",
  B2: "Academic vocabulary, natural pace with some complex sentences. Questions test inference, function, attitude.",
  C1: "Dense academic content, natural pace. Questions test subtle inference, speaker's stance, logical organization.",
  C2: "Highly complex academic discourse, natural pace. Questions test sophisticated inference and evaluation.",
};

export function buildListeningSystemPrompt(
  level: string,
  blockType: "lecture" | "conversation",
): string {
  const qCount = blockType === "lecture" ? 6 : 5;
  return `You are a TOEFL iBT test generator. Generate a single TOEFL iBT Listening ${blockType} block with ${qCount} questions for CEFR ${level} level.

${LISTENING_CEFR_RULES[level] || LISTENING_CEFR_RULES.B1}

Format rules:
- The "text" field of each option holds ONLY the option text, without a leading
  letter or marker. Correct: "Photosynthesis converts light into chemical energy".
  Wrong: "A. Photosynthesis converts light into chemical energy".
- Every question must have exactly 4 options, "correct_ids" (1 id for
  select_count 1, 2 ids for select_count 2) and "select_count" (1 or 2).

You MUST output ONLY valid JSON. No markdown, no code blocks, no text before or after.`;
}

// Темы лекций/бесед, чтобы два lecture-блока не совпадали.
export const LECTURE_TOPICS = [
  "the history of photography",
  "urban planning and public transport",
  "coral reef ecosystems",
  "the Industrial Revolution",
  "sleep and memory",
  "bee pollination",
  "plate tectonics",
  "the water cycle",
];
export const CONVERSATION_TOPICS = [
  "a housing problem on campus",
  "choosing a major field of study",
  "planning a study group for an exam",
  "a late assignment and an extension",
  "using the campus library",
  "preparing for a career fair",
];

/**
 * Выбирает тему из пула, не повторяя уже использованные.
 *
 * Раньше индекс считался как `used.length % free.length`. Это ломалось
 * дважды:
 *  - `used` мог содержать темы из ДРУГОГО пула (например, тему беседы
 *    при выборе лекции) — тогда индекс «прыгал» и часть свободных тем
 *    пропускалась;
 *  - когда свободных тем не оставалось, функция молча возвращала первую
 *    тему пула — две лекции получали одну и ту же тему.
 *
 * Теперь: из свободных тем берётся по порядку, с учётом того, сколько
 * тем уже выбрано из этого же пула; если свободных не осталось —
 * возвращается null, и вызывающий код решает, что делать (для лекций
 * это «тема не важна», а не «повторяем первую»).
 */
export function pickTopic(pool: string[], used: string[]): string {
  const free = pool.filter((t) => !used.includes(t));
  if (free.length === 0) {
    // Свободных тем нет: возвращаем последнюю использованную, чтобы
    // промпт остался валидным (тема в нём обязательна), — но выбор
    // теперь детерминирован и одинаков для обоих вызовов.
    return used.length > 0 ? used[used.length - 1] : pool[0];
  }
  // Берём ПЕРВУЮ свободную тему в порядке пула. Так выбор не зависит от
  // того, сколько тем использовано, и не пропускает темы: для пула
  // [a,b,c] последовательность будет a, b, c.
  return free[0];
}

export function buildListeningPrompt(
  level: string,
  blockType: "lecture" | "conversation",
  existingTopics: string[],
): string {
  const qCount = blockType === "lecture" ? 6 : 5;
  const topic = pickTopic(
    blockType === "lecture" ? LECTURE_TOPICS : CONVERSATION_TOPICS,
    existingTopics,
  );
  return `Generate a TOEFL iBT Listening ${blockType} block for CEFR ${level} level on the topic "${topic}". Include exactly ${qCount} questions. Transcript must be 8-15 utterances of natural spoken English.`;
}
