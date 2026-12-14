import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SettingsPage } from "@/components/settings/SettingsPage";
import type { LlmModelInfo, LlmProgress } from "@/lib/llmRuntime";

/**
 * SettingsPage: каталог локальных моделей.
 *
 * Контракт:
 * - каталог приходит из llm_models и рендерит все строки (label, размер, статус);
 * - выбор строки (radio) вызывает selectModel(id) — контекст сохранит и
 *   перезапустит сервер;
 * - «Скачать» → llm_model_download, прогресс по событию llm-progress той же
 *   модели (чужие события игнорируются); «Удалить» → ConfirmDialog →
 *   llm_model_delete;
 * - активная модель не удаляется (кнопка заблокирована);
 * - ошибка каталога — role=alert, человеческим текстом.
 */

const runtime = vi.hoisted(() => ({
  llmModels: vi.fn(),
  llmModelDownload: vi.fn(),
  llmModelDelete: vi.fn(),
  onLlmProgress: vi.fn(),
}));

const context = vi.hoisted(() => ({
  selectedModelId: "qwen3-4b",
  selectModel: vi.fn(),
  health: {
    ready: true as boolean | null,
    busyRestarting: false,
    restartMessage: null as string | null,
  },
  download: null as { modelId: string; progress: LlmProgress | null } | null,
  downloadError: null as string | null,
  downloadModel: vi.fn(),
  restartLlm: vi.fn(),
}));

vi.mock("@/lib/llmRuntime", () => ({
  llmModels: runtime.llmModels,
  llmModelDownload: runtime.llmModelDownload,
  llmModelDelete: runtime.llmModelDelete,
  onLlmProgress: runtime.onLlmProgress,
  llmEnsure: vi.fn(),
  llmStatus: vi.fn(),
  DEFAULT_MODEL_ID: "qwen3-4b",
  MODEL_PREFS_KEY: "selected_model_id",
  getStoredModelId: vi.fn(),
}));

