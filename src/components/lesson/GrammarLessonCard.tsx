import { LessonLabel } from "./LessonLabel";

interface GrammarException {
  case: string;
  detail: string;
  example: string;
}

interface GrammarRule {
  label: string;
  formula: string;
  explanation: string;
  examples: { sentence: string; translation: string }[];
  exceptions?: GrammarException[];
}

interface UsageScenario {
  situation: string;
  description: string;
  examples: { sentence: string; translation: string }[];
}

interface CommonMistake {
  mistake: string;
  correction: string;
  why: string;
}

/**
 * Безопасно выделяет только <b>...</b> из ответа модели.
 * Никакой другой HTML не интерпретируется: данные модели не должны попадать
 * в DOM через dangerouslySetInnerHTML.
 */
function HighlightedSentence({ text }: { text: string }) {
  const parts = text.split(/(<b>[\s\S]*?<\/b>)/gi);
  return (
    <>
      {parts.map((part, index) => {
        const match = /^<b>([\s\S]*?)<\/b>$/i.exec(part);
        return match ? (
          <b key={index} className="font-semibold">
            {match[1]}
          </b>
        ) : (
          part
        );
      })}
    </>
  );
}

interface GrammarLessonCardProps {
  title: string;
  subtitle: string;
  objectives?: string[];
  ruleSummary: string;
  rules: GrammarRule[];
  usageScenarios: UsageScenario[];
  commonMistakes?: CommonMistake[];
  memoryHook: string;
  degraded?: boolean;
}

export function GrammarLessonCard({
  title,
  subtitle,
  objectives,
  ruleSummary,
  rules,
  usageScenarios,
  commonMistakes,
  memoryHook,
  degraded,
}: GrammarLessonCardProps) {
  return (
    <div className="bg-[#fafafa] border border-[#f0f0f0] rounded-[4px_14px_14px_14px] p-3.5 max-w-[580px]">
      <LessonLabel color="blue" text="Грамматика" />

      {degraded && (
        <div
          role="status"
          className="mb-2 rounded-lg border border-[#f0d9a8] bg-[#fff8e8] px-2.5 py-2 text-[11px] leading-[1.45] text-[#7a5c00]"
        >
          Материал собран в упрощённом режиме: часть проверок не прошла. Повторите тему или
          запросите урок заново.
        </div>
      )}

      {/* Title */}
      <div className="text-[15px] font-semibold text-[#1a1a1a] mb-2">{title}</div>

      {/* Subtitle — warm intro */}
      <div className="text-[13px] text-[#555] leading-[1.65] mb-3 bg-[#f5f7fb] rounded-lg px-3 py-2.5">
        {subtitle}
      </div>

      {objectives && objectives.length > 0 && (
        <div className="mb-3 rounded-lg border border-[#e6edf9] bg-white px-3 py-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#5b9cf6] mb-1">
            После урока вы сможете
          </div>
          <ul className="list-disc pl-4 text-[12px] text-[#555] leading-[1.5]">
            {objectives.map((objective, index) => (
              <li key={index}>{objective}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Rule Summary — cheat sheet */}
      <div className="font-mono text-[12px] bg-[#f0f4ff] text-[#2d5be3] rounded-md px-2.5 py-2 leading-[1.5] mb-3">
        {ruleSummary}
      </div>

      {/* Rules */}
      <div className="flex flex-col gap-2 mb-3">
        {rules.map((rule, i) => (
          <div key={i} className="bg-white border border-[#efefef] rounded-[10px] p-3">
            <div className="text-[12px] font-semibold text-[#5b9cf6] mb-1.5">{rule.label}</div>
            <div className="font-mono text-[12px] bg-[#f0f4ff] text-[#2d5be3] rounded-md px-2.5 py-1.5 inline-block mb-1.5">
              {rule.formula}
            </div>
            <div className="text-[12.5px] text-[#555] leading-[1.55] mb-1.5">
              {rule.explanation}
            </div>
            <div className="text-[13px] text-[#333] leading-[1.6]">
              {rule.examples.map((ex, j) => (
                <span key={j}>
                  {j > 0 && <br />}
                  <HighlightedSentence text={ex.sentence} />{" "}
                  <span className="text-[#888]">— {ex.translation}</span>
                </span>
              ))}
            </div>

            {/* Exceptions */}
            {rule.exceptions && rule.exceptions.length > 0 && (
              <div className="mt-2 border-t border-[#f0f0f0] pt-2">
                <div className="text-[11px] font-semibold text-[#e6a23c] mb-1">Исключения</div>
                {rule.exceptions.map((ex, k) => (
                  <div key={k} className="text-[12px] text-[#666] leading-[1.5] mb-1">
                    <span className="font-medium text-[#b8860b]">{ex.case}</span> — {ex.detail}
                    <div className="text-[11.5px] text-[#888] italic mt-0.5">{ex.example}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Usage Scenarios */}
      {usageScenarios && usageScenarios.length > 0 && (
        <div className="mb-3">
          <div className="text-[11px] font-semibold text-[#5b9cf6] tracking-wide mb-2">
            Когда использовать
          </div>
          <div className="flex flex-col gap-2">
            {usageScenarios.map((scenario, i) => (
              <div key={i} className="bg-white border border-[#efefef] rounded-[10px] p-3">
                <div className="text-[12px] font-semibold text-[#1a1a1a] mb-1">
                  {scenario.situation}
                </div>
                <div className="text-[12px] text-[#555] leading-[1.55] mb-1.5">
                  {scenario.description}
                </div>
                {scenario.examples.map((ex, j) => (
                  <div key={j} className="text-[12.5px] text-[#333] leading-[1.5]">
                    <HighlightedSentence text={ex.sentence} />{" "}
                    <span className="text-[#888]">— {ex.translation}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Common Mistakes */}
      {commonMistakes && commonMistakes.length > 0 && (
        <div className="mb-3">
          <div className="text-[11px] font-semibold text-[#e6a23c] tracking-wide mb-2">Ловушки</div>
          <div className="bg-white border border-[#f5e6d0] rounded-[10px] p-3">
            {commonMistakes.map((m, i) => (
              <div key={i} className="mb-2 last:mb-0">
                <div className="text-[12px] leading-[1.5]">
                  <span className="text-[#cc4444] line-through">{m.mistake}</span>
                  {" → "}
                  <span className="text-[#2e7d32] font-medium">{m.correction}</span>
                </div>
                <div className="text-[11.5px] text-[#888] mt-0.5">{m.why}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Memory Hook */}
      <div className="bg-[#fff9e6] border border-[#f0e6c0] rounded-[10px] px-3 py-2.5">
        <div className="text-[11px] font-semibold text-[#c9960c] mb-1">Запомни</div>
        <div className="text-[13px] text-[#5a4800] font-medium leading-[1.5]">{memoryHook}</div>
      </div>
    </div>
  );
}
