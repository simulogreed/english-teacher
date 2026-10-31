import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

/**
 * Локальный LLM-провайдер: llama-server, запускаемый как sidecar
 * (фаза 2). OpenAI-совместимый API на 127.0.0.1 — никаких
 * облачных провайдеров.
 */
export const LOCAL_LLM_BASE_URL = "http://127.0.0.1:8081/v1";
export const LOCAL_LLM_MODEL = "local";

/**
 * Единая температура всех обращений к локальной модели (агент, инструменты,
 * одноразовые вызовы клиента). На температуре по умолчанию (~0.8) Qwen3-4B
 * «имитирует» вызов инструмента текстом вместо настоящего tool call, поэтому
 * значение держим в одной константе, чтобы оно не разъехалось по файлам.
 */
export const LOCAL_LLM_TEMPERATURE = 0.2;

let provider: ReturnType<typeof createOpenAICompatible> | null = null;

function getProvider(): ReturnType<typeof createOpenAICompatible> {
  if (!provider) {
    provider = createOpenAICompatible({
      name: "local",
      baseURL: LOCAL_LLM_BASE_URL,
      apiKey: "local",
      // llama-server (llama.cpp) поддерживает response_format json_schema —
      // без флага AI SDK отказывается от структурированного вывода.
      supportsStructuredOutputs: true,
    });
  }
  return provider;
}

export function createModel(modelId: string) {
  return getProvider().languageModel(modelId || LOCAL_LLM_MODEL);
}
