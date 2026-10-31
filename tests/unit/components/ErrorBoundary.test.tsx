import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { logger } from "@/lib/logger";

/**
 * ErrorBoundary — верхняя граница ошибок рендера. LLM-вывод течёт в JSX через
 * непроверенные касты, поэтому throw при рендере без границы размонтировывал
 * ВСЁ приложение (пустое окно). Контракт: ошибка ловится, логируется через
 * logger, показывается экран восстановления, а retry ПЕРЕСОЗДАЁТ поддерево.
 */

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

/** Управляемая бомба: бросает, пока shouldThrow не выключат. */
let shouldThrow = true;
let mountCount = 0;

function Bomb({ text }: { text: string }) {
  mountCount++;
  if (shouldThrow) {
    throw new Error("render exploded");
  }
  return <div data-testid="bomb-ok">{text}</div>;
}

describe("ErrorBoundary: восстановление после ошибки рендера", () => {
  beforeEach(() => {
    shouldThrow = true;
    mountCount = 0;
    vi.mocked(logger.error).mockClear();
    // React логирует перехваченные ошибки рендера через console.error.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ловит ошибку рендера, показывает экран восстановления и логирует", () => {
    render(
      <ErrorBoundary>
        <Bomb text="ok" />
      </ErrorBoundary>,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Что-то пошло не так");
    expect(screen.getByRole("button", { name: "Повторить" })).toBeInTheDocument();
    expect(screen.queryByTestId("bomb-ok")).not.toBeInTheDocument();
    expect(logger.error).toHaveBeenCalledWith(
      "error-boundary",
      "Ошибка рендера в UI",
      expect.objectContaining({ error: expect.any(Error) }),
    );
  });

  it("retry перемонтирует поддерево и восстанавливает рендер", async () => {
    const user = userEvent.setup();
    render(
      <ErrorBoundary>
        <Bomb text="восстановлено" />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    const mountsBefore = mountCount;

    shouldThrow = false;
    await user.click(screen.getByRole("button", { name: "Повторить" }));

    // Поддерево пересоздано: Bomb смонтировался заново и отрисовался.
    expect(mountCount).toBeGreaterThan(mountsBefore);
    expect(screen.getByTestId("bomb-ok")).toHaveTextContent("восстановлено");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("если ошибка повторилась после retry, снова показывается экран", async () => {
    const user = userEvent.setup();
    render(
      <ErrorBoundary>
        <Bomb text="ok" />
      </ErrorBoundary>,
    );

    // shouldThrow всё ещё true — retry пересоздаёт поддерево, но ошибка вернулась.
    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByTestId("bomb-ok")).not.toBeInTheDocument();
  });

  it("использует кастомные заголовок и сообщение, когда они переданы", () => {
    render(
      <ErrorBoundary compact title="Не удалось показать сообщения" message="Попробуйте ещё раз.">
        <Bomb text="ok" />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось показать сообщения");
    expect(screen.getByRole("alert")).toHaveTextContent("Попробуйте ещё раз.");
  });

  it("не трогает поддерево, пока ошибок нет", () => {
    shouldThrow = false;
    render(
      <ErrorBoundary>
        <Bomb text="живой рендер" />
      </ErrorBoundary>,
    );

    expect(screen.getByTestId("bomb-ok")).toHaveTextContent("живой рендер");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
