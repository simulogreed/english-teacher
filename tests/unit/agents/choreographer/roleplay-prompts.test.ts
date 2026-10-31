import { describe, it, expect } from "vitest";
import { buildRoleplayScenePrompt } from "@/agents/choreographer/prompts/roleplay-scene";
import { buildCharacterPrompt } from "@/agents/choreographer/prompts/roleplay-character";
import { roleplaySceneSchema } from "@/agents/choreographer/schemas";
import type { RoleplayScene } from "@/types/roleplay";

// ─── Генератор сцены: легенда студента обязана дойти до генерации ───────
// Регрессия «Moscow Vnukovo вместо Китая»: студент назвал место и ситуацию,
// а модель поставила сцену в другой стране. Легенда передаётся через
// `setting`, и промпт обязан запрещать подмену места.

describe("buildRoleplayScenePrompt: setting (легенда студента)", () => {
  it("включает setting и жёсткое правило «сцена происходит там, где сказал студент»", () => {
    const prompt = buildRoleplayScenePrompt({
      scenario: "finding the way out of the airport",
      level: "beginner",
      setting:
        "just arrived in China, standing at Beijing airport, needs to find the exit to the city",
    });

    expect(prompt).toContain("just arrived in China, standing at Beijing airport");
    expect(prompt).toContain("STUDENT'S SETTING");
    expect(prompt).toMatch(/Do NOT move it to another city, country or venue/);
    expect(prompt).toMatch(/never substitute it with a different one/);
  });

  it("без setting — генератор выбирает локацию сам", () => {
    const prompt = buildRoleplayScenePrompt({ scenario: "ordering coffee", level: "intermediate" });

    expect(prompt).toContain("The student did not describe a specific place");
    expect(prompt).not.toContain("STUDENT'S SETTING");
  });

  it("пример вывода содержит sceneContext (легенда, окружение, факты, аспекты)", () => {
    const prompt = buildRoleplayScenePrompt({
      scenario: "airport",
      level: "beginner",
      setting: "China airport",
    });

    expect(prompt).toContain("sceneContext");
    expect(prompt).toContain("legend");
    expect(prompt).toContain("worldFacts");
    expect(prompt).toContain("aspects");
    // Пример должен показывать Китай, а не Москву — иначе bias возвращается.
    expect(prompt).toContain("Beijing Capital International Airport");
    expect(prompt).not.toContain("Vnukovo");
  });

  it("не должен содержать «Russian-speaking» bias, ведущий к Москве по умолчанию", () => {
    const prompt = buildRoleplayScenePrompt({
      scenario: "airport",
      level: "beginner",
      setting: "China airport",
    });

    expect(prompt).not.toContain("Russian-speaking");
  });

  it("мапит уровень и передаёт focus", () => {
    const prompt = buildRoleplayScenePrompt({
      scenario: "job interview",
      level: "beginner",
      focus: "Travel English",
    });

    expect(prompt).toContain("A1-A2");
    expect(prompt).toContain("Travel English");
  });
});

// ─── Системный промпт персонажа: контекст ситуации и запрет обучения ────

const baseScene: RoleplayScene = {
  id: "s1",
  title: "Finding Your Way Out of Beijing Airport",
  subtitle: "Практика повседневной речи",
  location: "Beijing Capital International Airport — Arrivals Hall",
  goal: "Travel English — finding the way to the city",
  level: "A1-A2",
  character: {
    name: "Li Wei",
    role: "Information Desk Agent · Beijing Capital International Airport",
    initials: "LW",
    personality: "Polite, patient and a little formal.",
  },
  openingMessage: "Good afternoon! Welcome to Beijing Capital International Airport.",
  initialTip: "Используй «How can I get to...?»",
  sceneContext: {
    legend: "The student has just landed in Beijing on their first trip to China.",
    setting: "Arrivals Hall: sliding doors, information desk, signs in Chinese and English.",
    worldFacts: [
      "The Airport Express train takes 20 minutes to the city",
      "A train ticket costs 25 yuan",
    ],
    aspects: ["asking for directions", "polite requests"],
  },
};

describe("buildCharacterPrompt: контекст ситуации только в системном промпте", () => {
  it("включает легенду, окружение, факты мира и аспекты", () => {
    const prompt = buildCharacterPrompt(baseScene);

    expect(prompt).toContain("Scene Context (internal knowledge");
    expect(prompt).toContain("The student has just landed in Beijing");
    expect(prompt).toContain("Arrivals Hall: sliding doors");
    expect(prompt).toContain("The Airport Express train takes 20 minutes to the city");
    expect(prompt).toContain("asking for directions");
  });

  it("для старых сессий без sceneContext мягко деградирует на location/goal", () => {
    const legacyScene: RoleplayScene = { ...baseScene, sceneContext: undefined };
    const prompt = buildCharacterPrompt(legacyScene);

    expect(prompt).toContain(baseScene.location);
    expect(prompt).toContain(baseScene.goal);
    expect(prompt).not.toContain("Scene Context (internal knowledge");
  });
});

describe("buildCharacterPrompt: запрет учительского голоса в реплике персонажа", () => {
  it("содержит явный запрет обучения внутри characterMessage", () => {
    const prompt = buildCharacterPrompt(baseScene);

    expect(prompt).toContain("ABSOLUTE RULE: no teaching inside your message");
    expect(prompt).toMatch(/you can say/);
    expect(prompt).toMatch(/it's better to say/);
    expect(prompt).toMatch(/Great job!/);
    expect(prompt).toContain("any praise or evaluation of progress");
    expect(prompt).toContain("Switching to Russian, or mixing languages");
  });

  it("вся педагогика уходит в tip/congratulations, пример continue содержит русский tip", () => {
    const prompt = buildCharacterPrompt(baseScene);

    expect(prompt).toContain("All learning content goes to other fields");
    expect(prompt).toContain('"text": "Если собеседник тебя не понял');
    // Пример characterMessage — чистая роль, без разбора грамматики.
    expect(prompt).toContain('"characterMessage": "A hotel, I see.');
  });

  it("пример completed — прощание в роли, без оценки прогресса в реплике", () => {
    const prompt = buildCharacterPrompt(baseScene);

    expect(prompt).toContain("The closingMessage stays in character");
  });
});

// ─── Схема: sceneContext обязателен при генерации ────────────────────────

describe("roleplaySceneSchema: sceneContext обязателен для новой сцены", () => {
  const validScene = {
    title: "Finding Your Way Out of Beijing Airport",
    subtitle: "Практика повседневной речи",
    location: "Beijing Capital International Airport — Arrivals Hall",
    goal: "Travel English — finding the way to the city",
    level: "A1-A2",
    character: {
      name: "Li Wei",
      role: "Information Desk Agent",
      initials: "LW",
      personality: "Polite, patient.",
    },
    openingMessage: "Good afternoon! How can I help you?",
    initialTip: "Используй «How can I get to...?»",
    sceneContext: {
      legend: "The student has just landed in Beijing.",
      setting: "Arrivals Hall with an information desk.",
      worldFacts: ["The train takes 20 minutes", "A ticket costs 25 yuan"],
      aspects: ["asking for directions", "polite requests"],
    },
  };

  it("пропускает сцену с sceneContext", () => {
    expect(roleplaySceneSchema.safeParse(validScene).success).toBe(true);
  });

  it("отклоняет сцену без sceneContext", () => {
    const { sceneContext: _dropped, ...withoutContext } = validScene;
    expect(roleplaySceneSchema.safeParse(withoutContext).success).toBe(false);
  });
});
