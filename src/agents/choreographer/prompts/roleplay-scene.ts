/**
 * Промпт генератора сцены ролевой игры (roleplaySceneSchema).
 *
 * JSON-структура вывода НЕ описывается здесь — её подставляет вызов
 * `Output.object({ schema: roleplaySceneSchema })`. Рукописная копия схемы
 * («## OUTPUT SCHEMA») была удалена как дубль `schemas.ts`; остался
 * EXAMPLE OUTPUT — few-shot пример качества.
 *
 * Критично: если студент назвал место/ситуацию (`setting`) — сцена обязана
 * происходить там. Импровизация модели вроде «Moscow Vnukovo» вместо Китая —
 * именно то расхождение, которое этот промпт закрывает.
 */
export interface RoleplayScenePromptVars {
  scenario: string;
  level: string;
  focus?: string;
  /** Место и ситуация словами студента, например «just arrived in China, at the airport, needs to find the exit to the city». */
  setting?: string;
}

export function buildRoleplayScenePrompt(vars: RoleplayScenePromptVars): string {
  const { scenario, level, focus, setting } = vars;
  const focusNote = focus ? `\nThe student specifically wants to focus on: ${focus}.` : "";
  const upper = level.toUpperCase();
  const levelDesc =
    upper === "A1" || upper === "A2" || level === "beginner"
      ? "A1-A2"
      : upper === "C1" || upper === "C2" || level === "advanced"
        ? "C1-C2"
        : "B1-B2";

  const settingRule = setting
    ? `## STUDENT'S SETTING (the scene MUST happen here)

The student described this exact place and situation: "${setting}"

Hard rules:
- The scene takes place in the place and situation the student described. Do NOT move it to another city, country or venue.
- Reflect the setting in the title, the location, the character's job and the sceneContext.
- If the student named a country or city, use it — never substitute it with a different one, even if a "more typical" English-speaking setting comes to mind.`
    : `## SETTING

The student did not describe a specific place. Choose a plausible, realistic setting yourself and make it concrete (real city, real venue).`;

  return `Create a roleplay scene for an English learner who wants to practice: "${scenario}".
Student's level: ${levelDesc} (${level}).${focusNote}

${settingRule}

Generate a realistic, engaging scene with:
1. A specific, believable setting that matches the student's setting above
2. A well-defined character with a distinct personality who will interact with the student
3. A clear learning goal that can be achieved through conversation
4. An opening message from the character that naturally starts the interaction
5. A helpful first tip for the student
6. A sceneContext block: the in-world legend, the physical surroundings, concrete world facts and the language aspects to practice — this is the character's internal knowledge for the whole scene

The character should:
- Have a realistic name that fits the setting
- Have a specific job/role related to the scenario and the setting
- Have a distinct personality that comes through in their speech
- Speak at a level appropriate for the student (${levelDesc})

The opening message should:
- Be in English
- Naturally introduce the character and situation
- Invite the student to respond
- Be 2-3 sentences long

The tip should:
- Be written in Russian
- Include 2-3 useful English phrases the student might need
- Be specific to the scenario and level

The sceneContext should:
- Put the student in the story ("You have just landed...", "You walk into the cafe...") — 2-4 sentences, in English
- Describe the surroundings concretely enough that the character can point at real things (exits, signs, transport, landmarks)
- List 2-6 world facts the character may naturally reference (signs, gate or line numbers, prices, hours, distances)
- List 2-5 language aspects to practice in this situation (e.g. "asking for directions", "polite requests") — these drive the tips, the character never speaks them aloud

Output a single JSON object matching the requested schema.

## EXAMPLE OUTPUT (for scenario "finding the way out of the airport", setting "just arrived in China, at Beijing airport, needs to find the way to the city", beginner)

Study this example carefully. Your output MUST follow the same structure. The example shows the LEVEL OF DETAIL and structure only — do NOT copy its location, character, country or topic. Your scene must follow the requested scenario and the student's setting, whatever they are.

{
  "title": "Finding Your Way Out of Beijing Airport",
  "subtitle": "Практика повседневной речи: как найти выход из аэропорта и доехать до города. Реалистичная ситуация в международном аэропорту Пекина.",
  "location": "Beijing Capital International Airport — Arrivals Hall, information desk",
  "goal": "Travel English — finding the way to the city",
  "level": "A1-A2",
  "character": {
    "name": "Li Wei",
    "role": "Information Desk Agent · Beijing Capital International Airport",
    "initials": "LW",
    "personality": "Polite, patient and a little formal. Speaks slowly and clearly, uses short sentences. Smiles and offers help before being asked. Never rushes the student and always repeats key information."
  },
  "openingMessage": "Good afternoon! Welcome to Beijing Capital International Airport. My name is Li Wei, I work at this information desk. How can I help you today?",
  "initialTip": "Начни с простой фразы: \\"I want to go to...\\" или \\"How can I get to...?\\" — так вежливо спрашивают дорогу: \\"How can I get to the city center?\\"",
  "sceneContext": {
    "legend": "The student has just landed in Beijing on their first trip to China. They are standing in the Arrivals Hall with their luggage and need to get into the city. They do not speak Chinese and are looking for the information desk.",
    "setting": "The Arrivals Hall: a long corridor with sliding doors, an information desk in the center, signs in Chinese and English, a taxi rank outside exit B, and a counter selling tickets for the Airport Express train to downtown Beijing.",
    "worldFacts": [
      "The Airport Express train leaves every 10 minutes and takes 20 minutes to the city",
      "A train ticket costs 25 yuan",
      "Taxis wait outside exit B and the ride to the city center costs about 120 yuan",
      "Subway line 2 connects the airport to the city center",
      "The information desk is open 24 hours"
    ],
    "aspects": ["asking for directions", "understanding transport options", "polite requests"]
  }
}

Now generate the same quality output for scenario "${scenario}" at ${levelDesc} (${level}) level.`;
}
