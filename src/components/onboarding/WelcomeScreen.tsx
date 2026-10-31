interface WelcomeScreenProps {
  onStart: () => void;
}

export function WelcomeScreen({ onStart }: WelcomeScreenProps) {
  return (
    <div className="animate-[fadeUp_0.35s_ease]">
      <div className="w-[68px] h-[68px] bg-[#F5E8D8] rounded-[20px] flex items-center justify-center text-[32px] mb-6">
        📖
      </div>

      <h1 className="text-[26px] font-semibold text-[var(--color-foreground)] leading-[1.25] mb-2">
        Определим твой уровень английского
      </h1>

      <p className="text-[15px] text-[var(--color-secondary-foreground)] leading-[1.65] mb-4">
        Адаптивный тест поможет подобрать идеальную программу именно для тебя. Вопросы
        подстраиваются под твои ответы — чем лучше отвечаешь, тем сложнее становятся задания.
      </p>

      <div className="flex gap-2 flex-wrap mb-6">
        <span className="bg-[#F5E8D8] text-[#8B6A3E] text-[12px] font-medium px-3 py-1.5 rounded-full flex items-center gap-[5px]">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
          5–15 минут
        </span>
        <span className="bg-[#F5E8D8] text-[#8B6A3E] text-[12px] font-medium px-3 py-1.5 rounded-full flex items-center gap-[5px]">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 11l3 3L22 4" />
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
          </svg>
          Адаптивная длина
        </span>
        <span className="bg-[#F5E8D8] text-[#8B6A3E] text-[12px] font-medium px-3 py-1.5 rounded-full flex items-center gap-[5px]">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="8" r="7" />
            <polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88" />
          </svg>
          A1 — C2
        </span>
      </div>

      <p className="text-[15px] text-[var(--color-secondary-foreground)] leading-[1.65] mb-6">
        Отвечай честно — нет правильных или неправильных ответов, важно лишь найти твой истинный
        уровень.
      </p>

      <button
        onClick={onStart}
        className="w-full py-4 bg-[#1A1A1A] text-white border-none rounded-[14px] text-[16px] font-medium cursor-pointer transition-opacity hover:opacity-[0.88] active:scale-[0.98]"
      >
        Начать тест →
      </button>
    </div>
  );
}
