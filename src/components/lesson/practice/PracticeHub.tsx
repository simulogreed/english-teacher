import { useEffect, useRef, useState } from "react";
import { useContext } from "react";
import { ModelContext } from "@/contexts/ModelContext";
import { DEFAULT_MODEL_ID } from "@/lib/llmRuntime";
import type { LessonPracticeContext } from "@/lib/decomposeMessage";
import type { ActiveQuiz, QuizQuestion } from "@/types/quiz";
import type { CompletedQuizState } from "@/types/chat";
import { cn } from "@/lib/utils";
import { LessonLabel } from "../LessonLabel";
import { QuizCard } from "../QuizCard";
import { ReadingPanel } from "./ReadingPanel";
import { WritingPanel } from "./WritingPanel";
import { TranslationPanel } from "./TranslationPanel";
import { DialoguePanel } from "./DialoguePanel";
import { FlashcardsPanel } from "./FlashcardsPanel";

type ActivityKey = "reading" | "quiz" | "writing" | "translation" | "dialogue" | "flashcards";

interface ActivityDef {
  key: ActivityKey;
  title: string;
  subtitle: string;
  /** Классы иконки/акцента задаются явно: Tailwind 4 не собирает динамические классы. */
  chip: string;
  border: string;
  active: string;
  icon: React.ReactNode;
  /** Карточка показывается только при наличии данных урока. */
  requiresWords?: boolean;
}

function IconBook() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="w-4 h-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M2 3.5A1.5 1.5 0 0 1 3.5 2H7v12H3.5A1.5 1.5 0 0 1 2 12.5v-9z" />
      <path d="M14 3.5A1.5 1.5 0 0 0 12.5 2H9v12h3.5a1.5 1.5 0 0 0 1.5-1.5v-9z" />
    </svg>
  );
}
function IconQuiz() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="w-4 h-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.2" />
      <path d="M6.2 6.2a1.8 1.8 0 1 1 2.6 1.6c-.5.3-.8.7-.8 1.2" strokeLinecap="round" />
      <circle cx="8" cy="11.4" r="0.7" fill="currentColor" stroke="none" />
    </svg>
  );
}
function IconPen() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="w-4 h-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M11.5 2.5l2 2L5.5 12.5l-2.7.7.7-2.7 8-8z" strokeLinejoin="round" />
      <path d="M10 4l2 2" />
    </svg>
  );
}
function IconTranslate() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="w-4 h-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M2 4h6M5 4v1.5c0 2.5-1.2 4.5-3 5.5" strokeLinecap="round" />
      <path d="M3 8c1.2 1.8 2.8 2.8 4 3" strokeLinecap="round" />
      <path d="M8.5 13.5L11 7l2.5 6.5M9.6 11.5h2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconChat() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="w-4 h-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path
        d="M2.5 5A2.5 2.5 0 0 1 5 2.5h6A2.5 2.5 0 0 1 13.5 5v3.5A2.5 2.5 0 0 1 11 11H6l-3.5 2.5V5z"
        strokeLinejoin="round"
      />
    </svg>
  );
}
function IconCards() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="w-4 h-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <rect x="1.5" y="4" width="8" height="10" rx="1.5" />
      <path d="M5.5 1.8h6A2.7 2.7 0 0 1 14.2 4.5v7" strokeLinecap="round" />
    </svg>
  );
}

const ACTIVITIES: ActivityDef[] = [
  {
    key: "reading",
    title: "Чтение",
    subtitle: "Текст со словами урока",
    chip: "bg-practice-blue/10 text-practice-blue",
    border: "hover:border-practice-blue/40",
    active: "border-practice-blue bg-practice-blue/5",
    icon: <IconBook />,
  },
  {
    key: "quiz",
    title: "Квиз",
    subtitle: "10 вопросов по теме",
    chip: "bg-practice-purple/10 text-practice-purple",
    border: "hover:border-practice-purple/40",
    active: "border-practice-purple bg-practice-purple/5",
    icon: <IconQuiz />,
  },
  {
    key: "writing",
    title: "Письмо",
    subtitle: "Связный текст по теме",
    chip: "bg-practice-orange/10 text-practice-orange",
    border: "hover:border-practice-orange/40",
    active: "border-practice-orange bg-practice-orange/5",
    icon: <IconPen />,
  },
  {
    key: "translation",
    title: "Перевод",
    subtitle: "RU → EN по правилу",
    chip: "bg-practice-teal/10 text-practice-teal",
    border: "hover:border-practice-teal/40",
    active: "border-practice-teal bg-practice-teal/5",
    icon: <IconTranslate />,
  },
  {
    key: "dialogue",
    title: "Диалог",
    subtitle: "Мини-разговор с Эммой",
    chip: "bg-practice-pink/10 text-practice-pink",
    border: "hover:border-practice-pink/40",
    active: "border-practice-pink bg-practice-pink/5",
    icon: <IconChat />,
  },
  {
    key: "flashcards",
    title: "Флеш-карты",
    subtitle: "Повторить слова",
    chip: "bg-practice-green/10 text-practice-green",
    border: "hover:border-practice-green/40",
    active: "border-practice-green bg-practice-green/5",
    icon: <IconCards />,
    requiresWords: true,
  },
];

interface PracticeHubProps {
  messageId: string;
  quiz: { questions: QuizQuestion[] };
  /** Тема/уровень/правило/слова урока для генерации практик. */
  context?: LessonPracticeContext;
  activeQuiz: ActiveQuiz | null;
  completedQuizStates: CompletedQuizState[];
  onQuizAnswer: (index: number) => void;
  onQuizAdvance: () => void;
  onQuizRetry: () => void;
  onQuizComplete: () => void;
  /** «Продолжить →» активного квиза: следующий юнит roadmap. */
  onContinueLesson?: () => void;
  /** Переопределение модели (тесты); по умолчанию — выбранная в Settings. */
  modelId?: string;
}

