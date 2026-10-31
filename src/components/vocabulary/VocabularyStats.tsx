interface StatsProps {
  stats: {
    total: number;
    mastered: number;
    inProgress: number;
    toReview: number;
    addedThisWeek: number;
    dueToday: number;
  };
  /** Запускает сессию повторения слов, которые due сегодня (SM-2). */
  onStartDuePractice?: () => void;
}

interface StatsCard {
  label: string;
  value: number;
  sub: string;
  accent: string;
  subClass: string;
  action?: { label: string; onClick: () => void };
}

export function VocabularyStats({ stats, onStartDuePractice }: StatsProps) {
  const pctMastered = stats.total > 0 ? (stats.mastered / stats.total) * 100 : 0;

  const cards: StatsCard[] = [
    {
      label: "Total Words",
      value: stats.total,
      sub:
        stats.addedThisWeek > 0 ? `↑ +${stats.addedThisWeek} this week` : "No new words this week",
      accent: "bg-[#2d7a4f]",
      subClass: "text-[#2d7a4f]",
    },
    {
      label: "Mastered",
      value: stats.mastered,
      sub: stats.total > 0 ? `${pctMastered.toFixed(1)}% of total` : "—",
      accent: "bg-[#4a6fa5]",
      subClass: "",
    },
    {
      label: "In Progress",
      value: stats.inProgress,
      sub: "Active learning",
      accent: "bg-[#92660a]",
      subClass: "",
    },
    {
      label: "To Review",
      value: stats.toReview,
      sub: "Started, not mastered",
      accent: "bg-[#c0392b]",
      subClass: "",
    },
    {
      label: "К повторению",
      value: stats.dueToday,
      sub: stats.dueToday > 0 ? "Пора повторить сегодня" : "Всё повторено",
      accent: "bg-[#1a1a18]",
      subClass: "",
      action:
        onStartDuePractice && stats.dueToday > 0
          ? { label: "Повторить", onClick: onStartDuePractice }
          : undefined,
    },
  ];

  return (
    <div className="grid grid-cols-5 gap-3 mb-6">
      {cards.map((c) => (
        <div
          key={c.label}
          className="bg-white border border-[#e5e5e3] rounded-xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_16px_rgba(0,0,0,0.04)] relative overflow-hidden"
        >
          <div className={`absolute top-0 left-0 w-[3px] h-full ${c.accent}`} />
          <div className="text-[11px] font-medium text-[#a0a09b] uppercase tracking-[0.05em] mb-2">
            {c.label}
          </div>
          <div className="text-[28px] font-semibold tracking-[-0.02em] text-[#1a1a18] leading-none">
            {c.value}
            <span className="text-[13px] font-normal text-[#a0a09b] ml-1 tracking-normal">
              words
            </span>
          </div>
          <div className={`text-[11px] text-[#a0a09b] mt-1.5 ${c.subClass}`}>{c.sub}</div>
          {c.action && (
            <button
              onClick={c.action.onClick}
              className="mt-2.5 w-full py-2 rounded-lg bg-[#1a1a18] text-white text-[11px] font-semibold hover:bg-[#333] transition-colors"
            >
              {c.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
