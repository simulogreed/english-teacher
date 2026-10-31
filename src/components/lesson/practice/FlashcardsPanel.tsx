import { useEffect, useState } from "react";
import { PracticePanelHeader } from "./PracticeShared";

interface FlashcardsPanelProps {
  words: Array<{ word: string; translation: string; example?: string }>;
  onClose: () => void;
}

/**
 * «Флеш-карты»: переворачивающиеся карточки слов урока. Без модели — чистый
 * UI по данным карточки лексики; переворот анимируется fadeIn (≤300 мс).
 */
export function FlashcardsPanel({ words, onClose }: FlashcardsPanelProps) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  // Смена слова сбрасывает переворот.
  useEffect(() => {
    setFlipped(false);
  }, [index]);

  if (words.length === 0) return null;
  const word = words[index];
  const isLast = index === words.length - 1;

  return (
    <div className="pt-1" data-testid="practice-flashcards">
      <PracticePanelHeader title="Флеш-карты" onClose={onClose} />
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        aria-label={
          flipped
            ? `Перевод ${word.translation} — показать слово`
            : `Слово ${word.word} — показать перевод`
        }
        className="w-full rounded-xl border border-[#efefef] bg-white px-4 py-6 cursor-pointer text-center transition-colors hover:bg-[#fafafa] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <div
          key={`${index}-${flipped}`}
          className="animate-[fadeIn_0.18s_ease-out] flex flex-col gap-1.5"
        >
          {flipped ? (
            <>
              <span className="text-[19px] font-semibold text-practice-green">
                {word.translation}
              </span>
              {word.example && (
                <span className="text-[12px] text-[#999] italic leading-[1.5]">{word.example}</span>
              )}
            </>
          ) : (
            <>
              <span className="text-[22px] font-semibold text-[#1a1a1a]">{word.word}</span>
              <span className="text-[11px] text-[#bbb]">нажмите, чтобы перевернуть</span>
            </>
          )}
        </div>
      </button>
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setIndex((i) => Math.max(0, i - 1))}
          disabled={index === 0}
          className="rounded-lg border border-[#e8e8e8] bg-white px-3 py-1.5 text-[12.5px] text-[#1a1a1a] cursor-pointer font-[inherit] hover:bg-[#f5f5f5] disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          ← Назад
        </button>
        <span className="text-[11.5px] text-[#888]" aria-live="polite">
          {index + 1} / {words.length}
        </span>
        <button
          type="button"
          onClick={() => setIndex((i) => Math.min(words.length - 1, i + 1))}
          disabled={isLast}
          className="rounded-lg border border-[#e8e8e8] bg-white px-3 py-1.5 text-[12.5px] text-[#1a1a1a] cursor-pointer font-[inherit] hover:bg-[#f5f5f5] disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Далее →
        </button>
      </div>
    </div>
  );
}
