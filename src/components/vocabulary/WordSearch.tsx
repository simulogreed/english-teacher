import { useCallback, useEffect, useState } from "react";
import type { VocabEntryWithProgress } from "@/types/vocabulary";
import { LOCAL_USER_ID, saveVocabularyWord, searchVocabWords } from "@/lib/db";
import { generateWordCard } from "@/lib/llm/generateWordCard";
import { logger } from "@/lib/logger";

interface WordSearchProps {
  /** Открыть слово в контексте его уровня (детальный просмотр). */
  onOpenWord: (word: VocabEntryWithProgress) => void;
  /** Запустить тренировку выбранных найденных слов. */
  onPractice: (words: VocabEntryWithProgress[]) => void;
}

const MIN_QUERY = 2;
const SEARCH_DEBOUNCE_MS = 300;

type GenerationState = { status: "idle" } | { status: "generating" } | { status: "error" };

function posStyle(pos: string): string {
  const lower = pos.toLowerCase();
  if (lower.includes("n.") || lower === "noun" || lower === "n")
    return "bg-[#eef3fa] text-[#4a6fa5]";
  if (lower.includes("v.") || lower === "verb" || lower === "v" || lower.includes("modal"))
    return "bg-[#f0faf4] text-[#2d7a4f]";
  if (lower.includes("adj.") || lower === "adj" || lower === "adjective")
    return "bg-[#fffbf0] text-[#92660a]";
  if (lower.includes("adv.") || lower === "adv" || lower === "adverb")
    return "bg-[#fdf5ec] text-[#c97a3a]";
  return "bg-[#f3f0f9] text-[#6b5b95]";
}

/**
 * Глобальный поиск слова по всем уровням и группам. Если слова нет ни в
 * одном словаре — карточка генерируется локальным LLM и сохраняется в
 * словарь; найденные слова можно отправить в тренировку (SM-2 сессия).
 */
