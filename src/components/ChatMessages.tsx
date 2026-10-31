import { useRef, useEffect, useState } from "react";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import type { ActiveQuiz } from "@/types/quiz";
import type { CompletedQuizState } from "@/types/chat";
import { MessageBubble } from "./MessageBubble";
import { TypingIndicator } from "./TypingIndicator";

interface ChatMessagesProps {
  messages: ChoreographerMessage[];
  activeQuiz: ActiveQuiz | null;
  completedQuizStates: CompletedQuizState[];
  isLoading: boolean;
  onQuizAnswer: (index: number) => void;
  onQuizAdvance: () => void;
  onQuizRetry: () => void;
  onQuizComplete: () => void;
  /** CTA карточки книги; навигацию подключает F5. */
  onOpenReader?: (readerId: string) => void;
  /** Повтор упавшей генерации книги (resend последнего сообщения). */
  onRetryReader?: () => void;
}

export function ChatMessages({
  messages,
  activeQuiz,
  completedQuizStates,
  isLoading,
  onQuizAnswer,
  onQuizAdvance,
  onQuizRetry,
  onQuizComplete,
  onOpenReader,
  onRetryReader,
}: ChatMessagesProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [previousMessagesLength, setPreviousMessagesLength] = useState(0);

  // Scroll to bottom immediately (no animation) on mount
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, []);

  // Smooth scroll only when new messages are added
  useEffect(() => {
    if (messages.length > previousMessagesLength && containerRef.current) {
      containerRef.current.scrollTo({
        top: containerRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
    setPreviousMessagesLength(messages.length);
  }, [messages.length, previousMessagesLength]);

  // min-h-0 — иначе flex-элемент растёт по контенту и выталкивает composer;
  // overflow-x-hidden — длинная строка не расширяет ленту горизонтально.
  return (
    <div
      ref={containerRef}
      className="py-5 flex flex-col gap-4 flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden break-words"
    >
      <div className="flex items-center gap-[10px] my-[2px] px-4 max-w-3xl mx-auto w-full">
        <div className="flex-1 h-px bg-[#ebebeb]" />
        <span className="text-[10px] text-[#c0c0c0] tracking-[0.1em] font-medium whitespace-nowrap">
          TODAY
        </span>
        <div className="flex-1 h-px bg-[#ebebeb]" />
      </div>
      {messages.map((message, index) => (
        <MessageBubble
          key={message.id}
          message={message}
          activeQuiz={activeQuiz}
          completedQuizStates={completedQuizStates}
          onQuizAnswer={onQuizAnswer}
          onQuizAdvance={onQuizAdvance}
          onQuizRetry={onQuizRetry}
          onQuizComplete={onQuizComplete}
          onOpenReader={onOpenReader}
          onRetryReader={onRetryReader}
          // Стримится только последнее сообщение; для него fallback не рисуем.
          isStreaming={isLoading && index === messages.length - 1}
        />
      ))}
      {isLoading && messages.length > 0 && <TypingIndicator />}
    </div>
  );
}
