import { useCallback, useEffect, useId, useState } from "react";
import { fetchReaderDb } from "@/lib/db/queries";
import type { ReaderCardResult } from "@/lib/decomposeMessage";
import type { ReaderWithContent } from "@/types/reader";
import { logger } from "@/lib/logger";
import { cn } from "@/lib/utils";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const CARD =
  "bg-secondary border border-border rounded-2xl p-3.5 max-w-[460px] w-full animate-[fadeIn_160ms_ease-out] motion-reduce:animate-none";

const SKELETON = "rounded bg-muted animate-pulse motion-reduce:animate-none";

const READER_LABEL = "text-xs font-semibold uppercase tracking-wider text-foreground/70";

const ACTION_BUTTON =
  "mt-3 rounded-xl bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:opacity-80 motion-reduce:transition-none";

/**
 * Фазы генерации startReader — UI-оценка по времени: F3 не стримит phase-события.
 * 0–15 с — план, 15–75 с — текст главы 1, дальше — проверка уровня.
 * continueReader не пишет план и главу 1: короткая шкала «пишем → проверяем».
 */
const GENERATING_PHASES = ["План книги…", "Пишем главу 1…", "Проверяем уровень…"];
const CONTINUE_PHASES = ["Пишем следующую главу…", "Проверяем и сохраняем…"];

interface ReaderCardProps {
  result: ReaderCardResult;
  onOpen?: (readerId: string) => void;
  onRetry?: () => void;
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string; action: string }
  | { status: "ready"; data: ReaderWithContent };

function isGenerating(
  result: ReaderCardResult,
): result is { generating: true; topic?: string; level?: string; mode?: "new" | "continue" } {
  return "generating" in result && result.generating === true;
}

function isFailed(result: ReaderCardResult): result is { failed: true; error: string } {
  return "failed" in result && result.failed === true;
}

/**
 * Карточка книги в чате (F4). Данные читаются из БД по `readerId` (AC-F4-2):
 * после `updateReaderProgressDb`/`appendReaderChapterDb` F5/F7 диспатчат
 * `window` CustomEvent `reader:updated` с `{ readerId }` — карточка перечитывает книгу.
 */
