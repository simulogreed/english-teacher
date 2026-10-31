/**
 * Бюджет контекста локальной модели: оценка токенов и усечение истории.
 *
 * Раньше UI-история уходила в `createAgentUIStream` целиком, и на длинном чате
 * llama-server отвечал 400 «exceeds the available context size». Окно
 * `MAX_CHAT_HISTORY` живёт только внутри инструмента `chat` и на транспорт не
 * влияет. `/tokenize` в рантайме не используем (сервер спит), поэтому оценка —
 * консервативная, по числу символов.
 *
 * Модуль чистый: без I/O, без знания о статусе сервера.
 */

/** Часть UI-сообщения, из которой берётся текст для оценки. */
export interface BudgetPart {
  type?: string;
  text?: unknown;
  input?: unknown;
  args?: unknown;
  output?: unknown;
  result?: unknown;
  data?: unknown;
  errorText?: unknown;
}

/** Минимум, который нужно знать о сообщении, чтобы посчитать его стоимость. */
export interface BudgetMessage {
  role: string;
  content?: unknown;
  parts?: ReadonlyArray<BudgetPart>;
}

export interface FitHistoryOptions {
  budgetTokens: number;
  /** Индексы (или сами объекты) сообщений, которые нельзя выбросить. */
  protect?: ReadonlyArray<number | BudgetMessage>;
}

/**
 * Калибровка по `POST /tokenize` локального llama-server (Qwen3-4B Q4_K_M):
 * на живом русском тексте ~2.8–3.4 симв./токен, на английском ~5.3. Берём
 * заметно ниже измеренного, чтобы оценка была НЕ меньше реальных токенов.
 */
const LATIN_CHARS_PER_TOKEN = 3.5;
const CYRILLIC_CHARS_PER_TOKEN = 1.85;
/** Общий запас на недооценку (JSON, цифры, пунктуация, служебные токены). */
const TOKEN_SAFETY_MULTIPLIER = 1.17;
/** Служебные токены на сообщение: роль, разделители, обёртка. */
const MESSAGE_OVERHEAD_TOKENS = 4;

/** Пометка, что текст сообщения обрезан по бюджету. */
export const TRUNCATION_MARKER = " …[обрезано]";

/** Контекст по умолчанию, если `llm_status` недоступен (нижняя полка llm.rs). */
export const FALLBACK_CONTEXT_TOKENS = 8192;
/** Резерв на system-промпт, описания инструментов и ответ модели. */
export const CONTEXT_RESERVE_TOKENS = 4096;
/** Запас бюджета истории: остаток окна делим не целиком. */
export const CONTEXT_BUDGET_RATIO = 0.85;

/**
 * Консервативная оценка токенов: не ниже реальной для смешанного текста,
 * поэтому бюджет не переполняется даже при худшей токенизации.
 */
export function estimateTokens(text: string): number {
  let latin = 0;
  let cyrillic = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) latin++;
    else cyrillic++;
  }
  return Math.ceil(
    (latin / LATIN_CHARS_PER_TOKEN + cyrillic / CYRILLIC_CHARS_PER_TOKEN) * TOKEN_SAFETY_MULTIPLIER,
  );
}

/**
 * Поля частей, которые реально уходят в промпт: JSON уроков в tool-частях
 * (`input`/`output`), вложения и ошибки инструментов.
 */
const PART_PAYLOAD_KEYS = ["input", "args", "output", "result", "data", "errorText"] as const;

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    // Циклическая ссылка и т.п. — оценка не должна падать на истории.
    return "";
  }
}

/**
 * Текст сообщения: `content` (legacy/фикстуры), все text-части и JSON
 * tool/data-частей. Без последних история из уроков оценивалась как «маленькая»
 * (JSON 4–7 КБ на урок), бюджет не резал ничего, и llama-server получал 18k
 * токенов при ctx 16384.
 */
export function messageText(message: BudgetMessage): string {
  const chunks: string[] = [];
  if (typeof message.content === "string") chunks.push(message.content);
  if (Array.isArray(message.parts)) {
    for (const part of message.parts) {
      if (!part) continue;
      if (typeof part.text === "string") chunks.push(part.text);
      let hasPayload = false;
      for (const key of PART_PAYLOAD_KEYS) {
        const value = (part as Record<string, unknown>)[key];
        if (value === undefined || value === null) continue;
        const json = safeJson(value);
        if (!json) continue;
        chunks.push(json);
        hasPayload = true;
      }
      // Часть без знакомых полей оцениваем целиком: лучше переоценить.
      if (!hasPayload && typeof part.text !== "string") {
        const json = safeJson(part);
        if (json) chunks.push(json);
      }
    }
  }
  return chunks.join("\n");
}

