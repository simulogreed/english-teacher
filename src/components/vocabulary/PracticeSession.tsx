import { useState, useEffect, useCallback, useRef } from "react";
import type { VocabEntryWithProgress } from "@/types/vocabulary";
import { applyVocabReview } from "@/lib/db";
import { reviewCard, toSrsState, type SrsRating } from "@/lib/srs";
import { logger } from "@/lib/logger";

type PracticeRating = SrsRating;

const RATING_LABELS: Record<PracticeRating, string> = {
  again: "Again",
  hard: "Hard",
  good: "Good",
  easy: "Easy",
};

const RATING_KEYS: Record<string, PracticeRating> = {
  "1": "again",
  "2": "hard",
  "3": "good",
  "4": "easy",
};

const RATING_COLORS: Record<PracticeRating, string> = {
  again: "bg-[#fef5f4] text-[#c0392b] border-[#f5d6d4] hover:bg-[#fce8e6] active:bg-[#f5d6d4]",
  hard: "bg-[#fdf5ec] text-[#c97a3a] border-[#f0dcc0] hover:bg-[#f9e6ce] active:bg-[#f0dcc0]",
  good: "bg-[#f0faf4] text-[#2d7a4f] border-[#c8e6d0] hover:bg-[#dff0e4] active:bg-[#c8e6d0]",
  easy: "bg-[#eef3fa] text-[#4a6fa5] border-[#c8d6e8] hover:bg-[#dce6f0] active:bg-[#c8d6e8]",
};

function speakWord(word: string) {
  if ("speechSynthesis" in window) {
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = "en-US";
    utterance.rate = 0.85;
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }
}

function shuffle<T>(arr: T[]): T[] {
  return [...arr].sort(() => Math.random() - 0.5);
}

interface PracticeSessionProps {
  words: VocabEntryWithProgress[];
  userId: string;
  onComplete: () => void;
  onCancel: () => void;
  title?: string;
  /**
   * "due" — сессия повторения по расписанию SM-2: слова уже отобраны
   * due-запросом, сэмплирование по mastery не применяется.
   */
  mode?: "standard" | "due";
}