/**
 * «Практика» — редизайн раздела квиза: сетка разноцветных кликабельных
 * карточек-активностей вместо сразу раскрытого квиза. Открытые панели
 * остаются смонтированными (hidden), чтобы переключение не перегенерировало
 * уже созданные задания.
 */
export function PracticeHub({
  messageId,
  quiz,
  context,
  activeQuiz,
  completedQuizStates,
  onQuizAnswer,
  onQuizAdvance,
  onQuizRetry,
  onQuizComplete,
  onContinueLesson,
  modelId,
}: PracticeHubProps) {
  const model = useContext(ModelContext);
  const resolvedModelId = modelId ?? model?.selectedModelId ?? DEFAULT_MODEL_ID;

  const hasWords = !!context?.words && context.words.length > 0;
  const activities = ACTIVITIES.filter((a) => !a.requiresWords || hasWords);

  const [openActivity, setOpenActivity] = useState<ActivityKey | null>(null);
  /** Открытые хотя бы раз активности: панели не размонтируются при переключении. */
  const [opened, setOpened] = useState<Set<ActivityKey>>(new Set());
  /** Ученик сам свернул квиз — авто-раскрытие больше не подменяет его выбор. */
  const userClosedQuizRef = useRef(false);

  const quizIsActiveHere = activeQuiz?.messageId === messageId;

  useEffect(() => {
    // Новый урок — авто-раскрытие снова разрешено.
    userClosedQuizRef.current = false;
  }, [messageId]);

  // Квиз стал активным (урок сгенерирован) — раскрываем его один раз,
  // если ученик ещё не выбрал другую активность и не свернул квиз сам.
  useEffect(() => {
    if (
      quizIsActiveHere &&
      activeQuiz &&
      !activeQuiz.isCompleted &&
      openActivity === null &&
      !userClosedQuizRef.current
    ) {
      setOpenActivity("quiz");
      setOpened((prev) => new Set(prev).add("quiz"));
    }
  }, [quizIsActiveHere, activeQuiz, openActivity]);

  const activate = (key: ActivityKey) => {
    if (key === "quiz" && openActivity === "quiz") {
      userClosedQuizRef.current = true;
    }
    setOpenActivity((current) => (current === key ? null : key));
    setOpened((prev) => new Set(prev).add(key));
  };

  const practiceVars = {
    topic: context?.topic ?? context?.grammarTitle ?? "",
    level: context?.level ?? "beginner",
    ruleSummary: context?.ruleSummary,
    words: context?.words,
  };

  const closeActivity = () => setOpenActivity(null);

  const renderPanel = (key: ActivityKey) => {
    switch (key) {
      case "reading":
        return <ReadingPanel {...practiceVars} modelId={resolvedModelId} onClose={closeActivity} />;
      case "writing":
        return <WritingPanel {...practiceVars} modelId={resolvedModelId} onClose={closeActivity} />;
      case "translation":
        return (
          <TranslationPanel {...practiceVars} modelId={resolvedModelId} onClose={closeActivity} />
        );
      case "dialogue":
        return (
          <DialoguePanel {...practiceVars} modelId={resolvedModelId} onClose={closeActivity} />
        );
      case "flashcards":
        return (
          <FlashcardsPanel
            words={(context?.words ?? []).map((w) => ({ ...w }))}
            onClose={closeActivity}
          />
        );
      case "quiz":
        return (
          <QuizCard
            messageId={messageId}
            quiz={quiz}
            activeQuiz={activeQuiz}
            completedQuizStates={completedQuizStates}
            onAnswer={onQuizAnswer}
            onAdvance={onQuizAdvance}
            onRetry={onQuizRetry}
            onComplete={onQuizComplete}
            onContinueLesson={onContinueLesson}
            embedded
          />
        );
    }
  };

  return (
    <div
      className="bg-[#fafafa] border border-[#f0f0f0] rounded-[4px_14px_14px_14px] p-3.5 w-full"
      data-testid="practice-hub"
    >
      <LessonLabel color="purple" text="Практика" />
      <div className="grid grid-cols-3 gap-2">
        {activities.map((a) => {
          const isOpen = openActivity === a.key;
          return (
            <button
              key={a.key}
              type="button"
              onClick={() => activate(a.key)}
              aria-pressed={isOpen}
              aria-controls={opened.has(a.key) ? `practice-panel-${a.key}` : undefined}
              data-testid={`practice-card-${a.key}`}
              className={cn(
                "flex flex-col items-start gap-2 rounded-xl border p-2.5 text-left cursor-pointer font-[inherit]",
                "transition-all duration-150 ease-out hover:-translate-y-0.5 hover:shadow-md",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                a.border,
                isOpen ? a.active : "border-border bg-white",
              )}
            >
              <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg", a.chip)}>
                {a.icon}
              </span>
              <span className="text-[12.5px] font-semibold text-[#1a1a1a] leading-tight">
                {a.title}
              </span>
              <span className="text-[10.5px] leading-snug text-[#888]">{a.subtitle}</span>
            </button>
          );
        })}
      </div>

      {[...opened].map((key) => (
        // Панель остаётся смонтированной (hidden-атрибут), чтобы переключение
        // не перегенерировало задание; jest-dom читает атрибут как невидимость.
        <div key={key} id={`practice-panel-${key}`} className="mt-3" hidden={openActivity !== key}>
          {renderPanel(key)}
        </div>
      ))}
    </div>
  );
}
