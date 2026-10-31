import { useEffect, useState } from "react";
import { llmGenerateObject } from "@/lib/llm/client";
import { logger } from "@/lib/logger";
import {
  buildTranslationCheckPrompt,
  buildTranslationSentencesPrompt,
  type PracticePromptVars,
} from "@/agents/choreographer/prompts";
import { usePracticeGeneration } from "@/hooks/usePracticeGeneration";
import { alignTranslationResults, sanitizeTranslationPack } from "@/lib/practiceQuality";
import { PracticeError, PracticeLoading, PracticePanelHeader } from "./PracticeShared";

interface TranslationSentences {
  sentences: Array<{ ru: string; en: string }>;
}

interface TranslationCheck {
  results: Array<{ isCorrect: boolean; corrected: string; comment: string }>;
}

interface TranslationPanelProps extends PracticePromptVars {
  modelId: string;
  onClose: () => void;
}

/**
 * «Перевод»: предложения на русском по правилу урока, ученик переводит на
 * английский, модель проверяет каждый ответ (эталон — не единственный вариант).
 */
export function TranslationPanel({
  modelId,
  topic,
  level,
  ruleSummary,
  words,
  onClose,
}: TranslationPanelProps) {
  const [answers, setAnswers] = useState<string[]>([]);
  const [results, setResults] = useState<Array<TranslationCheck["results"][number] | null> | null>(
    null,
  );
  const {
    data: pack,
    isLoading: isGenerating,
    isError: isGenerateError,
    run: runGenerate,
  } = usePracticeGeneration<TranslationSentences>();
  const {
    isLoading: isChecking,
    isError: isCheckError,
    run: runCheck,
  } = usePracticeGeneration<TranslationCheck>();

  /** Один повтор на невалидный пак: в retry-промпт добавляем явные 4-5. */
  const RETRY_SUFFIX =
    "\n\nCRITICAL: respond with EXACTLY 4 or 5 sentences in the 'sentences' array — not 3, not 6. Each with non-empty 'ru' (Russian) and 'en' (English).";

  const generate = () =>
    runGenerate(async () => {
      const prompt = buildTranslationSentencesPrompt({ topic, level, ruleSummary, words });
      // Клиент сам может свалиться в текстовый JSON-путь и отдать что угодно —
      // пак проверяем локально: невалидный (3/6 предложений, пустые поля) —
      // один повтор с явным требованием, затем честный PracticeError.
      let checked = sanitizeTranslationPack(
        await llmGenerateObject<TranslationSentences>(
          modelId,
          "translationSentencesSchema",
          prompt,
        ),
      );
      if (!checked.ok) {
        logger.warn("[practice/translation]", "первый пак невалиден, повтор", checked.reason);
        checked = sanitizeTranslationPack(
          await llmGenerateObject<TranslationSentences>(
            modelId,
            "translationSentencesSchema",
            `${prompt}${RETRY_SUFFIX}`,
          ),
        );
      }
      if (!checked.ok) throw new Error(checked.reason);
      return checked.data;
    }).then((next) => {
      if (next) {
        setAnswers(new Array(next.sentences.length).fill(""));
        setResults(null);
      }
      return next;
    });

  // Генерация предложений запускается один раз при открытии карточки.
  useEffect(() => {
    void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const busy = isGenerating || isChecking;
  const canCheck = !!pack && !busy && answers.filter((a) => a.trim().length > 0).length > 0;

  const check = () => {
    if (!pack) return;
    void runCheck(() =>
      llmGenerateObject<TranslationCheck>(
        modelId,
        "translationCheckSchema",
        buildTranslationCheckPrompt(pack.sentences, answers),
      ),
    ).then((checked) => {
      if (checked) setResults(alignTranslationResults(checked.results, pack.sentences.length));
    });
  };

  const allChecked =
    !!results && results.length === (pack?.sentences.length ?? 0) && results.every(Boolean);
  const correctCount = results?.filter((r) => r?.isCorrect).length ?? 0;

  return (
    <div className="pt-1" data-testid="practice-translation">
      <PracticePanelHeader title="Перевод" onClose={onClose} />
      {isGenerating && <PracticeLoading label="Придумываю предложения…" />}
      {isGenerateError && !isGenerating && <PracticeError onRetry={() => void generate()} />}
      {pack && !isGenerating && !isGenerateError && (
        <div className="flex flex-col gap-2.5 animate-[fadeIn_0.2s_ease-out]">
          {pack.sentences.map((s, i) => {
            const result = results?.[i];
            return (
              <div key={i} className="rounded-lg border border-[#efefef] bg-white px-3 py-2.5">
                <div className="text-[13px] text-[#1a1a1a] leading-[1.5] mb-1.5">
                  <span className="text-[#0d7d70] font-semibold">{i + 1}. </span>
                  {s.ru}
                </div>
                <label className="sr-only" htmlFor={`practice-translation-${i}`}>
                  Перевод предложения {i + 1}
                </label>
                <input
                  id={`practice-translation-${i}`}
                  type="text"
                  value={answers[i] ?? ""}
                  disabled={busy || allChecked}
                  onChange={(e) =>
                    setAnswers((prev) => {
                      const next = [...prev];
                      next[i] = e.target.value;
                      return next;
                    })
                  }
                  placeholder="Your English translation…"
                  autoComplete="off"
                  className="w-full rounded-md border border-[#e8e8e8] px-2.5 py-1.5 text-[12.5px] text-[#1a1a1a] font-[inherit] focus:border-[#14b8a6] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                />
                {result && (
                  <div
                    className={`mt-1.5 rounded-md px-2.5 py-1.5 text-[11.5px] leading-[1.45] ${
                      result.isCorrect
                        ? "bg-[#f0faf5] text-[#1a6642]"
                        : "bg-[#fff5f5] text-[#a02020]"
                    }`}
                  >
                    {result.isCorrect ? "✓ " : "✗ "}
                    {result.isCorrect ? result.comment : `${result.corrected} — ${result.comment}`}
                  </div>
                )}
              </div>
            );
          })}
          {isChecking && <PracticeLoading label="Проверяю переводы…" />}
          {isCheckError && !isChecking && <PracticeError onRetry={check} />}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void generate()}
              disabled={busy}
              className="text-[12px] font-medium text-[#6f58c9] cursor-pointer hover:text-[#5a47a8] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Другие предложения
            </button>
            {(!results || results.length === 0) && (
              <button
                type="button"
                onClick={check}
                disabled={!canCheck}
                className="rounded-lg bg-[#1a1a1a] px-3.5 py-1.5 text-[12.5px] font-medium text-white cursor-pointer font-[inherit] hover:opacity-80 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {isChecking ? "Проверяю…" : "Проверить"}
              </button>
            )}
            {results && results.length > 0 && (
              <span className="text-[11.5px] text-[#888]">
                Верно: {correctCount} из {pack.sentences.length} ·{" "}
                <button
                  type="button"
                  onClick={() => {
                    setResults(null);
                    setAnswers((prev) => prev.map(() => ""));
                  }}
                  className="text-[#6f58c9] cursor-pointer hover:text-[#5a47a8] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Попробовать ещё раз
                </button>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