export function WordSearch({ onOpenWord, onPractice }: WordSearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<VocabEntryWithProgress[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [generation, setGeneration] = useState<GenerationState>({ status: "idle" });

  const trimmed = query.trim();
  const isSearchActive = trimmed.length >= MIN_QUERY;

  useEffect(() => {
    // Короткий/пустой запрос: ничего не чистим через setState в эффекте —
    // выдача просто скрыта (isSearchActive), следующий поиск её заменит.
    if (!isSearchActive) return;
    const timer = setTimeout(async () => {
      // Спиннер включается на самом запросе, а не на каждом нажатии клавиши.
      setIsSearching(true);
      try {
        const found = await searchVocabWords(LOCAL_USER_ID, trimmed);
        setResults(found);
        setSearchError(false);
      } catch (e) {
        logger.error("vocab", "Global word search failed", e);
        setSearchError(true);
      } finally {
        setIsSearching(false);
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed, isSearchActive]);

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const selectedWords = results.filter((w) => selectedIds.has(w.id));

  const handleStartPractice = useCallback(() => {
    if (selectedWords.length > 0) {
      onPractice(selectedWords);
    }
  }, [selectedWords, onPractice]);

  /** Генерация карточки для слова, которого нет ни в одном уровне. */
  const handleGenerate = useCallback(async () => {
    setGeneration({ status: "generating" });
    try {
      const card = await generateWordCard(trimmed);
      const entry = await saveVocabularyWord({
        word: card.word,
        cefrLevel: card.cefrLevel,
        pos: card.pos,
        translation: card.translation,
        phonetic: card.phonetic,
        definition: card.definition,
        examples: card.examples,
        synonyms: card.synonyms,
      });
      setGeneration({ status: "idle" });
      // Слово теперь в словаре — перечитываем результаты и сразу выбираем его.
      const found = await searchVocabWords(LOCAL_USER_ID, trimmed);
      setResults(found);
      setSelectedIds((prev) => new Set(prev).add(entry.id));
    } catch (e) {
      logger.error("vocab", "Word card generation failed", e);
      setGeneration({ status: "error" });
    }
  }, [trimmed]);

  // Корневой relative-контейнер: выпадающая выдача позиционируется
  // абсолютно под строкой поиска и не сдвигает контент страницы.
  // mb-6 — ритм секций дашборда, как у VocabularyStats/LevelProgressGrid.
  return (
    <div className="relative mb-6">
      {/* Фиксированная высота h-12: кнопка очистки (24px) не должна менять высоту строки при первом символе. */}
      <div className="flex items-center gap-2.5 px-4 h-12 bg-[#f7f7f6] border border-[#e5e5e3] rounded-xl shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_16px_rgba(0,0,0,0.04)]">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#a0a09b"
          strokeWidth="2"
          strokeLinecap="round"
          className="shrink-0"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск слова по всем уровням…"
          aria-label="Поиск слова по всем уровням"
          className="flex-1 bg-transparent text-[13px] text-[#1a1a18] placeholder:text-[#a0a09b] outline-none"
        />
        {query && (
          <button
            onClick={() => setQuery("")}
            aria-label="Очистить поиск"
            className="w-6 h-6 rounded-lg flex items-center justify-center text-[#a0a09b] hover:bg-[#f0f0ef] hover:text-[#1a1a18] transition-colors shrink-0"
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {isSearchActive && (
        <div className="absolute inset-x-0 top-full mt-1.5 z-30 bg-white border border-[#e5e5e3] rounded-xl shadow-[0_1px_3px_rgba(0,0,0,0.06),0_12px_32px_rgba(0,0,0,0.12)] overflow-hidden">
          <div className="max-h-[340px] overflow-y-auto">
            {/* Спиннер — только когда показывать нечего; при обновлении
              существующей выдачи список остаётся на месте (без мигания). */}
            {isSearching && results.length === 0 ? (
              <div className="px-4 py-6 text-center text-[12px] text-[#a0a09b]">Поиск…</div>
            ) : searchError ? (
              <div className="px-4 py-6 text-center text-[12px] text-[#c0392b]">
                Не удалось выполнить поиск. Попробуйте ещё раз.
              </div>
            ) : results.length > 0 ? (
              <>
                {results.map((w) => {
                  const isSelected = selectedIds.has(w.id);
                  return (
                    <div
                      key={w.id}
                      className={`flex items-center gap-2.5 px-4 py-2.5 border-b border-[#f0f0f0] last:border-b-0 transition-colors ${isSelected ? "bg-[#f7f7f6]" : "hover:bg-[#fafafa]"}`}
                    >
                      <button
                        onClick={() => toggleSelected(w.id)}
                        aria-label={
                          isSelected
                            ? `Убрать «${w.word}» из тренировки`
                            : `Добавить «${w.word}» в тренировку`
                        }
                        aria-pressed={isSelected}
                        className={`w-[22px] h-[22px] rounded-md border flex items-center justify-center text-[11px] shrink-0 transition-colors ${isSelected ? "bg-[#1a1a18] border-[#1a1a18] text-white" : "bg-white border-[#d5d5d3] text-transparent hover:border-[#6b6b67]"}`}
                      >
                        ✓
                      </button>
                      <button
                        onClick={() => onOpenWord(w)}
                        className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded uppercase tracking-[0.05em] shrink-0 ${posStyle(w.pos)}`}
                          >
                            {w.pos}
                          </span>
                          <span className="text-[13px] font-medium text-[#1a1a18] truncate">
                            {w.word}
                          </span>
                        </span>
                        <span className="flex items-center gap-2 shrink-0">
                          <span className="text-[12px] text-[#a0a09b] truncate max-w-[220px]">
                            {w.translation}
                          </span>
                          <span className="text-[10px] font-semibold text-[#6b6b67] bg-[#f7f7f6] border border-[#e5e5e3] rounded-full px-2 py-0.5 uppercase tracking-[0.05em]">
                            {w.cefrLevel}
                          </span>
                        </span>
                      </button>
                    </div>
                  );
                })}
              </>
            ) : (
              <div className="px-4 py-5 text-center">
                <p className="text-[12px] text-[#6b6b67] mb-3">
                  Слова «{trimmed}» нет в словарях уровней.
                </p>
                {generation.status === "generating" ? (
                  <p className="text-[12px] text-[#a0a09b]">Генерация карточки…</p>
                ) : generation.status === "error" ? (
                  <div className="flex flex-col items-center gap-2">
                    <p className="text-[12px] text-[#c0392b]">Не удалось сгенерировать карточку.</p>
                    <button
                      onClick={handleGenerate}
                      className="px-4 py-2 rounded-lg border border-[#e5e5e3] text-[12px] font-semibold text-[#6b6b67] hover:bg-[#f7f7f6] transition-colors"
                    >
                      Повторить
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={handleGenerate}
                    className="px-4 py-2 rounded-lg bg-[#1a1a18] text-white text-[12px] font-semibold hover:bg-[#333] transition-colors"
                  >
                    ✨ Сгенерировать карточку для «{trimmed}»
                  </button>
                )}
              </div>
            )}
          </div>
          {!searchError && results.length > 0 && (
            <div className="px-4 py-3 flex items-center justify-between gap-3 bg-[#fafafa] border-t border-[#f0f0f0]">
              <span className="text-[11px] text-[#a0a09b]">
                Найдено: {results.length}
                {selectedWords.length > 0 && ` · в тренировку: ${selectedWords.length}`}
              </span>
              <button
                onClick={handleStartPractice}
                disabled={selectedWords.length === 0}
                className="px-3.5 py-1.5 rounded-lg bg-[#1a1a18] text-white text-[11px] font-semibold hover:bg-[#333] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                🎮 Тренировать{selectedWords.length > 0 ? ` (${selectedWords.length})` : ""}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
