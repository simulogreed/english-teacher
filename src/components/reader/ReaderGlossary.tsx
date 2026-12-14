import { useEffect, useId, useState } from "react";
import { logger } from "@/lib/logger";
import { cn } from "@/lib/utils";
import type { ReaderGlossary as ReaderGlossaryData, ReaderGlossaryEntry } from "@/types/reader";
import type { ReaderLevel } from "@/lib/reader/level";

/**
 * Глоссарий главы (F5): disclosure, перевод, определение, пример из текста.
 * Интеграция со словарём опциональна (props): ReaderView получает функции от
 * ChatCard, поэтому компонент не зависит от БД и легко тестируется.
 */

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background";

interface ReaderGlossaryProps {
  glossary: ReaderGlossaryData;
  level: ReaderLevel;
  /** Какие слова уже в словаре ученика. */
  loadSavedWords?: (words: string[]) => Promise<Set<string>>;
  /** Сохранить слово в словарь (SRS). */
  onSaveWord?: (entry: ReaderGlossaryEntry, level: ReaderLevel) => Promise<void>;
}

function savedKey(word: string): string {
  return word.trim().toLowerCase();
}

export function ReaderGlossary({
  glossary,
  level,
  loadSavedWords,
  onSaveWord,
}: ReaderGlossaryProps) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [savingWord, setSavingWord] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const panelId = useId();
  const wordsKey = glossary.map((entry) => entry.word).join("|");

  useEffect(() => {
    if (!open || !loadSavedWords) return;
    let cancelled = false;
    (async () => {
      try {
        const words = await loadSavedWords(glossary.map((entry) => entry.word));
        if (!cancelled) {
          setSaved(new Set(Array.from(words).map(savedKey)));
        }
      } catch (error) {
        // Состояние «сохранено» — подсказка, а не блокер глоссария.
        logger.warn("[ReaderGlossary]", "не удалось проверить сохранённые слова", error);
      }
    })();
    return () => {
      cancelled = true;
    };
    // wordsKey — контентный ключ: массив glossary меняет идентичность каждый рендер.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, wordsKey, loadSavedWords]);

  if (glossary.length === 0) return null;

  const isSaved = (entry: ReaderGlossaryEntry) => saved.has(savedKey(entry.word));

  async function save(entry: ReaderGlossaryEntry) {
    if (!onSaveWord) return;
    const key = savedKey(entry.word);
    setSavingWord(entry.word);
    setSaveError(null);
    try {
      await onSaveWord(entry, level);
      setSaved((previous) => new Set(previous).add(key));
    } catch (error) {
      logger.warn("[ReaderGlossary]", "не удалось сохранить слово", error);
      setSaveError("Не удалось сохранить слово. Попробуйте ещё раз.");
    } finally {
      setSavingWord(null);
    }
  }

  return (
    <section className="mt-8 border-t border-border pt-6">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "-ml-1 rounded px-1 py-0.5 text-sm font-medium text-foreground transition-colors hover:opacity-80 motion-reduce:transition-none",
          FOCUS_RING,
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "mr-1.5 inline-block text-foreground/50 transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
        >
          ▸
        </span>
        Глоссарий ({glossary.length})
      </button>
      <div
        id={panelId}
        hidden={!open}
        className="mt-2 w-full max-w-md rounded-lg border border-border bg-card p-3"
      >
        {saveError && (
          <p role="alert" className="mb-2 text-xs text-danger">
            {saveError}
          </p>
        )}
        <ul className="flex flex-col">
          {glossary.map((entry, index) => {
            const saved = isSaved(entry);
            return (
              <li
                key={`${entry.word}-${index}`}
                className="border-t border-border py-2.5 first:border-t-0 first:pt-0"
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-2">
                      <span lang="en" className="text-sm font-semibold text-foreground break-words">
                        {entry.word}
                      </span>
                      <span lang="ru" className="text-sm text-foreground/80 break-words">
                        {entry.translation}
                      </span>
                    </p>
                    {entry.definition && (
                      <p
                        lang="en"
                        className="mt-0.5 text-xs leading-relaxed text-foreground/70 break-words"
                      >
                        {entry.definition}
                      </p>
                    )}
                    {entry.example && (
                      <p
                        lang="en"
                        className="mt-1 text-xs italic leading-relaxed text-foreground/60 break-words"
                      >
                        “{entry.example}”
                      </p>
                    )}
                  </div>
                  {onSaveWord && (
                    <button
                      type="button"
                      onClick={() => void save(entry)}
                      disabled={saved || savingWord === entry.word}
                      aria-label={
                        saved
                          ? `Слово «${entry.word}» уже в словаре`
                          : `Сохранить слово «${entry.word}» в словарь`
                      }
                      className={cn(
                        "shrink-0 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors motion-reduce:transition-none disabled:cursor-default",
                        saved
                          ? "border-success/30 bg-success/10 text-success"
                          : "border-border text-foreground/80 hover:bg-muted disabled:opacity-50",
                        FOCUS_RING,
                      )}
                    >
                      {saved ? "В словаре" : savingWord === entry.word ? "Сохраняю…" : "＋ Словарь"}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
