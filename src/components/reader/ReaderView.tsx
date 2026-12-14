import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useReaderGeneration } from "@/hooks/useReaderGeneration";
import { PracticeError, PracticeLoading } from "@/components/lesson/practice/PracticeShared";
import { AfterReadingSection } from "@/components/reader/AfterReadingSection";
import {
  READER_FONT_SIZE_LABEL,
  READER_FONT_SIZE_ORDER,
  ReaderChapterText,
  type ReaderFontSize,
} from "@/components/reader/ReaderChapterText";
import { ReaderGlossary } from "@/components/reader/ReaderGlossary";
import { matchesAnswer } from "@/lib/reader/selfCheck";
import {
  loadReaderQuestionProgress,
  loadReaderScrollPosition,
  loadReaderSelectedChapter,
  saveReaderQuestionProgress,
  saveReaderScrollPosition,
  saveReaderSelectedChapter,
} from "@/lib/reader/readingProgress";
import { isSpeechSupported, speakSequence, stopSpeech } from "@/lib/speech";
import { cn } from "@/lib/utils";
import type { ReaderLevel } from "@/lib/reader/level";
import type {
  Reader,
  ReaderChapter,
  ReaderGlossaryEntry,
  ReaderQuestion,
} from "@/types/reader";

/**
 * Полноэкранное чтение книги (F5): view-swap в ChatCard, без react-router.
 * Один внутренний скролл, focus trap + Escape, восстановление фокуса на
 * триггере делает ChatCard. Данные — из БД через `useReaderGeneration`.
 *
 * Переработка чтения:
 *  - оглавление и навигация по уже написанным главам (можно перечитать);
 *  - «живые» слова из глоссария с переводом по клику;
 *  - глоссарий с определением, примером и сохранением в словарь;
 *  - озвучка главы (браузерный speechSynthesis, если доступен);
 *  - размер шрифта (запоминается) и оценка времени чтения.
 */

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const PRIMARY_BUTTON =
  "rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90 motion-reduce:transition-none disabled:opacity-50 disabled:cursor-not-allowed";

const TEXT_BUTTON =
  "rounded px-2 py-1 text-sm font-medium text-foreground/70 transition-colors hover:text-foreground motion-reduce:transition-none";

const SECONDARY_BUTTON =
  "rounded-lg border border-border bg-card px-2 py-1 text-xs font-medium text-foreground/80 transition-colors hover:bg-muted motion-reduce:transition-none disabled:opacity-50 disabled:cursor-not-allowed";

const FOCUSABLE =
  'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

const FONT_SIZE_STORAGE_KEY = "reader-font-size";

export interface ReaderViewProps {
  readerId: string;
  onClose: () => void;
  /** Проверить, какие слова глоссария уже в словаре ученика. */
  loadSavedWords?: (words: string[]) => Promise<Set<string>>;
  /** Сохранить слово глоссария в словарь (SRS). */
  onSaveWord?: (entry: ReaderGlossaryEntry, level: ReaderLevel) => Promise<void>;
}

