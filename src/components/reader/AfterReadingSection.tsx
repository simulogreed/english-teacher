import { useEffect, useId, useRef, useState } from "react";
import { PracticeError, PracticeLoading } from "@/components/lesson/practice/PracticeShared";
import { matchesAnswer } from "@/lib/reader/selfCheck";
import { cn } from "@/lib/utils";
import type {
  ReaderDiscussionAnswerKey,
  ReaderDiscussionPayload,
  ReaderExercise,
  ReaderGapFillAnswerKey,
  ReaderGapFillPayload,
  ReaderMatchingAnswerKey,
  ReaderMatchingPayload,
} from "@/types/reader";

/**
 * After-reading внутри ReaderView (F6): три группы упражнений по книге,
 * ответы скрыты до явного reveal, завершение помечает книгу completed.
 * Данные приходят из `reader_exercises` (payload без ответов, answerKey с ними).
 */

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const PRIMARY_BUTTON =
  "rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90 motion-reduce:transition-none disabled:opacity-50 disabled:cursor-not-allowed";

const TEXT_BUTTON =
  "rounded px-2 py-1 text-sm font-medium text-foreground/70 transition-colors hover:text-foreground motion-reduce:transition-none";

const INPUT =
  "mt-1 w-full rounded-lg border border-input-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

const GROUP_TITLE = "text-sm font-semibold text-foreground";

interface AfterReadingSectionProps {
  exercises: ReaderExercise[];
  generating: boolean;
  error: string | null;
  completed: boolean;
  onGenerate: () => void;
  onComplete: () => void;
  onClose: () => void;
}

function gapFillOf(exercise: ReaderExercise | undefined) {
  if (!exercise) return null;
  const payload = exercise.payload as Partial<ReaderGapFillPayload> | null;
  const answerKey = exercise.answerKey as Partial<ReaderGapFillAnswerKey> | null;
  if (!Array.isArray(payload?.items) || !Array.isArray(answerKey?.items)) return null;
  return {
    payload: payload as ReaderGapFillPayload,
    answerKey: answerKey as ReaderGapFillAnswerKey,
  };
}

function matchingOf(exercise: ReaderExercise | undefined) {
  if (!exercise) return null;
  const payload = exercise.payload as Partial<ReaderMatchingPayload> | null;
  const answerKey = exercise.answerKey as Partial<ReaderMatchingAnswerKey> | null;
  if (
    !Array.isArray(payload?.left) ||
    !Array.isArray(payload?.right) ||
    !Array.isArray(answerKey?.pairs)
  ) {
    return null;
  }
  return {
    payload: payload as ReaderMatchingPayload,
    answerKey: answerKey as ReaderMatchingAnswerKey,
  };
}

function discussionOf(exercise: ReaderExercise | undefined) {
  if (!exercise) return null;
  const payload = exercise.payload as Partial<ReaderDiscussionPayload> | null;
  const answerKey = exercise.answerKey as Partial<ReaderDiscussionAnswerKey> | null;
  if (!Array.isArray(payload?.prompts) || !Array.isArray(answerKey?.samples)) return null;
  return {
    payload: payload as ReaderDiscussionPayload,
    answerKey: answerKey as ReaderDiscussionAnswerKey,
  };
}

function RevealButton({
  open,
  controls,
  title,
  onClick,
}: {
  open: boolean;
  controls: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      aria-label={`${open ? "Скрыть" : "Показать"} ответы: ${title}`}
      onClick={onClick}
      className={cn(TEXT_BUTTON, FOCUS_RING)}
    >
      {open ? "Скрыть ответы" : "Показать ответы"}
    </button>
  );
}

