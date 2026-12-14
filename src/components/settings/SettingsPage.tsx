import { useCallback, useEffect, useRef, useState } from "react";
import { llmModels, llmModelDelete, type LlmModelInfo } from "@/lib/llmRuntime";
import { useModelContext } from "@/contexts/ModelContext";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LlmStatusBar } from "@/components/settings/LlmStatusBar";
import { logger } from "@/lib/logger";

/**
 * Настройки локальной LLM: каталог моделей (выбор/скачивание/удаление).
 *
 * Каталог приходит из Rust (`llm_models`); выбор перезапускает сервер через
 * `selectModel` (ModelContext). Скачивание большой модели (~2–5 ГБ) идёт в
 * фоне: состояние и прогресс живут в ModelContext, поэтому не теряются при
 * уходе с экрана настроек и возвращении.
 */

const LOG_SCOPE = "settings-models";

/** Токены контекста → «64K» (для строки модели в настройках). */
function formatContext(tokens: number): string {
  return tokens >= 1024 ? `${Math.round(tokens / 1024)}K` : `${tokens}`;
}

function formatGiB(bytes: number): string {
  return `${(bytes / 1073741824).toFixed(1)} ГБ`;
}

interface SettingsPageProps {
  onClose: () => void;
}

export function SettingsPage({ onClose }: SettingsPageProps) {
  const { selectedModelId, selectModel, health, download, downloadError, downloadModel } =
    useModelContext();
  const [models, setModels] = useState<LlmModelInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Модель, которую удаляем (после подтверждения). */
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const busyRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setModels(await llmModels());
      setError(null);
    } catch (err) {
      logger.error(LOG_SCOPE, "Не удалось получить каталог моделей", err);
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await llmModels();
        if (!cancelled) {
          setModels(list);
          setError(null);
        }
      } catch (err) {
        logger.error(LOG_SCOPE, "Не удалось получить каталог моделей", err);
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Скачивание: состояние в ModelContext (переживает закрытие настроек);
  // здесь только перечитываем каталог по завершении.
  const handleDownload = useCallback(
    async (id: string) => {
      await downloadModel(id);
      await refresh();
    },
    [downloadModel, refresh],
  );

  // Смена модели перезапускает сервер в фоне (selectModel → busyRestarting):
  // по завершении перечитываем каталог, иначе бейдж «запущена» останется
  // на старой строке до ухода с экрана и возврата.
  const wasRestartingRef = useRef(false);
  useEffect(() => {
    if (wasRestartingRef.current && !health.busyRestarting) void refresh();
    wasRestartingRef.current = health.busyRestarting;
  }, [health.busyRestarting, refresh]);

  const handleDelete = useCallback(
    async (id: string) => {
      setDeletingId(null);
      if (busyRef.current) return;
      busyRef.current = true;
      try {
        await llmModelDelete(id);
        await refresh();
      } catch (err) {
        logger.error(LOG_SCOPE, "Удаление модели не удалось", err);
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyRef.current = false;
      }
    },
    [refresh],
  );

  const busy = health.busyRestarting || download !== null;
  const displayError = error ?? downloadError;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      {/* Шапка — по образцу StudentProfileView */}
      <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb]">
        <div className="flex items-center gap-2">
          <button
            onClick={onClose}
            aria-label="Назад"
            className="w-[28px] h-[28px] rounded-lg border border-[#ebebeb] flex items-center justify-center text-[#6b6b67] hover:bg-[#f5f5f5] hover:text-[#1a1a18] transition-colors shrink-0"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </button>
          <div>
            <h1 className="text-[14px] font-semibold tracking-[-0.01em]">Настройки</h1>
            <p className="text-[11px] text-[#a0a09b] leading-tight">
              Локальная модель и её управление
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[720px] mx-auto px-4 py-6 flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <div className="text-[11px] text-[#a0a09b] tracking-[0.07em] font-medium">
              СОСТОЯНИЕ МОДЕЛИ
            </div>
            <LlmStatusBar />
          </div>

          <div className="flex flex-col gap-3">
            <div className="text-[11px] text-[#a0a09b] tracking-[0.07em] font-medium">
              ЛОКАЛЬНАЯ МОДЕЛЬ
            </div>

            {displayError && (
              <div
                role="alert"
                className="text-[12.5px] text-[#b00] bg-[#fff5f5] border border-[#f0c0c0] rounded-xl p-3 break-words"
              >
                {displayError}
              </div>
            )}

            {models === null && !displayError && (
              <div className="text-[13px] text-[#a0a09b] animate-pulse">Загружаем каталог…</div>
            )}

            {models !== null && models.length === 0 && (
              <div className="text-[13px] text-[#a0a09b]">Каталог моделей пуст.</div>
            )}

            {models?.map((m) => {
              const isSelected = m.id === selectedModelId;
              const isDownloading = download?.modelId === m.id;
              const downloadProgress = isDownloading ? (download?.progress ?? null) : null;
              const pct =
                downloadProgress && downloadProgress.total > 0
                  ? Math.min(
                      100,
                      Math.floor((downloadProgress.downloaded / downloadProgress.total) * 100),
                    )
                  : null;
              return (
                <div
                  key={m.id}
                  data-testid={`model-row-${m.id}`}
                  className={`border rounded-2xl p-4 transition-colors ${
                    isSelected ? "border-[#1a1a1a] bg-[#fafafa]" : "border-[#ebebeb]"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="radio"
                      name="local-model"
                      id={`model-${m.id}`}
                      checked={isSelected}
                      disabled={busy}
                      onChange={() => selectModel(m.id)}
                      className="mt-1 shrink-0"
                      aria-label={`Выбрать модель ${m.label}`}
                    />
                    <div className="flex-1 min-w-0">
                      <label
                        htmlFor={`model-${m.id}`}
                        className="block text-[13.5px] font-medium text-[#1a1a1a] cursor-pointer"
                      >
                        {m.label}
                        {m.isDefault && (
                          <span className="ml-2 text-[10.5px] font-normal px-1.5 py-0.5 rounded-md bg-[#f2f2f2] text-[#6b6b67]">
                            по умолчанию
                          </span>
                        )}
                        {m.isActive && (
                          <span className="ml-2 text-[10.5px] font-normal px-1.5 py-0.5 rounded-md bg-[#e8f5e9] text-[#2e7d32]">
                            запущена
                          </span>
                        )}
                      </label>
                      <div className="text-[12px] text-[#6b6b67] mt-0.5 leading-snug">
                        {m.description}
                      </div>
                      <div className="text-[11.5px] text-[#a0a09b] mt-1 tabular-nums">
                        {m.installed
                          ? `Установлена · ${formatGiB(m.installedBytes || m.bytes)}`
                          : `Не установлена · ${formatGiB(m.bytes)}`}
                        {typeof m.contextTokens === "number" && m.contextTokens > 0
                          ? ` · контекст ${formatContext(m.contextTokens)}`
                          : ""}
                      </div>

                      {isDownloading && (
                        <div className="mt-2">
                          <div className="h-1.5 w-full bg-[#e8e8e8] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#1a1a1a] rounded-full transition-all duration-300"
                              style={{ width: `${pct ?? 0}%` }}
                            />
                          </div>
                          <div className="mt-1 text-[11px] text-[#888] tabular-nums">
                            {downloadProgress
                              ? `${formatGiB(downloadProgress.downloaded)} / ${formatGiB(downloadProgress.total)}${
                                  pct !== null ? ` · ${pct}%` : ""
                                }`
                              : "Скачиваем…"}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!m.installed && (
                        <button
                          type="button"
                          onClick={() => void handleDownload(m.id)}
                          disabled={busy}
                          className="px-2.5 py-1 text-[12px] rounded-lg bg-[#1a1a1a] text-white hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          Скачать
                        </button>
                      )}
                      {m.installed && (
                        <button
                          type="button"
                          onClick={() => setDeletingId(m.id)}
                          disabled={busy || m.isActive}
                          title={m.isActive ? "Модель сейчас запущена" : undefined}
                          className="px-2.5 py-1 text-[12px] rounded-lg border border-[#e8e8e8] text-[#b00] hover:bg-[#fff5f5] disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          Удалить
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            <div className="text-[11.5px] text-[#a0a09b] leading-relaxed mt-1">
              Модель работает только на этом устройстве — данные никуда не отправляются. Выбранная
              модель запускается при старте приложения и автоматически освобождает память при его
              закрытии.
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={deletingId !== null}
        title="Удалить модель?"
        message="Файл модели будет удалён с диска. При следующем выборе его придётся скачать заново."
        confirmLabel="Удалить"
        onConfirm={() => deletingId && void handleDelete(deletingId)}
        onCancel={() => setDeletingId(null)}
      />
    </div>
  );
}
