import { useCallback, useEffect, useMemo } from "react";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import type { ActiveQuiz } from "@/types/quiz";
import type { CompletedQuizState } from "@/types/chat";
import { decomposeMessage } from "@/lib/decomposeMessage";
import { logger } from "@/lib/logger";
import { AttachmentStack } from "./AttachmentStack";
import { getAttachmentData, type AttachmentData } from "@/lib/attachments/types";
import { LessonResultRenderer } from "./lesson/LessonResultRenderer";
import { RoleplaySceneCard } from "./roleplay/RoleplaySceneCard";
import { CorrectionCard } from "./lesson/CorrectionCard";
import { MarkdownText } from "./MarkdownText";
import { ReaderCard } from "./reader/ReaderCard";

interface MessageBubbleProps {
  message: ChoreographerMessage;
  activeQuiz: ActiveQuiz | null;
  completedQuizStates: CompletedQuizState[];
  onQuizAnswer: (index: number) => void;
  onQuizAdvance: () => void;
  onQuizRetry: () => void;
  onQuizComplete: () => void;
  /** «Продолжить →» активного квиза: перейти к следующему юниту плана. */
  onContinueLesson?: () => void;
  /** CTA карточки книги; навигацию подключает F5. */
  onOpenReader?: (readerId: string) => void;
  /** Повтор упавшей генерации книги (resend последнего сообщения). */
  onRetryReader?: () => void;
  /** Этотメッセージ ещё стримится — fallback-пузырь не показываем. */
  isStreaming?: boolean;
}

const NO_RENDERABLE_REPLY_TEXT =
  "Модель не смогла подготовить ответ. Попробуйте отправить сообщение ещё раз.";

export function MessageBubble({
  message,
  activeQuiz,
  completedQuizStates,
  onQuizAnswer,
  onQuizAdvance,
  onQuizRetry,
  onQuizComplete,
  onContinueLesson,
  onOpenReader,
  onRetryReader,
  isStreaming = false,
}: MessageBubbleProps) {
  const isUser = message.role === "user";
  const label = isUser ? "Me" : "English Teacher";

  // Хуки — до любого раннего return: сообщение не может сменить роль,
  // но порядок вызовов должен быть стабильным при любом типе сообщения.
  const bubbles = useMemo(() => decomposeMessage(message), [message.id, message.parts]);
  const showFallback = !isUser && bubbles.length === 0 && !isStreaming;

  // Ответ, из которого нечего отрендерить (пустой tool-результат, ошибка
  // валидации аргументов, нераспознанные parts) — не молчим: фиксируем в лог.
  useEffect(() => {
    if (showFallback) {
      logger.error("[MessageBubble]", "assistant message has no renderable content", {
        messageId: message.id,
        partTypes: message.parts.map((p) => p.type),
      });
    }
  }, [showFallback, message.id, message.parts]);

  // Копирование текстового пузыря в буфер обмена; отказ штатно логируется.
  const handleCopy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      logger.error("[MessageBubble]", "failed to copy message text to clipboard", err);
    }
  }, []);

  if (isUser) {
    // Служебная команда приложения (metadata.source === "app", см.
    // sendDirectMessage): в истории она нужна модели-маршрутизатору, но
    // пользователь её видеть не должен — пузырь не рендерим.
    const meta = message.metadata as { source?: string } | undefined;
    if (meta?.source === "app") return null;

    const textContent = message.parts
      .filter((p) => p.type === "text")
      .map((p) => (p as { type: "text"; text: string }).text)
      .join("");

    const attachments = message.parts
      .map(getAttachmentData)
      .filter((a): a is AttachmentData => a !== null);

    if (!textContent && attachments.length === 0) return null;

    return (
      <div className="flex flex-col items-end max-w-3xl mx-auto w-full px-4">
        <div className="text-[11px] text-[#c0c0c0] mb-[5px]">{label} &nbsp;•&nbsp; now</div>
        <div className="bg-[#f2f2f2] rounded-[14px_14px_3px_14px] py-[10px] px-[14px] text-[13.5px] text-[#1a1a1a] leading-[1.55] max-w-full">
          {attachments.length > 0 && (
            <div className={textContent ? "mb-[8px]" : ""}>
              <AttachmentStack attachments={attachments} size="sm" />
            </div>
          )}
          {textContent}
        </div>
      </div>
    );
  }

  if (showFallback) {
    return (
      <div className="flex flex-col items-start max-w-3xl mx-auto w-full px-4">
        <div className="text-[11px] text-[#c0c0c0] mb-[5px]">{label} &nbsp;•&nbsp; now</div>
        <div
          role="alert"
          data-testid="unrenderable-reply-fallback"
          className="max-w-full rounded-[14px] border border-[#f0d9d9] bg-[#fdf6f6] py-[10px] px-[14px] text-[13.5px] text-[#b03030] leading-[1.55]"
        >
          {NO_RENDERABLE_REPLY_TEXT}
        </div>
      </div>
    );
  }

  return (
    <>
      {bubbles.map((bubble, i) => (
        <div
          key={`${message.id}-${i}`}
          className="flex flex-col items-start max-w-3xl mx-auto w-full px-4"
        >
          <div className="text-[11px] text-[#c0c0c0] mb-[5px]">{label} &nbsp;•&nbsp; now</div>
          {bubble.type === "text" && (
            <div className="max-w-full">
              <MarkdownText content={bubble.text} />
            </div>
          )}
          {bubble.type === "lesson-card" && (
            <LessonResultRenderer
              messageId={message.id}
              parts={[
                { toolName: bubble.toolName, result: bubble.result, context: bubble.context },
              ]}
              activeQuiz={activeQuiz}
              completedQuizStates={completedQuizStates}
              onQuizAnswer={onQuizAnswer}
              onQuizAdvance={onQuizAdvance}
              onQuizRetry={onQuizRetry}
              onQuizComplete={onQuizComplete}
              onContinueLesson={onContinueLesson}
            />
          )}
          {bubble.type === "roleplay-scene" && <RoleplaySceneCard scene={bubble.result} />}
          {bubble.type === "correction-card" && <CorrectionCard {...bubble.result} />}
          {bubble.type === "reader-card" && (
            <ReaderCard result={bubble.result} onOpen={onOpenReader} onRetry={onRetryReader} />
          )}
          {bubble.type === "text" && (
            <div className="flex gap-[2px] mt-[5px]">
              <button
                type="button"
                onClick={() => void handleCopy(bubble.text)}
                aria-label="Скопировать"
                title="Скопировать сообщение"
                className="w-[27px] h-[27px] border-none bg-transparent cursor-pointer flex items-center justify-center rounded-md text-[#d0d0d0] hover:bg-[#f5f5f5] hover:text-[#888] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                  <rect
                    x="5"
                    y="5"
                    width="9"
                    height="9"
                    rx="1.5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                  <path
                    d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                </svg>
              </button>
            </div>
          )}
        </div>
      ))}
    </>
  );
}
