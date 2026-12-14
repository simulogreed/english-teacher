import { useMemo } from "react";
import type { StudentProfile } from "@/types/student-profile";

/**
 * Первый экран чата после онбординга.
 *
 * Раньше здесь были общие подсказки («Explain Present Perfect tense»),
 * не связанные с учеником: результат теста (уровень), цели и пройденный
 * путь по грамматике в первый экран не попадали — работа онбординга
 * терялась.
 *
 * Теперь подсказки собираются из профиля:
 *  - план по грамматике под текущим уровнем (что учить дальше);
 *  - цель обучения (то, ради чего ученик здесь);
 *  - практика слов по текущему уровню.
 *
 * Подсказки — готовые промпты тьютору: клик по кнопке подставляет текст
 * в поле ввода (как и у старых подсказок).
 */

interface PersonalizedEmptyStateProps {
  profile: StudentProfile;
  /** Клик по подсказке — подставляет её в поле ввода. */
  onSuggestionSelect: (suggestion: string) => void;
}

/** Первая тема текущего уровня, до которой ещё не дошли. */
function nextTopic(profile: StudentProfile): { name: string; code: string } | null {
  for (const level of profile.grammarPath) {
    if (level.state !== "current") continue;
    const topic = level.topics.find((t) => t.status === "none" || t.status === "prog");
    if (topic) return { name: topic.name, code: level.code };
  }
  return null;
}

export function buildPersonalizedSuggestions(profile: StudentProfile): string[] {
  const suggestions: string[] = [];
  const level = profile.cefr.current;

  // 1. Что учить дальше — конкретная тема текущего уровня.
  const topic = nextTopic(profile);
  if (topic) {
    suggestions.push(`Дай упражнения на тему «${topic.name}» для уровня ${topic.code}`);
  }

  // 2. План по главной цели — цель определяет, зачем ученик учит язык.
  const goal = profile.goals[0];
  if (goal) {
    suggestions.push(`Составь план обучения: ${goal.name.toLowerCase()}, уровень ${level}`);
  }

  // 3. Разговорная практика на своём уровне.
  suggestions.push(`Потренируем разговорную речь на уровне ${level}: начни с простого вопроса`);

  // 4. Слова по уровню — если словарь уровня уже есть.
  if (suggestions.length < 4) {
    suggestions.push(`Дай 10 слов уровня ${level} с переводом и примерами в контексте`);
  }

  return suggestions.slice(0, 4);
}

export function PersonalizedEmptyState({
  profile,
  onSuggestionSelect,
}: PersonalizedEmptyStateProps) {
  const suggestions = useMemo(() => buildPersonalizedSuggestions(profile), [profile]);

  const firstName = profile.name.trim().split(/\s+/)[0] || "";
  const goalName = profile.goals[0]?.name;

  return (
    <div className="flex-1 flex flex-col items-center justify-center">
      <div className="max-w-3xl mx-auto w-full px-4 flex flex-col items-center text-center">
        <div className="w-16 h-16 mb-6 rounded-2xl bg-gradient-to-br from-[#a8c4f5] via-[#8baee8] to-[#c4a8f5] flex items-center justify-center">
          <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            stroke="white"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M12 3c.5 0 1 .1 1.5.3L18 6l1.5 4.5L18 15l-4.5 2.7c-.5.2-1 .3-1.5.3s-1-.1-1.5-.3L6 15l-1.5-4.5L6 6l4.5-2.7c.5-.2 1-.3 1.5-.3z" />
            <circle cx="12" cy="10.5" r="2" />
          </svg>
        </div>
        <h1 className="text-2xl font-semibold text-[#1a1a1a] mb-2">
          {firstName ? `Привет, ${firstName}!` : "English Teacher"}
        </h1>
        <p className="text-[#6b6b67] mb-8">
          {goalName
            ? `Твой уровень — ${profile.cefr.current}. Начнём с цели «${goalName}».`
            : `Твой уровень — ${profile.cefr.current}. С чего начнём?`}
        </p>
        <div className="flex flex-wrap gap-2 justify-center">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onSuggestionSelect(suggestion)}
              className="px-4 py-2 bg-[#f5f5f5] hover:bg-[#ebebeb] rounded-lg text-sm text-[#6b6b67] transition-colors border border-[#ebebeb]"
            >
              {suggestion}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
