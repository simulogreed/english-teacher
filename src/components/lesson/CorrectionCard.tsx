interface CorrectionError {
  category: string;
  wrong: string;
  correct: string;
  explanation: string;
}

interface CorrectionCardProps {
  errors: CorrectionError[];
  correctedSentence: string;
  tip?: string;
  score: number;
  scoreComment: string;
}

function ScoreDot({ filled, half }: { filled: boolean; half: boolean }) {
  return (
    <div
      className={`w-2 h-2 rounded-full ${
        filled ? "bg-[#2d7a4f]" : half ? "bg-[#a8d8bc]" : "bg-[#e5e5e3]"
      }`}
    />
  );
}

export function CorrectionCard({
  errors,
  correctedSentence,
  tip,
  score,
  scoreComment,
}: CorrectionCardProps) {
  return (
    <div className="bg-[#fafafa] border border-[#f0f0f0] rounded-[4px_14px_14px_14px] p-3.5 max-w-[580px]">
      {/* Header */}
      <div className="flex items-center gap-1.5 mb-2.5">
        <div className="text-[10.5px] font-semibold text-[#c0392b] uppercase tracking-[0.07em]">
          {errors.length === 1 ? "1 ошибка" : `${errors.length} ошибки`}
        </div>
      </div>

      {/* Error blocks */}
      <div className="flex flex-col gap-2 mb-2.5">
        {errors.map((error, i) => (
          <div key={i} className="bg-[#fef5f4] border border-[#f5c6c2] rounded-lg p-3">
            <div className="flex items-center gap-1.5 mb-1">
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#c0392b"
                strokeWidth="2.5"
                strokeLinecap="round"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <span className="text-[10.5px] font-semibold text-[#c0392b] uppercase tracking-[0.07em]">
                Mistake {i + 1} — {error.category}
              </span>
            </div>
            <div className="text-[13px] leading-[1.6]">
              <span className="line-through opacity-55 text-[#c0392b]">{error.wrong}</span> →{" "}
              <span className="text-[#2d7a4f] font-medium">{error.correct}</span>
            </div>
            <div className="text-[12px] text-[#6b6b67] mt-1 leading-[1.5]">{error.explanation}</div>
          </div>
        ))}
      </div>

      {/* Corrected sentence */}
      <div className="bg-[#f0faf4] border border-[#b7e4cc] rounded-lg p-3 mb-2.5">
        <div className="flex items-center gap-1.5 mb-1">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#2d7a4f"
            strokeWidth="2.5"
            strokeLinecap="round"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <span className="text-[10.5px] font-semibold text-[#2d7a4f] uppercase tracking-[0.07em]">
            Исправленное предложение
          </span>
        </div>
        <div className="text-[13px] text-[#2d7a4f] leading-[1.6]">{correctedSentence}</div>
      </div>

      {/* Optional tip */}
      {tip && (
        <div className="bg-[#fffbf0] border border-[#f0d99a] rounded-lg p-3 mb-2.5">
          <div className="flex items-center gap-1.5 mb-1">
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#92660a"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <path d="M12 2a7 7 0 0 1 7 7c0 3-1.8 5.5-4.4 6.7L14 18H10l-.6-2.3C6.8 14.5 5 12 5 9a7 7 0 0 1 7-7z" />
              <rect x="10" y="18" width="4" height="4" rx="1" />
            </svg>
            <span className="text-[10.5px] font-semibold text-[#92660a] uppercase tracking-[0.07em]">
              Совет
            </span>
          </div>
          <div className="text-[13px] text-[#6b6b67] leading-[1.6]">{tip}</div>
        </div>
      )}

      {/* Score row */}
      <div className="flex items-center gap-2.5 mt-3 pt-3 border-t border-[#e5e5e3]">
        <span className="text-[12px] text-[#a0a09b]">Качество</span>
        <div className="flex gap-1">
          {Array.from({ length: 5 }, (_, i) => {
            const filled = score >= i + 1;
            const half = !filled && score >= i + 0.5;
            return <ScoreDot key={i} filled={filled} half={half} />;
          })}
        </div>
        <span className="text-[12px] font-semibold text-[#2d7a4f]">{score} / 5</span>
        <span className="text-[12px] text-[#a0a09b]">— {scoreComment}</span>
      </div>
    </div>
  );
}
