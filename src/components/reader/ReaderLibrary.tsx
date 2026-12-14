import { useCallback, useEffect, useRef, useState } from "react";
import { fetchReaderLibraryDb } from "@/lib/db/queries";
import { logger } from "@/lib/logger";
import { cn } from "@/lib/utils";
import type { ReaderLibraryItem } from "@/types/reader";

/**
 * Библиотека книг (F7): полноэкранный список книг пользователя, view-swap в
 * ChatCard (как ReaderView, без react-router). «Continue» открывает ReaderView
 * на текущей главе; Escape и «Назад» возвращают в чат — восстановление фокуса
 * на триггере sidebar делает ChatCard (visual spec §1, §4).
 */

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const PRIMARY_BUTTON =
  "shrink-0 rounded-xl bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90 motion-reduce:transition-none";

const SKELETON = "rounded bg-muted animate-pulse motion-reduce:animate-none";

const DATE_FORMAT = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" });

/** Инициалы для типографической обложки: первые буквы двух слов названия. */
function coverInitials(title: string): string {
  return (
    title
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : DATE_FORMAT.format(date);
}

interface ReaderLibraryProps {
  onClose: () => void;
  onOpen: (readerId: string) => void;
  /**
   * Книга, чья строка получает фокус после возврата из ReaderView
   * (visual spec §1: фокус — на строку Library, откуда открыли чтение).
   */
  focusReaderId?: string | null;
  /** Сбрасывает focusReaderId после применения — повторное открытие фокус не крадёт. */
  onFocusApplied?: () => void;
}

type LoadState =
  { status: "loading" } | { status: "error" } | { status: "ready"; items: ReaderLibraryItem[] };

function LibraryRow({
  item,
  onOpen,
}: {
  item: ReaderLibraryItem;
  onOpen: (readerId: string) => void;
}) {
  const completed = item.status === "completed";
  const ctaLabel = completed ? "Перечитать" : "Продолжить";
  const date = formatDate(item.updatedAt);

  return (
    <li className="border-t border-border first:border-t-0">
      <div className="flex items-center gap-3 py-3">
        <div
          aria-hidden="true"
          className="flex h-[72px] w-14 shrink-0 items-center justify-center rounded-lg border border-border bg-gradient-to-br from-accent/15 to-muted"
        >
          <span className="px-1 text-center text-xs font-semibold text-foreground/70">
            {coverInitials(item.title)}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span lang="en" className="min-w-0 truncate text-[14px] font-semibold text-foreground">
              {item.title}
            </span>
            <span className="shrink-0 rounded-lg bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              {item.level}
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={item.chapterCount}
            aria-valuenow={item.currentChapter}
            aria-label={`Прогресс чтения: ${item.title}`}
            className="mt-1.5 flex gap-0.5"
          >
            {Array.from({ length: item.chapterCount }, (_, index) => (
              <span
                key={index}
                className={cn(
                  "h-1 flex-1 rounded-full",
                  index < item.currentChapter
                    ? completed
                      ? "bg-success"
                      : "bg-accent"
                    : "bg-border",
                )}
              />
            ))}
          </div>
          <div
            className={cn(
              "mt-1 flex flex-wrap items-center gap-2 text-xs",
              completed ? "text-success" : "text-foreground/70",
            )}
          >
            <span>
              {completed ? "Прочитано" : `Глава ${item.currentChapter} из ${item.chapterCount}`}
            </span>
            {date && <span>· {date}</span>}
          </div>
        </div>
        <button
          type="button"
          data-reader-trigger={item.id}
          aria-label={`${ctaLabel}: ${item.title}`}
          onClick={() => onOpen(item.id)}
          className={cn(PRIMARY_BUTTON, FOCUS_RING, completed && "bg-success hover:opacity-90")}
        >
          {ctaLabel}
        </button>
      </div>
    </li>
  );
}

export function ReaderLibrary({
  onClose,
  onOpen,
  focusReaderId,
  onFocusApplied,
}: ReaderLibraryProps) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const backRef = useRef<HTMLButtonElement | null>(null);
  /** Фокус после возврата из ReaderView применяем один раз за монтирование. */
  const focusAppliedRef = useRef(false);

  const load = useCallback(async () => {
    setState((prev) => (prev.status === "ready" ? prev : { status: "loading" }));
    try {
      const items = await fetchReaderLibraryDb();
      setState({ status: "ready", items });
    } catch (error) {
      logger.error("[ReaderLibrary]", "failed to load library", error);
      setState({ status: "error" });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Прогресс/статус книги меняются из ReaderView (reader:updated) — список
  // перечитывается, строка и карточка в чате показывают одно и то же.
  useEffect(() => {
    const handleUpdate = () => void load();
    window.addEventListener("reader:updated", handleUpdate);
    return () => window.removeEventListener("reader:updated", handleUpdate);
  }, [load]);

  // Фокус внутрь библиотеки при открытии (AC-F7-1) — на кнопку «Назад»,
  // как в ReaderView. Escape слушает документ: фокус мог уйти в <body>.
  useEffect(() => {
    backRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  // Возврат из ReaderView: фокус на строку книги, из которой открыли чтение.
  useEffect(() => {
    if (focusAppliedRef.current || !focusReaderId || state.status !== "ready") return;
    focusAppliedRef.current = true;
    document.querySelector<HTMLElement>(`[data-reader-trigger="${focusReaderId}"]`)?.focus();
    onFocusApplied?.();
  }, [focusReaderId, state.status, onFocusApplied]);

  const listState = state.status === "ready" && state.items.length === 0 ? "empty" : state.status;

  return (
    <div
      data-testid="reader-library"
      data-state={listState}
      className="flex-1 min-h-0 flex flex-col bg-background"
    >
      <header className="h-[52px] shrink-0 flex items-center gap-3 border-b border-border bg-background px-4">
        <button
          ref={backRef}
          type="button"
          onClick={onClose}
          aria-label="Назад"
          className={cn(
            "shrink-0 rounded-lg px-2 py-1 text-sm text-foreground transition-colors hover:bg-muted motion-reduce:transition-none",
            FOCUS_RING,
          )}
        >
          ←
        </button>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
          Библиотека
        </span>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto max-w-prose p-4 sm:p-5">
          {state.status === "loading" ? (
            <div role="status" aria-busy="true" aria-live="polite">
              <span className="sr-only">Загружаем библиотеку…</span>
              <ul aria-hidden="true" className="flex flex-col">
                {[0, 1, 2].map((row) => (
                  <li key={row} className="border-t border-border first:border-t-0">
                    <div className="flex items-center gap-3 py-3">
                      <div className={cn(SKELETON, "h-[72px] w-14 shrink-0")} />
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div className={cn(SKELETON, "h-4 w-2/3")} />
                        <div className={cn(SKELETON, "h-1 w-full")} />
                        <div className={cn(SKELETON, "h-3 w-1/3")} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : state.status === "error" ? (
            <div role="alert" className="py-8 text-center">
              <p className="text-sm text-foreground">Не удалось загрузить библиотеку.</p>
              <button
                type="button"
                onClick={() => void load()}
                className={cn(PRIMARY_BUTTON, FOCUS_RING, "mt-3")}
              >
                Повторить
              </button>
            </div>
          ) : state.items.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <svg
                width="32"
                height="32"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
                className="text-foreground/70"
              >
                <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
              </svg>
              <p className="text-sm font-medium text-foreground">Здесь пока нет книг</p>
              <p className="max-w-[42ch] text-sm text-foreground/70">
                Попросите тьютора в чате: «Прочитай книгу про…» — он подберёт уровень по профилю,
                учтёт темы, которые вы проходите, и соберёт книгу по главам. Она появится здесь.
              </p>
              <button type="button" onClick={onClose} className={cn(PRIMARY_BUTTON, FOCUS_RING)}>
                Начать читать
              </button>
            </div>
          ) : (
            <ul className="flex flex-col">
              {state.items.map((item) => (
                <LibraryRow key={item.id} item={item} onOpen={onOpen} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
