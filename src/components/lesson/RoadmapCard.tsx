interface RoadmapCardProps {
  goal: string;
  level: string;
  units: Array<{ title: string; description: string }>;
}

export function RoadmapCard({ goal, level, units }: RoadmapCardProps) {
  return (
    <div className="bg-white border border-[#ebebeb] rounded-xl p-4 shadow-sm">
      <div className="flex items-center gap-2 mb-3">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#7c6ee6"
          strokeWidth="2"
        >
          <path d="M9 11l3 3L22 4" />
          <path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11" />
        </svg>
        <span className="text-[15px] font-semibold text-[#1a1a1a]">Учебный план готов!</span>
      </div>
      <div className="text-[13px] text-[#666] mb-1">
        Цель: <span className="text-[#1a1a1a] font-medium">{goal}</span>
      </div>
      <div className="text-[12px] text-[#888] mb-3">
        Уровень: {level} &middot; {units.length} юнитов
      </div>
      <div className="text-[12px] text-[#7c6ee6]">Посмотрите ваш план в панели справа &rarr;</div>
    </div>
  );
}
