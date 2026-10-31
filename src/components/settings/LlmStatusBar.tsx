import { useEffect, useRef } from "react";
import { useModelContext } from "@/contexts/ModelContext";
import { cn } from "@/lib/utils";

/**
 * Состояние локального llama-server в разделе «Настройки».
 * Зелёная точка — модель работает; красная (offline) или янтарная (статус
 * неизвестен) — нет; спиннер — идёт перезапуск. Кнопка перезапуска —
 * настоящий <button>, на время перезапуска заблокирована (идемпотентность).
 */
export function LlmStatusBar() {
  const { health, restartLlm } = useModelContext();
  const { ready, busyRestarting, restartMessage } = health;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasBusyRef = useRef(busyRestarting);
  /** Перезапуск начат с этой кнопки — только тогда возвращаем ей фокус. */
  const restartFromButtonRef = useRef(false);

  // Пока кнопка disabled, браузер снимает с неё фокус (падает на <body>).
  // Возвращаем фокус, когда перезапуск закончился, — но только если он был
  // запущен с этой кнопки: при чужом триггере (выбор модели, офлайн-баннер)
  // фокус пользователя не трогаем.
  useEffect(() => {
    if (wasBusyRef.current && !busyRestarting) {
      if (restartFromButtonRef.current) buttonRef.current?.focus();
      restartFromButtonRef.current = false;
    }
    wasBusyRef.current = busyRestarting;
  }, [busyRestarting]);

  const title = busyRestarting
    ? (restartMessage ?? "Перезапуск…")
    : ready === true
      ? "Модель активна"
      : ready === false
        ? "Модель недоступна"
        : "Проверяем модель…";

  const detail = busyRestarting
    ? "Модель загружается — окно можно свернуть."
    : ready === true
      ? "Локальный сервер отвечает."
      : ready === false
        ? "Чат и другие AI-функции отключены. Запустите модель."
        : "Это занимает несколько секунд.";

  return (
    <div
      className="flex items-center gap-3 border border-border rounded-2xl p-4 bg-white"
      role="status"
      aria-live="polite"
      aria-label="Статус локальной модели"
      data-testid="llm-status-bar"
    >
      {busyRestarting ? (
        <span
          aria-hidden="true"
          className="w-3 h-3 border-2 border-[#e8e8e8] border-t-foreground rounded-full animate-spin shrink-0"
        />
      ) : (
        <span
          aria-hidden="true"
          data-ready={ready === null ? "unknown" : String(ready)}
          className={cn(
            "w-2.5 h-2.5 rounded-full shrink-0",
            ready === true ? "bg-emerald-500" : ready === false ? "bg-red-500" : "bg-amber-500",
          )}
        />
      )}
      <div className="flex-1 min-w-0">
        <div className="text-[13.5px] font-medium text-foreground truncate" title={title}>
          {title}
        </div>
        <div className="text-[12px] text-[#6b6b67] truncate" title={detail}>
          {detail}
        </div>
      </div>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Перезапустить локальную модель"
        title="Перезапустить локальную модель"
        onClick={() => {
          restartFromButtonRef.current = document.activeElement === buttonRef.current;
          void restartLlm();
        }}
        disabled={busyRestarting}
        className={cn(
          "text-[11px] px-2 py-0.5 rounded-md border border-[#e5e5e3] text-[#1a1a18] bg-white shrink-0",
          "hover:bg-[#f5f5f5] transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground",
        )}
      >
        Перезапустить
      </button>
    </div>
  );
}
