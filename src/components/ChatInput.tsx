import { useCallback, useEffect, useRef } from "react";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { cn } from "@/lib/utils";
import { AttachmentStack } from "./AttachmentStack";
import { ATTACH_ACCEPT, type AttachmentData } from "@/lib/attachments/types";
import type { ProactiveInitiation } from "@/hooks/useProactiveInitiation";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * F5: приглашение тьютора. Живёт первым потомком wrapper'а ChatInput — выше
 * превью вложений и composer'а: плашка не растягивает ленту ChatMessages и её
 * появление не вызывает автоскролл. Подавлено (nudge === null) — узла в DOM
 * нет вообще: ни контейнера, ни пустого контейнера, ни spacer'а.
 */
function ProactiveBanner({
  proactive,
  textareaRef,
  disabled,
}: {
  proactive: ProactiveInitiation;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  /** Тот же гейт, что у composer'а (недоступная LLM). */
  disabled: boolean;
}) {
  const { nudge, accept, decline, animate } = proactive;
  const busy = nudge?.status === "loading";
  // «Да» зовёт модель — гейт composer'а целиком. «Не сейчас» локален
  // (snoozeProactive() пишет в профиль), поэтому недоступность модели его не
  // блокирует: иначе в error-состоянии плашка остаётся без единого действия.
  // disabled у <button> не спасает от Enter/программного onClick, поэтому
  // гейт держим и в обработчике.
  const acceptBlocked = busy || disabled;
  const declineBlocked = busy;
  // Esc = «Не сейчас», но только пока приглашение можно принять. Когда модель
  // недоступна, а «Да» заблокирован (canAccept: true в ready-nudge), Esc молчит:
  // плашка не должна исчезнуть, пока composer заблокирован. В error-состоянии
  // (canAccept: false) Esc по-прежнему даёт сноуз — он локален.
  const escBlocked = busy || (nudge?.canAccept === true && acceptBlocked);
  const guard = (blocked: boolean, action: () => void) => () => {
    if (!blocked) action();
  };

  // В loading фокус уходит в поле ввода: плашка ещё нечего не предлагает.
  useEffect(() => {
    if (busy) textareaRef.current?.focus();
  }, [busy, textareaRef]);

  if (!nudge) return null;

  return (
    <div
      role="group"
      aria-label="Приглашение тьютора"
      // Esc = «Не сейчас», но только из фокуса внутри плашки: Esc в поле ввода
      // не должен молча выключать инициативу.
      onKeyDown={(e) => {
        if (e.key !== "Escape" || escBlocked) return;
        e.preventDefault();
        decline();
      }}
      className={cn(
        "mb-[10px] rounded-xl border-l-2 border-accent bg-secondary px-4 py-3",
        "flex flex-wrap items-center gap-2",
        // Появление анимируется один раз за сессию: уход в профиль/настройки
        // перемонтирует ChatInput, и fadeUp не должен переигрываться.
        animate && "animate-[fadeUp_0.2s_ease-out]",
        "motion-reduce:animate-none",
      )}
    >
      <p
        role="status"
        aria-busy={busy || undefined}
        className="min-w-0 flex-1 break-words line-clamp-3 text-sm leading-[1.5] text-foreground"
      >
        {nudge.text}
      </p>
      {nudge.canAccept && (
        <button
          type="button"
          onClick={guard(acceptBlocked, accept)}
          disabled={acceptBlocked}
          aria-disabled={acceptBlocked || undefined}
          aria-label="Да, продолжить тему"
          className={cn(
            "shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium",
            "bg-primary text-primary-foreground hover:opacity-80",
            "disabled:bg-muted disabled:text-foreground disabled:opacity-100 disabled:cursor-not-allowed",
            FOCUS_RING,
          )}
        >
          Да
        </button>
      )}
      <button
        type="button"
        onClick={guard(declineBlocked, decline)}
        disabled={declineBlocked}
        aria-disabled={declineBlocked || undefined}
        aria-label="Не сейчас, не напоминать 3 дня"
        className={cn(
          "shrink-0 rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-foreground",
          "hover:bg-muted",
          "disabled:bg-muted disabled:opacity-100 disabled:cursor-not-allowed",
          FOCUS_RING,
        )}
      >
        Не сейчас
      </button>
    </div>
  );
}

interface ChatInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  isLoading: boolean;
  onStop: () => void;
  disabled?: boolean;
  attachments?: AttachmentData[];
  onAddFiles?: (files: File[]) => void;
  onRemoveLastAttachment?: (() => void) | undefined;
  attachmentError?: string | null;
  attachmentsBusy?: boolean;
  /** F5: приглашение тьютора — решение принято в ChatCard, рендер плашки здесь. */
  proactive?: ProactiveInitiation | null;
  /** Показан незавершённый квиз: писать в чат нельзя, пока он не пройден. */
  quizActive?: boolean;
}