function messageCost(message: BudgetMessage): number {
  return estimateTokens(messageText(message)) + MESSAGE_OVERHEAD_TOKENS;
}

/** Суммарная оценка истории — то, что сравнивается с бюджетом. */
export function estimateHistoryTokens(messages: readonly BudgetMessage[]): number {
  return messages.reduce((sum, message) => sum + messageCost(message), 0);
}

/**
 * Бюджет истории из контекста сервера; без статуса — безопасный fallback.
 * `(context - резерв) * 0.85`: остаток окна не отдаём истории целиком, иначе
 * system-промпт + описания инструментов + ответ вылезают за лимит (живой
 * прогон на ctx 16384: 17 234 токена в запросе).
 */
export function budgetForContext(contextTokens: number | null | undefined): number {
  const context =
    typeof contextTokens === "number" && Number.isFinite(contextTokens) && contextTokens > 0
      ? contextTokens
      : FALLBACK_CONTEXT_TOKENS;
  return Math.max(0, Math.floor((context - CONTEXT_RESERVE_TOKENS) * CONTEXT_BUDGET_RATIO));
}

function truncateText(text: string, maxTokens: number): string {
  if (estimateTokens(text) <= maxTokens) return text;
  const markerTokens = estimateTokens(TRUNCATION_MARKER);
  if (maxTokens <= markerTokens) return "";
  const target = maxTokens - markerTokens;
  // Самый длинный префикс, который влезает в остаток бюджета.
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimateTokens(text.slice(0, mid)) <= target) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + TRUNCATION_MARKER;
}

/** Обрезает текст сообщения до `maxTokens` (с пометкой), сохраняя форму. */
function truncateMessage<T extends BudgetMessage>(
  message: T,
  maxTokens: number,
): { message: T; cost: number } {
  const text = truncateText(messageText(message), Math.max(0, maxTokens - MESSAGE_OVERHEAD_TOKENS));
  const copy = { ...message } as T & { content?: unknown; parts?: unknown };
  if (Array.isArray(copy.parts)) {
    // Tool/data-части несут ровно тот JSON, из-за которого сообщение не влезло.
    // Оставляем усечённый текст, иначе бюджет соблюдён только на бумаге.
    copy.parts = [{ type: "text", text }];
  }
  if (typeof copy.content === "string" || !Array.isArray(copy.parts)) copy.content = text;
  return { message: copy, cost: estimateTokens(text) + MESSAGE_OVERHEAD_TOKENS };
}

/**
 * Усекает историю до бюджета, сохраняя первое user-сообщение (якорь диалога),
 * защищённые сообщения и самые свежие; середина выбрасывается.
 *
 * Одно сообщение больше бюджета не выбрасывается молча — текст обрезается с
 * пометкой `TRUNCATION_MARKER` (иначе теряется текущая реплика ученика).
 * Суммарная оценка результата не превышает `budgetTokens`.
 */
export function fitHistoryToBudget<T extends BudgetMessage>(
  messages: readonly T[],
  { budgetTokens, protect = [] }: FitHistoryOptions,
): T[] {
  const budget = Math.floor(budgetTokens);
  if (messages.length === 0 || budget <= 0) return [];

  const costs = messages.map(messageCost);

  // Якорь — первое сообщение пользователя: имя, работа, цель обучения.
  const required = new Set<number>();
  const anchor = messages.findIndex((message) => message.role === "user");
  if (anchor !== -1) required.add(anchor);
  for (const item of protect) {
    const index = typeof item === "number" ? item : messages.indexOf(item as T);
    if (index >= 0 && index < messages.length) required.add(index);
  }

  // Сначала обязательные (по порядку), затем свежие: середину дешевле выбросить.
  const order = [...required].sort((a, b) => a - b);
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!required.has(i)) order.push(i);
  }

  const kept = new Set<number>();
  const result = messages.slice();
  let used = 0;

  for (const index of order) {
    const remaining = budget - used;
    if (remaining <= MESSAGE_OVERHEAD_TOKENS) break;
    const cost = costs[index];
    if (cost <= remaining) {
      kept.add(index);
      used += cost;
      continue;
    }
    // Режем только то, что нельзя выбросить: обязательные и текущую реплику.
    const mustKeep = required.has(index) || kept.size === 0 || index === messages.length - 1;
    if (!mustKeep) continue;
    const truncated = truncateMessage(messages[index], remaining);
    result[index] = truncated.message;
    kept.add(index);
    used += truncated.cost;
  }

  return result.filter((_, index) => kept.has(index));
}
