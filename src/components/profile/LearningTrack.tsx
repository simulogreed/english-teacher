import { useCallback, useEffect, useRef, useState } from "react";
import { getDueVocabCount, getDueVocabWords, getRecentErrorCategoryStats } from "@/lib/db/queries";
import { logger } from "@/lib/logger";
import {
  buildFocusItems,
  buildFocusPrompt,
  FOCUS_LIMIT,
  FOCUS_VISIBLE,
  RECALL_VISIBLE,
  type FocusItem,
} from "@/lib/learningTrack";
import type { GrammarLevel } from "@/types/student-profile";
import type { ReleasedFocus } from "@/types/learner-track";
import { cn } from "@/lib/utils";

/** Реплика тьютору из состояния «первый день» — трек ещё пуст. */
export const START_CHAT_PROMPT =
  "Давай начнём разговор: расскажи мне о себе и о том, зачем тебе английский.";

/** Общий focus-ring проекта (DESIGN.md §4). */
const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Имя секции берётся из её заголовка, а не дублируется в aria-label. */
const TITLE_ID = "learning-track-title";

const CHEVRON_PATH = "M9 18l6-6-6-6";

function Chevron() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-3.5 h-3.5 shrink-0 text-foreground"
      aria-hidden="true"
    >
      <path d={CHEVRON_PATH} />
    </svg>
  );
}

interface LearningTrackProps {
  grammarPath: GrammarLevel[];
  /**
   * Категория, снятая из фокуса профиля (гистерезис). Пока новых ошибок не
   * стало больше, в треке она не показывается — иначе UI противоречил бы
   * профилю (фокус снят, а трек предлагает потренировать то же самое).
   */
  releasedFocus?: ReleasedFocus | null;
  /** Идёт генерация ответа тьютора — строки фокуса недоступны (disabled). */
  busy?: boolean;
  onRecommendationClick: (prompt: string) => void;
}

/**
 * F6: «Трек обучения» — §A «Фокус» (конструкции из трека ошибок, до 3 строк,
 * каждая — одна кнопка-реплика тьютору) и §B «Возвращаемся к» (due-слова SM-2,
 * неинтерактивные чипы). Данные локальные: error_events + user_vocabulary_progress
 * и grammarPath профиля. Ни одного вызова модели.
 */
