import { useMemo, useState } from "react";
import { lemmatize } from "@/lib/reader/lemmatize";
import { cn } from "@/lib/utils";
import type { ReaderGlossary, ReaderGlossaryEntry } from "@/types/reader";

/**
 * Текст главы с «живыми» словами: слово из глоссария становится кнопкой,
 * нажатие показывает перевод/определение/пример прямо под абзацем. Ученику
 * не нужно открывать глоссарий и искать слово — чтение не прерывается.
 *
 * Лемма слова считается тем же детерминированным лемматизатором, что и в
 * level gate, поэтому «letters» находит «letter». Многословные единицы
 * глоссария в тексте не подсвечиваются (кнопка была бы из одного токена).
 */

export type ReaderFontSize = "sm" | "md" | "lg";

export const READER_FONT_SIZE_ORDER: ReaderFontSize[] = ["sm", "md", "lg"];

export const READER_FONT_SIZE_LABEL: Record<ReaderFontSize, string> = {
  sm: "мелкий",
  md: "обычный",
  lg: "крупный",
};

export const READER_PARAGRAPH_CLASS: Record<ReaderFontSize, string> = {
  sm: "mb-4 text-sm leading-relaxed text-foreground break-words",
  md: "mb-4 text-base leading-relaxed text-foreground break-words",
  lg: "mb-4 text-lg leading-loose text-foreground break-words",
};

/** Пробелы/пунктуация остаются текстом, латинские слова — кандидаты на клик. */
const TEXT_TOKEN_RE = /([A-Za-z][A-Za-z'’-]*)/g;

interface SelectedWord {
  entry: ReaderGlossaryEntry;
  paragraphIndex: number;
}

interface ReaderChapterTextProps {
  paragraphs: string[];
  glossary: ReaderGlossary;
  fontSize: ReaderFontSize;
}

function glossaryByLemma(glossary: ReaderGlossary): Map<string, ReaderGlossaryEntry> {
  const map = new Map<string, ReaderGlossaryEntry>();
  for (const entry of glossary) {
    const word = entry.word.trim();
    if (!word || /\s/.test(word)) continue;
    const lemma = lemmatize(word);
    if (lemma && !map.has(lemma)) map.set(lemma, entry);
  }
  return map;
}

export function ReaderChapterText({ paragraphs, glossary, fontSize }: ReaderChapterTextProps) {
  const [selected, setSelected] = useState<SelectedWord | null>(null);
  const byLemma = useMemo(() => glossaryByLemma(glossary), [glossary]);
  const paragraphClass = READER_PARAGRAPH_CLASS[fontSize];

  const renderTokens = (text: string, paragraphIndex: number) => {
    const parts = text.split(TEXT_TOKEN_RE);
    return parts.map((part, index) => {
      if (!part) return null;
      if (!/[A-Za-z]/.test(part)) return part;
      const entry = byLemma.get(lemmatize(part));
      if (!entry) return part;
      const active =
        selected?.paragraphIndex === paragraphIndex && selected.entry.word === entry.word;
      return (
        <button
          key={`${paragraphIndex}-${index}`}
          type="button"
          aria-expanded={active}
          aria-label={`${part} — ${entry.translation}. Показать перевод`}
          onClick={() => setSelected({ entry, paragraphIndex })}
          className={cn(
            "rounded-sm text-inherit underline decoration-accent/60 decoration-dotted underline-offset-2 transition-colors hover:bg-accent/10 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
            active && "bg-accent/10",
          )}
        >
          {part}
        </button>
      );
    });
  };

  return (
    <div lang="en" className="mt-4">
      {paragraphs.map((paragraph, index) => {
        const hint = selected?.paragraphIndex === index ? selected.entry : null;
        return (
          <div key={index}>
            <p data-testid="chapter-paragraph" className={paragraphClass}>
              {renderTokens(paragraph, index)}
            </p>
            {hint && (
              <aside
                role="note"
                aria-label={`Перевод слова ${hint.word}`}
                className="mb-4 rounded-xl border border-border bg-card p-3 shadow-sm motion-safe:animate-[fadeIn_160ms_ease-out]"
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-2">
                      <span lang="en" className="text-sm font-semibold text-foreground">
                        {hint.word}
                      </span>
                      <span lang="ru" className="text-sm text-foreground">
                        {hint.translation}
                      </span>
                    </p>
                    {hint.definition && (
                      <p lang="en" className="mt-1 text-xs leading-relaxed text-foreground/70">
                        {hint.definition}
                      </p>
                    )}
                    {hint.example && (
                      <p
                        lang="en"
                        className="mt-1.5 text-xs italic leading-relaxed text-foreground/70"
                      >
                        “{hint.example}”
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="Закрыть подсказку"
                    onClick={() => setSelected(null)}
                    className="shrink-0 rounded px-1.5 py-0.5 text-sm text-foreground/60 transition-colors hover:bg-muted hover:text-foreground motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    ×
                  </button>
                </div>
              </aside>
            )}
          </div>
        );
      })}
    </div>
  );
}
