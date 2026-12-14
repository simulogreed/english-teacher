import { useEffect, useState } from "react";
import { LessonLabel } from "./LessonLabel";
import { fetchSavedVocabWords, saveVocabularyWords } from "@/lib/db/queries";
import { useOptionalStudentProfile } from "@/contexts/StudentProfileContext";
import { logger } from "@/lib/logger";

interface VocabWord {
  word: string;
  partOfSpeech: string;
  translation: string;
  example: string;
}

interface VocabularyCardProps {
  words: VocabWord[];
  /** Запасной CEFR-уровень из вывода урока; основной — реальный уровень профиля. */
  cefrLevel?: string;
  /** Словарь прошёл не все проверки качества. */
  degraded?: boolean;
}

const FALLBACK_CEFR_LEVEL = "B1";

export function VocabularyCard({ words, cefrLevel, degraded }: VocabularyCardProps) {
  // Уровень сохранения — реальный уровень студента из профиля
  // (StudentProfileContext, тот же JSON, что и profiles.profile_data), а не
  // колонка profiles.cefr_level, которая никогда не записывается и навсегда
  // остаётся SQL-дефолтом 'A1'. Профиль вне Provider'а недоступен (изолированные
  // тесты) — тогда берём prop урока и последний FALLBACK.
  const profile = useOptionalStudentProfile();
  const level = profile?.cefr.current ?? cefrLevel ?? FALLBACK_CEFR_LEVEL;
  const [savedWords, setSavedWords] = useState<Set<string>>(new Set());
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [failed, setFailed] = useState(false);

  // Контентный ключ массива words: идентичность массива меняется при каждом
  // рендере родителя, а повторять запрос «что уже сохранено» нужно только при
  // смене состава слов.
  const wordsKey = words.map((w) => w.word).join(" ");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await fetchSavedVocabWords(words.map((w) => w.word));
        if (!cancelled) setSavedWords(saved);
      } catch (error) {
        logger.warn("VocabularyCard", "не удалось проверить сохранённые слова", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wordsKey]);

  const isSaved = (w: VocabWord) => savedWords.has(w.word.trim());
  const unsaved = words.filter((w) => !isSaved(w));

  async function persist(items: VocabWord[]): Promise<boolean> {
    try {
      await saveVocabularyWords(
        items.map((w) => ({
          word: w.word,
          cefrLevel: level,
          pos: w.partOfSpeech,
          translation: w.translation,
          example: w.example,
        })),
      );
      setSavedWords((prev) => {
        const next = new Set(prev);
        for (const w of items) next.add(w.word.trim());
        return next;
      });
      setFailed(false);
      return true;
    } catch (error) {
      logger.warn("VocabularyCard", "не удалось сохранить слова", error);
      setFailed(true);
      return false;
    }
  }

  async function saveOne(w: VocabWord) {
    setSavingKey(w.word);
    await persist([w]);
    setSavingKey(null);
  }

  async function saveAll() {
    setSavingAll(true);
    await persist(unsaved);
    setSavingAll(false);
  }

  const busy = savingAll || savingKey !== null;

  return (
    <div className="bg-[#fafafa] border border-[#f0f0f0] rounded-[4px_14px_14px_14px] p-3.5 max-w-[720px]">
      <div className="flex items-center justify-between gap-2">
        <LessonLabel color="green" text="Слова и фразы" />
        {unsaved.length > 0 && (
          <button
            type="button"
            onClick={() => void saveAll()}
            disabled={busy}
            className="text-[10.5px] font-medium text-[#8b6fe8] transition-colors hover:text-[#6f58c9] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            aria-label="Сохранить все слова карточки в словарь"
          >
            {savingAll ? "Сохраняю…" : "＋ Сохранить все"}
          </button>
        )}
      </div>
      {degraded && (
        <p
          role="status"
          className="mb-2 rounded-md border border-[#f0d9a8] bg-[#fff8e8] px-2 py-1.5 text-[10.5px] leading-[1.4] text-[#7a5c00]"
        >
          Список слов собран в упрощённом режиме — проверьте переводы перед сохранением.
        </p>
      )}
      {failed && (
        <p role="alert" className="text-[10.5px] text-[#e07a7a] -mt-1 mb-1.5">
          Не удалось сохранить — попробуйте ещё раз
        </p>
      )}
      <div className="grid grid-cols-3 gap-[7px]">
        {words.map((w, i) => (
          <div
            key={i}
            className="bg-white border border-[#efefef] rounded-[9px] p-2.5 flex flex-col gap-0.5"
          >
            <span className="text-[13px] font-medium text-[#1a1a1a]">{w.word}</span>
            <span className="text-[11.5px] text-[#8b6fe8]">{w.translation}</span>
            <span className="text-[11px] text-[#aaa] italic leading-[1.4] mt-0.5">{w.example}</span>
            {isSaved(w) ? (
              <span className="mt-1.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-[#52b788]">
                <svg
                  viewBox="0 0 12 12"
                  className="w-2.5 h-2.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="M2 6.5l2.5 2.5L10 3.5" />
                </svg>
                Сохранено
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void saveOne(w)}
                disabled={busy}
                className="mt-1.5 self-start inline-flex items-center gap-1 text-[10.5px] font-medium text-[#8b6fe8] transition-colors hover:text-[#6f58c9] disabled:opacity-50 cursor-pointer"
                aria-label={`Сохранить слово «${w.word}» в словарь`}
              >
                {savingKey === w.word ? "Сохраняю…" : "＋ Сохранить в словарь"}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
