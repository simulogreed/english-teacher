import { useEffect, useId, useRef, useState } from "react";
import { useReaderGeneration } from "@/hooks/useReaderGeneration";
import { PracticeError, PracticeLoading } from "@/components/lesson/practice/PracticeShared";
import { AfterReadingSection } from "@/components/reader/AfterReadingSection";
import { matchesAnswer } from "@/lib/reader/selfCheck";
import { cn } from "@/lib/utils";
import type { Reader, ReaderGlossary, ReaderQuestion } from "@/types/reader";

/**
 * Полноэкранное чтение книги (F5): view-swap в ChatCard, без react-router.
 * Один внутренний скролл, focus trap + Escape, восстановление фокуса на
 * триггере делает ChatCard. Данные — из БД через `useReaderGeneration`.
 */

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const PRIMARY_BUTTON =
  "rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90 motion-reduce:transition-none disabled:opacity-50 disabled:cursor-not-allowed";

const TEXT_BUTTON =
  "rounded px-2 py-1 text-sm font-medium text-foreground/70 transition-colors hover:text-foreground motion-reduce:transition-none";

const FOCUSABLE =
  'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

interface ReaderViewProps {
  readerId: string;
  onClose: () => void;
}

function GlossarySection({ glossary }: { glossary: ReaderGlossary }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (glossary.length === 0) return null;

  return (
    <section className="mt-8">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "rounded text-sm font-medium text-foreground transition-colors hover:opacity-80 motion-reduce:transition-none",
          FOCUS_RING,
        )}
      >
        Glossary ({glossary.length})
      </button>
      <div
        id={panelId}
        hidden={!open}
        className="mt-2 w-80 max-w-full rounded-lg border border-border bg-card p-3"
      >
        <dl className="flex flex-col">
          {glossary.map((entry, index) => (
            <div
              key={`${entry.word}-${index}`}
              className="border-t border-border py-2 first:border-t-0"
            >
              <dt lang="en" className="text-sm font-semibold text-foreground break-words">
                {entry.word}
              </dt>
              <dd className="text-sm text-foreground/70 break-words">{entry.translation}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function QuestionsSection({ questions }: { questions: ReaderQuestion[] }) {
  const baseId = useId();
  const hintId = `${baseId}-hint`;
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [phase, setPhase] = useState<"answering" | "checking" | "revealed">("answering");
  const [skipped, setSkipped] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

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
    <section className="mt-8">
      <h3 className="text-sm font-semibold text-foreground">Questions</h3>
      <p role="status" aria-live="polite" className="sr-only">
        {liveMessage}
      </p>
      <ol className="mt-3 flex flex-col gap-4">
        {questions.map((question, index) => {
          const questionId = `${baseId}-q-${index}`;
          const answer = answers[index] ?? "";
          const correct = matchesAnswer(answer, question);
          return (
            <li key={questionId}>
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
                className="mt-1 w-full resize-none rounded-lg border border-input-border bg-background px-3 py-2 text-sm text-foreground read-only:bg-muted read-only:text-foreground/70 read-only:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none"
              />
              {revealed && (
                <div className="mt-2 flex flex-col gap-1 rounded-lg bg-secondary p-3">
                  {!skipped && (
                    <p className={cn("text-sm", correct ? "text-success" : "text-foreground")}>
                      {correct ? "Похоже на правильный ответ." : "Сверьтесь с эталоном."}
                    </p>
                  )}
                  <p className="text-sm text-foreground">
                    Эталон: <span lang="en">{question.answer}</span>
                  </p>
                  {question.evidence && (
                    <p className="text-sm text-foreground/70">
                      Evidence: <span lang="en">{question.evidence}</span>
                    </p>
                  )}
                </div>
              )}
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
            Send answers
          </button>
          <button
            type="button"
            onClick={() => reveal(true)}
            className={cn(TEXT_BUTTON, FOCUS_RING)}
          >
            Skip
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
  generating: boolean;
  generationError: string | null;
  onGenerate: () => void;
  onClose: () => void;
  afterReadingOpen: boolean;
  onStartAfterReading: () => void;
}

function ChapterFooter({
  reader,
  generating,
  generationError,
  onGenerate,
  onClose,
  afterReadingOpen,
  onStartAfterReading,
}: ChapterFooterProps) {
  const atEnd = reader.currentChapter >= reader.chapterCount;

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
              Start after-reading
            </button>
          )}
          <button type="button" onClick={onClose} className={cn(TEXT_BUTTON, FOCUS_RING)}>
            Back to chat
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
        Next chapter
      </button>
    </section>
  );
}

export function ReaderView({ readerId, onClose }: ReaderViewProps) {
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
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const chapter = reader
    ? chapters.find((item) => item.number === reader.currentChapter)
    : undefined;

  // Открытие без главы — фокус на back; глава появилась/сменилась — фокус на
  // заголовок и скролл в начало (visual spec §3).
  useEffect(() => {
    if (!chapter) backRef.current?.focus();
  }, [chapter]);

  useEffect(() => {
    if (!chapter) return;
    headingRef.current?.focus();
    scrollRef.current?.scrollTo({ top: 0 });
  }, [chapter?.number]);

  // Escape и Tab-ловушка слушают документ: клик мышью по абзацу уводит фокус
  // в <body>, и обработчик на контейнере перестал бы получать keydown
  // (design-review-3, AC-F5-1).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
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
  }, [onClose]);

  const paragraphs = chapter
    ? chapter.text
        .split(/\n+/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean)
    : [];

  // Хук сам не запускает генерацию, если упражнения уже есть.
  const startAfterReading = () => {
    setAfterReadingOpen(true);
    void generateAfterReading();
  };

  const finishAfterReading = async () => {
    if (await completeAfterReading()) setAfterReadingCompleted(true);
  };

  return (
    <div
      ref={containerRef}
      data-testid="reader-view"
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
              Глава {reader.currentChapter} из {reader.chapterCount}
            </span>
          </>
        )}
      </header>

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <div
          key={chapter?.number ?? "no-chapter"}
          className="mx-auto max-w-prose p-4 sm:p-5 animate-[fadeIn_160ms_ease-out] motion-reduce:animate-none"
        >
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
                  <h2
                    ref={headingRef}
                    tabIndex={-1}
                    lang="en"
                    className="text-lg font-semibold text-foreground break-words focus:outline-none"
                  >
                    {chapter.title}
                  </h2>
                  {paragraphs.length === 0 ? (
                    <p className="mt-4 text-sm text-foreground">Текст главы пуст.</p>
                  ) : (
                    <div lang="en" className="mt-4">
                      {paragraphs.map((paragraph, index) => (
                        <p
                          key={index}
                          className="mb-4 text-base leading-relaxed text-foreground break-words"
                        >
                          {paragraph}
                        </p>
                      ))}
                    </div>
                  )}
                  <GlossarySection glossary={chapter.glossary} />
                  <QuestionsSection key={chapter.number} questions={chapter.questions} />
                </article>
              ) : (
                <p className="py-8 text-center text-sm text-foreground">
                  Глава ещё не сгенерирована.
                </p>
              )}
              <ChapterFooter
                reader={reader}
                generating={generating}
                generationError={generationError}
                onGenerate={() => void generateNextChapter()}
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
