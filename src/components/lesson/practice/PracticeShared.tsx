/**
 * Общие элементы панелей практики: состояние загрузки и ошибки.
 * Каждый блок доступен и без скринридера (aria-busy / role="alert").
 */

export function PracticeLoading({ label }: { label: string }) {
  return (
    <div className="py-6 text-center" role="status" aria-busy="true">
      <div className="inline-flex items-center gap-2 text-xs text-foreground/70">
        <span className="flex gap-1" aria-hidden="true">
          <span className="w-1.5 h-1.5 rounded-full bg-practice-purple animate-pulse motion-reduce:animate-none" />
          <span className="w-1.5 h-1.5 rounded-full bg-practice-purple animate-pulse [animation-delay:150ms] motion-reduce:animate-none" />
          <span className="w-1.5 h-1.5 rounded-full bg-practice-purple animate-pulse [animation-delay:300ms] motion-reduce:animate-none" />
        </span>
        {label}
      </div>
    </div>
  );
}

export function PracticeError({ onRetry, message }: { onRetry: () => void; message?: string }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-danger/5 px-3 py-2.5"
    >
      <span className="text-xs text-danger">
        {message ?? "Не удалось сгенерировать задание — попробуйте ещё раз"}
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground cursor-pointer font-[inherit] hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
      >
        Повторить
      </button>
    </div>
  );
}

/** Заголовок панели с кнопкой «закрыть» (свернуть к карточкам). */
export function PracticePanelHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-2.5">
      <span className="text-[12px] font-semibold tracking-[0.04em] uppercase text-[#888]">
        {title}
      </span>
      <button
        type="button"
        onClick={onClose}
        aria-label="Свернуть упражнение"
        className="w-[26px] h-[26px] rounded-md border-none bg-transparent cursor-pointer flex items-center justify-center text-[#aaa] hover:bg-[#f2f2f2] hover:text-[#666] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path
            d="M2 2l8 8M10 2l-8 8"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}
