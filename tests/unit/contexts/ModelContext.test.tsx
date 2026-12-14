import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import {
  ModelProvider,
  OfflineModelProvider,
  useModelContext,
  type LlmDownloadState,
  type LlmHealthState,
} from "@/contexts/ModelContext";
import { logger } from "@/lib/logger";
import type { LlmProgress, LlmStatus } from "@/lib/llmRuntime";

/**
 * Здоровье локального llama-server в ModelProvider:
 * - начальный опрос llmStatus проставляет ready;
 * - restartLlm вызывает llmEnsure и затем обновляет статус (идемпотентно);
 * - опрос каждые ~10 c стоит на паузе, пока идёт перезапуск, и возобновляется после;
 * - ошибка опроса сохраняет последнее известное состояние (лог через logger).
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

const PROGRESS: LlmProgress = {
  stage: "server-start",
  modelId: "qwen3-4b",
  downloaded: 0,
  total: 0,
  message: "Запускаем локальный ИИ…",
};

interface ProbeHandle {
  health: LlmHealthState;
  selectedModelId: string;
  download: LlmDownloadState | null;
  downloadError: string | null;
  downloadModel: (id: string) => Promise<void>;
  restartLlm: () => Promise<void>;
  selectModel: (id: string) => void;
}

function Probe({ handle }: { handle: ProbeHandle }) {
  const {
    health,
    selectedModelId,
    download,
    downloadError,
    downloadModel,
    restartLlm,
    selectModel,
  } = useModelContext();
  handle.health = health;
  handle.selectedModelId = selectedModelId;
  handle.download = download;
  handle.downloadError = downloadError;
  handle.downloadModel = downloadModel;
  handle.restartLlm = restartLlm;
  handle.selectModel = selectModel;
  return null;
}

function renderProvider(): { handle: ProbeHandle; unmount: () => void } {
  const handle: ProbeHandle = {
    health: { ready: null, busyRestarting: false, restartMessage: null },
    selectedModelId: "qwen3-4b",
    download: null,
    downloadError: null,
    downloadModel: async () => {},
    restartLlm: async () => {},
    selectModel: () => {},
  };
  const { unmount } = render(
    <ModelProvider>
      <Probe handle={handle} />
    </ModelProvider>,
  );
  return { handle, unmount };
}

/** Детерминированно прогоняет цепочку микротасков (llmEnsure → llmStatus → setState). */
async function flushMicrotasks(ticks = 8) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("ModelContext: здоровье llama-server", () => {
  beforeEach(() => {
    localStorage.clear();
    runtime.llmStatus.mockReset();
    runtime.llmEnsure.mockReset();
    runtime.llmModelDownload.mockReset();
    runtime.llmModelDownload.mockResolvedValue(undefined);
    runtime.onLlmProgress.mockReset();
    runtime.onLlmProgress.mockResolvedValue(() => {});
    vi.mocked(logger.warn).mockClear();
    vi.mocked(logger.error).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("начальный опрос проставляет ready из llmStatus", async () => {
    runtime.llmStatus.mockResolvedValue(status(true));

    const { handle } = renderProvider();
    expect(handle.health.ready).toBeNull();

    await waitFor(() => {
      expect(handle.health.ready).toBe(true);
    });
    expect(handle.health.busyRestarting).toBe(false);
    expect(runtime.llmStatus).toHaveBeenCalledTimes(1);
  });

  it("restartLlm: busy во время llmEnsure, затем статус обновляется", async () => {
    runtime.llmStatus.mockResolvedValueOnce(status(false)).mockResolvedValue(status(true));
    const gate = deferred();
    runtime.llmEnsure.mockReturnValue(gate.promise);

    const { handle } = renderProvider();
    await waitFor(() => {
      expect(handle.health.ready).toBe(false);
    });

    await act(async () => {
      void handle.restartLlm();
      await flushMicrotasks();
    });
    expect(handle.health.busyRestarting).toBe(true);
    expect(runtime.llmEnsure).toHaveBeenCalledTimes(1);

    // Идемпотентность: второй вызов во время перезапуска — no-op.
    await act(async () => {
      await handle.restartLlm();
    });
    expect(runtime.llmEnsure).toHaveBeenCalledTimes(1);

    await act(async () => {
      gate.resolve();
      await flushMicrotasks();
    });
    expect(handle.health).toEqual({
      ready: true,
      error: null,
      busyRestarting: false,
      restartMessage: null,
    });
    // Начальный опрос + refresh после перезапуска.
    expect(runtime.llmStatus).toHaveBeenCalledTimes(2);
  });

  it("restartLlm: ошибка llmEnsure логируется, статус всё равно обновляется", async () => {
    runtime.llmStatus.mockResolvedValue(status(true));
    runtime.llmEnsure.mockRejectedValue(new Error("sidecar exploded"));

    const { handle } = renderProvider();
    await waitFor(() => {
      expect(handle.health.ready).toBe(true);
    });

    await act(async () => {
      await handle.restartLlm();
    });

    expect(runtime.llmEnsure).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      "llm-health",
      "Не удалось перезапустить llama-server",
      expect.any(Error),
    );
    expect(handle.health.busyRestarting).toBe(false);
    expect(handle.health.ready).toBe(true);
  });

  it("опрос на паузе, пока идёт перезапуск, и возобновляется после", async () => {
    vi.useFakeTimers();
    runtime.llmStatus.mockResolvedValue(status(true));
    const gate = deferred();
    runtime.llmEnsure.mockReturnValue(gate.promise);

    const { handle } = renderProvider();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(runtime.llmStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      void handle.restartLlm();
      await flushMicrotasks();
    });
    expect(handle.health.busyRestarting).toBe(true);

    // Два с лишним интервала проходят, пока busy — llmStatus не вызывается.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(runtime.llmStatus).toHaveBeenCalledTimes(1);

    // Перезапуск завершён — refresh статуса и возобновлённый интервал.
    runtime.llmStatus.mockResolvedValue(status(false));
    await act(async () => {
      gate.resolve();
      await flushMicrotasks();
    });
    expect(handle.health.busyRestarting).toBe(false);
    expect(handle.health.ready).toBe(false);
    expect(runtime.llmStatus).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(runtime.llmStatus).toHaveBeenCalledTimes(3);
  });

  it("ошибка опроса сохраняет последнее известное состояние и логируется", async () => {
    vi.useFakeTimers();
    runtime.llmStatus
      .mockResolvedValueOnce(status(true))
      .mockRejectedValueOnce(new Error("ipc gone"));

    const { handle } = renderProvider();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(handle.health.ready).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(handle.health.ready).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      "llm-health",
      "Не удалось получить статус llama-server",
      expect.any(Error),
    );
  });

  it("не-Tauri окружение: llmStatus всегда падает — молчаливый unknown без логов", async () => {
    vi.useFakeTimers();
    runtime.llmStatus.mockRejectedValue(new Error("not tauri"));

    const { handle } = renderProvider();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });

    expect(handle.health.ready).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("unmount во время перезапуска: refresh завершается без обновления state", async () => {
    runtime.llmStatus.mockResolvedValue(status(true));
    const gate = deferred();
    runtime.llmEnsure.mockReturnValue(gate.promise);

    const { handle, unmount } = renderProvider();
    await act(async () => {
      await flushMicrotasks();
    });
    await act(async () => {
      void handle.restartLlm();
      await flushMicrotasks();
    });
    expect(runtime.llmEnsure).toHaveBeenCalledTimes(1);

    unmount();
    await act(async () => {
      gate.resolve();
      await flushMicrotasks();
    });
    // Промис перезапуска доработал до конца (refresh прошёл), не бросив ошибку.
    expect(runtime.llmEnsure).toHaveBeenCalledTimes(1);
    expect(runtime.llmStatus).toHaveBeenCalledTimes(2);
  });

  it("событие llm-progress во время перезапуска попадает в restartMessage", async () => {
    let emitProgress: ((p: LlmProgress) => void) | null = null;
    runtime.onLlmProgress.mockImplementation((cb: (p: LlmProgress) => void) => {
      emitProgress = cb;
      return Promise.resolve(() => {});
    });
    runtime.llmStatus.mockResolvedValue(status(false));
    const gate = deferred();
    runtime.llmEnsure.mockReturnValue(gate.promise);

    const { handle } = renderProvider();
    await act(async () => {
      await flushMicrotasks();
    });

    await act(async () => {
      void handle.restartLlm();
      await flushMicrotasks();
    });

    await act(async () => {
      emitProgress?.(PROGRESS);
      await flushMicrotasks();
    });
    expect(handle.health.restartMessage).toBe("Запускаем локальный ИИ…");

    // После завершения перезапуска сообщение сбрасывается.
    await act(async () => {
      gate.resolve();
      await flushMicrotasks();
    });
    expect(handle.health.restartMessage).toBeNull();
  });

  it("оффлайн-запуск (продолжить без модели) сразу помечает модель недоступной", async () => {
    // Статус никогда не придёт (модель не запущена) — ready должен быть false,
    // а не «неизвестно» (null): оболочка показывает «Модель offline» сразу.
    runtime.llmStatus.mockRejectedValue(new Error("not tauri"));

    const handle: ProbeHandle = {
      health: { ready: null, busyRestarting: false, restartMessage: null },
      selectedModelId: "qwen3-4b",
      download: null,
      downloadError: null,
      downloadModel: async () => {},
      restartLlm: async () => {},
      selectModel: () => {},
    };
    render(
      <OfflineModelProvider offline={true}>
        <ModelProvider>
          <Probe handle={handle} />
        </ModelProvider>
      </OfflineModelProvider>,
    );

    expect(handle.health.ready).toBe(false);

    await act(async () => {
      await flushMicrotasks();
    });
    // Ошибка опроса не переводит состояние обратно в unknown.
    expect(handle.health.ready).toBe(false);
  });

  it("selectModel: сохраняет выбор и перезапускает сервер под новую модель", async () => {
    runtime.llmStatus.mockResolvedValue(status(true));
    runtime.llmEnsure.mockResolvedValue(undefined);

    const { handle } = renderProvider();
    await waitFor(() => {
      expect(handle.health.ready).toBe(true);
    });
    expect(handle.selectedModelId).toBe("qwen3-4b");

    await act(async () => {
      handle.selectModel("gemma4-e4b");
      await flushMicrotasks();
    });

    expect(handle.selectedModelId).toBe("gemma4-e4b");
    expect(localStorage.getItem("selected_model_id")).toBe("gemma4-e4b");
    expect(runtime.llmEnsure).toHaveBeenCalledWith("gemma4-e4b");
  });

  it("выбор читается из localStorage при старте (не дефолт)", async () => {
    localStorage.setItem("selected_model_id", "llama-3.2-3b");
    runtime.llmStatus.mockResolvedValue(status(true));

    const { handle } = renderProvider();
    expect(handle.selectedModelId).toBe("llama-3.2-3b");
  });

  it("downloadModel: прогресс фильтруется по modelId, по завершении сбрасывается", async () => {
    let emitProgress: ((p: LlmProgress) => void) | null = null;
    runtime.onLlmProgress.mockImplementation((cb: (p: LlmProgress) => void) => {
      emitProgress = cb;
      return Promise.resolve(() => {});
    });
    runtime.llmStatus.mockResolvedValue(status(true));
    const gate = deferred();
    runtime.llmModelDownload.mockReturnValue(gate.promise);

    const { handle } = renderProvider();
    await act(async () => {
      await flushMicrotasks();
    });

    await act(async () => {
      void handle.downloadModel("qwen35-4b");
      await flushMicrotasks();
    });
    expect(runtime.llmModelDownload).toHaveBeenCalledWith("qwen35-4b");
    expect(handle.download).toEqual({ modelId: "qwen35-4b", progress: null });

    await act(async () => {
      // Чужая модель (перезапуск сервера) не подмешивается в прогресс.
      emitProgress?.({
        stage: "server-start",
        modelId: "qwen3-4b",
        downloaded: 0,
        total: 0,
        message: "Запускаем локальный ИИ…",
      });
      emitProgress?.({
        stage: "model-download",
        modelId: "qwen35-4b",
        downloaded: 685_234_472,
        total: 2_740_937_888,
        message: "Скачиваем…",
      });
      await flushMicrotasks();
    });
    expect(handle.download?.progress?.downloaded).toBe(685_234_472);

    await act(async () => {
      gate.resolve();
      await flushMicrotasks();
    });
    expect(handle.download).toBeNull();
    expect(handle.downloadError).toBeNull();
  });

  it("downloadModel идемпотентен: второй вызов во время скачивания — no-op", async () => {
    runtime.llmStatus.mockResolvedValue(status(true));
    const gate = deferred();
    runtime.llmModelDownload.mockReturnValue(gate.promise);

    const { handle } = renderProvider();
    await act(async () => {
      void handle.downloadModel("qwen35-4b");
      await flushMicrotasks();
    });

    await act(async () => {
      await handle.downloadModel("gemma4-e4b");
    });
    expect(runtime.llmModelDownload).toHaveBeenCalledTimes(1);

    await act(async () => {
      gate.resolve();
      await flushMicrotasks();
    });
    expect(handle.download).toBeNull();
  });

  it("downloadModel: ошибка попадает в downloadError, скачивание завершено", async () => {
    runtime.llmStatus.mockResolvedValue(status(true));
    runtime.llmModelDownload.mockRejectedValue(new Error("HTTP 500"));

    const { handle } = renderProvider();
    await act(async () => {
      await flushMicrotasks();
    });

    await act(async () => {
      await handle.downloadModel("qwen35-4b");
    });

    expect(runtime.llmModelDownload).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      "llm-health",
      "Скачивание модели не удалось",
      expect.any(Error),
    );
    // Скачивание завершено (не «занято»), ошибка доступна потребителю.
    expect(handle.download).toBeNull();
    expect(handle.downloadError).toBe("HTTP 500");
  });
});
