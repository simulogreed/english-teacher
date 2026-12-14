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
  toeflPassageTextSchema,
  toeflBasicQuestionsSchema,
  toeflVocabularyQuestionSchema,
  toeflInsertQuestionSchema,
  toeflProseSummarySchema,
  toeflListeningBlockSchema,
  toeflListeningSchema,
  toeflListeningAudioSchema,
  toeflListeningQuestionsSchema,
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
  toeflPassageTextSchema,
  toeflBasicQuestionsSchema,
  toeflVocabularyQuestionSchema,
  toeflInsertQuestionSchema,
  toeflProseSummarySchema,
  toeflListeningBlockSchema,
  toeflListeningSchema,
  toeflListeningAudioSchema,
  toeflListeningQuestionsSchema,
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
  "toeflListeningAudioSchema",
  "toeflListeningQuestionsSchema",
  "toeflPassageTextSchema",
  "toeflBasicQuestionsSchema",
  "toeflVocabularyQuestionSchema",
  "toeflInsertQuestionSchema",
  "toeflProseSummarySchema",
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

/**
 * Признаки ОБОРВАННОГО JSON.
 *
 * Локальная модель (3B–4B) на TOEFL-материале регулярно обрывает ответ
 * на середине: заканчивает 8 вопросов вместо 10 или не дописывает
 * закрывающую скобку. `jsonrepair` такой обрыв «лечит» — и молча
 * превращает его в СЕМАНТИЧЕСКИ неверный объект (например, вопрос с
 * одним вариантом ответа вместо четырёх). Раньше такой ответ уходил
 * на экран ученика, и тот видел сломанный вопрос.
 *
 * Проверяем только СУЩЕСТВЕННОЕ: закрыты ли скобки и не оборвана ли
 * строка. Мелкие огрехи (лишняя запятая перед `]`, незакрытый массив
 * `options`) jsonrepair чинит БЕЗ ПОТЕРИ СМЫСЛА — их пропускаем, а
 * результат ремонта проверяем смысловой валидацией (validateParsed).
 *
 * ВАЖНО: проверка НЕ заменяет смысловую валидацию результата.
 */