export function PracticeSession({
  words,
  userId,
  onComplete,
  onCancel,
  title,
  mode = "standard",
}: PracticeSessionProps) {
  const [sessionWords, setSessionWords] = useState<VocabEntryWithProgress[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const [results, setResults] = useState<
    {
      word: VocabEntryWithProgress;
      rating: PracticeRating;
      nextMastery: number;
      nextDueAt: string | null;
    }[]
  >([]);
  const [saving, setSaving] = useState(false);
  const didComplete = useRef(false);

  useEffect(() => {
    if (words.length > 0) {
      if (mode === "due") {
        setSessionWords(shuffle(words));
        return;
      }

      const unstudied = words.filter((w) => w.mastery === 0);
      const inProgress = words.filter((w) => w.mastery > 0 && w.mastery < 5);
      const mastered = words.filter((w) => w.mastery === 5);

      const pick = <T,>(arr: T[], n: number): T[] => {
        return shuffle(arr).slice(0, n);
      };

      const targetNew = Math.min(
        unstudied.length,
        Math.max(1, 10 - inProgress.length - (mastered.length > 0 ? 1 : 0)),
      );
      const targetInProgress = Math.min(
        inProgress.length,
        10 - targetNew - (mastered.length > 0 ? 1 : 0),
      );
      const needsMastered = mastered.length > 0 && targetNew + targetInProgress < 10;

      const selected: VocabEntryWithProgress[] = shuffle([
        ...pick(unstudied, targetNew),
        ...pick(inProgress, targetInProgress),
      ]);

      if (needsMastered && selected.length < 10) {
        selected.push(...pick(mastered, 1));
      }

      setSessionWords(selected.slice(0, 10));
    }
  }, [words, mode]);

  const currentWord = sessionWords[currentIndex];

  const handleReveal = useCallback(() => {
    if (!revealed) setRevealed(true);
  }, [revealed]);

  const handleRate = useCallback(
    async (rating: PracticeRating) => {
      if (!currentWord || saving) return;

      setSaving(true);
      // Оптимистичный пересчёт на случай, когда БД недоступна: карточка без
      // сохранённых SRS-полей стартует с legacy-переносом mastery в repetitions.
      let next = reviewCard(
        toSrsState({
          easeFactor: null,
          intervalDays: null,
          repetitions: null,
          dueAt: null,
          mastery: currentWord.mastery,
        }),
        rating,
        new Date(),
      );
      try {
        if (userId) {
          next = await applyVocabReview(userId, currentWord.id, rating);
        }
      } catch (e) {
        logger.error("practice", "Failed to apply SM-2 review", e);
      }
      setSaving(false);

      setResults((prev) => [
        ...prev,
        { word: currentWord, rating, nextMastery: next.mastery, nextDueAt: next.dueAt },
      ]);

      if (currentIndex >= sessionWords.length - 1) {
        setIsComplete(true);
        if (!didComplete.current) {
          didComplete.current = true;
          onComplete();
        }
      } else {
        setCurrentIndex((prev) => prev + 1);
        setRevealed(false);
      }
    },
    [currentWord, currentIndex, sessionWords.length, userId, saving],
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isComplete) return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (!revealed) {
          handleReveal();
          return;
        }
      }
      const rating = RATING_KEYS[e.key];
      if (rating && revealed) {
        handleRate(rating);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [revealed, handleReveal, handleRate, isComplete]);

  if (isComplete) {
    const masteredCount = results.filter((r) => r.nextMastery >= 4).length;
    const improvedCount = results.filter(
      (r) => r.nextMastery > r.word.mastery && r.nextMastery < 4,
    ).length;
    const unchangedCount = results.length - masteredCount - improvedCount;
    const nextReviewAt = results
      .map((r) => r.nextDueAt)
      .filter((d): d is string => d !== null)
      .map((d) => Date.parse(d))
      .sort((a, b) => a - b)[0];

    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md text-center">
          <div className="text-[48px] mb-4">🎉</div>
          <h2 className="text-[22px] font-bold text-[#1a1a18] mb-1">Session Complete!</h2>
          <p className="text-[13px] text-[#a0a09b] mb-8">Great job — keep it up!</p>

          <div className="grid grid-cols-3 gap-3 mb-6">
            <div className="bg-[#f0faf4] rounded-xl p-4">
              <div className="text-[24px] font-bold text-[#2d7a4f]">{masteredCount}</div>
              <div className="text-[10px] text-[#2d7a4f] font-medium uppercase tracking-[0.05em]">
                Mastered
              </div>
            </div>
            <div className="bg-[#fdf5ec] rounded-xl p-4">
              <div className="text-[24px] font-bold text-[#c97a3a]">{improvedCount}</div>
              <div className="text-[10px] text-[#c97a3a] font-medium uppercase tracking-[0.05em]">
                Improved
              </div>
            </div>
            <div className="bg-[#f7f7f6] rounded-xl p-4">
              <div className="text-[24px] font-bold text-[#6b6b67]">{unchangedCount}</div>
              <div className="text-[10px] text-[#6b6b67] font-medium uppercase tracking-[0.05em]">
                Unchanged
              </div>
            </div>
          </div>

          {nextReviewAt !== undefined && (
            <p className="text-[12px] text-[#6b6b67] mb-8">
              Следующее повторение:{" "}
              {new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" }).format(
                new Date(nextReviewAt),
              )}
            </p>
          )}

          <div className="flex gap-2.5">
            <button
              onClick={onCancel}
              className="flex-1 py-3 rounded-xl border border-[#e5e5e3] text-[13px] font-semibold text-[#6b6b67] hover:bg-[#f7f7f6] transition-colors"
            >
              Done
            </button>
            <button
              onClick={() => {
                setCurrentIndex(0);
                setIsComplete(false);
                setResults([]);
                setRevealed(false);
                setSessionWords((prev) => shuffle(prev));
              }}
              className="flex-1 py-3 rounded-xl bg-[#1a1a18] text-white text-[13px] font-semibold hover:bg-[#333] transition-colors"
            >
              Practice Again
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!currentWord || sessionWords.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="text-center">
          <div className="text-[40px] mb-3">📝</div>
          <p className="text-[13px] text-[#a0a09b]">No words available for practice</p>
          <button
            onClick={onCancel}
            className="mt-4 px-5 py-2.5 rounded-xl bg-[#1a1a18] text-white text-[13px] font-semibold"
          >
            Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb]">
        <div className="flex items-center gap-2">
          <button
            onClick={onCancel}
            aria-label="Назад"
            className="w-[28px] h-[28px] rounded-lg border border-[#ebebeb] flex items-center justify-center text-[#6b6b67] hover:bg-[#f5f5f5] transition-colors"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </button>
          <div>
            <div className="text-[14px] font-semibold text-[#1a1a18]">
              Practice{title ? ` — ${title}` : ""}
            </div>
            <div className="text-[11px] text-[#a0a09b]">
              {currentIndex + 1} of {sessionWords.length} · press{" "}
              <kbd className="text-[10px] px-1 py-0.5 bg-[#f7f7f6] rounded font-mono">Space</kbd> to
              reveal ·{" "}
              <kbd className="text-[10px] px-1 py-0.5 bg-[#f7f7f6] rounded font-mono">1-4</kbd> to
              rate
            </div>
          </div>
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center p-6 min-h-0">
        <div className="w-full max-w-md">
          <div className="flex gap-[3px] mb-6">
            {sessionWords.map((_, i) => (
              <div
                key={i}
                className={`flex-1 h-[3px] rounded-full transition-colors duration-300 ${i < currentIndex ? "bg-[#1a1a1a]" : i === currentIndex ? "bg-[#1a1a1a]" : "bg-[#eeeeec]"}`}
              />
            ))}
          </div>

          <div
            className="bg-white border border-[#e5e5e3] rounded-2xl p-8 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_16px_rgba(0,0,0,0.04)] cursor-pointer select-none"
            onClick={handleReveal}
          >
            {!revealed ? (
              <div className="flex flex-col items-center py-12 gap-4">
                <div className="relative">
                  <div className="text-[38px] font-bold tracking-[-0.02em] text-[#1a1a18] text-center">
                    {currentWord.word}
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      speakWord(currentWord.word);
                    }}
                    className="absolute -right-10 top-1/2 -translate-y-1/2 w-[32px] h-[32px] rounded-lg flex items-center justify-center text-[#a0a09b] hover:text-[#4a6fa5] hover:bg-[#eef3fa] transition-colors"
                    title="Listen"
                  >
                    🔊
                  </button>
                </div>
                <div className="text-[13px] text-[#a0a09b] flex items-center gap-1.5">
                  <span className="text-[16px]">👆</span>
                  Tap or press{" "}
                  <kbd className="text-[10px] px-1.5 py-0.5 bg-[#f7f7f6] rounded font-mono">
                    Space
                  </kbd>{" "}
                  to reveal
                </div>
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-center gap-3 mb-2">
                  <div className="text-[38px] font-bold tracking-[-0.02em] text-[#1a1a18] text-center">
                    {currentWord.word}
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      speakWord(currentWord.word);
                    }}
                    className="w-[36px] h-[36px] rounded-lg flex items-center justify-center text-[#a0a09b] hover:text-[#4a6fa5] hover:bg-[#eef3fa] transition-colors shrink-0"
                    title="Listen"
                  >
                    🔊
                  </button>
                </div>
                {currentWord.phonetic && (
                  <div className="text-center font-mono text-[14px] text-[#4a6fa5] tracking-[0.03em] mb-4">
                    {currentWord.phonetic}
                  </div>
                )}
                <div className="text-center border-t border-[#f0f0ef] pt-4 mt-2">
                  <div className="text-[20px] font-medium text-[#1a1a18] mb-1">
                    {currentWord.translation}
                  </div>
                  {currentWord.definition && (
                    <div className="text-[12px] text-[#6b6b67] leading-[1.6] mb-3 max-w-sm mx-auto">
                      {currentWord.definition}
                    </div>
                  )}
                  {currentWord.examples && currentWord.examples.length > 0 && (
                    <div className="text-[12px] text-[#a0a09b] italic mt-2">
                      "{currentWord.examples[0]!.en}"
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {revealed && (
            <div className="mt-5">
              <div className="text-[10px] text-[#a0a09b] font-medium uppercase tracking-[0.08em] text-center mb-2.5">
                How well did you know it?
              </div>
              <div className="grid grid-cols-4 gap-2">
                {(Object.keys(RATING_LABELS) as PracticeRating[]).map((rating) => (
                  <button
                    key={rating}
                    onClick={() => handleRate(rating)}
                    disabled={saving}
                    className={`py-3 px-2 rounded-xl border text-[12px] font-semibold transition-all duration-150 ${RATING_COLORS[rating]} ${saving ? "opacity-50 cursor-not-allowed" : ""}`}
                  >
                    {RATING_LABELS[rating]}
                    <div className="text-[9px] opacity-60 mt-0.5 font-mono">
                      {rating === "again"
                        ? "1"
                        : rating === "hard"
                          ? "2"
                          : rating === "good"
                            ? "3"
                            : "4"}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
