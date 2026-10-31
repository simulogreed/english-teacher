import { useEffect, useRef } from "react";
import type { OnboardingResult, SkillCategory } from "@/types/onboarding";

interface ResultScreenProps {
  result: OnboardingResult;
  onComplete: () => void;
}

const SKILL_LABELS: Record<SkillCategory, string> = {
  grammar: "Грамматика",
  vocabulary: "Словарный запас",
  reading: "Чтение",
};

const CEFR_SCALE = [
  { code: "A1", name: "BEGINNER" },
  { code: "A2", name: "ELEMENTARY" },
  { code: "B1", name: "INTERMEDIATE" },
  { code: "B2", name: "UPPER-INT" },
  { code: "C1", name: "ADVANCED" },
  { code: "C2", name: "PROFICIENT" },
];

export function ResultScreen({ result, onComplete }: ResultScreenProps) {
  const barsRef = useRef<(HTMLDivElement | null)[]>([]);

  const pct =
    result.totalAsked > 0 ? Math.round((result.totalCorrect / result.totalAsked) * 100) : 0;

  useEffect(() => {
    const timer = setTimeout(() => {
      (Object.keys(result.skillBreakdown) as SkillCategory[]).forEach((skill) => {
        const data = result.skillBreakdown[skill];
        const p = data.total > 0 ? Math.round((data.correct / data.total) * 100) : 0;
        const el = barsRef.current.find((e) => e?.dataset.skill === skill);
        if (el) el.style.width = `${p}%`;
      });
    }, 150);
    return () => clearTimeout(timer);
  }, [result.skillBreakdown]);

  return (
    <div className="animate-[fadeUp_0.35s_ease]">
      <div className="bg-[#F5E8D8] rounded-[22px] px-6 pt-8 pb-6 text-center mb-6">
        <div className="text-[42px] font-bold text-[#2C1A0A] tracking-[-1px] leading-none mb-2">
          {result.cefrLevel}
        </div>
        <div className="text-[16px] text-[#8B6A3E] font-medium mb-4">{result.cefrLevelName}</div>

        <div className="flex justify-center gap-6 mt-3">
          <div className="text-center">
            <div className="text-[22px] font-semibold text-[#2C1A0A]">{result.totalCorrect}</div>
            <div className="text-[11px] text-[#8B6A3E] mt-0.5 tracking-[0.04em]">ПРАВИЛЬНО</div>
          </div>
          <div className="text-center">
            <div className="text-[22px] font-semibold text-[#2C1A0A]">{pct}%</div>
            <div className="text-[11px] text-[#8B6A3E] mt-0.5 tracking-[0.04em]">РЕЗУЛЬТАТ</div>
          </div>
        </div>
      </div>

      <div className="flex gap-1.5 mb-6">
        {CEFR_SCALE.map((level) => (
          <div
            key={level.code}
            className={`flex-1 py-2.5 px-1 rounded-[10px] text-center border-[0.5px] border-[var(--color-border)] bg-white transition-all duration-200 ${
              level.code === result.cefrLevel ? "!bg-[#1A1A1A] !border-[#1A1A1A]" : ""
            }`}
          >
            <div
              className={`text-[14px] font-semibold ${
                level.code === result.cefrLevel ? "text-white" : "text-[var(--color-foreground)]"
              }`}
            >
              {level.code}
            </div>
            <div
              className={`text-[9px] mt-[3px] tracking-[0.04em] ${
                level.code === result.cefrLevel
                  ? "text-white/60"
                  : "text-[var(--color-secondary-foreground)]"
              }`}
            >
              {level.name}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2.5 mb-6">
        {(Object.keys(result.skillBreakdown) as SkillCategory[]).map((skill) => {
          const data = result.skillBreakdown[skill];
          const p = data.total > 0 ? Math.round((data.correct / data.total) * 100) : 0;
          return (
            <div
              key={skill}
              className="bg-white border-[0.5px] border-[var(--color-border)] rounded-[16px] p-3.5 px-4"
            >
              <div className="text-[12px] text-[var(--color-secondary-foreground)] mb-1.5">
                {SKILL_LABELS[skill]}
              </div>
              <div className="h-[6px] bg-[var(--color-border)] rounded-full overflow-hidden">
                <div
                  ref={(el) => {
                    barsRef.current.push(el);
                  }}
                  data-skill={skill}
                  className="h-full bg-[#1A1A1A] rounded-full transition-[width] duration-1000 ease-[cubic-bezier(0.4,0,0.2,1)]"
                  style={{ width: "0%" }}
                />
              </div>
              <div className="text-[13px] font-medium text-[var(--color-foreground)] mt-[5px]">
                {p}%
              </div>
            </div>
          );
        })}
      </div>

      <button
        onClick={onComplete}
        className="w-full py-4 bg-[#1A1A1A] text-white border-none rounded-[14px] text-[16px] font-medium cursor-pointer transition-all hover:opacity-[0.88] active:scale-[0.98]"
      >
        Продолжить ↗
      </button>
    </div>
  );
}