export function AfterReadingSection({
  exercises,
  generating,
  error,
  completed,
  onGenerate,
  onComplete,
  onClose,
}: AfterReadingSectionProps) {
  const baseId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const completedRef = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState({
    gapFill: false,
    matching: false,
    discussion: false,
  });
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [choices, setChoices] = useState<Record<number, string>>({});
  const [discussionAnswers, setDiscussionAnswers] = useState<Record<number, string>>({});

  const gapFill = gapFillOf(exercises.find((exercise) => exercise.type === "gap-fill"));
  const matching = matchingOf(exercises.find((exercise) => exercise.type === "matching"));
  const discussion = discussionOf(exercises.find((exercise) => exercise.type === "discussion"));
  const hasExercises = Boolean(gapFill || matching || discussion);
  const hasExerciseRows = exercises.length > 0;
  const broken = hasExerciseRows && !hasExercises;
  const hasAllGroups = Boolean(gapFill && matching && discussion);

  // Секция открывается по CTA: фокус на заголовок и скролл к началу секции.
  useEffect(() => {
    headingRef.current?.focus();
    sectionRef.current?.scrollIntoView?.({ block: "start" });
  }, []);

  // Кнопка завершения размонтируется — фокус переносим на success-блок.
  useEffect(() => {
    if (completed) completedRef.current?.focus();
  }, [completed]);

  const toggle = (group: keyof typeof revealed) =>
    setRevealed((previous) => ({ ...previous, [group]: !previous[group] }));

  const allRevealed =
    (!gapFill || revealed.gapFill) &&
    (!matching || revealed.matching) &&
    (!discussion || revealed.discussion) &&
    hasExercises;

  const hintId = `${baseId}-hint`;
  const gapFillPanelId = `${baseId}-gap-fill`;
  const matchingPanelId = `${baseId}-matching`;
  const discussionPanelId = `${baseId}-discussion`;

  return (
    <section
      ref={sectionRef}
      aria-labelledby={`${baseId}-title`}
      className="mt-8 border-t border-border pt-4 animate-[fadeIn_160ms_ease-out] motion-reduce:animate-none"
    >
      <h3
        id={`${baseId}-title`}
        ref={headingRef}
        tabIndex={-1}
        className="text-lg font-semibold text-foreground focus:outline-none"
      >
        Задания по книге
      </h3>
      <p className="mt-1 text-sm text-foreground/70">
        Упражнения по всей книге: пропуски, соответствия и обсуждение.
      </p>

      {completed ? (
        <div
          ref={completedRef}
          tabIndex={-1}
          className="mt-4 rounded-xl border border-success bg-success/5 p-4 focus:outline-none"
          role="status"
        >
          <p className="text-sm font-semibold text-success" lang="en">
            Книга прочитана
          </p>
          <p className="mt-1 text-sm text-foreground">
            Книга и упражнения пройдены. Возвращайтесь в чат за новой историей.
          </p>
          <button
            type="button"
            onClick={onClose}
            className={cn(PRIMARY_BUTTON, "mt-3", FOCUS_RING)}
          >
            Назад в чат
          </button>
        </div>
      ) : generating ? (
        <div className="mt-4">
          <PracticeLoading label="Готовим упражнения…" />
        </div>
      ) : broken ? (
        <div className="mt-4">
          <p role="alert" className="rounded-lg bg-danger/5 px-3 py-2 text-sm text-danger">
            {error ?? "Не удалось прочитать упражнения. Вернитесь в чат и откройте книгу заново."}
          </p>
          <button
            type="button"
            onClick={onClose}
            className={cn(PRIMARY_BUTTON, "mt-3", FOCUS_RING)}
          >
            Назад в чат
          </button>
        </div>
      ) : !hasExercises ? (
        error ? (
          <div className="mt-4">
            <PracticeError message={error} onRetry={onGenerate} />
          </div>
        ) : (
          <div className="mt-4">
            <p className="text-sm text-foreground">
              Проверьте, как вы поняли книгу: пропуски, соответствия и вопросы на обсуждение.
            </p>
            <button
              type="button"
              onClick={onGenerate}
              className={cn(PRIMARY_BUTTON, "mt-3", FOCUS_RING)}
            >
              Сгенерировать упражнения
            </button>
          </div>
        )
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          {error && (
            <p role="alert" className="rounded-lg bg-danger/5 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          {gapFill && (
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className={GROUP_TITLE}>Заполните пропуски</h4>
                <RevealButton
                  open={revealed.gapFill}
                  controls={gapFillPanelId}
                  title="заполните пропуски"
                  onClick={() => toggle("gapFill")}
                />
              </div>
              <ol className="mt-3 flex flex-col gap-3">
                {gapFill.payload.items.map((item, index) => {
                  const inputId = `${baseId}-gap-${index}`;
                  const sentenceId = `${inputId}-sentence`;
                  return (
                    <li key={inputId}>
                      <label htmlFor={inputId} className="sr-only">
                        Пропуск {index + 1}
                      </label>
                      <p id={sentenceId} lang="en" className="text-sm text-foreground break-words">
                        {item.sentence}
                      </p>
                      <input
                        id={inputId}
                        type="text"
                        aria-describedby={sentenceId}
                        value={answers[index] ?? ""}
                        onChange={(event) =>
                          setAnswers((previous) => ({
                            ...previous,
                            [index]: event.target.value,
                          }))
                        }
                        className={INPUT}
                      />
                    </li>
                  );
                })}
              </ol>
              <div className="mt-3">
                <div
                  id={gapFillPanelId}
                  hidden={!revealed.gapFill}
                  className="flex flex-col gap-3 rounded-lg bg-secondary p-3"
                >
                  {gapFill.answerKey.items.map((key, index) => {
                    const correct = matchesAnswer(answers[index] ?? "", key);
                    return (
                      <div key={index}>
                        <p className="text-sm font-medium text-foreground">Пропуск {index + 1}</p>
                        <p className={cn("text-sm", correct ? "text-success" : "text-danger")}>
                          {correct ? "Верно." : "Сверьтесь с ответом."}
                        </p>
                        <p className="text-sm text-foreground">
                          Ответ: <span lang="en">{key.answer}</span>
                        </p>
                        {key.acceptIf && key.acceptIf.length > 0 && (
                          <p className="text-sm text-foreground/70">
                            Также верно: <span lang="en">{key.acceptIf.join(", ")}</span>
                          </p>
                        )}
                        <p className="text-sm text-foreground/70">
                          Подтверждение в тексте: <span lang="en">{key.evidence}</span>
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {matching && (
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className={GROUP_TITLE}>Соответствия</h4>
                <RevealButton
                  open={revealed.matching}
                  controls={matchingPanelId}
                  title="соответствия"
                  onClick={() => toggle("matching")}
                />
              </div>
              <ul className="mt-3 flex flex-col gap-3">
                {matching.payload.left.map((left, index) => {
                  const selectId = `${baseId}-match-${index}`;
                  return (
                    <li key={selectId}>
                      <label htmlFor={selectId} lang="en" className="text-sm text-foreground">
                        {left}
                      </label>
                      <select
                        id={selectId}
                        value={choices[index] ?? ""}
                        onChange={(event) =>
                          setChoices((previous) => ({
                            ...previous,
                            [index]: event.target.value,
                          }))
                        }
                        className={INPUT}
                      >
                        <option value="">—</option>
                        {matching.payload.right.map((right) => (
                          <option key={right} value={right} lang="en">
                            {right}
                          </option>
                        ))}
                      </select>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-3">
                <div
                  id={matchingPanelId}
                  hidden={!revealed.matching}
                  className="flex flex-col gap-3 rounded-lg bg-secondary p-3"
                >
                  {matching.answerKey.pairs.map((pair, index) => {
                    const selected = choices[index] ?? "";
                    const correct = selected === pair.right;
                    return (
                      <div key={`${pair.left}-${index}`}>
                        <p className={cn("text-sm", correct ? "text-success" : "text-danger")}>
                          {correct ? "Верно." : "Сверьтесь с ответом."}
                        </p>
                        <p className="text-sm text-foreground">
                          <span lang="en">{pair.left}</span> → <span lang="en">{pair.right}</span>
                        </p>
                        <p className="text-sm text-foreground/70">
                          Подтверждение в тексте: <span lang="en">{pair.evidence}</span>
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {discussion && (
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className={GROUP_TITLE}>Обсуждение</h4>
                <RevealButton
                  open={revealed.discussion}
                  controls={discussionPanelId}
                  title="обсуждение"
                  onClick={() => toggle("discussion")}
                />
              </div>
              <div className="mt-3 flex flex-col gap-3">
                {discussion.payload.prompts.map((prompt, index) => {
                  const textareaId = `${baseId}-discussion-${index}`;
                  return (
                    <div key={textareaId}>
                      <label
                        htmlFor={textareaId}
                        lang="en"
                        className="text-sm text-foreground break-words"
                      >
                        {prompt.question}
                      </label>
                      <textarea
                        id={textareaId}
                        rows={3}
                        maxLength={600}
                        value={discussionAnswers[index] ?? ""}
                        onChange={(event) =>
                          setDiscussionAnswers((previous) => ({
                            ...previous,
                            [index]: event.target.value,
                          }))
                        }
                        className={cn(INPUT, "resize-none")}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="mt-3">
                <div
                  id={discussionPanelId}
                  hidden={!revealed.discussion}
                  className="flex flex-col gap-3 rounded-lg bg-secondary p-3"
                >
                  {discussion.answerKey.samples.map((sample, index) => (
                    <div key={index}>
                      <p className="text-sm text-foreground">
                        Пример ответа: <span lang="en">{sample.answer}</span>
                      </p>
                      <p className="text-sm text-foreground/70">
                        Подтверждение в тексте: <span lang="en">{sample.evidence}</span>
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div>
            <button
              type="button"
              disabled={!allRevealed}
              aria-describedby={!allRevealed ? hintId : undefined}
              onClick={onComplete}
              className={cn(PRIMARY_BUTTON, FOCUS_RING)}
            >
              Завершить книгу
            </button>
            {!allRevealed && (
              <p id={hintId} className="mt-2 text-xs text-foreground/70">
                {hasAllGroups
                  ? "Откройте ответы всех трёх групп, чтобы завершить книгу."
                  : "Откройте ответы всех групп, чтобы завершить книгу."}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
