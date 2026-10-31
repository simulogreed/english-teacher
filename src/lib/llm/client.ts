import { generateObject, generateText, Output } from "ai";
import { jsonrepair } from "jsonrepair";
import { z } from "zod";
import { createModel, LOCAL_LLM_TEMPERATURE } from "@/agents/shared/model";
import { logger } from "@/lib/logger";
import { createRequestTimeout, LlmRequestTimeoutError } from "@/lib/llm/requestTimeout";
import { isContextOverflowError } from "@/lib/llm/failureMessage";
import {
  quizSchema,
  quizAnalysisSchema,
  roleplayResponseSchema,
  toeflReadingSchema,
  toeflPassageSchema,
  toeflListeningBlockSchema,
  toeflListeningSchema,
  wordCardSchema,
  readingTextSchema,
  writingFeedbackSchema,
  translationSentencesSchema,
  translationCheckSchema,
  dialogueSchema,
  dialogueReplySchema,
  readerPlanSchema,
  readerChapterJsonSchema,
  readerAfterReadingSchema,
} from "@/agents/choreographer/schemas";
import type { RoleplayCompletedResponse, RoleplayContinueResponse } from "@/types/roleplay";

// ─── Клиент локальной LLM (llama-server, phase 2) ─────────────
// Все обращения к модели идут через src/agents/shared/model.ts
// на http://127.0.0.1:8081/v1. Облачных вызовов нет.

const ZOD_SCHEMAS: Record<string, object> = {
  quizSchema,
  quizAnalysisSchema,
  roleplayResponseSchema,
  toeflReadingSchema,
  toeflPassageSchema,
  toeflListeningBlockSchema,
  toeflListeningSchema,
  wordCardSchema,
  readingTextSchema,
  writingFeedbackSchema,
  translationSentencesSchema,
  translationCheckSchema,
  dialogueSchema,
  dialogueReplySchema,
  readerPlanSchema,
  readerChapterJsonSchema,
  readerAfterReadingSchema,
};

// Схемы без Zod-определения: модель отвечает текстом, парсим JSON вручную.
// toeflListeningBlockSchema намеренно НЕ входит в набор: нативный
// generateObject с ним работает стабильно (проверено живьём), а на
// текстовом пути (fallback) он получает JSON-скелет из Zod-схемы.
// Reader-схемы (F3) тоже идут нативным structured output; текстовый путь для
// них — только fallback, когда generateObject упал.
const TEXT_JSON_SCHEMAS = new Set([
  "toeflPassageSchema",
  "writingBlockSchema",
  "writingScoreSchema",
  "speakingBlockSchema",
  "speakingScoreSchema",
]);

// JSON-скелет из Zod-схемы для текстового пути: модель видит точные имена
// полей и структуру, вместо несуществующих «field names shown above».
function buildJsonSkeleton(schemaName: string): string | null {
  const schema = ZOD_SCHEMAS[schemaName];
  if (!schema) return null;
  try {
    return JSON.stringify(z.toJSONSchema(schema as never), null, 2);
  } catch {
    return null;
  }
}

function extractJSON(text: string): string {
  const trimmed = text.trim();
  const codeMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  return codeMatch ? codeMatch[1].trim() : trimmed;
}

// jsonrepair считает `’`/`'` кавычками, поэтому незакавыченное значение вида
// `"title": The Book’s Cover` обрывается на апострофе. Оборачиваем такие
// значения в кавычки; текст внутри строк не трогаем.
function quoteUnquotedValues(raw: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i];
    if (inString) {
      out += char;
      if (char === "\\") out += raw[++i] ?? "";
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char !== ":") {
      out += char;
      continue;
    }
    out += char;
    let start = i + 1;
    while (start < raw.length && /\s/.test(raw[start])) out += raw[start++];
    if (/^(["{[]|-?\d|true\b|false\b|null\b)/.test(raw.slice(start))) {
      i = start - 1;
      continue;
    }
    let end = start;
    while (end < raw.length && !/[,}\]\n]/.test(raw[end])) end++;
    const value = raw.slice(start, end).trimEnd();
    out += JSON.stringify(value);
    i = start + value.length - 1;
  }
  return out;
}

