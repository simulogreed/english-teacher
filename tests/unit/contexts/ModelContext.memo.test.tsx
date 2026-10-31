import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { ModelProvider, OfflineModelProvider, useModelContext } from "@/contexts/ModelContext";
import type { LlmStatus } from "@/lib/llmRuntime";

/**
 * Мемоизация контекстного значения ModelProvider.
 *
 * Регрессия: значение контекста не мемоизировалось, а health пересоздавался
 * на КАЖДЫЙ 10-секундный опрос (`setHealth((h) => ({...h, ready}))`) — каждый
 * тик пересоздавал контекстное значение и перерендеривал всех потребителей
 * (Sidebar, ChatContent), даже когда ничего не изменилось.
 */

const runtime = vi.hoisted(() => ({
  llmStatus: vi.fn(),
  llmEnsure: vi.fn(),
  llmModelDownload: vi.fn(),
  onLlmProgress: vi.fn(),
}));

vi.mock("@/lib/llmRuntime", () => ({
  llmStatus: runtime.llmStatus,
  llmEnsure: runtime.llmEnsure,
  llmModelDownload: runtime.llmModelDownload,
  onLlmProgress: runtime.onLlmProgress,
  DEFAULT_MODEL_ID: "qwen3-4b",
  MODEL_PREFS_KEY: "selected_model_id",
  getStoredModelId: () => localStorage.getItem("selected_model_id"),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function status(ready: boolean): LlmStatus {
  return {
    ready,
    running: ready,
    modelExists: true,
    busy: false,
    modelPath: "/model.gguf",
    activeModelId: ready ? "qwen3-4b" : null,
  };
}

interface ProbeHandle {
  /** Идентичность контекстного значения на последнем рендере. */
  value: unknown;
  /** Сколько раз потребитель перерендеривался. */
  renders: number;
}

function Probe({ handle }: { handle: ProbeHandle }) {
  const ctx = useModelContext();
  handle.value = ctx;
  handle.renders++;
  return null;
}

/** Обёртка с состоянием: кнопка принудительно перерендеривает ModelProvider. */
function Harness({ handle }: { handle: ProbeHandle }) {
  const [, setTick] = useState(0);
  return (
    <div>
      <button type="button" onClick={() => setTick((t) => t + 1)}>
        tick
      </button>
      <ModelProvider>
        <Probe handle={handle} />
      </ModelProvider>
    </div>
  );
}

function renderHarness() {
  const handle: ProbeHandle = { value: null, renders: 0 };
  render(<Harness handle={handle} />);
  return handle;
}

async function flushMicrotasks(ticks = 8) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

describe("ModelContext: мемоизация контекстного значения", () => {
  beforeEach(() => {
    localStorage.clear();
    runtime.llmStatus.mockReset();
    runtime.llmEnsure.mockReset();
    runtime.onLlmProgress.mockReset();
    runtime.onLlmProgress.mockResolvedValue(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("no-op health-опрос не меняет идентичность значения контекста", async () => {
    vi.useFakeTimers();
    runtime.llmStatus.mockResolvedValue(status(true));

    const handle = renderHarness();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(handle.renders).toBeGreaterThan(0);

    const valueBefore = handle.value;
    const rendersBefore = handle.renders;

    // Опрос через 10 c возвращает тот же ready — контекст не должен меняться.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(runtime.llmStatus).toHaveBeenCalledTimes(2);
    expect(handle.value).toBe(valueBefore);
    expect(handle.renders).toBe(rendersBefore);
  });

  it("изменение ready всё равно доходит до потребителя", async () => {
    vi.useFakeTimers();
    runtime.llmStatus.mockResolvedValueOnce(status(true)).mockResolvedValue(status(false));

    const handle = renderHarness();
    await act(async () => {
      await flushMicrotasks();
    });
    const valueBefore = handle.value;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(handle.value).not.toBe(valueBefore);
    expect((handle.value as ReturnType<typeof useModelContext>).health.ready).toBe(false);
  });

  it("перерендер провайдера без изменений не меняет идентичность значения", async () => {
    runtime.llmStatus.mockResolvedValue(status(true));

    const handle = renderHarness();
    await act(async () => {
      await flushMicrotasks();
    });
    const valueBefore = handle.value;

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "tick" }));

    expect(handle.value).toBe(valueBefore);
  });

  it("выбор другой модели создаёт новое значение контекста", async () => {
    runtime.llmStatus.mockResolvedValue(status(true));

    const handle = renderHarness();
    await act(async () => {
      await flushMicrotasks();
    });
    const valueBefore = handle.value;

    act(() => {
      (handle.value as ReturnType<typeof useModelContext>).setSelectedModelId("другая");
    });

    expect(handle.value).not.toBe(valueBefore);
    expect((handle.value as ReturnType<typeof useModelContext>).selectedModelId).toBe("другая");
  });

  it("оффлайн-запуск не ломает мемоизацию", async () => {
    runtime.llmStatus.mockRejectedValue(new Error("not tauri"));

    const handle: ProbeHandle = { value: null, renders: 0 };
    render(
      <OfflineModelProvider offline={true}>
        <ModelProvider>
          <Probe handle={handle} />
        </ModelProvider>
      </OfflineModelProvider>,
    );

    const valueBefore = handle.value;
    await act(async () => {
      await flushMicrotasks();
    });
    // Ошибка опроса не меняет ready=false → значение стабильно.
    expect(handle.value).toBe(valueBefore);
  });
});