vi.mock("@/contexts/ModelContext", () => ({
  useModelContext: () => context,
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function model(overrides: Partial<LlmModelInfo> = {}): LlmModelInfo {
  return {
    id: "qwen3-4b",
    label: "Qwen3 4B",
    description: "Дефолт каталога",
    bytes: 2_497_280_736,
    file: "Qwen_Qwen3-4B-Q4_K_M.gguf",
    installed: true,
    installedBytes: 2_497_280_736,
    isDefault: true,
    isActive: false,
    contextTokens: 24_576,
    ...overrides,
  };
}

function progress(modelId: string, downloaded: number, total: number): LlmProgress {
  return { stage: "model-download", modelId, downloaded, total, message: "Скачиваем…" };
}

/** Каталог: установленный дефолт, активная установленная, неустановленная. */
function catalog(): LlmModelInfo[] {
  return [
    model(),
    model({
      id: "gemma4-e4b",
      label: "Gemma 4 E4B",
      description: "Естественный диалог",
      bytes: 4_977_171_584,
      file: "gemma-4-E4B-it-Q4_K_M.gguf",
      installedBytes: 4_977_171_584,
      isDefault: false,
      isActive: true,
      contextTokens: 65_536,
    }),
    model({
      id: "qwen35-4b",
      label: "Qwen3.5 4B",
      description: "Tool-calling",
      bytes: 2_740_937_888,
      file: "Qwen3.5-4B-Q4_K_M.gguf",
      installed: false,
      installedBytes: 0,
      isDefault: false,
      isActive: false,
      contextTokens: 32_768,
    }),
  ];
}

describe("SettingsPage: каталог моделей", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    context.selectedModelId = "qwen3-4b";
    context.health = { ready: true, busyRestarting: false, restartMessage: null };
    context.download = null;
    context.downloadError = null;
    // Минимальное зеркало поведения контекста: вызов уходит в рантайм.
    context.downloadModel.mockImplementation(async (id: string) => {
      await runtime.llmModelDownload(id);
    });
    runtime.llmModels.mockResolvedValue(catalog());
    runtime.llmModelDownload.mockResolvedValue(undefined);
    runtime.llmModelDelete.mockResolvedValue(undefined);
    runtime.onLlmProgress.mockResolvedValue(() => {});
  });

  it("показывает loading, затем все строки каталога со статусами", async () => {
    render(<SettingsPage onClose={() => {}} />);

    expect(screen.getByText("Загружаем каталог…")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen3-4b")).toBeInTheDocument();
    });

    expect(screen.getByTestId("model-row-gemma4-e4b")).toBeInTheDocument();
    expect(screen.getByTestId("model-row-qwen35-4b")).toBeInTheDocument();
    // Размеры в ГБ: 2.3 / 4.6 / 2.6 — установлено/не установлено; контекст
    // показываем тот, с которым сервер реально запустит модель.
    expect(screen.getByText("Установлена · 2.3 ГБ · контекст 24K")).toBeInTheDocument();
    expect(screen.getByText("Установлена · 4.6 ГБ · контекст 64K")).toBeInTheDocument();
    expect(screen.getByText("Не установлена · 2.6 ГБ · контекст 32K")).toBeInTheDocument();
    expect(screen.getByText("по умолчанию")).toBeInTheDocument();
    expect(screen.getByText("запущена")).toBeInTheDocument();
    expect(runtime.llmModels).toHaveBeenCalledTimes(1);
  });

  it("выбор radio вызывает selectModel(id)", async () => {
    render(<SettingsPage onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId("model-row-gemma4-e4b")).toBeInTheDocument();
    });

    expect(screen.getByRole("radio", { name: "Выбрать модель Qwen3 4B" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Выбрать модель Gemma 4 E4B" }));

    expect(context.selectModel).toHaveBeenCalledWith("gemma4-e4b");
    expect(context.selectModel).toHaveBeenCalledTimes(1);
  });

  it("«Скачать» вызывает llm_model_download и перечитывает каталог", async () => {
    render(<SettingsPage onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen35-4b")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Скачать" }));

    await waitFor(() => {
      expect(runtime.llmModelDownload).toHaveBeenCalledWith("qwen35-4b");
    });
    await waitFor(() => {
      expect(runtime.llmModels).toHaveBeenCalledTimes(2);
    });
  });

  it("ошибка скачивания из контекста показывается role=alert, страница рабочая", async () => {
    context.downloadError = "HTTP 500";
    render(<SettingsPage onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen35-4b")).toBeInTheDocument();
    });

    expect(screen.getByRole("alert")).toHaveTextContent("HTTP 500");
    // Ошибка завершена — кнопки не заблокированы «зависшим» скачиванием.
    expect(screen.getByRole("button", { name: "Скачать" })).toBeEnabled();
  });

  it("прогресс скачивания из контекста рендерится, кнопки заблокированы", async () => {
    // Скачивание идёт (состояние пережило уход с экрана и возврат).
    context.download = {
      modelId: "qwen35-4b",
      progress: progress("qwen35-4b", 685_234_472, 2_740_937_888), // ровно 25%
    };
    render(<SettingsPage onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen35-4b")).toBeInTheDocument();
    });

    expect(screen.getByText("0.6 ГБ / 2.6 ГБ · 25%")).toBeInTheDocument();
    // Повторное «Скачать» недоступно — модель занята, второго запроса нет.
    expect(screen.getByRole("button", { name: "Скачать" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Выбрать модель Qwen3 4B" })).toBeDisabled();
  });

  it("«Удалить» открывает ConfirmDialog, подтверждение вызывает llm_model_delete", async () => {
    render(<SettingsPage onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen3-4b")).toBeInTheDocument();
    });

    const row = screen.getByTestId("model-row-qwen3-4b");
    fireEvent.click(within(row).getByRole("button", { name: "Удалить" }));
    expect(screen.getByText("Удалить модель?")).toBeInTheDocument();
    expect(runtime.llmModelDelete).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog", { name: "Удалить модель?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Удалить" }));
    await waitFor(() => {
      expect(runtime.llmModelDelete).toHaveBeenCalledWith("qwen3-4b");
    });
  });

  it("отмена в ConfirmDialog ничего не удаляет", async () => {
    render(<SettingsPage onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen3-4b")).toBeInTheDocument();
    });

    const row = screen.getByTestId("model-row-qwen3-4b");
    fireEvent.click(within(row).getByRole("button", { name: "Удалить" }));
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));

    expect(screen.queryByText("Удалить модель?")).not.toBeInTheDocument();
    expect(runtime.llmModelDelete).not.toHaveBeenCalled();
  });

  it("активная модель не удаляется: кнопка заблокирована с объяснением", async () => {
    render(<SettingsPage onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId("model-row-gemma4-e4b")).toBeInTheDocument();
    });

    const del = within(screen.getByTestId("model-row-gemma4-e4b")).getByRole("button", {
      name: "Удалить",
    });
    expect(del).toBeDisabled();
    expect(del).toHaveAttribute("title", "Модель сейчас запущена");
  });

  it("ошибка каталога показывается role=alert", async () => {
    runtime.llmModels.mockRejectedValue(new Error("llm_models failed"));

    render(<SettingsPage onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("llm_models failed");
    });
    expect(screen.queryByText("Загружаем каталог…")).not.toBeInTheDocument();
  });

  it("пустой каталог — пустое состояние, не белый экран", async () => {
    runtime.llmModels.mockResolvedValue([]);

    render(<SettingsPage onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText("Каталог моделей пуст.")).toBeInTheDocument();
    });
  });

  it("кнопка «Назад» вызывает onClose", () => {
    const onClose = vi.fn();
    render(<SettingsPage onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Назад" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("во время перезапуска модели выбор и скачивание заблокированы", async () => {
    context.health = { ready: true, busyRestarting: true, restartMessage: null };
    render(<SettingsPage onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen35-4b")).toBeInTheDocument();
    });

    expect(screen.getByRole("radio", { name: "Выбрать модель Qwen3 4B" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Скачать" })).toBeDisabled();
  });

  it("после смены модели (конец перезапуска) каталог перечитывается", async () => {
    const view = render(<SettingsPage onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen35-4b")).toBeInTheDocument();
    });
    expect(runtime.llmModels).toHaveBeenCalledTimes(1);

    // selectModel запустила перезапуск (busyRestarting=true), затем он завершился.
    context.health = { ready: true, busyRestarting: true, restartMessage: null };
    view.rerender(<SettingsPage onClose={() => {}} />);
    context.health = { ready: true, busyRestarting: false, restartMessage: null };
    view.rerender(<SettingsPage onClose={() => {}} />);

    await waitFor(() => {
      expect(runtime.llmModels).toHaveBeenCalledTimes(2);
    });
  });
});

