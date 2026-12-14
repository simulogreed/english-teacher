import type { RoadmapLessonKind } from "@/types/roadmap";

export interface DeterministicRoadmapUnit {
  title: string;
  description: string;
  type: "intro" | "lesson";
  lessonKind: RoadmapLessonKind;
  suggestedTopics: string[];
}

export interface DeterministicGrammarRoadmap {
  goal: string;
  units: DeterministicRoadmapUnit[];
}

/**
 * Детерминированный каркас roadmap для темы из Grammar Path.
 *
 * Профильные цели вроде Travel/Business часто «перетягивают» слабую локальную
 * модель, и план теряет выбранную грамматику. Для curated-темы профиля
 * структура должна быть предсказуемой: intro → форма/структура → употребление
 * → нюансы → ошибки → повторение. Содержимое каждого урока всё равно
 * генерируется отдельно, но каркас больше не зависит от случая.
 */
export function buildGrammarPathRoadmap(
  sourceTopic: string,
  _levelLabel?: string,
  description?: string,
): DeterministicGrammarRoadmap {
  const topic = sourceTopic.trim() || "Грамматика";
  const scopeNote = description?.trim() ? ` В фокусе: ${description.trim()}` : "";

  return {
    goal: `изучить грамматическую тему «${topic}»`,
    units: [
      {
        title: `Введение: ${topic}`,
        description: `Зачем нужна тема «${topic}» и как она поможет в реальной речи.${scopeNote}`,
        type: "intro",
        lessonKind: "grammar",
        suggestedTopics: [],
      },
      {
        title: `Формы и структура: ${topic}`,
        description: `Разбираем, как образуется «${topic}»: основные формы, порядок слов и опорные примеры.${scopeNote}`,
        type: "lesson",
        lessonKind: "grammar",
        suggestedTopics: [topic, "формы и структура"],
      },
      {
        title: `Когда использовать: ${topic}`,
        description: `Учимся выбирать «${topic}» в повседневных ситуациях и отличать её от похожих конструкций.${scopeNote}`,
        type: "lesson",
        lessonKind: "grammar",
        suggestedTopics: [topic, "употребление и примеры"],
      },
      {
        title: `Вопросы, отрицания и нюансы: ${topic}`,
        description: `Тренируем вопросительные и отрицательные формы, краткие ответы и типичные исключения для темы «${topic}».${scopeNote}`,
        type: "lesson",
        lessonKind: "grammar",
        suggestedTopics: [topic, "вопросы и отрицания"],
      },
      {
        title: `Типичные ошибки: ${topic}`,
        description: `Разбираем ошибки русскоязычных учеников в теме «${topic}» и учимся их исправлять.${scopeNote}`,
        type: "lesson",
        lessonKind: "grammar",
        suggestedTopics: [topic, "типичные ошибки"],
      },
      {
        title: `Практика и повторение: ${topic}`,
        description: `Смешанная практика по всей теме «${topic}»: узнавание, выбор формы и собственные примеры.`,
        type: "lesson",
        lessonKind: "review",
        suggestedTopics: [topic, "смешанная практика"],
      },
    ],
  };
}