function readStoredFontSize(): ReaderFontSize {
  try {
    const stored = window.localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    if (stored === "sm" || stored === "md" || stored === "lg") return stored;
  } catch {
    // localStorage может быть недоступен (приватный режим/ограничения webview).
  }
  return "md";
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

function QuestionsSection({
  readerId,
  chapterNumber,
  questions,
}: {
  readerId: string;
  chapterNumber: number;
  questions: ReaderQuestion[];
}) {
  const baseId = useId();
  const hintId = `${baseId}-hint`;
  // Ответы и факт reveal переживают закрытие книги: возврат к главе не должен
  // начинать вопросы заново. Это локальный UI-прогресс, не данные БД.
  const [initialProgress] = useState(() =>
    loadReaderQuestionProgress(readerId, chapterNumber),
  );
  const [answers, setAnswers] = useState<Record<number, string>>(
    initialProgress?.answers ?? {},
  );
  const [phase, setPhase] = useState<"answering" | "checking" | "revealed">(
    initialProgress?.revealed ? "revealed" : "answering",
  );
  const [skipped, setSkipped] = useState(initialProgress?.skipped ?? false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (questions.length === 0) return;
    saveReaderQuestionProgress(readerId, chapterNumber, {
      answers,
      revealed: phase === "revealed",
      skipped,
    });
  }, [readerId, chapterNumber, answers, phase, skipped, questions.length]);

  if (questions.length === 0) {
    return <p className="mt-8 text-sm text-foreground">Вопросов к этой главе нет.</p>;
  }

  const hasAnswer = questions.some((_, index) => (answers[index] ?? "").trim().length > 0);
  const revealed = phase === "revealed";
  const liveMessage =
    phase === "checking"
      ? "Проверяем ответы…"
      : phase === "revealed"
        ? skipped
          ? "Ответы показаны."
          : "Ответы проверены, эталоны показаны."
        : "";

  const reveal = (skip: boolean) => {
    setSkipped(skip);
    setPhase("checking");
    timerRef.current = setTimeout(() => setPhase("revealed"), 200);
  };

  return (
    <section className="mt-8 border-t border-border pt-6">
      <h3 className="text-sm font-semibold text-foreground">Вопросы</h3>
      <p role="status" aria-live="polite" className="sr-only">
        {liveMessage}
      </p>
      <ol className="mt-3 flex flex-col gap-4">
        {questions.map((question, index) => {
          const questionId = `${baseId}-q-${index}`;
          const answer = answers[index] ?? "";
          const correct = matchesAnswer(answer, question);
          return (
            // Карточка вопроса: визуально отделяет задание от прозы и друг от
            // друга; номер — сквозной бейдж, чтобы ссылаться на «вопрос 2».
            <li key={questionId} className="rounded-xl border border-border bg-card p-3">
              <div className="flex gap-2.5">
                <span
                  aria-hidden="true"
                  className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-medium text-foreground/70"
                >
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p id={questionId} lang="en" className="text-sm text-foreground break-words">
                    {question.question}
                  </p>
                  <textarea
                    rows={2}
                    maxLength={400}
                    value={answer}
                    readOnly={phase !== "answering"}
                    onChange={(event) =>
                      setAnswers((previous) => ({ ...previous, [index]: event.target.value }))
                    }
                    aria-labelledby={questionId}
                    className="mt-1.5 w-full resize-none rounded-lg border border-input-border bg-background px-3 py-2 text-sm text-foreground read-only:bg-muted read-only:text-foreground/70 read-only:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none"
                  />
                  {revealed && (
                    <div className="mt-2 flex flex-col gap-1 rounded-lg bg-secondary p-3">
                      {!skipped && (
                        <p className={cn("text-sm", correct ? "text-success" : "text-danger")}>
                          {correct ? "Похоже на правильный ответ." : "Сверьтесь с эталоном."}
                        </p>
                      )}
                      <p className="text-sm text-foreground">
                        Эталон: <span lang="en">{question.answer}</span>
                      </p>
                      {question.evidence && (
                        <p className="text-sm text-foreground/70">
                          Подтверждение в тексте:{" "}
                          <span lang="en" className="italic">
                            {question.evidence}
                          </span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {phase === "answering" && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!hasAnswer}
            aria-describedby={!hasAnswer ? hintId : undefined}
            onClick={() => reveal(false)}
            className={cn(PRIMARY_BUTTON, FOCUS_RING)}
          >
            Проверить ответы
          </button>
          <button
            type="button"
            onClick={() => reveal(true)}
            className={cn(TEXT_BUTTON, FOCUS_RING)}
          >
            Пропустить
          </button>
          {!hasAnswer && (
            <span id={hintId} className="text-xs text-foreground/70">
              Напишите хотя бы один ответ.
            </span>
          )}
        </div>
      )}
      {phase === "checking" && (
        <p aria-hidden="true" className="mt-3 text-sm text-foreground/70">
          Проверяем ответы…
        </p>
      )}
    </section>
  );
}

interface ChapterFooterProps {
  reader: Reader;
  /** Открыта ли последняя (текущая) глава книги, а не перечитанная ранее. */
  viewingLatest: boolean;
  generating: boolean;
  generationError: string | null;
  onGenerate: () => void;
  onGoToLatest: () => void;
  onClose: () => void;
  afterReadingOpen: boolean;
  onStartAfterReading: () => void;
}

function ChapterFooter({
  reader,
  viewingLatest,
  generating,
  generationError,
  onGenerate,
  onGoToLatest,
  onClose,
  afterReadingOpen,
  onStartAfterReading,
}: ChapterFooterProps) {
  const atEnd = reader.currentChapter >= reader.chapterCount;

  if (!viewingLatest) {
    return (
      <section className="mt-8 border-t border-border pt-4">
        <p className="mb-2 text-xs text-foreground/70">
          Вы читаете ранее прочитанную главу. Продолжение — в последней.
        </p>
        <button type="button" onClick={onGoToLatest} className={cn(SECONDARY_BUTTON, FOCUS_RING)}>
          К текущей главе
        </button>
      </section>
    );
  }

  if (atEnd) {
    return (
      <section className="mt-8 border-t border-border pt-4">
        {reader.status === "completed" && (
          <p className="text-sm font-semibold text-success">Все главы прочитаны</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {!afterReadingOpen && (
            <button
              type="button"
              onClick={onStartAfterReading}
              className={cn(PRIMARY_BUTTON, FOCUS_RING)}
            >
              Задания по книге
            </button>
          )}
          <button type="button" onClick={onClose} className={cn(TEXT_BUTTON, FOCUS_RING)}>
            Назад в чат
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="mt-8 border-t border-border pt-4">
      <p role="status" aria-live="polite" className="mb-2 text-xs text-foreground/70">
        {generating ? `Пишем главу ${reader.currentChapter + 1}…` : ""}
      </p>
      {generationError && (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-danger/5 px-3 py-2"
        >
          <span className="text-sm text-danger">{generationError}</span>
          <button
            type="button"
            onClick={onGenerate}
            className={cn(TEXT_BUTTON, "text-danger", FOCUS_RING)}
          >
            Повторить
          </button>
        </div>
      )}
      <button
        type="button"
        disabled={generating}
        aria-busy={generating}
        onClick={onGenerate}
        className={cn(PRIMARY_BUTTON, FOCUS_RING)}
      >
        Следующая глава
      </button>
    </section>
  );
}

interface TOCEntry {
  number: number;
  title: string;
  generated: boolean;
}

function buildToc(reader: Reader | null, chapters: ReaderChapter[]): TOCEntry[] {
  if (!reader) return [];
  const byNumber = new Map<number, TOCEntry>();
  for (const planned of reader.plan.chapters ?? []) {
    if (planned.number > reader.chapterCount) continue;
    byNumber.set(planned.number, {
      number: planned.number,
      title: planned.title,
      generated: false,
    });
  }
  for (const chapter of chapters) {
    byNumber.set(chapter.number, {
      number: chapter.number,
      title: chapter.title,
      generated: true,
    });
  }
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

export function ReaderView({
  readerId,
  onClose,
  loadSavedWords,
  onSaveWord,
}: ReaderViewProps) {
  const {
    loading,
    error,
    notFound,
    reader,
    chapters,
    exercises,
    generating,
    generationError,
    afterReadingGenerating,
    afterReadingError,
    generateNextChapter,
    generateAfterReading,
    completeAfterReading,
    reload,
  } = useReaderGeneration(readerId);
  const [afterReadingOpen, setAfterReadingOpen] = useState(false);
  const [afterReadingCompleted, setAfterReadingCompleted] = useState(false);
  const [viewChapter, setViewChapter] = useState<number | null>(null);
  const [tocOpen, setTocOpen] = useState(false);
  const [fontSize, setFontSize] = useState<ReaderFontSize>(readStoredFontSize);
  const [speaking, setSpeaking] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const tocId = useId();

  const currentSaved = reader?.currentChapter ?? 0;
  const displayedNumber = viewChapter ?? currentSaved;
  const chapter = reader
    ? chapters.find((item) => item.number === displayedNumber)
    : undefined;
  const viewingLatest = displayedNumber >= currentSaved;
  const toc = useMemo(() => buildToc(reader, chapters), [reader, chapters]);

  // Новая сохранённая глава (после «Следующая глава») открывается как текущая;
  // ручной выбор старой главы не сбрасывается, пока книга не обновилась.
  // Первая загрузка книги — открыть главу, на которой ученик останавливался
  // (localStorage), иначе текущую. Продвижение прогресса (новая глава в рантайме)
  // всегда открывает текущую главу: читатель ждёт продолжение, а не старую.
  const lastCurrentRef = useRef<number | null>(null);
  useEffect(() => {
    if (!reader) return;
    const prevCurrent = lastCurrentRef.current;
    lastCurrentRef.current = reader.currentChapter;
    if (prevCurrent === null) {
      const saved = loadReaderSelectedChapter(reader.id);
      const valid =
        saved !== null &&
        (chapters.some((item) => item.number === saved) ||
          saved <= reader.currentChapter);
      setViewChapter(valid ? saved : reader.currentChapter);
      return;
    }
    setViewChapter(reader.currentChapter);
  }, [reader, chapters]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FONT_SIZE_STORAGE_KEY, fontSize);
    } catch {
      // Настройка шрифта — не критична, при недоступном storage просто теряется.
    }
  }, [fontSize]);

  // Открытие без главы — фокус на back; глава появилась/сменилась — фокус на
  // заголовок и скролл в начало (visual spec §3).
  useEffect(() => {
    if (!chapter) backRef.current?.focus();
  }, [chapter]);

  useEffect(() => {
    if (!chapter) return;
    headingRef.current?.focus();
    // Возврат к главе — с того места, где ученик её оставил. Для новой главы
    // позиции ещё нет, поэтому открывается начало.
    const savedTop = loadReaderScrollPosition(readerId, chapter.number);
    scrollRef.current?.scrollTo({ top: savedTop ?? 0 });
  }, [chapter?.number, readerId]);

  // Озвучка живёт только для показанной главы: смена главы/уход из view
  // останавливает речь, иначе TTS продолжал бы читать невидимый текст.
  useEffect(() => {
    stopSpeech();
    setSpeaking(false);
  }, [chapter?.number]);

  useEffect(() => () => stopSpeech(), []);

  // Escape и Tab-ловушка слушают документ: клик мышью по абзацу уводит фокус
  // в <body>, и обработчик на контейнере перестал бы получать keydown
  // (design-review-3, AC-F5-1). Оглавление/озвучка закрываются первыми:
  // Escape не должен выбрасывать из книги, если открыт список глав.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (tocOpen) {
          event.preventDefault();
          setTocOpen(false);
          return;
        }
        if (speaking) {
          event.preventDefault();
          stopSpeech();
          setSpeaking(false);
          return;
        }
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const root = containerRef.current;
      if (!root) return;
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => !element.closest("[hidden]"),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!active || !root.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, tocOpen, speaking]);

  const paragraphs = chapter ? splitParagraphs(chapter.text) : [];

  // Хук сам не запускает генерацию, если упражнения уже есть.
  const startAfterReading = () => {
    setAfterReadingOpen(true);
    void generateAfterReading();
  };

  const finishAfterReading = async () => {
    if (await completeAfterReading()) setAfterReadingCompleted(true);
  };

  const toggleSpeech = () => {
    if (!chapter) return;
    if (speaking) {
      stopSpeech();
      setSpeaking(false);
      return;
    }
    const lines = paragraphs.map((text) => ({ text }));
    if (lines.length === 0) return;
    setSpeaking(true);
    speakSequence(lines, { rate: 0.9, onDone: () => setSpeaking(false) });
  };

  const stepFontSize = (direction: -1 | 1) => {
    setFontSize((previous) => {
      const index = READER_FONT_SIZE_ORDER.indexOf(previous);
      const next = READER_FONT_SIZE_ORDER[index + direction];
      return next ?? previous;
    });
  };

  const fontIndex = READER_FONT_SIZE_ORDER.indexOf(fontSize);
  const readingMinutes = chapter?.wordCount
    ? Math.max(1, Math.ceil(chapter.wordCount / 180))
    : 0;
  const focusTargets = reader?.plan.learningFocus?.activeTargets ?? [];
  const speechSupported = isSpeechSupported() && paragraphs.length > 0;

  return (
    <div
      ref={containerRef}
      data-testid="reader-view"
      className="flex-1 min-h-0 flex flex-col bg-background"
    >
      <header className="min-h-[52px] shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-background px-4 py-1.5">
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
        {reader && (
          <>
            <span
              className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground"
              lang="en"
            >
              {reader.title}
            </span>
            <span className="shrink-0 rounded-lg bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              {reader.level}
            </span>
            <span className="shrink-0 text-xs text-foreground/70">
              Глава {displayedNumber} из {reader.chapterCount}
            </span>
            <button
              type="button"
              aria-expanded={tocOpen}
              aria-controls={tocOpen ? tocId : undefined}
              onClick={() => setTocOpen((open) => !open)}
              className={cn(SECONDARY_BUTTON, FOCUS_RING)}
            >
              Оглавление
            </button>
          </>
        )}
      </header>

      {reader && reader.chapterCount > 0 && (
        <div
          role="progressbar"
          aria-label="Прогресс книги"
          aria-valuemin={0}
          aria-valuemax={reader.chapterCount}
          aria-valuenow={reader.currentChapter}
          aria-valuetext={`Написано ${reader.currentChapter} из ${reader.chapterCount} глав`}
          className="h-0.5 shrink-0 overflow-hidden bg-border"
        >
          <div
            className="h-full bg-accent transition-[width] motion-reduce:transition-none"
            style={{
              width: `${Math.min(100, Math.max(0, (reader.currentChapter / reader.chapterCount) * 100))}%`,
            }}
          />
        </div>
      )}

      <div
        ref={scrollRef}
        data-testid="reader-scroll"
        onScroll={() => {
          if (!chapter) return;
          saveReaderScrollPosition(readerId, chapter.number, scrollRef.current?.scrollTop ?? 0);
        }}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
      >
        <div
          key={chapter?.number ?? "no-chapter"}
          className="mx-auto max-w-prose p-4 sm:p-5 animate-[fadeIn_160ms_ease-out] motion-reduce:animate-none"
        >
          {tocOpen && reader && (
            <nav
              id={tocId}
              aria-label="Оглавление книги"
              className="mb-4 rounded-xl border border-border bg-card p-3"
            >
              <p className="mb-1.5 px-2 text-xs font-semibold uppercase tracking-wider text-foreground/70">
                Оглавление
              </p>
              {toc.length === 0 ? (
                <p className="text-xs text-foreground/70">В книге пока нет глав.</p>
              ) : (
                <ol className="flex flex-col gap-0.5">
                  {toc.map((entry) => {
                    const active = entry.number === displayedNumber;
                    return (
                      <li key={entry.number}>
                        {entry.generated ? (
                          <button
                            type="button"
                            aria-current={active ? "true" : undefined}
                            onClick={() => {
                              setViewChapter(entry.number);
                              saveReaderSelectedChapter(reader.id, entry.number);
                              setTocOpen(false);
                            }}
                            className={cn(
                              "flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted motion-reduce:transition-none",
                              active
                                ? "bg-accent/10 font-medium text-foreground"
                                : "text-foreground/80",
                              FOCUS_RING,
                            )}
                          >
                            <span className="w-5 shrink-0 text-xs text-foreground/60">
                              {entry.number}
                            </span>
                            <span lang="en" className="min-w-0 break-words">
                              {entry.title}
                            </span>
                          </button>
                        ) : (
                          <span className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-sm text-foreground/50">
                            <span className="w-5 shrink-0 text-xs">{entry.number}</span>
                            <span lang="en" className="min-w-0 break-words">
                              {entry.title}
                            </span>
                            <span className="ml-auto shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-foreground/60">
                              скоро
                            </span>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </nav>
          )}

          {loading ? (
            <PracticeLoading label="Загружаем книгу…" />
          ) : error ? (
            <PracticeError message={error} onRetry={() => void reload()} />
          ) : notFound || !reader ? (
            <p className="py-6 text-center text-sm text-foreground">Книга не найдена.</p>
          ) : (
            <>
              {chapter ? (
                <article>
                  {/* Eyebrow главы: даёт иерархию «книжного» раздела вместо
                      одного жирного заголовка сразу под шапкой. */}
                  <p className="text-xs font-semibold uppercase tracking-wider text-foreground/70">
                    Глава {chapter.number}
                  </p>
                  <h2
                    ref={headingRef}
                    tabIndex={-1}
                    lang="en"
                    className="mt-1 text-xl font-semibold text-foreground break-words focus:outline-none"
                  >
                    {chapter.title}
                  </h2>
                  {chapter.summary && (
                    <p
                      lang="en"
                      className="mt-1.5 text-sm leading-relaxed text-foreground/70 break-words"
                    >
                      {chapter.summary}
                    </p>
                  )}
                  {/* Мета — пилюли: объём читается как статистика, фокус книги
                      выделен акцентом, чтобы ученик видел «зачем эта глава». */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs text-foreground/70">
                    {chapter.wordCount > 0 && (
                      <span className="rounded-full bg-secondary px-2 py-0.5">
                        {chapter.wordCount} слов · ≈ {readingMinutes} мин чтения
                      </span>
                    )}
                    {focusTargets.length > 0 && (
                      <span className="rounded-full bg-accent/10 px-2 py-0.5 text-foreground">
                        Фокус: <span lang="en">{focusTargets.join(", ")}</span>
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {speechSupported && (
                      <button
                        type="button"
                        onClick={toggleSpeech}
                        aria-pressed={speaking}
                        className={cn(SECONDARY_BUTTON, FOCUS_RING)}
                      >
                        {speaking ? "Остановить чтение" : "Слушать главу"}
                      </button>
                    )}
                    <span className="ml-auto inline-flex items-center gap-0.5 rounded-lg border border-border bg-card px-1 py-0.5">
                      <button
                        type="button"
                        onClick={() => stepFontSize(-1)}
                        disabled={fontIndex <= 0}
                        aria-label="Уменьшить шрифт"
                        className={cn(SECONDARY_BUTTON, "px-2.5", FOCUS_RING)}
                      >
                        A−
                      </button>
                      <span className="min-w-[4.5rem] text-center text-[11px] text-foreground/60">
                        {READER_FONT_SIZE_LABEL[fontSize]}
                      </span>
                      <button
                        type="button"
                        onClick={() => stepFontSize(1)}
                        disabled={fontIndex >= READER_FONT_SIZE_ORDER.length - 1}
                        aria-label="Увеличить шрифт"
                        className={cn(SECONDARY_BUTTON, "px-2.5", FOCUS_RING)}
                      >
                        A+
                      </button>
                    </span>
                  </div>
                  {paragraphs.length === 0 ? (
                    <p className="mt-4 text-sm text-foreground">Текст главы пуст.</p>
                  ) : (
                    <ReaderChapterText
                      paragraphs={paragraphs}
                      glossary={chapter.glossary}
                      fontSize={fontSize}
                    />
                  )}
                  <ReaderGlossary
                    key={`glossary-${chapter.number}`}
                    glossary={chapter.glossary}
                    level={reader.level}
                    loadSavedWords={loadSavedWords}
                    onSaveWord={onSaveWord}
                  />
                  <QuestionsSection
                    key={`questions-${chapter.number}`}
                    readerId={reader.id}
                    chapterNumber={chapter.number}
                    questions={chapter.questions}
                  />
                </article>
              ) : (
                <p className="py-8 text-center text-sm text-foreground">
                  Глава ещё не сгенерирована.
                </p>
              )}
              <ChapterFooter
                reader={reader}
                viewingLatest={viewingLatest}
                generating={generating}
                generationError={generationError}
                onGenerate={() => void generateNextChapter()}
                onGoToLatest={() => {
                  setViewChapter(reader.currentChapter);
                  saveReaderSelectedChapter(reader.id, reader.currentChapter);
                }}
                onClose={onClose}
                afterReadingOpen={afterReadingOpen}
                onStartAfterReading={startAfterReading}
              />
              {afterReadingOpen && (
                <AfterReadingSection
                  exercises={exercises}
                  generating={afterReadingGenerating}
                  error={afterReadingError}
                  completed={afterReadingCompleted}
                  onGenerate={() => void generateAfterReading()}
                  onComplete={() => void finishAfterReading()}
                  onClose={onClose}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
