import { useEffect, useMemo } from "react";
import { llmGenerateObject } from "@/lib/llm/client";
import { buildReadingTextPrompt, type PracticePromptVars } from "@/agents/choreographer/prompts";
import { usePracticeGeneration } from "@/hooks/usePracticeGeneration";
import { sanitizeReading } from "@/lib/practiceQuality";
import { PracticeError, PracticeLoading, PracticePanelHeader } from "./PracticeShared";
import { logger } from "@/lib/logger";

interface ReadingText {
  title: string;
  text: string;
  translation: string;
  wordsUsed: string[];
}

interface ReadingPanelProps extends PracticePromptVars {
  modelId: string;
  onClose: () => void;
}

/** Экранирование для RegExp-выделения слов урока в тексте чтения. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * «Чтение»: короткий текст на тему урока, обязательно использующий правило и
 * слова урока. Слова урока подсвечиваются в тексте, снизу — русский пересказ.
 */
export function ReadingPanel({
  modelId,
  topic,
  level,
  ruleSummary,
  words,
  onClose,
}: ReadingPanelProps) {
  const { data, isLoading, isError, run } = usePracticeGeneration<ReadingText>();

  const generate = () =>
    run(async () => {
      const data = await llmGenerateObject<ReadingText>(
        modelId,
        "readingTextSchema",
        buildReadingTextPrompt({ topic, level, ruleSummary, words }),
      );
      const checked = sanitizeReading(data, words ?? []);
      if (!checked.ok) {
        logger.warn("[practice:reading]", "текст не прошёл проверку", checked.reason);
        throw new Error(checked.reason);
      }
      return checked.data;
    });

  // Генерация запускается один раз при открытии карточки.
  useEffect(() => {
    void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const highlighted = useMemo(() => {
    if (!data) return null;
    const vocabulary = (words ?? []).map((w) => w.word).filter(Boolean);
    if (vocabulary.length === 0)
      return (
        <p className="text-[13.5px] text-[#1a1a1a] leading-[1.65] whitespace-pre-line">
          {data.text}
        </p>
      );
    try {
      // С захватывающей группой split чередует [между совпадениями, совпадение, …]:
      // нечётные индексы — слова урока, их и подсвечиваем.
      const re = new RegExp(`\\b(${vocabulary.map(escapeRegExp).join("|")})\\b`, "gi");
      const parts = data.text.split(re);
      return (
        <p className="text-[13.5px] text-[#1a1a1a] leading-[1.65] whitespace-pre-line">
          {parts.map((part, i) =>
            i % 2 === 1 ? (
              <mark
                key={i}
                className="bg-practice-blue/10 text-[#1a1a1a] font-semibold rounded-[3px] px-[2px]"
              >
                {part}
              </mark>
            ) : (
              <span key={i}>{part}</span>
            ),
          )}
        </p>
      );
    } catch (error) {
      logger.warn("[practice:reading]", "не удалось подсветить слова урока", error);
      return (
        <p className="text-[13.5px] text-[#1a1a1a] leading-[1.65] whitespace-pre-line">
          {data.text}
        </p>
      );
    }
  }, [data, words]);

  return (
    <div className="pt-1" data-testid="practice-reading">
      <PracticePanelHeader title="Чтение" onClose={onClose} />
      {isLoading && <PracticeLoading label="Читаю тему и пишу историю…" />}
      {isError && !isLoading && <PracticeError onRetry={() => void generate()} />}
      {data && !isLoading && !isError && (
        <div className="flex flex-col gap-3 animate-[fadeIn_0.2s_ease-out]">
          <div className="text-[14.5px] font-semibold text-[#1a1a1a]">{data.title}</div>
          {highlighted}
          <div className="rounded-lg bg-[#f2f2f2] px-3 py-2.5 text-[12px] text-[#666] leading-[1.5]">
            <span className="font-semibold text-[#888]">Пересказ: </span>
            {data.translation}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#aaa]">
              Слова урока в тексте: {data.wordsUsed.length > 0 ? data.wordsUsed.join(", ") : "—"}
            </span>
            <button
              type="button"
              onClick={() => void generate()}
              disabled={isLoading}
              className="self-start text-[12px] font-medium text-[#6f58c9] cursor-pointer hover:text-[#5a47a8] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Другой текст
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
