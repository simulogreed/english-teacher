export interface RoleplayCharacter {
  name: string;
  role: string;
  initials: string;
  personality: string;
}

/**
 * Контекст ситуации (легенда) ролевой игры. Генерируется вместе со сценой и
 * попадает ТОЛЬКО в системный промпт персонажа (`buildCharacterPrompt`) —
 * в UI и в историю основного чата не выводится.
 *
 * Опционален на уровне типа: сессии, сохранённые до появления поля, его не
 * имеют — `buildCharacterPrompt` обязан мягко деградировать на `location`/`goal`.
 */
export interface RoleplaySceneContext {
  /** Кто студент в сюжете и что ему нужно (по-английски). */
  legend: string;
  /** Физическое окружение: помещение, выходы, транспорт, ориентиры. */
  setting: string;
  /** Конкретные факты мира, на которые персонаж может ссылаться. */
  worldFacts: string[];
  /** Языковые аспекты ситуации — питают подсказки, не идут в речь персонажа. */
  aspects: string[];
}

export interface RoleplayScene {
  id: string;
  title: string;
  subtitle: string;
  location: string;
  goal: string;
  level: string;
  character: RoleplayCharacter;
  openingMessage: string;
  initialTip: string;
  sceneContext?: RoleplaySceneContext;
}

export interface RoleplayTip {
  text: string;
  phrases: string[];
}

export type RoleplayContinueResponse = {
  status: "continue";
  characterMessage: string;
  tip: RoleplayTip;
  score: number;
};

export type RoleplayCompletedResponse = {
  status: "completed";
  closingMessage: string;
  congratulations: string;
  recommendations: {
    good: string[];
    improve: string[];
  };
  score: number;
};

export type RoleplayResponse = RoleplayContinueResponse | RoleplayCompletedResponse;

export interface RoleplayMessage {
  id: string;
  role: "user" | "character";
  text: string;
  tip?: RoleplayTip;
  timestamp: Date;
}

export interface RoleplaySession {
  sceneId: string;
  scene: RoleplayScene;
  messages: RoleplayMessage[];
  isCompleted: boolean;
  completionData?: RoleplayCompletedResponse;
  score: number;
}
