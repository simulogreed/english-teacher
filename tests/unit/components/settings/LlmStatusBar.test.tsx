import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LlmStatusBar } from "@/components/settings/LlmStatusBar";
import type { LlmHealthState } from "@/contexts/ModelContext";

/**
 * LlmStatusBar: состояние локального llama-server в разделе «Настройки».
 * Метки: «Модель активна» / «Модель недоступна» / «Проверяем модель…» /
 * «Перезапуск…»; кнопка перезапуска — настоящий <button> с aria-label,
 * заблокирована на время перезапуска. Фокус возвращается на кнопку только если
 * перезапуск был запущен с неё.
 */

const state = vi.hoisted(() => ({
  restartLlm: vi.fn(),
  health: {
    ready: null as boolean | null,
    busyRestarting: false,
    restartMessage: null as string | null,
  },
}));

vi.mock("@/contexts/ModelContext", () => ({
  useModelContext: () => state,
}));

function setHealth(health: Partial<LlmHealthState>) {
  state.health = { restartMessage: null, busyRestarting: false, ready: null, ...health };
}

function dot() {
  return document.querySelector<HTMLElement>("[data-ready]");
}

function restartButton() {
  return screen.getByRole("button", { name: "Перезапустить локальную модель" });
}

describe("LlmStatusBar", () => {
  beforeEach(() => {
    state.restartLlm.mockReset();
    setHealth({});
  });

  it("ready: зелёная точка, «Модель активна» и пояснение", () => {
    setHealth({ ready: true });
    render(<LlmStatusBar />);

    expect(screen.getByText("Модель активна")).toBeInTheDocument();
    expect(screen.getByText("Локальный сервер отвечает.")).toBeInTheDocument();
    expect(screen.queryByText("Модель недоступна")).not.toBeInTheDocument();
    expect(dot()?.dataset.ready).toBe("true");
  });

  it("ready=false: красная точка, «Модель недоступна» и пояснение", () => {
    setHealth({ ready: false });
    render(<LlmStatusBar />);

    expect(screen.getByText("Модель недоступна")).toBeInTheDocument();
    expect(
      screen.getByText("Чат и другие AI-функции отключены. Запустите модель."),
    ).toBeInTheDocument();
    expect(dot()?.dataset.ready).toBe("false");
  });

  it("ready=null (статус неизвестен): янтарная точка, «Проверяем модель…»", () => {
    render(<LlmStatusBar />);

    expect(screen.getByText("Проверяем модель…")).toBeInTheDocument();
    expect(screen.getByText("Это занимает несколько секунд.")).toBeInTheDocument();
    expect(dot()?.dataset.ready).toBe("unknown");
  });

  it("busyRestarting: спиннер вместо точки, «Перезапуск…», кнопка заблокирована", () => {
    setHealth({ ready: false, busyRestarting: true });
    render(<LlmStatusBar />);

    expect(screen.getByText("Перезапуск…")).toBeInTheDocument();
    expect(screen.getByText("Модель загружается — окно можно свернуть.")).toBeInTheDocument();
    expect(dot()).toBeNull();
    expect(restartButton()).toBeDisabled();
  });

  it("busyRestarting: сообщение прогресса из llm-progress показывается вместо дефолта", () => {
    setHealth({ ready: false, busyRestarting: true, restartMessage: "Запускаем локальный ИИ…" });
    render(<LlmStatusBar />);

    expect(screen.getByText("Запускаем локальный ИИ…")).toBeInTheDocument();
    expect(screen.queryByText("Перезапуск…")).not.toBeInTheDocument();
  });

  it("длинный restartMessage обрезается и целиком доступен в title", () => {
    const long = "Запускаем локальный ИИ — это может занять несколько минут, пожалуйста, подождите";
    setHealth({ ready: false, busyRestarting: true, restartMessage: long });
    render(<LlmStatusBar />);

    expect(screen.getByText(long)).toHaveAttribute("title", long);
  });

  it("сохраняет доступную семантику блока (role=status, aria-live, aria-label, testid)", () => {
    setHealth({ ready: true });
    render(<LlmStatusBar />);

    const bar = screen.getByTestId("llm-status-bar");
    expect(bar).toHaveAttribute("role", "status");
    expect(bar).toHaveAttribute("aria-live", "polite");
    expect(bar).toHaveAttribute("aria-label", "Статус локальной модели");
  });

  it("клик по кнопке вызывает restartLlm", () => {
    setHealth({ ready: false });
    render(<LlmStatusBar />);

    const button = restartButton();
    expect(button).toBeEnabled();
    fireEvent.click(button);

    expect(state.restartLlm).toHaveBeenCalledTimes(1);
  });

  it("после перезапуска, начатого НЕ с этой кнопки, фокус не перехватывается", () => {
    setHealth({ ready: false });
    const view = render(<LlmStatusBar />);
    expect(restartButton()).not.toHaveFocus();

    // Перезапуск запущен откуда-то ещё (выбор модели в каталоге, офлайн-баннер):
    // в busy фокус в DOM нигде, после завершения кнопка не должна его забирать.
    setHealth({ ready: false, busyRestarting: true });
    view.rerender(<LlmStatusBar />);
    setHealth({ ready: true, busyRestarting: false });
    view.rerender(<LlmStatusBar />);

    expect(restartButton()).not.toHaveFocus();
    expect(document.activeElement).toBe(document.body);
  });

  it("после перезапуска, начатого самой кнопкой, фокус возвращается на неё", () => {
    setHealth({ ready: false });
    const view = render(<LlmStatusBar />);

    const button = restartButton();
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveFocus();

    // Перезапуск: кнопка disabled — как в браузере фокус с неё уходит.
    setHealth({ ready: false, busyRestarting: true });
    view.rerender(<LlmStatusBar />);
    const elsewhere = document.createElement("a");
    elsewhere.href = "#";
    document.body.appendChild(elsewhere);
    elsewhere.focus();
    expect(restartButton()).not.toHaveFocus();

    setHealth({ ready: true, busyRestarting: false });
    view.rerender(<LlmStatusBar />);

    const restored = restartButton();
    expect(restored).toBeEnabled();
    expect(restored).toHaveFocus();
    elsewhere.remove();
  });
});
