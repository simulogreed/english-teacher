import { Component, Fragment, type ReactNode, type ErrorInfo } from "react";
import { logger } from "@/lib/logger";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Заголовок экрана восстановления. */
  title?: string;
  /** Подпись под заголовком. */
  message?: string;
  /** Компактный вариант для вложенных границ (список сообщений и т.п.). */
  compact?: boolean;
}

interface ErrorBoundaryState {
  error: Error | null;
  /** Счётчик ресетов: key на Fragment пересоздаёт поддерево при retry. */
  resetCount: number;
}

/**
 * Верхняя граница ошибок рендера. LLM-вывод течёт в JSX через непроверенные
 * касты (LessonResultRenderer, decomposeMessage) — любая throw-time ошибка без
 * границы размонтировывала ВСЁ приложение (пустое окно). Здесь ошибка ловится,
 * логируется и показывается экран восстановления с retry, который перемонтирует
 * поддерево.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, resetCount: 0 };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.error("error-boundary", "Ошибка рендера в UI", {
      error,
      componentStack: info.componentStack,
    });
  }

  private readonly handleRetry = (): void => {
    this.setState((prev) => ({ error: null, resetCount: prev.resetCount + 1 }));
  };

  render(): ReactNode {
    const { error, resetCount } = this.state;
    const { children, title, message, compact } = this.props;

    if (error === null) {
      return <Fragment key={resetCount}>{children}</Fragment>;
    }

    return (
      <div
        role="alert"
        className={
          compact
            ? "flex flex-col items-center justify-center gap-3 p-6 text-center"
            : "flex flex-col items-center justify-center gap-4 p-8 text-center h-screen"
        }
      >
        <h2 className="text-lg font-semibold text-[#333]">{title ?? "Что-то пошло не так"}</h2>
        <p className="text-sm text-[#777] max-w-md">
          {message ??
            "Не удалось отобразить часть приложения. Попробуйте ещё раз — если ошибка повторится, перезапустите приложение."}
        </p>
        <button
          type="button"
          onClick={this.handleRetry}
          className="px-4 py-2 rounded-md border border-[#ddd] bg-white text-sm text-[#333] hover:bg-[#f5f5f5]"
        >
          Повторить
        </button>
      </div>
    );
  }
}
