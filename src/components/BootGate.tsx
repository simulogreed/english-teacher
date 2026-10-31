import { useEffect, useRef, useState, type ReactNode } from "react";
import { initLocalDatabase } from "@/lib/db/init";
import { type UnlistenFn } from "@tauri-apps/api/event";
import { llmEnsure, getStoredModelId, onLlmProgress, type LlmProgress } from "@/lib/llmRuntime";
import { OfflineModelProvider } from "@/contexts/ModelContext";
import { logger } from "@/lib/logger";

type BootStage =
  "db" | "model-download" | "model-verify" | "model-ready" | "server-start" | "ready" | "error";

/** Какой этап упал: локальная БД или запуск модели/llama-server. */
type BootErrorKind = "db" | "model";

const STAGE_TEXT: Record<string, string> = {
  db: "Подготавливаем локальную базу…",
  "model-download": "Скачиваем локальную модель…",
  "model-verify": "Проверяем целостность модели…",
  "model-ready": "Модель готова",
  "server-start": "Запускаем локальный ИИ…",
  ready: "Готово!",
};

const LOG_SCOPE = "boot";

function formatMb(bytes: number): string {
  return `${(bytes / 1048576).toFixed(0)} MB`;
}

interface BootState {
  stage: BootStage;
  /** Причина падения stage==="error"; для model-ошибок доступен оффлайн-путь. */
  errorKind?: BootErrorKind;
  progress?: LlmProgress;
  error?: string;
}

/**
 * Ворота запуска: сначала локальная БД, затем модель/llama-server
 * (при первом запуске — скачивание ~2.4 ГБ). Показывает экран прогресса;
 * после llmEnsure отдаёт children (готовое приложение).
 *
 * Сбой модели не блокирует приложение: история, словарь, планы, экзамены
 * и профиль — локальные, поэтому доступна кнопка «Продолжить без модели»
 * (AI-функции помечаются недоступными через OfflineModelProvider).
 * Сбой БД, напротив, оставляет только повтор — без базы нечего показывать.
 */
export function BootGate({ children }: { children: ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BootState>({ stage: "db" });
  const [offlineModel, setOfflineModel] = useState(false);
  // Ворота одноразовые: пока идёт запуск, события прогресса двигают экран;
  // после ready/error они игнорируются — иначе скачивание модели из Настроек
  // присылает свой model-verify в этот же слушатель и накрывает приложение
  // экраном загрузки, который больше никогда не сменится (model-ready шлёт
  // только boot-путь).
  const settledRef = useRef(false);

  useEffect(() => {
    let unlisten: UnlistenFn | null = null;
    let cancelled = false;
    settledRef.current = false;

    onLlmProgress((p) => {
      if (cancelled || settledRef.current) return;
      setState({ stage: (p.stage as BootStage) ?? "server-start", progress: p });
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });

    (async () => {
      setState({ stage: "db" });
      try {
        await initLocalDatabase();
      } catch (err) {
        logger.error(LOG_SCOPE, "Не удалось инициализировать локальную БД", err);
        if (!cancelled) {
          settledRef.current = true;
          setState({
            stage: "error",
            errorKind: "db",
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }
      try {
        await llmEnsure(getStoredModelId());
        if (!cancelled) {
          settledRef.current = true;
          setState({ stage: "ready" });
        }
      } catch (err) {
        logger.error(LOG_SCOPE, "Не удалось запустить локальную LLM", err);
        if (!cancelled) {
          settledRef.current = true;
          setState({
            stage: "error",
            errorKind: "model",
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    })();

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [attempt]);

  if (state.stage === "ready" || offlineModel) {
    return <OfflineModelProvider offline={offlineModel}>{children}</OfflineModelProvider>;
  }

  const { progress } = state;
  const isError = state.stage === "error";
  const isModelError = isError && state.errorKind === "model";
  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.floor((progress.downloaded / progress.total) * 100))
      : null;

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#fafafa] p-6">
      <div className="max-w-md w-full text-center">
        <div className="text-[22px] font-semibold text-[#1a1a1a] mb-1">English Teacher</div>
        <div className="text-[13px] text-[#888] mb-6">
          Учебный ассистент · работает полностью офлайн
        </div>

        {isError ? (
          <div>
            <div className="text-[14px] font-medium text-[#1a1a1a] mb-2">
              {state.errorKind === "db"
                ? "Не удалось запустить локальную базу данных"
                : "Не удалось запустить локальный ИИ"}
            </div>
            <div className="text-[12.5px] text-[#6b6b67] mb-3">
              {state.errorKind === "db"
                ? "Хранилище чатов, словаря и прогресса недоступно — приложение не может продолжить работу."
                : "Модель или её сервер не запустились. История, словарь, планы и профиль — локальные и работают без модели."}
            </div>
            <div className="text-[12px] text-[#b00] break-all max-h-40 overflow-auto text-left bg-white border border-[#eee] rounded-lg p-3">
              {state.error}
            </div>
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                onClick={() => setAttempt((a) => a + 1)}
                className="px-5 py-2 text-[13px] rounded-lg bg-[#1a1a1a] text-white hover:opacity-90"
              >
                Повторить
              </button>
              {isModelError && (
                <button
                  onClick={() => setOfflineModel(true)}
                  className="px-5 py-2 text-[13px] rounded-lg bg-white border border-[#ddd] text-[#1a1a1a] hover:bg-[#f5f5f5]"
                >
                  Продолжить без модели
                </button>
              )}
            </div>
          </div>
        ) : (
          <div>
            <div className="text-[13px] text-[#555] mb-3">
              {progress?.message || STAGE_TEXT[state.stage] || "Запуск…"}
            </div>

            {(state.stage === "model-download" || state.stage === "model-verify") && progress ? (
              <div>
                <div className="h-2 w-full bg-[#e8e8e8] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#1a1a1a] rounded-full transition-all duration-300"
                    style={{ width: `${pct ?? 0}%` }}
                  />
                </div>
                <div className="mt-2 text-[12px] text-[#888] tabular-nums">
                  {formatMb(progress.downloaded)} / {formatMb(progress.total)}
                  {pct !== null ? ` · ${pct}%` : ""}
                </div>
                <div className="mt-3 text-[11px] text-[#aaa]">
                  При первом запуске скачивается офлайн-модель (~2.4 ГБ).
                </div>
              </div>
            ) : (
              <div className="flex justify-center">
                <div className="w-6 h-6 border-2 border-[#e8e8e8] border-t-[#1a1a1a] rounded-full animate-spin" />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
