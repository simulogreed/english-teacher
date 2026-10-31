/**
 * Пользовательские сообщения о сбоях локальной модели.
 *
 * Сырые ошибки транспорта («fetch failed», «TypeError: ...») пользователю
 * ничего не говорят, а строковый поиск «429»/«402» бессмыслен для локального
 * llama-server. Здесь причина сбоя переводится на понятную фразу, а сырые
 * детали остаются в logger (см. хуки чата и RoleplayChat).
 */

export type LlmFailureKind =
  "unreachable" | "timeout" | "unusable-reply" | "context-overflow" | "lesson-quality" | "unknown";

const UNREACHABLE_RE =
  /fetch failed|failed to fetch|econnrefused|enotfound|econnreset|epipe|enetunreach|networkerror|network request failed|load failed|socket hang up/i;
const TIMEOUT_RE = /timeout|timed out|etimedout|deadline exceeded/i;
const UNUSABLE_REPLY_RE =
  /not valid json|invalid json|empty llm response|missing '|response is not a|unusable|invalid prompt/i;

const CONTEXT_OVERFLOW_RE =
  /exceeds the available context size|context size|prompt is too long|too many tokens|n_ctx|context length/i;

/** Урок отброшен проверкой качества (`LessonQualityError`, F6). */
const LESSON_QUALITY_RE = /Не удалось собрать корректный урок|lesson quality/i;

const OVERFLOW_MAX_DEPTH = 4;

/** Ищет текст переполнения в цепочке cause/responseBody/errors, не только сверху. */
function matchesOverflow(value: unknown, depth: number): boolean {
  if (value == null || depth > OVERFLOW_MAX_DEPTH) return false;
  if (typeof value === "string") return CONTEXT_OVERFLOW_RE.test(value);
  if (typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (typeof record.message === "string" && CONTEXT_OVERFLOW_RE.test(record.message)) return true;
  for (const key of ["responseBody", "cause", "error", "lastError"] as const) {
    if (matchesOverflow(record[key], depth + 1)) return true;
  }
  return (
    Array.isArray(record.errors) && record.errors.some((item) => matchesOverflow(item, depth + 1))
  );
}

/**
 * Переполнение контекста llama-server. Такую ошибку нельзя лечить повтором:
 * сообщение-nudge или fallback-вызов отправляет тот же (или больший) запрос и
 * снова упирается в лимит. Retry-обёртки обязаны пропускать ровно одну попытку.
 *
 * Ошибка приходит обёрнутой по-разному (AI SDK `APICallError` кладёт тело в
 * `responseBody`, провайдер — в `cause`, часть ошибок — в `errors`), поэтому
 * смотрим всю цепочку, а не только `message`.
 */
export function isContextOverflowError(error: unknown): boolean {
  return matchesOverflow(error, 0);
}

/** К какому классу сбоев относится ошибка обращения к модели. */
export function classifyLlmFailure(error: unknown): LlmFailureKind {
  if (!(error instanceof Error)) return "unknown";
  // Переполнение первым: его текст («prompt is too long») иначе уходит в
  // unusable-reply/unknown, и пользователь видит generic «попробуйте ещё раз»,
  // хотя повтор не поможет — нужен новый урок/очистка истории.
  if (matchesOverflow(error, 0)) return "context-overflow";
  // Проверка качества урока: повтор здесь как раз помогает — урок генерируется
  // заново, поэтому текст отличается от generic «попробуйте ещё раз».
  if (LESSON_QUALITY_RE.test(error.message)) return "lesson-quality";
  if (UNREACHABLE_RE.test(error.message)) return "unreachable";
  if (TIMEOUT_RE.test(error.message)) return "timeout";
  if (UNUSABLE_REPLY_RE.test(error.message)) return "unusable-reply";
  return "unknown";
}

const FAILURE_TEXT: Record<LlmFailureKind, string> = {
  unreachable:
    "Не удалось связаться с локальной моделью. Убедитесь, что llama-server запущен, и повторите попытку.",
  timeout: "Модель не ответила вовремя. Попробуйте ещё раз.",
  "unusable-reply": "Модель вернула нечитаемый ответ. Попробуйте переформулировать запрос.",
  "context-overflow":
    "Разговор слишком длинный для локальной модели. Начните новый урок или очистите историю.",
  "lesson-quality":
    "Модель выдала урок с фактическими ошибками. Нажмите „Повторить“ — урок будет сгенерирован заново.",
  unknown: "Не удалось получить ответ модели. Попробуйте ещё раз.",
};

/** Понятное пользователю сообщение о сбое (по-русски, без сырых деталей). */
export function describeLlmFailure(error: unknown): string {
  return FAILURE_TEXT[classifyLlmFailure(error)];
}
