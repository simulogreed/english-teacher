import type { RoleplayTip } from "@/types/roleplay";

interface RoleplayTipCardProps {
  tip: RoleplayTip;
}

export function RoleplayTipCard({ tip }: RoleplayTipCardProps) {
  return (
    <div className="bg-[#fffbf0] border border-[#f5e6bc] rounded-[10px] px-3 py-2.5 text-[12px] text-[#7a5c14] leading-snug max-w-[420px]">
      <strong className="text-[#5a3e06] font-semibold">Подсказка:</strong> {tip.text}
      {tip.phrases.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {tip.phrases.map((phrase, i) => (
            <span key={i} className="text-[#0F6E56] text-[12px] font-medium not-italic">
              {phrase}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