export function ChatInput({
  value,
  onChange,
  onSend,
  isLoading,
  onStop,
  disabled = false,
  attachments = [],
  onAddFiles,
  onRemoveLastAttachment,
  attachmentError = null,
  attachmentsBusy = false,
  proactive,
  quizActive = false,
}: ChatInputProps) {
  const valueRef = useRef(value);
  valueRef.current = value;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const hasAttachments = attachments.length > 0;
  const canSend = value.trim().length > 0 || hasAttachments;

  const handleAttachClick = () => fileInputRef.current?.click();

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    // Сбрасываем value, чтобы один и тот же файл можно было выбрать повторно.
    e.target.value = "";
    if (files.length > 0) onAddFiles?.(files);
  };

  // Распознанный текст дописывается к текущему вводу; valueRef нужен, чтобы
  // колбэк не протух за время записи.
  const handleTranscribed = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const base = valueRef.current;
      onChange(base ? `${base} ${trimmed}` : trimmed);
    },
    [onChange],
  );

  const { isRecording, isTranscribing, error, toggle } = useVoiceInput({
    onTranscribed: handleTranscribed,
  });

  const micLabel = isRecording
    ? "Stop voice input"
    : isTranscribing
      ? "Transcribing"
      : "Voice input";

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (quizActive) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (isLoading) {
        onStop();
      } else {
        onSend();
      }
    }
  };

  return (
    <div className="px-4 mb-4 max-w-3xl mx-auto w-full">
      {/* F5: приглашение тьютора — первым потомком, вне скролл-контейнера ленты. */}
      {proactive && (
        <ProactiveBanner proactive={proactive} textareaRef={textareaRef} disabled={disabled} />
      )}
      {/* Превью вложений: приподнято над строкой ввода, слева над кнопкой «+» */}
      {hasAttachments && (
        <div className="relative z-10 pl-[7px] -mb-[13px]">
          <AttachmentStack attachments={attachments} onRemoveLast={onRemoveLastAttachment} />
        </div>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ATTACH_ACCEPT}
        onChange={handleFileInput}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />
      <div className="border border-[#e8e8e8] rounded-[14px] overflow-hidden bg-white">
        {/* Top row: attach */}
        <div className="flex items-center px-3 pt-[10px] pb-[6px] gap-2 border-b border-[#f4f4f4] bg-[#F8F8F8]">
          <button
            type="button"
            onClick={handleAttachClick}
            disabled={disabled || quizActive || attachmentsBusy}
            aria-label={attachmentsBusy ? "Reading file" : "Attach files"}
            title="Прикрепить файл (md, txt, pdf, docx)"
            className="w-[28px] h-[28px] rounded-full bg-[#f5f5f5] border-none cursor-pointer flex items-center justify-center shrink-0 text-[#888] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <line x1="6.5" y1="1" x2="6.5" y2="12" stroke="currentColor" strokeWidth="2.2" />
              <line x1="1" y1="6.5" x2="12" y2="6.5" stroke="currentColor" strokeWidth="2.2" />
            </svg>
          </button>
          <div className="flex-1" />
        </div>

        {/* Middle area wrapper */}
        <div className="bg-[#F8F8F8] px-2 pb-2">
          {/* Textarea */}
          <div className="px-[14px] pt-[10px] pb-[6px] bg-white rounded-t-[15px]">
            <textarea
              ref={textareaRef}
              rows={2}
              placeholder={
                quizActive
                  ? "Пройдите квиз, чтобы продолжить..."
                  : disabled
                    ? "Локальная модель недоступна…"
                    : "Ask anything..."
              }
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={disabled || quizActive}
              className="w-full border-none outline-none text-[13.5px] text-[#1a1a1a] resize-none bg-transparent font-[inherit] leading-[1.5] placeholder:text-[#bbb] disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>

          {/* Bottom row */}
          <div className="flex items-center justify-between px-[10px] py-[6px] pb-[10px] bg-white rounded-b-[15px]">
            <div className="flex items-center gap-[6px]" />
            <div className="flex items-center gap-[6px]">
              <button
                type="button"
                onClick={toggle}
                disabled={disabled || quizActive || isLoading || isTranscribing}
                aria-label={micLabel}
                title={error ?? undefined}
                className={cn(
                  "w-[28px] h-[28px] border-none cursor-pointer flex items-center justify-center",
                  "disabled:opacity-40 disabled:cursor-not-allowed",
                  isRecording
                    ? "rounded-full bg-red-50 text-red-500 animate-pulse"
                    : "bg-transparent text-[#ccc]",
                )}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                  <rect
                    x="5"
                    y="1"
                    width="6"
                    height="9"
                    rx="3"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                  <path d="M3 8a5 5 0 0 0 10 0" stroke="currentColor" strokeWidth="1.8" />
                  <line x1="8" y1="13" x2="8" y2="15" stroke="currentColor" strokeWidth="1.8" />
                  <line
                    x1="5.5"
                    y1="15"
                    x2="10.5"
                    y2="15"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                </svg>
              </button>
              <button
                onClick={isLoading ? onStop : onSend}
                disabled={disabled || (quizActive && !isLoading) || (!isLoading && !canSend)}
                className="flex items-stretch bg-[#1a1a1a] border-none rounded-[9px] cursor-pointer overflow-hidden disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <div className="flex items-center gap-[6px] py-[6px] px-[11px] text-white text-[12.5px] font-[inherit]">
                  {isLoading ? (
                    "Stop"
                  ) : (
                    <>
                      <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
                        <polygon points="13,1 1,7 6,7 6,13" stroke="#fff" strokeWidth="2" />
                      </svg>
                      Send
                    </>
                  )}
                </div>
                <div className="w-px bg-white/20" />
                <div className="flex items-center py-[6px] px-[9px] text-white/50 text-[11px] gap-[1px]">
                  ⌘↵
                </div>
              </button>
            </div>
          </div>
        </div>
      </div>
      {(error || attachmentError) && (
        // role="alert", а не "status": role="status" уже занят плашкой приглашения
        // (AC-11d), а ошибку вложений/голоса ученику полезно объявить сразу.
        <p role="alert" className="mt-[6px] text-center text-[11.5px] text-red-500">
          {error ?? attachmentError}
        </p>
      )}
    </div>
  );
}
