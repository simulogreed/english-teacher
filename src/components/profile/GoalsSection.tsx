import type { ReactNode } from "react";
import type { StudentGoal } from "@/types/student-profile";

interface GoalsSectionProps {
  goals: StudentGoal[];
}

const FALLBACK_DESCRIPTIONS: Record<string, string> = {
  "IELTS / TOEFL":
    "Подготовка к международному экзамену для поступления в университеты и иммиграции",
  "Business English": "Деловая переписка, переговоры, презентации. Работа в международной компании",
  "Travel English": "Общение в путешествиях, аэропортах, отелях, ресторанах",
  "General English": "Общий уровень владения языком. Чтение, письмо, говорение, аудирование",
  "Movies without subtitles": "Понимание фильмов и сериалов на английском без субтитров",
  "Conversational English": "Свободное общение на любые темы. Уверенность в разговоре с носителями",
  Pronunciation: "Чёткое произношение, интонация, ударение",
  "Academic English": "Академическое письмо, эссе, исследования. Подготовка к учебе за рубежом",
  "Grammar foundation":
    "Прочная база грамматики. Уверенное использование всех времён и конструкций",
  // Ключ должен совпадать с именем пресета в GOAL_PRESETS
  // (StudentProfileContext.tsx) — иначе fallback не срабатывал никогда.
  "Job interview": "Подготовка к собеседованию. Ответы на вопросы, самопрезентация",
  "Daily communication": "Повседневное общение. Покупки, транспорт, бытовые вопросы",
};

function getGoalFallbackDescription(name: string): string {
  return FALLBACK_DESCRIPTIONS[name] || "Освоение английского языка";
}

const goalIcons: Record<string, ReactNode> = {
  certificate: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="8" r="6" />
      <path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11" />
    </svg>
  ),
  briefcase: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="7" width="18" height="14" rx="2" />
      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  ),
  tv: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="7" width="20" height="15" rx="2" />
      <path d="M17 2l-5 5-5-5" />
    </svg>
  ),
  chat: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  ),
  mic: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="23" />
      <line x1="8" y1="23" x2="16" y2="23" />
    </svg>
  ),
  graduation: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
      <path d="M6 12v5c3 3 9 3 12 0v-5" />
    </svg>
  ),
  book: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </svg>
  ),
};

export function GoalsSection({ goals }: GoalsSectionProps) {
  return (
    <div className="bg-white border border-[#ebebeb] rounded-2xl p-5">
      <div className="text-[11px] text-[#a0a09b] tracking-[0.07em] font-medium mb-2.5">
        ЛИЧНЫЕ ЦЕЛИ
      </div>
      <div className="grid grid-cols-3 gap-2">
        {goals.map((goal, i) => (
          <div
            key={i}
            className="bg-white border border-[#ebebeb] rounded-xl p-3 flex flex-col gap-2"
          >
            <div className="flex items-center gap-2.5">
              <div
                className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                style={{ background: goal.iconBg, color: goal.iconColor }}
              >
                {goalIcons[goal.icon] ?? goalIcons.certificate}
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[#1a1a1a] leading-[1.4]">
                  {goal.name}
                </div>
              </div>
            </div>
            <div className="text-[11px] text-[#6b6b67] leading-[1.5]">
              {goal.description || getGoalFallbackDescription(goal.name)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