export function ReaderCard({ result, onOpen, onRetry }: ReaderCardProps) {
  const generating = isGenerating(result);
  const readerId = !generating && !isFailed(result) ? result.readerId : undefined;
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [phaseIndex, setPhaseIndex] = useState(0);
  const peopleId = useId();

  // mode меняется только при старте нового запроса; фазы не должны
  // перезапускаться от любого ререндера карточки.
  const generatingMode = generating ? result.mode : undefined;
  useEffect(() => {
    if (!generatingMode && !generating) return;
    setPhaseIndex(0);
    const continuing = generatingMode === "continue";
    const toSecond = setTimeout(() => setPhaseIndex(1), continuing ? 60_000 : 15_000);
    const toThird = continuing
      ? undefined
      : setTimeout(() => setPhaseIndex(2), 75_000);
    return () => {
      clearTimeout(toSecond);
      if (toThird) clearTimeout(toThird);
    };
  }, [generating, generatingMode]);

  const load = useCallback(async () => {
    if (!readerId) return;
    // Обновление поверх готовой карточки не мигает скелетоном.
    setState((prev) => (prev.status === "ready" ? prev : { status: "loading" }));
    try {
      const data = await fetchReaderDb(readerId);
      if (!data) {
        setState({ status: "error", message: "Книга не найдена.", action: "Обновить" });
        return;
      }
      setState({ status: "ready", data });
    } catch (error) {
      logger.error("[ReaderCard]", "failed to load reader", error);
      setState({ status: "error", message: "Не удалось загрузить книгу.", action: "Повторить" });
    }
  }, [readerId]);

  useEffect(() => {
    if (!readerId) return;
    void load();
  }, [readerId, load]);

  useEffect(() => {
    if (!readerId) return;
    const handleUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ readerId?: string } | undefined>).detail;
      if (detail?.readerId && detail.readerId !== readerId) return;
      void load();
    };
    window.addEventListener("reader:updated", handleUpdate);
    return () => window.removeEventListener("reader:updated", handleUpdate);
  }, [readerId, load]);

  if (isGenerating(result)) {
    const continuing = result.mode === "continue";
    const phases = continuing ? CONTINUE_PHASES : GENERATING_PHASES;
    return (
      <div
        data-testid="reader-card"
        data-state="generating"
        data-mode={continuing ? "continue" : "new"}
        data-phase={phaseIndex}
        role="status"
        aria-busy="true"
        aria-live="polite"
        className={CARD}
      >
        <div className={READER_LABEL}>КНИГА</div>
        <div className="mt-1 text-sm font-medium text-foreground">
          {phases[phaseIndex]}
        </div>
        {(result.topic || result.level) && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-foreground/70">
            {result.level && (
              <span className="rounded-lg bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                {result.level}
              </span>
            )}
            {result.topic && (
              <span className="min-w-0 break-words" lang="en">
                {result.topic}
              </span>
            )}
          </div>
        )}
        <div className="mt-3 flex flex-col gap-2" aria-hidden="true">
          <div className={cn(SKELETON, "h-4 w-2/3")} />
          <div className={cn(SKELETON, "h-3 w-full")} />
          <div className={cn(SKELETON, "h-1 w-full")} />
        </div>
        <p className="mt-2 text-xs text-foreground/60">
          {continuing
            ? "Обычно следующая глава пишется 1–2 минуты. Можно не закрывать чат."
            : "Обычно книга собирается 1–2 минуты. Можно не закрывать чат."}
        </p>
      </div>
    );
  }

  if (isFailed(result)) {
    return (
      <div data-testid="reader-card" data-state="error" role="alert" className={CARD}>
        <div className={READER_LABEL}>КНИГА</div>
        <p className="mt-1 text-sm text-foreground">{result.error}</p>
        <button type="button" onClick={() => onRetry?.()} className={cn(ACTION_BUTTON, FOCUS_RING)}>
          Попробовать снова
        </button>
      </div>
    );
  }

  if (!readerId) {
    return (
      <div data-testid="reader-card" data-state="error" role="alert" className={CARD}>
        <div className={READER_LABEL}>КНИГА</div>
        <p className="mt-1 text-sm text-foreground">Книга не найдена.</p>
        <button type="button" onClick={() => onRetry?.()} className={cn(ACTION_BUTTON, FOCUS_RING)}>
          Попробовать снова
        </button>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div data-testid="reader-card" data-state="error" role="alert" className={CARD}>
        <div className={READER_LABEL}>КНИГА</div>
        <p className="mt-1 text-sm text-foreground">{state.message}</p>
        <button type="button" onClick={() => void load()} className={cn(ACTION_BUTTON, FOCUS_RING)}>
          {state.action}
        </button>
      </div>
    );
  }

  if (state.status === "loading") {
    return (
      <div
        data-testid="reader-card"
        data-state="loading"
        role="status"
        aria-busy="true"
        aria-live="polite"
        className={CARD}
      >
        <div className={READER_LABEL}>КНИГА</div>
        <div className="mt-2 flex flex-col gap-2" aria-hidden="true">
          <div className={cn(SKELETON, "h-4 w-2/3")} />
          <div className={cn(SKELETON, "h-3 w-full")} />
          <div className={cn(SKELETON, "h-1 w-full")} />
        </div>
        <span className="sr-only">Загружаем книгу…</span>
      </div>
    );
  }

  const { reader } = state.data;
  const completed = reader.status === "completed";
  const ctaLabel = completed
    ? "Перечитать"
    : reader.currentChapter <= 1
      ? "Открыть книгу"
      : `Продолжить · гл. ${reader.currentChapter}`;

  return (
    <div data-testid="reader-card" data-state={completed ? "completed" : "ready"} className={CARD}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={READER_LABEL}>КНИГА</span>
        <span className="rounded-lg bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
          {reader.level}
        </span>
        <span className="text-xs text-foreground/70">{reader.chapterCount} глав</span>
      </div>

      <div className="mt-1.5 text-lg font-semibold text-foreground break-words" lang="en">
        {reader.title}
      </div>
      {reader.blurb && (
        <p className="mt-1 text-sm text-foreground/70 break-words" lang="en">
          {reader.blurb}
        </p>
      )}
      {(reader.plan.learningFocus?.activeTargets?.length ?? 0) > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-foreground/70">
          <span className="rounded-full bg-accent/10 px-2 py-0.5 text-foreground">
            Фокус: <span lang="en">{reader.plan.learningFocus?.activeTargets.join(", ")}</span>
          </span>
        </p>
      )}

      {reader.people.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            aria-expanded={peopleOpen}
            aria-controls={peopleId}
            onClick={() => setPeopleOpen((open) => !open)}
            className={cn(
              "rounded text-xs font-medium text-foreground/70 transition-colors hover:text-foreground motion-reduce:transition-none",
              FOCUS_RING,
            )}
          >
            Персонажи ({reader.people.length})
          </button>
          <ul id={peopleId} hidden={!peopleOpen} className="mt-1 flex flex-col gap-0.5">
            {reader.people.map((person, index) => (
              <li
                key={`${person.name}-${index}`}
                className="text-sm text-foreground break-words"
                lang="en"
              >
                {person.name}
                {person.role ? ` — ${person.role}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3">
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={reader.chapterCount}
          aria-valuenow={reader.currentChapter}
          aria-label="Прогресс чтения"
          className="flex gap-0.5"
        >
          {Array.from({ length: reader.chapterCount }, (_, index) => (
            <span
              key={index}
              className={cn(
                "h-1 flex-1 rounded-full",
                index < reader.currentChapter
                  ? completed
                    ? "bg-success"
                    : "bg-accent"
                  : "bg-border",
              )}
            />
          ))}
        </div>
        <div className={cn("mt-1 text-xs", completed ? "text-success" : "text-foreground/70")}>
          Глава {reader.currentChapter} из {reader.chapterCount}
        </div>
      </div>

      <button
        type="button"
        data-reader-trigger={reader.id}
        onClick={() => onOpen?.(reader.id)}
        className={cn(
          "mt-3 w-full rounded-xl px-3 py-2 text-sm font-medium text-primary-foreground transition-colors motion-reduce:transition-none",
          completed ? "bg-success hover:opacity-90" : "bg-primary hover:opacity-90",
          FOCUS_RING,
        )}
      >
        {ctaLabel}
      </button>
    </div>
  );
}