/** `jsonrepair` (+ кавычки для незакавыченных значений); null — не спасли. */
function repairJson(raw: string): Record<string, unknown> | null {
  for (const candidate of [raw, quoteUnquotedValues(raw)]) {
    try {
      return JSON.parse(jsonrepair(candidate)) as Record<string, unknown>;
    } catch {
      // пробуем следующий вариант
    }
  }
  return null;
}

function validateParsed(schemaName: string, parsed: Record<string, unknown>): void {
  const isListening = schemaName === "toeflListeningBlockSchema";
  const isSpeaking = schemaName === "speakingBlockSchema";
  const isWriting = schemaName === "writingBlockSchema";
  const isScore = schemaName === "writingScoreSchema" || schemaName === "speakingScoreSchema";

  if (isScore) {
    if (!parsed.scores) throw new Error(`LLM response missing 'scores' field`);
    return;
  }
  if (isSpeaking) {
    if (!parsed.speaking_question) throw new Error(`LLM response missing 'speaking_question'`);
    return;
  }
  if (isWriting) {
    if (!parsed.writing_prompt) throw new Error(`LLM response missing 'writing_prompt'`);
    return;
  }

  if (isListening) {
    const audio = parsed.audio as Record<string, unknown> | undefined;
    if (!audio?.transcript || !Array.isArray(audio.transcript) || audio.transcript.length < 2) {
      throw new Error(`LLM response missing audio.transcript array`);
    }
    return;
  }

  if (schemaName === "translationSentencesSchema" || schemaName === "translationCheckSchema") {
    // Форму пака/results проверяет sanitizeTranslationPack и панель перевода:
    // здесь требовать «paragraphs» нельзя — валидный JSON перевода всегда
    // бросал «missing paragraphs array» на текстовом пути (панель падала).
    return;
  }

  // Graded reader (F3): у этих схем нет `paragraphs[]` — текст главы приходит
  // отдельным вызовом. Проверяем только массивы, которые обещает схема.
  if (schemaName === "readerPlanSchema") {
    const chapters = parsed.chapters;
    if (!Array.isArray(chapters) || chapters.length < 8 || chapters.length > 10) {
      throw new Error(`LLM response has invalid chapters array (expected 8-10)`);
    }
    const people = parsed.people;
    if (!Array.isArray(people) || people.length < 2 || people.length > 6) {
      throw new Error(`LLM response has invalid people array (expected 2-6)`);
    }
    return;
  }
  if (schemaName === "readerChapterJsonSchema") {
    const glossary = parsed.glossary;
    if (!Array.isArray(glossary) || glossary.length < 8 || glossary.length > 12) {
      throw new Error(`LLM response has invalid glossary array (expected 8-12)`);
    }
    const questions = parsed.questions;
    if (!Array.isArray(questions) || questions.length < 2 || questions.length > 3) {
      throw new Error(`LLM response has invalid questions array (expected 2-3)`);
    }
    return;
  }
  if (schemaName === "readerAfterReadingSchema") {
    const gapFill = parsed.gapFill;
    if (!Array.isArray(gapFill) || gapFill.length < 4 || gapFill.length > 6) {
      throw new Error(`LLM response has invalid gapFill array (expected 4-6)`);
    }
    const matching = parsed.matching;
    if (!Array.isArray(matching) || matching.length < 4 || matching.length > 6) {
      throw new Error(`LLM response has invalid matching array (expected 4-6)`);
    }
    const discussion = parsed.discussion;
    if (!Array.isArray(discussion) || discussion.length < 2 || discussion.length > 3) {
      throw new Error(`LLM response has invalid discussion array (expected 2-3)`);
    }
    return;
  }

  if (!parsed.paragraphs || !Array.isArray(parsed.paragraphs) || parsed.paragraphs.length === 0) {
    let paragraphs: string[] | undefined;
    for (const key of ["passage", "text", "content"]) {
      const v = parsed[key];
      if (typeof v === "string" && v.length > 20) {
        paragraphs = v.split(/\n{2,}/).filter(Boolean);
        break;
      }
    }
    if (paragraphs && paragraphs.length >= 2) {
      parsed.paragraphs = paragraphs;
    } else {
      throw new Error(`LLM response missing paragraphs array`);
    }
  }
}

