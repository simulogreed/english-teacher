import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface LlmProgress {
  stage: string;
  /** id модели каталога, к которой относится прогресс. */
  modelId: string;
  downloaded: number;
  total: number;
  message: string;
}

export interface LlmStatus {
  ready: boolean;
  running: boolean;
  modelExists: boolean;
  busy: boolean;
  modelPath: string;
  /** Какую модель каталога грузит llama-server сейчас; null — не запущен. */
  activeModelId: string | null;
  /** Размер контекста llama-server (токены) — бюджет истории чата (F1). */
  contextTokens?: number | null;
}

/** Строка каталога моделей (установлена? активна?). */
export interface LlmModelInfo {
  id: string;
  label: string;
  description: string;
  bytes: number;
  file: string;
  installed: boolean;
  installedBytes: number;
  isDefault: boolean;
  isActive: boolean;
  /** Контекст, с которым сервер запустит модель на этой машине (токены). */
  contextTokens?: number;
}

/**
 * Дефолт каталога — зеркало `DEFAULT_MODEL_ID` в src-tauri/src/llm.rs.
 * Хранится в localStorage `selected_model_id` (см. ModelContext).
 */
export const DEFAULT_MODEL_ID = "qwen3-4b";

/** Ключ localStorage с выбранной моделью. */
export const MODEL_PREFS_KEY = "selected_model_id";

/** Выбранная модель из localStorage; null — ещё не выбиралась. */
export function getStoredModelId(): string | null {
  return localStorage.getItem(MODEL_PREFS_KEY);
}

/** Гарантирует наличие модели `modelId` (null → дефолт) и запущенный llama-server. */
export function llmEnsure(modelId?: string | null): Promise<void> {
  return invoke("llm_ensure", { modelId: modelId ?? null });
}

export function llmStatus(): Promise<LlmStatus> {
  return invoke("llm_status");
}

/**
 * Контекст llama-server в токенах для бюджета истории (F1). null — статус
 * недоступен (не-Tauri окружение, сбой IPC): вызывающий берёт fallback.
 */
export async function getContextTokens(): Promise<number | null> {
  try {
    return (await llmStatus()).contextTokens ?? null;
  } catch {
    return null;
  }
}

/** Каталог моделей: что установлено, что активно. */
export function llmModels(): Promise<LlmModelInfo[]> {
  return invoke("llm_models");
}

/** Скачивает модель каталога (не запускает). */
export function llmModelDownload(modelId: string): Promise<void> {
  return invoke("llm_model_download", { modelId });
}

/** Удаляет файл модели; активную — нельзя. */
export function llmModelDelete(modelId: string): Promise<void> {
  return invoke("llm_model_delete", { modelId });
}

export function onLlmProgress(cb: (p: LlmProgress) => void): Promise<UnlistenFn> {
  return listen<LlmProgress>("llm-progress", (event) => cb(event.payload));
}
