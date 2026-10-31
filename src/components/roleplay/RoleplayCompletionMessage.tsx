import type { RoleplayCompletedResponse } from "@/types/roleplay";

interface RoleplayCompletionMessageProps {
  data: RoleplayCompletedResponse;
}

export function RoleplayCompletionMessage({ data }: RoleplayCompletionMessageProps) {
  return (
    <div className="bg-[#f0f8f5] border border-[#d4ede4] rounded-xl px-4 py-4 max-w-[420px]">
      <div className="text-[14px] font-semibold text-[#0F6E56] mb-2">{data.congratulations}</div>
      <div className="text-[15px] font-bold text-[#1a1a1a] mb-3">Оценка: {data.score}/100</div>

      {data.recommendations.good.length > 0 && (
        <div className="mb-3">
          <div className="text-[12px] font-semibold text-[#0F6E56] mb-1.5">
            Что получилось хорошо:
          </div>
          <ul className="space-y-1">
            {data.recommendations.good.map((item, i) => (
              <li
                key={i}
                className="text-[12.5px] text-[#1a1a1a] leading-snug flex items-start gap-1.5"
              >
                <span className="text-[#1D9E75] mt-0.5">+</span>
                {item}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.recommendations.improve.length > 0 && (
        <div>
          <div className="text-[12px] font-semibold text-[#854F0B] mb-1.5">
            На что обратить внимание:
          </div>
          <ul className="space-y-1">
            {data.recommendations.improve.map((item, i) => (
              <li
                key={i}
                className="text-[12.5px] text-[#1a1a1a] leading-snug flex items-start gap-1.5"
              >
                <span className="text-[#d97740] mt-0.5">→</span>
                {item}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
