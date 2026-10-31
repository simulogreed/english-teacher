/**
 * `failed` — генерация юнита не удалась (ошибка/пустой ответ модели). Такой
 * юнит не считается пройденным: счётчик прогресса видит только `completed`,
 * а кнопка юнита предлагает повторную генерацию.
 */
export type RoadmapUnitStatus = "pending" | "in_progress" | "completed" | "failed";
export type RoadmapUnitType = "intro" | "lesson" | "test";

export interface RoadmapUnit {
  id: string;
  title: string;
  description: string;
  suggestedTopics: string[];
  order: number;
  status: RoadmapUnitStatus;
  type: RoadmapUnitType;
}

export interface Roadmap {
  id: string;
  chatId: string;
  goal: string;
  level: "beginner" | "intermediate" | "advanced";
  /** Фактический CEFR ученика (A1..C2) — не целевой уровень цели. */
  cefrLevel?: string;
  units: RoadmapUnit[];
  createdAt: string;
  updatedAt: string;
  sourceTopicName?: string;
}
