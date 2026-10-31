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
}

export function buildRoadmapPrompt({ goal, level, cefrLevel }: RoadmapPromptVars): string {
  return `Generate a structured learning roadmap for a Russian-speaking English learner.
Goal: ${goal}. Current level: ${level}${cefrLevel ? ` (CEFR ${cefrLevel})` : ""}.

RULES:
- Create exactly 5-8 units: EXACTLY ONE "intro" FIRST, then "lesson" units. There is no final test unit.
- cefrLevel = the student's CURRENT level from the profile (${cefrLevel ?? "take it from the profile"}), NOT the target level from the goal. A goal of B1 with current A2 → "A2". Never write "beginner" in cefrLevel.
- Each unit has: title (short; an English grammar term is fine), description (1-2 sentences IN RUSSIAN), type, suggestedTopics (array of short topic names).
- The FIRST unit MUST have type: "intro" with suggestedTopics: [] — a general overview, no deep grammar, no quiz.
- The LAST unit is a regular "lesson": a final review/practice of the goal, not a test — its type is "lesson", never "test".
- All other units have type: "lesson".

GOAL DOMAIN (most important):
- The plan must teach the REAL topic of the goal, not a generic grammar course. For goal "improve travel skills for B1" the lessons are: airport, hotel, directions, tickets, cafe — with the travel vocabulary and phrases a traveller needs.
- Grammar is only a helper: at most HALF of the lesson units may be purely grammar units; the rest must be practical goal topics.
- Titles and descriptions must show the goal domain explicitly (e.g. "At the airport: check-in", "Hotel: requests and problems").

QUALITY:
- No duplicate or overlapping topics; decompose into distinct aspects.
- Order units from simple to complex — a logical learning path toward the goal.
- suggestedTopics: 1-3 short names per lesson, e.g. "check-in questions", "polite requests"; no long sentences.
- Keep all strings short and concise. No extra text or commentary outside the JSON.`;
}
