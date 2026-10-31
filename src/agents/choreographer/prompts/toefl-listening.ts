/**
 * TOEFL Listening — промпты генерации лекций и бесед (toeflListeningBlockSchema).
 *
 * Раньше жили прямо в `ExamDashboard.tsx`. Имена экспортов сохранены
 * (на них завязан тест `tests/unit/components/exam/listeningPrompts.test.ts`).
 */

const LISTENING_CEFR_RULES: Record<string, string> = {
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

export function pickTopic(pool: string[], used: string[]): string {
  const free = pool.filter((t) => !used.includes(t));
  return (free.length > 0 ? free : pool)[
    used.length % (free.length > 0 ? free.length : pool.length)
  ];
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
