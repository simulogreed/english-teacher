import { useEffect } from "react";
import { cn } from "@/lib/utils";

/**
 * Внутренний диалог подтверждения вместо нативного window.confirm().
 *
 * Почему: в Tauri на macOS WebView (WKWebView) нативный window.confirm() не
 * отрисовывается — у wry нет реализации UI-делегата для JS-панелей, и вызов
 * молча возвращает ложь. Из-за этого «Удалить чат/проект» не срабатывал вовсе.
 * Здесь подтверждение рисуется самим приложением и работает одинаково везде,
 * включая jsdom-тесты.
 */
export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Удалить",
  cancelLabel = "Отмена",
  destructive = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-[min(360px,90vw)] rounded-xl border border-[#e8e8e8] bg-white p-4 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-[14px] font-semibold text-[#1a1a18]">{title}</h2>
        {message && <p className="mt-1.5 text-[12px] text-[#6b6b67]">{message}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-3 py-1.5 text-[12px] text-[#6b6b67] transition-colors hover:bg-[#f0f0f0]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            onClick={onConfirm}
            className={cn(
              "rounded-lg px-3 py-1.5 text-[12px] text-white transition-colors",
              destructive ? "bg-[#c0392b] hover:bg-[#a93226]" : "bg-[#1a1a1a] hover:bg-[#333]",
            )}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
