import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BootGate } from "@/components/BootGate";
import { useOfflineModel } from "@/contexts/ModelContext";

/**
 * BootGate различает два вида сбоя: БД (без неё приложение не показать —
 * только повтор) и модель (история, словарь, планы и профиль локальные,
 * доступен путь «Продолжить без модели», а флаг отдаётся в OfflineModelProvider,
 * через который ModelContext помечает модель недоступной).
 */

const runtime = vi.hoisted(() => ({
  initLocalDatabase: vi.fn(),
  llmEnsure: vi.fn(),
  onLlmProgress: vi.fn(),
  getStoredModelId: vi.fn(),
}));

vi.mock("@/lib/db/init", () => ({
  initLocalDatabase: runtime.initLocalDatabase,
}));

vi.mock("@/lib/llmRuntime", () => ({
  llmEnsure: runtime.llmEnsure,
  onLlmProgress: runtime.onLlmProgress,
  llmStatus: vi.fn(),
  getStoredModelId: runtime.getStoredModelId,
  DEFAULT_MODEL_ID: "qwen3-4b",
  MODEL_PREFS_KEY: "selected_model_id",
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// Тяжёлый ESM-модуль (ai-sdk): BootGate тянет ModelContext → shared/model.
vi.mock("@/agents/shared/model", () => ({ LOCAL_LLM_MODEL: "local" }));

function OfflineProbe() {
  const offline = useOfflineModel();
  return <div data-testid="offline-probe">{String(offline)}</div>;
}

describe("BootGate: сбои запуска", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runtime.onLlmProgress.mockResolvedValue(() => {});
    runtime.getStoredModelId.mockImplementation(() => localStorage.getItem("selected_model_id"));
    localStorage.removeItem("selected_model_id");
  });

  it("сбой БД показывает сообщение про базу данных и не предлагает оффлайн-путь", async () => {
    runtime.initLocalDatabase.mockRejectedValue(new Error("db disk full"));

    render(
      <BootGate>
        <div>app content</div>
      </BootGate>,
    );

    await waitFor(() => {
      expect(screen.getByText("Не удалось запустить локальную базу данных")).toBeInTheDocument();
    });
    // Заголовок про ИИ не подменяет причину, а оффлайн-пути у БД нет.
    expect(screen.queryByText("Не удалось запустить локальный ИИ")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Продолжить без модели" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Повторить" })).toBeInTheDocument();
    expect(screen.queryByText("app content")).not.toBeInTheDocument();
  });

  it("сбой модели показывает сообщение про ИИ и кнопку «Продолжить без модели»", async () => {
    runtime.initLocalDatabase.mockResolvedValue(undefined);
    runtime.llmEnsure.mockRejectedValue(new Error("llama-server exited"));

    render(
      <BootGate>
        <div>app content</div>
      </BootGate>,
    );

    await waitFor(() => {
      expect(screen.getByText("Не удалось запустить локальный ИИ")).toBeInTheDocument();
    });
    expect(
      screen.queryByText("Не удалось запустить локальную базу данных"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Повторить" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Продолжить без модели" })).toBeInTheDocument();
    expect(screen.queryByText("app content")).not.toBeInTheDocument();
  });

  it("«Продолжить без модели» рендерит приложение с флагом offline в контексте", async () => {
    runtime.initLocalDatabase.mockResolvedValue(undefined);
    runtime.llmEnsure.mockRejectedValue(new Error("llama-server exited"));
    const user = userEvent.setup();

    render(
      <BootGate>
        <div>app content</div>
        <OfflineProbe />
      </BootGate>,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Продолжить без модели" })).toBeInTheDocument();
    });
    // До продолжения приложение не отдано.
    expect(screen.queryByText("app content")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Продолжить без модели" }));

    expect(screen.getByText("app content")).toBeInTheDocument();
    // ModelContext читает этот флаг и помечает модель недоступной (ready=false).
    expect(screen.getByTestId("offline-probe")).toHaveTextContent("true");
  });

  it("успешный запуск отдаёт приложение без оффлайн-флага", async () => {
    runtime.initLocalDatabase.mockResolvedValue(undefined);
    runtime.llmEnsure.mockResolvedValue(undefined);

    render(
      <BootGate>
        <div>app content</div>
        <OfflineProbe />
      </BootGate>,
    );

    await waitFor(() => {
      expect(screen.getByText("app content")).toBeInTheDocument();
    });
    expect(screen.getByTestId("offline-probe")).toHaveTextContent("false");
  });

  it("llmEnsure получает выбранную модель из localStorage", async () => {
    localStorage.setItem("selected_model_id", "gemma4-e4b");
    runtime.initLocalDatabase.mockResolvedValue(undefined);
    runtime.llmEnsure.mockResolvedValue(undefined);

    render(
      <BootGate>
        <div>app content</div>
      </BootGate>,
    );

    await waitFor(() => {
      expect(screen.getByText("app content")).toBeInTheDocument();
    });
    expect(runtime.llmEnsure).toHaveBeenCalledWith("gemma4-e4b");
    localStorage.removeItem("selected_model_id");
  });

  it("кнопка «Повторить» при сбое модели запускает llmEnsure заново", async () => {
    runtime.initLocalDatabase.mockResolvedValue(undefined);
    runtime.llmEnsure.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(undefined);
    const user = userEvent.setup();

    render(
      <BootGate>
        <div>app content</div>
      </BootGate>,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Повторить" })).toBeInTheDocument();
    });
    expect(runtime.llmEnsure).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Повторить" }));

    await waitFor(() => {
      expect(screen.getByText("app content")).toBeInTheDocument();
    });
    expect(runtime.llmEnsure).toHaveBeenCalledTimes(2);
  });

  it("этап model-verify показывает прогресс-бар, а не бесконечный спиннер", async () => {
    runtime.initLocalDatabase.mockResolvedValue(undefined);
    // llmEnsure висит на проверке — пока он не завершится, BootGate на экране прогресса.
    runtime.llmEnsure.mockImplementation(() => new Promise(() => {}));
    let reportProgress: ((p: { stage: string; downloaded: number; total: number }) => void) | null =
      null;
    runtime.onLlmProgress.mockImplementation((cb: typeof reportProgress) => {
      reportProgress = cb;
      return Promise.resolve(() => {});
    });

    render(
      <BootGate>
        <div>app content</div>
      </BootGate>,
    );

    await waitFor(() => expect(reportProgress).not.toBeNull());
    act(() => {
      reportProgress!({
        stage: "model-verify",
        downloaded: 2_000_000_000,
        total: 4_977_171_584,
      });
    });

    expect(screen.getByText("Проверяем целостность модели…")).toBeInTheDocument();
    // MB-счётчик с процентами доказывает, что показан бар, а не спиннер.
    expect(screen.getByText(/1907 MB \/ 4747 MB · 40%/)).toBeInTheDocument();
    expect(document.querySelector(".animate-spin")).toBeNull();
  });

  it("после ready позднее событие прогресса не возвращает экран загрузки", async () => {
    runtime.initLocalDatabase.mockResolvedValue(undefined);
    runtime.llmEnsure.mockResolvedValue(undefined);
    let reportProgress: ((p: { stage: string; downloaded: number; total: number }) => void) | null =
      null;
    runtime.onLlmProgress.mockImplementation((cb: typeof reportProgress) => {
      reportProgress = cb;
      return Promise.resolve(() => {});
    });

    render(
      <BootGate>
        <div>app content</div>
      </BootGate>,
    );

    await waitFor(() => expect(screen.getByText("app content")).toBeInTheDocument());
    await waitFor(() => expect(reportProgress).not.toBeNull());

    // Так приходит скачивание модели из Настроек: событие model-verify попадает
    // в тот же слушатель. Оно не должно накрыть уже работающее приложение.
    act(() => {
      reportProgress!({
        stage: "model-verify",
        downloaded: 2_019_377_600,
        total: 2_019_377_600,
      });
    });

    expect(screen.getByText("app content")).toBeInTheDocument();
    expect(screen.queryByText("Проверяем целостность модели…")).not.toBeInTheDocument();
  });
});
