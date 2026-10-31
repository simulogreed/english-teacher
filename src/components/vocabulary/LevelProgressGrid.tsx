const CHIP_COLORS: Record<string, { bg: string; text: string }> = {
  noun: { bg: "bg-[#eef3fa]", text: "text-[#4a6fa5]" },
  verb: { bg: "bg-[#f0faf4]", text: "text-[#2d7a4f]" },
  adj: { bg: "bg-[#fffbf0]", text: "text-[#92660a]" },
  adv: { bg: "bg-[#fdf5ec]", text: "text-[#c97a3a]" },
};

const BADGE_COLORS: Record<string, string> = {
  A1: "bg-[#fef5f4] text-[#c0392b]",
  A2: "bg-[#fdf5ec] text-[#c97a3a]",
  B1: "bg-[#fffbf0] text-[#92660a]",
  B2: "bg-[#f0faf4] text-[#2d7a4f]",
  C1: "bg-[#eef3fa] text-[#4a6fa5]",
  C2: "bg-[#f3f0f9] text-[#6b5b95]",
};

const FILL_COLORS: Record<string, string> = {
  A1: "bg-[#c0392b]",
  A2: "bg-[#c97a3a]",
  B1: "bg-[#92660a]",
  B2: "bg-[#2d7a4f]",
  C1: "bg-[#4a6fa5]",
  C2: "bg-[#6b5b95]",
};

const LEVEL_NAMES: Record<string, string> = {
  A1: "Beginner",
  A2: "Elementary",
  B1: "Intermediate",
  B2: "Upper-Intermediate",
  C1: "Advanced",
  C2: "Proficiency",
};

const LEVEL_DESCS: Record<string, string> = {
  A1: "Basic vocabulary for everyday situations",
  A2: "Familiar topics and routine expressions",
  B1: "Main points of clear standard topics",
  B2: "Complex texts on concrete and abstract topics",
  C1: "Flexible and effective use for social purposes",
  C2: "Precise and nuanced expression near-native",
};

const POS_ORDER = ["noun", "verb", "adj", "adv"];

interface LevelProgressGridProps {
  levelCounts: Record<string, number>;
  vocabPOSCounts: Record<string, Record<string, number>>;
  levelProgress: Record<string, { total: number; studied: number }>;
  onOpenLevel: (level: string) => void;
}

export function LevelProgressGrid({
  levelCounts,
  vocabPOSCounts,
  levelProgress,
  onOpenLevel,
}: LevelProgressGridProps) {
  const levels = Object.keys(LEVEL_NAMES);

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-[14px] font-semibold text-[#1a1a18] tracking-[-0.01em]">
          Level Progress
        </h2>
        <span className="text-[11px] font-medium text-[#a0a09b] bg-[#f7f7f6] px-2.5 py-1 rounded-full">
          6 levels
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        {levels.map((level) => {
          const total = levelCounts[level] ?? 0;
          const progress = levelProgress[level];
          const studied = progress?.studied ?? 0;
          const pct = total > 0 ? (studied / total) * 100 : 0;

          const posCounts = vocabPOSCounts[level] ?? {};
          const chips = POS_ORDER.filter((pos) => (posCounts[pos] ?? 0) > 0).map((pos) => ({
            pos,
            count: posCounts[pos]!,
          }));

          return (
            <button
              key={level}
              onClick={() => onOpenLevel(level)}
              className="group bg-white border border-[#e5e5e3] rounded-xl p-4 text-left shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_16px_rgba(0,0,0,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(0,0,0,0.1)] hover:border-[#d5d5d3] active:translate-y-0 active:shadow-[0_1px_3px_rgba(0,0,0,0.06)]"
            >
              <div className="flex items-start gap-3.5">
                <div
                  className={`w-[38px] h-[38px] rounded-[10px] flex items-center justify-center text-[13px] font-bold font-mono tracking-[0.02em] shrink-0 ${BADGE_COLORS[level]}`}
                >
                  {level}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold text-[#1a1a18] mb-0.5">
                    {LEVEL_NAMES[level]}
                  </div>
                  <div className="text-[11px] text-[#a0a09b] truncate">{LEVEL_DESCS[level]}</div>
                </div>
              </div>
              <div className="flex justify-between text-[10px] text-[#a0a09b] mt-3 mb-1.5">
                <span>
                  <span className="text-[#6b6b67] font-medium">{studied} studied</span>
                </span>
                <span>of {total.toLocaleString()} words</span>
              </div>
              <div className="h-1 bg-[#eeeeec] rounded-full overflow-hidden mb-1">
                <div
                  className={`h-full rounded-full transition-all duration-700 ease-out ${FILL_COLORS[level]}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              {chips.length > 0 && (
                <div className="flex items-center justify-between mt-3 pt-3 border-t border-[#f0f0ef]">
                  <div className="flex gap-1.5 flex-wrap">
                    {chips.map(({ pos, count }) => {
                      const color = CHIP_COLORS[pos];
                      return (
                        <span
                          key={pos}
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded font-mono tracking-[0.02em] ${color?.bg ?? "bg-[#f7f7f6]"} ${color?.text ?? "text-[#a0a09b]"}`}
                        >
                          {pos} ×{count}
                        </span>
                      );
                    })}
                  </div>
                  <div className="w-[26px] h-[26px] rounded-lg bg-[#f7f7f6] flex items-center justify-center text-[11px] text-[#a0a09b] transition-all duration-200 group-hover:bg-[#1a1a18] group-hover:text-white">
                    ›
                  </div>
                </div>
              )}
              {chips.length === 0 && total > 0 && (
                <div className="flex items-center justify-end mt-3 pt-3 border-t border-[#f0f0ef]">
                  <div className="w-[26px] h-[26px] rounded-lg bg-[#f7f7f6] flex items-center justify-center text-[11px] text-[#a0a09b] transition-all duration-200 group-hover:bg-[#1a1a18] group-hover:text-white">
                    ›
                  </div>
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