async function generateObjectFromText(
  model: ReturnType<typeof createModel>,
  schemaName: string,
  prompt: string,
  system: string | undefined,
): Promise<unknown> {
  // Скелет схемы в системном промпте: без него промпт обещает «field names
  // shown above», которых модель не видит, и она отвечает плоским объектом.
  const skeleton = buildJsonSkeleton(schemaName);
  const formatRule = skeleton
    ? `CRITICAL: You MUST output ONLY valid JSON whose structure and field names EXACTLY match this JSON schema:\n${skeleton}\nNo markdown, no code blocks, no text before/after the JSON.`
    : `CRITICAL: You MUST output ONLY valid JSON that matches the EXACT field names shown above. No markdown, no code blocks, no text before/after the JSON.`;

  const textResult = await generateText({
    model,
    system: `${system ?? ""}\n\n${formatRule}`,
    prompt: `${prompt}\n\nRespond with ONLY valid JSON.`,
    temperature: LOCAL_LLM_TEMPERATURE,
    maxRetries: 0,
  });

  const raw = extractJSON(textResult.text);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    const repaired = repairJson(raw);
    if (!repaired) {
      throw new Error(`LLM response is not valid JSON. Raw start: ${raw.slice(0, 200)}`);
    }
    parsed = repaired;
    logger.warn("[llm]", `repaired malformed JSON (${schemaName})`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`LLM response is not a JSON object`);
  }

  validateParsed(schemaName, parsed);
  return parsed;
}

/**
 * Структурированная генерация объекта локальной моделью.
 * Для известных Zod-схем использует generateObject, для остальных —
 * JSON-текст с валидацией (как в прежнем llm-proxy).
 */
export async function llmGenerateObject<T = object>(
  modelId: string,
  schemaName: string,
  prompt: string,
  system?: string,
): Promise<T> {
  const model = createModel(modelId);
  const schema = ZOD_SCHEMAS[schemaName];

  if (!schema || TEXT_JSON_SCHEMAS.has(schemaName)) {
    return (await generateObjectFromText(model, schemaName, prompt, system)) as T;
  }

  try {
    const result = await generateObject({
      model,
      schema: schema as never,
      prompt,
      system,
      temperature: LOCAL_LLM_TEMPERATURE,
      // Один повтор на Zod-сбой: практики не должны падать с первой попытки.
      maxRetries: 1,
    } as never);
    return (result as unknown as { object: T }).object;
  } catch (err) {
    // Переполнение контекста: текстовый fallback — это второй такой же
    // большой запрос, он снова упрётся в лимит. Отдаём ошибку без повтора.
    if (isContextOverflowError(err)) throw err;
    logger.warn("[llm]", "generateObject failed, falling back to text JSON", err);
    return (await generateObjectFromText(model, schemaName, prompt, system)) as T;
  }
}

// ─── Рольплей ─────────────────────────────────────────────────

/**
 * Ответ персонажа. Дедлайн LLM_REQUEST_TIMEOUT_MS составляется с
 * пользовательским `signal`: зависший llama-server обрывается с ошибкой,
 * которую failureMessage.ts классифицирует как "timeout" («Модель не ответила
 * вовремя»), а Stop пользователя остаётся AbortError — молчаливая отмена в
 * useRoleplayChat. dispose() в finally гарантирует, что по завершённому
 * запросу дедлайн ничего не стреляет.
 */
export async function generateRoleplayResponse(
  modelId: string,
  messages: { role: string; content: string }[],
  system: string,
  signal?: AbortSignal,
): Promise<{ text: string; output: object | null }> {
  const model = createModel(modelId);
  const timeout = createRequestTimeout(signal);
  try {
    const result = await timeout.race(
      generateText({
        model,
        system,
        messages: messages as never,
        output: Output.object({ schema: roleplayResponseSchema }),
        temperature: LOCAL_LLM_TEMPERATURE,
        maxRetries: 0,
        abortSignal: timeout.signal,
      }),
    );
    return {
      text: result.text,
      output:
        (result.output as RoleplayContinueResponse | RoleplayCompletedResponse | null) ?? null,
    };
  } catch (err) {
    if (signal?.aborted) {
      // Остановка пользователя — приоритетнее дедлайна, отдаём как есть.
      throw err;
    }
    if (timeout.timedOut() && !(err instanceof LlmRequestTimeoutError)) {
      throw new LlmRequestTimeoutError();
    }
    throw err;
  } finally {
    timeout.dispose();
  }
}