describe("SettingsPage: состояние модели", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    context.health = { ready: true, busyRestarting: false, restartMessage: null };
    runtime.llmModels.mockResolvedValue(catalog());
  });

  it("рисует секцию состояния над каталогом с индикатором и кнопкой перезапуска", async () => {
    render(<SettingsPage onClose={() => {}} />);

    expect(screen.getByText("СОСТОЯНИЕ МОДЕЛИ")).toBeInTheDocument();
    const bar = screen.getByTestId("llm-status-bar");
    expect(bar).toHaveAttribute("role", "status");
    expect(bar).toHaveAttribute("aria-label", "Статус локальной модели");
    expect(screen.getByText("Модель активна")).toBeInTheDocument();

    const restart = screen.getByRole("button", { name: "Перезапустить локальную модель" });
    expect(restart).toBeEnabled();

    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen3-4b")).toBeInTheDocument();
    });
  });

  it("AC-3: индикатор состояния отрисован в карточке и отражает health.ready", async () => {
    render(<SettingsPage onClose={() => {}} />);
    const bar = screen.getByTestId("llm-status-bar");

    // Индикатор лежит внутри блока статуса и не интерактивен.
    const dot = bar.querySelector<HTMLElement>("[data-ready]");
    expect(dot).not.toBeNull();
    expect(bar).toContainElement(dot!);
    expect(dot!).toHaveAttribute("aria-hidden", "true");
    expect(dot!).not.toHaveAttribute("role");
    expect(dot!).not.toHaveAttribute("aria-label");
    expect(dot!.dataset.ready).toBe("true");
    expect(dot!.className).toContain("bg-emerald-500");

    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen3-4b")).toBeInTheDocument();
    });
  });

  it("AC-3: недоступная модель — красный индикатор и человеческий текст", async () => {
    context.health = { ready: false, busyRestarting: false, restartMessage: null };
    render(<SettingsPage onClose={() => {}} />);

    const dot = screen.getByTestId("llm-status-bar").querySelector<HTMLElement>("[data-ready]");
    expect(dot!.dataset.ready).toBe("false");
    expect(dot!.className).toContain("bg-red-500");
    expect(screen.getByText("Модель недоступна")).toBeInTheDocument();
    expect(
      screen.getByText("Чат и другие AI-функции отключены. Запустите модель."),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen3-4b")).toBeInTheDocument();
    });
  });

  it("AC-3: во время перезапуска индикатор — спиннер, точки нет", async () => {
    context.health = { ready: false, busyRestarting: true, restartMessage: null };
    render(<SettingsPage onClose={() => {}} />);

    const bar = screen.getByTestId("llm-status-bar");
    expect(bar.querySelector("[data-ready]")).toBeNull();
    expect(bar.querySelector(".animate-spin")).not.toBeNull();

    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen3-4b")).toBeInTheDocument();
    });
  });

  it("активация «Перезапустить локальную модель» вызывает restartLlm", async () => {
    render(<SettingsPage onClose={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "Перезапустить локальную модель" }));
    expect(context.restartLlm).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen3-4b")).toBeInTheDocument();
    });
  });

  it("во время перезапуска кнопка состояния заблокирована", async () => {
    context.health = { ready: true, busyRestarting: true, restartMessage: null };
    render(<SettingsPage onClose={() => {}} />);

    expect(screen.getByText("Перезапуск…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Перезапустить локальную модель" })).toBeDisabled();

    await waitFor(() => {
      expect(screen.getByTestId("model-row-qwen3-4b")).toBeInTheDocument();
    });
  });
});