export function looksTruncatedJson(raw: string): boolean {
  const text = raw.trim();
  if (!text) return true;

  // 1) Баланс скобок/кавычек. Идём посимвольно: внутри строк скобки не считаем.
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (inString) {
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") depth--;
    if (depth < 0) return true; // лишняя закрывающая — тоже мусор
  }
  // Незакрытая строка ИЛИ незакрытые скобки → ответ оборван.
  if (inString) return true;
  if (depth !== 0) return true;

  // 2) Ответ должен быть объектом (а не массивом/числом/строкой).
  if (!text.startsWith("{")) return true;

  return false;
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
    // Вопросы блока тоже проверяем: экран Listening рисует варианты
    // ответа из options, а правильные ответы читает из correct_ids.
    // Блок с вопросом без четырёх опций или с чужим correct_ids ломал
    // подсчёт баллов (вариант «C» без «D» просто нечего было нажать).
    const questions = parsed.questions;
    if (!Array.isArray(questions) || questions.length === 0) {
      throw new Error("LLM response has no questions array (Listening block)");
    }
    for (const q of questions as Record<string, unknown>[]) {
      const opts = q?.options as unknown;
      if (!Array.isArray(opts) || opts.length !== 4) {
        throw new Error(
          `LLM response: Listening question must have exactly 4 options (got ${
            Array.isArray(opts) ? opts.length : "none"
          })`,
        );
      }
      const correct = q?.correct_ids;
      if (!Array.isArray(correct) || correct.length === 0) {
        throw new Error("LLM response: Listening question has no correct_ids");
      }
      const selectCount = q?.select_count;
      if (selectCount !== 1 && selectCount !== 2) {
        throw new Error(
          `LLM response: Listening question has invalid select_count (${String(selectCount)})`,
        );
      }
      if (selectCount === 2 && correct.length !== 2) {
        throw new Error(
          `LLM response: multi-select Listening question needs 2 correct_ids (got ${correct.length})`,
        );
      }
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

  // TOEFL Reading (toeflPassageSchema): без проверки массива questions
  // модель могла прислать пассаж с 8 вопросами вместо 10 или с тремя
  // вариантами ответа вместо четырёх — и это молча проходило дальше.
  // Экран Reading рассчитан на структуру пассажа (номер вопроса, ключ
  // ответа, подсветка маркеров [A]..[D]), поэтому такой пассаж ломал
  // подсчёт баллов и навигацию.
  // TOEFL Reading, разбитая генерация: текст пассажа и вопросы приходят
  // двумя отдельными запросами. Здесь ловим грубые нарушения формы, чтобы
  // до `passageBuilder` дошёл только пригодный ответ.
  if (schemaName === "toeflListeningAudioSchema") {
    const transcript = parsed.transcript;
    if (!Array.isArray(transcript) || transcript.length < 4) {
      throw new Error(
        `LLM response: listening transcript must have at least 4 utterances (got ${
          Array.isArray(transcript) ? transcript.length : "none"
        })`,
      );
    }
    if (!Array.isArray(parsed.speakers) || parsed.speakers.length < 1) {
      throw new Error("LLM response: listening audio has no speakers");
    }
    if (typeof parsed.title !== "string" || parsed.title.trim().length === 0) {
      throw new Error("LLM response: listening audio has no title");
    }
    return;
  }

  if (schemaName === "toeflListeningQuestionsSchema") {
    const questions = parsed.questions;
    if (!Array.isArray(questions) || questions.length === 0) {
      throw new Error("LLM response: listening questions response has no questions array");
    }
    return;
  }

  if (schemaName === "toeflPassageTextSchema") {
    const paragraphs = parsed.paragraphs;
    // Абзацы модель отдаёт то строкой, то объектом {"text": "..."}; длину
    // и форму нормализует passageBuilder.ts, здесь — только грубая проверка.
    if (!Array.isArray(paragraphs) || paragraphs.length < 3) {
      throw new Error(
        `LLM response: passage text must have at least 3 paragraphs (got ${
          Array.isArray(paragraphs) ? paragraphs.length : "none"
        })`,
      );
    }
    if (typeof parsed.title !== "string" || parsed.title.trim().length === 0) {
      throw new Error("LLM response: passage text has no title");
    }
    if (typeof parsed.vocabularyWord !== "string" || parsed.vocabularyWord.trim().length === 0) {
      throw new Error("LLM response: passage text has no vocabularyWord");
    }
    if (typeof parsed.insertSentence !== "string" || parsed.insertSentence.trim().length === 0) {
      throw new Error("LLM response: passage text has no insertSentence");
    }
    return;
  }

  if (schemaName === "toeflBasicQuestionsSchema") {
    const questions = parsed.questions;
    if (!Array.isArray(questions) || questions.length !== 7) {
      throw new Error(
        `LLM response: basic questions must be exactly 7 (got ${
          Array.isArray(questions) ? questions.length : "none"
        })`,
      );
    }
    return;
  }

  if (schemaName === "toeflPassageSchema") {
    const questions = parsed.questions;
    if (!Array.isArray(questions) || questions.length === 0) {
      throw new Error("LLM response has no questions array (TOEFL passage)");
    }
    for (const q of questions as Record<string, unknown>[]) {
      if (!q || typeof q !== "object") {
        throw new Error("LLM response has malformed question in TOEFL passage");
      }
      const type = q.type as string | undefined;
      if (type === "basic" || type === "vocabulary") {
        const opts = q.options;
        if (!Array.isArray(opts) || opts.length !== 4) {
          throw new Error(
            `LLM response: question of type "${type}" must have exactly 4 options (got ${Array.isArray(opts) ? opts.length : "none"})`,
          );
        }
        const ci = q.correctIndex;
        if (typeof ci !== "number" || ci < 0 || ci > 3) {
          throw new Error(`LLM response: correctIndex out of range (got ${String(ci)})`);
        }
      } else if (type === "insert") {
        const opts = q.options;
        if (!Array.isArray(opts) || opts.length !== 4) {
          throw new Error("LLM response: insert question must have exactly 4 positions");
        }
        if (
          typeof q.correctPosition !== "string" ||
          !["A", "B", "C", "D"].includes(q.correctPosition)
        ) {
          throw new Error(
            `LLM response: insert question has invalid correctPosition (${String(q.correctPosition)})`,
          );
        }
      } else if (type === "proseSummary") {
        const opts = q.options;
        if (!Array.isArray(opts) || opts.length < 3) {
          throw new Error("LLM response: proseSummary question must have at least 3 options");
        }
        const correct = q.correctAnswers;
        if (!Array.isArray(correct) || correct.length === 0) {
          throw new Error("LLM response: proseSummary question has no correctAnswers");
        }
      } else {
        throw new Error(`LLM response: unknown question type "${String(type)}" in TOEFL passage`);
      }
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

/**
 * Бюджет ответа для текстового JSON-пути.
 *
 * Локальная модель на «сложном» задании (TOEFL-пассаж, essay) иногда
 * зацикливается и генерирует десятки тысяч токенов вместо нормального
 * ответа. Без потолка такой запрос висит минутами и упирается в общий
 * дедлайн. Потолок подобран так, чтобы хватало заведомо достаточному
 * ответу (10 вопросов с 4 вариантами ≈ 2500 токенов + запас).
 */
const TEXT_JSON_MAX_OUTPUT_TOKENS = 6000;

/**
 * Бюджет токенов по схеме.
 *
 * Общий потолок (6000) нужен для больших ответов (текст пассажа). Для
 * маленьких шагов (один вопрос «вставь предложение») он не нужен и
 * только ВРЕДИТ: зациклившаяся модель успевает выжечь лимит целиком
 * (минуты) вместо быстрого отказа. Поэтому у каждой схемы свой потолок.
 */
const TEXT_JSON_TOKEN_BUDGET: Record<string, number> = {
  toeflPassageTextSchema: 4000,
  toeflBasicQuestionsSchema: 2600,
  toeflVocabularyQuestionSchema: 700,
  toeflInsertQuestionSchema: 900,
  toeflProseSummarySchema: 1400,
  toeflListeningAudioSchema: 3200,
  toeflListeningQuestionsSchema: 2600,
};

function tokenBudgetFor(schemaName: string): number {
  return TEXT_JSON_TOKEN_BUDGET[schemaName] ?? TEXT_JSON_MAX_OUTPUT_TOKENS;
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
    maxOutputTokens: tokenBudgetFor(schemaName),
    // Локальная модель на длинных JSON-заданиях (пассаж, essay) периодически
    // «залипает»: повторяет фрагмент до потолка контекста и не доходит до
    // конца ответа. Штраф за повтор (frequency) и за повторное появление
    // токенов (presence) обрывают такой цикл, не мешая обычному ответу.
    frequencyPenalty: 0.4,
    presencePenalty: 0.4,
    maxRetries: 0,
  });

  // Модель упёрлась в потолок токенов — ответ заведомо оборван.
  if (textResult.finishReason === "length") {
    throw new Error(
      `LLM response truncated by the ${tokenBudgetFor(schemaName)}-token limit (${schemaName})`,
    );
  }

  const raw = extractJSON(textResult.text);

  let parsed: Record<string, unknown>;
  let repairedJson = false;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    // Ответ не разбирается как есть. Пробуем починить: локальная модель
    // часто забывает закрыть массив вариантов ответа (7 массивов `options`
    // и один `]`), и jsonrepair закрывает их корректно.
    //
    // ПОЧЕМУ это безопасно: результат ремонта проходит СМЫСЛОВУЮ
    // проверку (validateParsed ниже), которая требует ровно 10 вопросов,
    // ровно 4 варианта ответа, верный correctIndex и т.д. Именно она
    // отсекает тот случай, из-за которого ремонт был опасен: jsonrepair
    // превращал обрыв в вопрос с ОДНИМ вариантом ответа вместо четырёх,
    // и такой вопрос уезжал на экран ученика.
    //
    // Дополнительно проверяем, что ремонт не ПОТЕРЯЛ содержимое: если
    // исходный ответ структурно незавершён, но после ремонта ключевые
    // поля на месте — ремонт допустим; если и после ремонта структура
    // не сходится — ответ отбрасывается.
    const repaired = repairJson(raw);
    if (!repaired) {
      throw new Error(`LLM response is not valid JSON. Raw start: ${raw.slice(0, 200)}`);
    }
    parsed = repaired;
    repairedJson = true;
    logger.warn("[llm]", `repaired malformed JSON (${schemaName})`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`LLM response is not a JSON object`);
  }

  validateParsed(schemaName, parsed);
  if (repairedJson) {
    logger.info("[llm]", `repaired JSON passed validation (${schemaName})`);
  }
  return parsed;
}

/**
 * Генерация ОБЫЧНЫМ ТЕКСТО (не JSON).
 *
 * Нужна там, где JSON-форма слишком сложен для локальной модели: она
 * «разъезжается» на структуре (незакрытые скобки, потерянные поля), и
 * починка такого ответа даёт семантически неверный объект. Обычный
 * текст с метками модель пишет стабильно.
 */
export async function llmGenerateText(
  modelId: string,
  prompt: string,
  system?: string,
  maxOutputTokens = 2200,
): Promise<string> {
  const model = createModel(modelId);
  const result = await generateText({
    model,
    system,
    prompt,
    temperature: LOCAL_LLM_TEMPERATURE,
    maxOutputTokens,
    // Штраф за повтор: без него модель на длинном тексте зацикливается
    // и выжигает лимит токенов до конца.
    frequencyPenalty: 0.4,
    presencePenalty: 0.4,
    maxRetries: 0,
  });
  if (result.finishReason === "length") {
    throw new Error(`LLM text response truncated by the ${maxOutputTokens}-token limit`);
  }
  const text = result.text.trim();
  if (!text) {
    throw new Error("LLM returned an empty text response");
  }
  return text;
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