export function LearningTrack({
  grammarPath,
  releasedFocus = null,
  busy = false,
  onRecommendationClick,
}: LearningTrackProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [items, setItems] = useState<FocusItem[]>([]);
  const [words, setWords] = useState<string[]>([]);
  const [dueTotal, setDueTotal] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [showAll, setShowAll] = useState(false);

  // grammarPath меняет идентичность вместе с профилем — в зависимость эффекта
  // он не идёт, иначе перезагрузка блока зациклилась бы на каждом рендере.
  //
  // Значения обновляются в ЭФФЕКТЕ, а не во время рендера: запись в ref прямо
  // в теле компонента — нарушение правил React (render должен быть чистым),
  // на которое указывает eslint-plugin-react-hooks (правило react-hooks/refs).
  const grammarPathRef = useRef(grammarPath);
  const releasedFocusRef = useRef(releasedFocus);
  useEffect(() => {
    grammarPathRef.current = grammarPath;
    releasedFocusRef.current = releasedFocus;
  });

  useEffect(() => {
    let alive = true;
    setStatus("loading");
    Promise.all([
      getRecentErrorCategoryStats(),
      getDueVocabWords(undefined, RECALL_VISIBLE),
      getDueVocabCount(),
    ])
      .then(([stats, dueWords, due]) => {
        if (!alive) return;
        setItems(
          buildFocusItems(stats, grammarPathRef.current, FOCUS_LIMIT, releasedFocusRef.current),
        );
        setWords(dueWords.map((w) => w.word).filter(Boolean));
        setDueTotal(due);
        setStatus("ready");
      })
      .catch((error) => {
        if (!alive) return;
        logger.error("[learningTrack]", "не удалось загрузить трек обучения", error);
        setStatus("error");
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  const visibleItems = showAll ? items : items.slice(0, FOCUS_VISIBLE);
  const hiddenFocus = items.length - visibleItems.length;
  const hiddenWords = Math.max(0, dueTotal - words.length);

  return (
    <section
      aria-labelledby={TITLE_ID}
      className="bg-card border border-border rounded-2xl p-5 flex flex-col"
    >
      <h2 id={TITLE_ID} className="text-sm font-semibold text-foreground">
        Трек обучения
      </h2>

      {status === "loading" && (
        <div
          role="status"
          aria-busy="true"
          aria-label="Загрузка трека обучения"
          className="mt-4 min-h-[184px] flex flex-col justify-center gap-2"
        >
          <div className="bg-muted rounded-lg h-3 w-full animate-pulse motion-reduce:animate-none" />
          <div className="bg-muted rounded-lg h-3 w-2/3 animate-pulse motion-reduce:animate-none" />
        </div>
      )}

      {status === "error" && (
        <div role="alert" className="mt-4 flex flex-col items-start gap-3">
          <p className="text-sm text-foreground">Не удалось загрузить трек обучения.</p>
          <button
            type="button"
            onClick={retry}
            className={cn(
              "text-sm px-3 py-2 rounded-lg bg-primary text-primary-foreground transition-opacity hover:opacity-80",
              FOCUS_RING,
            )}
          >
            Повторить
          </button>
        </div>
      )}

      {status === "ready" && items.length === 0 && words.length === 0 && (
        <div className="mt-4 flex flex-col items-start gap-3">
          <p className="text-sm text-foreground min-w-0 break-words">
            Трек обучения появится после первого разговора с Emma: разбор ошибок и слова, которые
            пора повторить.
          </p>
          <button
            type="button"
            onClick={() => onRecommendationClick(START_CHAT_PROMPT)}
            className={cn(
              "text-sm px-3 py-2 rounded-lg bg-primary text-primary-foreground transition-opacity hover:opacity-80",
              FOCUS_RING,
            )}
          >
            Начать разговор
          </button>
        </div>
      )}

      {status === "ready" && items.length > 0 && (
        <div className="mt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-foreground">Фокус</h3>
            <span className="text-xs text-foreground">{items.length} конструкций</span>
          </div>
          <div className="mt-1.5 flex flex-col">
            {visibleItems.map((item) => (
              <button
                key={item.key}
                type="button"
                disabled={busy}
                aria-disabled={busy || undefined}
                onClick={() => onRecommendationClick(buildFocusPrompt(item))}
                aria-label={`Потренировать: ${item.name}, повторов: ${item.count}`}
                className={cn(
                  "flex items-center gap-2 w-full text-left rounded-lg px-3 py-2.5 hover:bg-muted transition-colors",
                  "disabled:bg-muted disabled:opacity-100 disabled:hover:bg-muted disabled:cursor-not-allowed",
                  FOCUS_RING,
                )}
              >
                <span className="text-sm min-w-0 break-words flex-1 text-foreground">
                  {item.name}
                </span>
                <span className="text-xs shrink-0 text-foreground" aria-hidden="true">
                  ×{item.count}
                </span>
                <Chevron />
              </button>
            ))}
          </div>
          {items.length > FOCUS_VISIBLE && (
            <>
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                aria-expanded={showAll}
                className={cn(
                  "mt-1 text-xs px-3 py-2 rounded-lg text-foreground hover:bg-muted transition-colors",
                  FOCUS_RING,
                )}
              >
                {showAll ? "Свернуть список" : `Показать ещё ${items.length - FOCUS_VISIBLE}`}
              </button>
              {!showAll && (
                <p className="text-xs text-foreground px-3 pb-1">+{hiddenFocus} ещё в треке</p>
              )}
            </>
          )}
        </div>
      )}

      {status === "ready" && words.length > 0 && (
        <div className="mt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-foreground">Возвращаемся к</h3>
            <span className="text-xs text-foreground">{dueTotal} слов</span>
          </div>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {words.map((word) => (
              <li
                key={word}
                className="min-w-0 break-words bg-muted rounded-lg px-2 py-1 text-sm text-foreground"
              >
                {word}
              </li>
            ))}
          </ul>
          {hiddenWords > 0 && (
            <p className="mt-2 text-xs text-foreground">и ещё {hiddenWords} слов</p>
          )}
        </div>
      )}
    </section>
  );
}
