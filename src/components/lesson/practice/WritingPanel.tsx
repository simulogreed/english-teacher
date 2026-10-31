import { useState } from "react";
import { llmGenerateObject } from "@/lib/llm/client";
import { buildWritingCheckPrompt, type PracticePromptVars } from "@/agents/choreographer/prompts";
import { usePracticeGeneration } from "@/hooks/usePracticeGeneration";
import { sanitizeWritingFeedback } from "@/lib/practiceQuality";
import { logger } from "@/lib/logger";
import { PracticeError, PracticeLoading, PracticePanelHeader } from "./PracticeShared";

interface WritingFeedback {
  score: number;
  verdict: string;
  errors: Array<{ wrong: string; correct: string; explanation: string }>;
  praised: string;
  usedWords: string[];
}

interface WritingPanelProps extends PracticePromptVars {
  modelId: string;
  onClose: () => void;
}

const MAX_LENGTH = 600;

function scoreColor(score: number): string {
  // Тёмные оттенки: мелкий крупный текст обязан держать ≥4.5:1 на светлом фоне.
  if (score >= 80) return "text-[#1a6642]";
  if (score >= 50) return "text-[#8a5a10]";
  return "text-[#a02020]";
}

/**
 * «Письмо»: ученик пишет несколько предложений по теме урока (правило +
 * слова), локальная модель проверяет текст и объясняет ошибки.
 */
export function WritingPanel({
  modelId,
  topic,
  level,
  ruleSummary,
  words,
  onClose,
}: WritingPanelProps) {
  const [text, setText] = useState("");
  const { data: feedback, isLoading, isError, run } = usePracticeGeneration<WritingFeedback>();

  const canCheck = text.trim().length >= 10 && !isLoading;

  const check = () =>
    run(async () => {
      const feedback = await llmGenerateObject<WritingFeedback>(
        modelId,
        "writingFeedbackSchema",
        buildWritingCheckPrompt({ topic, level, ruleSummary, words }, text),
      );
      const checked = sanitizeWritingFeedback(feedback, text, words ?? []);
      if (!checked.ok) throw new Error(checked.reason);
      if (checked.reason) logger.info("[practice:writing]", checked.reason);
      return checked.data;
    });

  return (
    <div className="pt-1" data-testid="practice-writing">
      <PracticePanelHeader title="Письмо" onClose={onClose} />
      <p className="text-[12.5px] text-[#666] leading-[1.5] mb-2">
        Напишите 3–5 предложений на английском по теме «{topic || "урока"}» — используйте правило
        {words && words.length > 0 ? " и слова урока" : " урока"}.
      </p>
      {words && words.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2.5">
          {words.map((w) => (
            <span
              key={w.word}
              className="rounded-md bg-practice-orange/10 px-2 py-0.5 text-[11px] text-practice-orange"
            >
              {w.word}
            </span>
          ))}
        </div>
      )}
      <label className="sr-only" htmlFor="practice-writing-input">
        Текст на английском
      </label>
      <textarea
        id="practice-writing-input"
        rows={4}
        value={text}
        maxLength={MAX_LENGTH}
        onChange={(e) => setText(e.target.value)}
        disabled={isLoading}
        placeholder="I usually…"
        className="w-full rounded-lg border border-[#e8e8e8] bg-white px-3 py-2 text-[13px] text-[#1a1a1a] leading-[1.55] resize-none font-[inherit] focus:border-[#8b6fe8] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      />
      <div className="flex items-center justify-between gap-2 mt-1.5">
        <span className="text-[10.5px] text-[#666]">
          {text.length} / {MAX_LENGTH}
        </span>
        <button
          type="button"
          onClick={() => void check()}
          disabled={!canCheck}
          className="rounded-lg bg-[#1a1a1a] px-3.5 py-1.5 text-[12.5px] font-medium text-white cursor-pointer font-[inherit] hover:opacity-80 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {isLoading ? "Проверяю…" : "Проверить"}
        </button>
      </div>

      {isLoading && <PracticeLoading label="Разбираю текст…" />}
      {isError && !isLoading && <PracticeError onRetry={() => void check()} />}
      {feedback && !isLoading && !isError && (
        <div
          className="mt-3 flex flex-col gap-2.5 animate-[fadeIn_0.2s_ease-out]"
          data-testid="practice-writing-feedback"
        >
          <div className="flex items-center gap-3 rounded-lg bg-[#f2f2f2] px-3 py-2.5">
            <span className={`text-[22px] font-bold ${scoreColor(feedback.score)}`}>
              {feedback.score}
            </span>
            <span className="text-[12.5px] text-[#444] leading-[1.45]">{feedback.verdict}</span>
          </div>
          {feedback.errors.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {feedback.errors.map((e, i) => (
                <div key={i} className="rounded-lg bg-[#fff5f5] px-3 py-2">
                  <div className="text-[12.5px] leading-[1.5]">
                    <span className="text-[#a02020] line-through">{e.wrong}</span>
                    {" → "}
                    <span className="text-[#1a6642] font-medium">{e.correct}</span>
                  </div>
                  <div className="text-[11.5px] text-[#888] mt-0.5">{e.explanation}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg bg-[#f0faf5] px-3 py-2 text-[12.5px] text-[#1a6642]">
              Ошибок не нашлось — отличный результат!
            </div>
          )}
          <div className="rounded-lg bg-[#f0f4ff] px-3 py-2 text-[12px] text-[#444] leading-[1.5]">
            {feedback.praised}
          </div>
          {feedback.usedWords.length > 0 && (
            <div className="text-[11px] text-[#aaa]">
              Использованные слова урока: {feedback.usedWords.join(", ")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
