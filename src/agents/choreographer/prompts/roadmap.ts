/**
 * Промпт генератора учебного плана (roadmapSchema).
 *
 * Раньше жил инлайном в `execute` инструмента createRoadmap.
 */
export interface RoadmapPromptVars {
  goal: string;
  level: string;
  /** Текущий CEFR из профиля (A1..C2): цель может быть выше фактического уровня. */
  cefrLevel?: string;
  /** Тема, выбранная кнопкой «Изучить» в Grammar Path. */
  sourceTopic?: string;
}

export function buildRoadmapPrompt({
  goal,
  level,
  cefrLevel,
  sourceTopic,
}: RoadmapPromptVars): string {
  const sourceSection = sourceTopic
    ? `
SOURCE GRAMMAR TOPIC (highest priority): "${sourceTopic}"
- This roadmap is created from the student's Grammar Path.
- ALL lesson units must stay inside this exact grammar topic. Decompose it into forms, usage, questions/negatives, common mistakes and review.
- lessonKind must be "grammar" for teaching units and "review" only for the final mixed review.
- Do NOT replace this topic with travel, business, exam or other profile goals.
- suggestedTopics must be grammar sub-aspects of "${sourceTopic}", not situations like airport/hotel.
`
    : "";

  return `Generate a structured learning roadmap for a Russian-speaking English learner.
Goal: ${goal}. Current level: ${level}${cefrLevel ? ` (CEFR ${cefrLevel})` : ""}.
${sourceSection}

RULES:
- Create exactly 5-8 units: EXACTLY ONE "intro" FIRST, then "lesson" units. There is no final test unit.
- cefrLevel = the student's CURRENT level from the profile (${cefrLevel ?? "take it from the profile"}), NOT the target level from the goal. A goal of B1 with current A2 → "A2". Never write "beginner" in cefrLevel.
- Each unit has: title (short; an English grammar term is fine), description (1-2 sentences IN RUSSIAN), type, lessonKind, suggestedTopics (array of short topic names).
- lessonKind is required for lesson units: "grammar" (rule/form), "practical" (real-life function/situation), or "review" (mixed retrieval practice).
- The FIRST unit MUST have type: "intro" with suggestedTopics: [] — a general overview, no deep grammar, no quiz. Its lessonKind may be "grammar" (ignored by the UI).
- The LAST unit is a regular "lesson" with lessonKind: "review": a final mixed review/practice of the goal, not a test — its type is "lesson", never "test".
- All other units have type: "lesson".

GOAL DOMAIN (most important):
- The plan must teach the REAL topic of the goal, not a generic grammar course. For goal "improve travel skills for B1" the lessons are: airport, hotel, directions, tickets, cafe — with the travel vocabulary and phrases a traveller needs.
- Grammar is only a helper: at most HALF of the lesson units may have lessonKind "grammar"; the rest must have lessonKind "practical" (plus the final "review").
- A practical unit must be usable as a rehearsal of a real situation: the student should finish it with phrases they can say and a communicative task they can perform.
- Titles and descriptions must show the goal domain explicitly (e.g. "At the airport: check-in", "Hotel: requests and problems").
- For every practical unit, suggestedTopics must name 1-3 concrete language tools (functions, phrases or grammar patterns) the student will practise, e.g. ["polite requests with could", "questions with can I"]. A vague topic like "airport" is not enough.

QUALITY:
- No duplicate or overlapping topics; decompose into distinct aspects.
- Order units from simple to complex — a logical learning path toward the goal.
- suggestedTopics: 1-3 short names per lesson, e.g. "check-in questions", "polite requests"; no long sentences.
- Keep all strings short and concise. No extra text or commentary outside the JSON.`;
}
