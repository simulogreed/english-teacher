/**
 * Обогащение карточек локальной Qwen (F3): IPA-фонетика и синонимы — того,
 * чего нет на langeek, — плюс fallback для пустых ru-переводов, ru-примеров
 * и en-примеров, которые не дал источник (см. mission/plan.md §F3).
 *
 * Сервер: llama-server, который приложение запускает как sidecar на
 * 127.0.0.1:8081. ensureServer() проверяет GET /health (200 — готов,
 * 503 — грузится) и при недоступности сам поднимает бинарник
 * src-tauri/resources/llama/llama-server аргументами из src-tauri/src/llm.rs
 * (профиль контекста/KV-кеша выбирается по объёму RAM так же, как
 * server_memory_for_ram). stop() убивает ТОЛЬКО собственный процесс —
 * чужой уже запущенный сервер не трогается.
 *
 * Генерация: OpenAI-совместимый POST /v1/chat/completions, model "local",
 * temperature 0.2, response_format json_schema (при 4xx — разовый переход
 * на json_object). Облачных вызовов нет; toolChoice не используется —
 * ограничения src/agents/AGENTS.md действуют и для скриптов.
 *
 * Транспорт инжектируется (fetchJson): юнит-тесты подставляют фейковый
 * transport и не ходят в сеть и не запускают llama-server. Для тестов
 * дочернего процесса существует хук SEED_VOCAB_QWEN_TRANSPORT — путь к .mjs
 * с export fetchJson(url, init) → {status, json, text} (только для тестов).
 *
 * Checkpoint: .seed-cache/qwen-{level}.json (слово → валидный результат),
 * атомарная запись tmp+rename после каждого успешного батча: прерванный
 * прогон возобновляется, уже обогащённые слова не переспрашиваются,
 * после исчерпания попыток слово попадает в failed, а прогон завершается
 * ненулевым кодом (AC-8).
 */
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  renameSync,
  writeSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { DEFAULT_CACHE_DIR } from "./langeek.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(SCRIPT_DIR, "..", "..");

/** Локальный llama-server — единственный разрешённый LLM-эндпоинт. */
export const LLAMA_BASE_URL = "http://127.0.0.1:8081";
export const HEALTH_URL = `${LLAMA_BASE_URL}/health`;
export const CHAT_URL = `${LLAMA_BASE_URL}/v1/chat/completions`;
export const MODEL_ALIAS = "local";
/** Температура структурированного вывода (constraint из src/agents/AGENTS.md). */
export const TEMPERATURE = 0.2;
/** Размер батча по умолчанию (флаг --llm-batch). */
export const DEFAULT_BATCH_SIZE = 8;
/** Дедлайн старта сервера и период опроса /health (llm.rs:20-23). */
export const START_TIMEOUT_MS = 120_000;
export const HEALTH_POLL_MS = 400;
/** Попыток на единицу работы: 1 + один повтор, затем деление батча. */
const ATTEMPTS_PER_UNIT = 2;

const SERVER_BIN = path.join(ROOT_DIR, "src-tauri", "resources", "llama", "llama-server");
const MODEL_FILE = "Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf";
const MODELS_DIR = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  "com.english-teacher.app",
  "models",
);
const MODEL_PATH = path.join(MODELS_DIR, MODEL_FILE);
const SERVER_LOG_FILE = "llama-server.log";

/** Ошибка обогащения/сервера: всегда содержит действие, которое нужно выполнить. */
export class QwenError extends Error {
  constructor(message) {
    super(message);
    this.name = "QwenError";
  }
}

/* ─── Zod-схемы валидации ───────────────────────────────────── */

/**
 * Итоговый результат для одного слова — ЕДИНСТВЕННО то, что попадает в
 * checkpoint и в сводку (all-or-nothing: неполный объект не проходит схему
 * и слово считается неудачным, а не «почти обогащённым»).
 */
export const enrichmentResultSchema = z.object({
  word: z.string().min(1),
  phonetic: z.string().min(1),
  synonyms: z.array(z.string().min(1)).min(1),
  // Опциональные поля присутствуют ТОЛЬКО если источник (langeek) их не дал:
  // translation/definition/examples от Qwen — fallback, а не замена источника.
  translation: z.string().min(1).optional(),
  definition: z.string().min(1).optional(),
  examples: z
    .array(z.object({ en: z.string().min(1), ru: z.string().min(1) }))
    .min(1)
    .optional(),
});

/** «Сырой» объект из ответа модели после очистки (trim, выкидывание пустого). */
const rawItemSchema = z.object({
  word: z.string().min(1),
  phonetic: z.string().min(1),
  synonyms: z.array(z.string().min(1)).min(1),
  translation: z.string().min(1).optional(),
  definition: z.string().min(1).optional(),
  examples: z
    .array(z.object({ en: z.string().min(1), ru: z.string() }))
    .min(1)
    .optional(),
});

/* ─── JSON-схема для response_format json_schema ────────────── */

const RESPONSE_JSON_SCHEMA = {
  name: "vocab_enrichment",
  strict: true,
  schema: {
    type: "array",
    items: {
      type: "object",
      properties: {
        word: { type: "string" },
        phonetic: { type: "string" },
        synonyms: { type: "array", items: { type: "string" } },
        translation: { type: "string" },
        definition: { type: "string" },
        examples: {
          type: "array",
          items: {
            type: "object",
            properties: { en: { type: "string" }, ru: { type: "string" } },
            required: ["en", "ru"],
            additionalProperties: false,
          },
        },
      },
      required: ["word", "phonetic", "synonyms", "translation", "definition", "examples"],
      additionalProperties: false,
    },
  },
};

const SYSTEM_PROMPT = [
  "You are a linguist maintaining English vocabulary flashcards for Russian-speaking learners of English.",
  "You receive one JSON array of cards. Each card has: word, pos (part of speech — context only, do not output it),",
  "definition (English), translation (Russian translation of the word), examples (English sentences with Russian translations).",
  "Fill in ONLY what is missing, but ALWAYS output every key for every card, in the same order as the input:",
  '- "word": copy the input word verbatim (same spelling and case).',
  '- "phonetic": IPA transcription of the word in slashes, e.g. "/ˈwɔːtə/".',
  '- "synonyms": 3-5 common English synonyms of the word.',
  '- "translation": if the input value is non-empty, copy it verbatim; if it is empty, supply a natural Russian translation.',
  '- "definition": if the input value is non-empty, copy it verbatim; if it is empty, write a short English definition (max 15 words).',
  '- "examples": for every input example keep "en" verbatim; copy an existing Russian "ru" verbatim, and translate into',
  '  Russian any example whose "ru" is empty. If the input "examples" array is empty, create one simple example sentence',
  "  yourself (A1-A2 level) with its Russian translation.",
  "Answer with ONLY a JSON array — no markdown, no code fences, no commentary.",
].join("\n");

/* ─── Мелкие помощники ──────────────────────────────────────── */

const normKey = (word) =>
  String(word ?? "")
    .trim()
    .toLowerCase();

const asTrimmed = (value) => (typeof value === "string" ? value.trim() : "");

function truncate(text, max = 300) {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Сколько токенов просим у модели: растёт с размером батча, с потолком. */
export function maxTokensFor(batchLength) {
  return Math.min(6000, 350 * Math.max(1, batchLength) + 250);
}

/* ─── Транспорт ─────────────────────────────────────────────── */

/**
 * Дефолтный transport: fetch без облака — только 127.0.0.1:8081.
 * @param {string} url
 * @param {RequestInit} [init]
 * @returns {Promise<{status: number, json: any, text: string}>}
 */
export async function defaultFetchJson(url, init = {}) {
  const res = await fetch(url, init);
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      /* не-JSON тело — оставляем json: null */
    }
  }
  return { status: res.status, json, text };
}

/**
 * Резолвит transport: явный параметр → тестовый хук
 * SEED_VOCAB_QWEN_TRANSPORT (путь к .mjs с export fetchJson) → обычный fetch.
 * @param {(url: string, init?: object) => Promise<{status: number, json: any, text?: string}>} [explicit]
 */
export async function resolveFetchJson(explicit) {
  if (explicit) return explicit;
  const hook = process.env.SEED_VOCAB_QWEN_TRANSPORT;
  if (hook) {
    const modulePath = pathToFileURL(path.resolve(hook)).href;
    const mod = await import(modulePath);
    if (typeof mod.fetchJson !== "function") {
      throw new QwenError(`SEED_VOCAB_QWEN_TRANSPORT: в ${hook} нет export fetchJson`);
    }
    return mod.fetchJson;
  }
  return defaultFetchJson;
}

/**
 * Проверка здоровья сервера: 200 — готов, любой ответ — сервер существует
 * (503 = грузится), исключение сети — down.
 * @param {(url: string, init?: object) => Promise<{status: number}>} transport
 * @returns {Promise<"ready" | "loading" | "down">}
 */
export async function checkHealth(transport) {
  try {
    const res = await transport(HEALTH_URL, {
      method: "GET",
      signal: AbortSignal.timeout(3000),
    });
    return res.status >= 200 && res.status < 300 ? "ready" : "loading";
  } catch {
    return "down";
  }
}

/* ─── Запуск llama-server ───────────────────────────────────── */

/**
 * Профиль памяти — зеркало server_memory_for_ram из src-tauri/src/llm.rs:40-46.
 * @param {number | null} ramBytes объём RAM в байтах (null → безопасный профиль)
 */
export function serverMemoryProfile(ramBytes) {
  const gib = ramBytes === null || ramBytes === undefined ? null : Math.floor(ramBytes / 2 ** 30);
  if (gib !== null && gib >= 24) return { ramGiB: gib, context: "16384", kvCache: null };
  if (gib !== null && gib >= 16) return { ramGiB: gib, context: "16384", kvCache: "q8_0" };
  return { ramGiB: gib, context: "8192", kvCache: "q8_0" };
}

/**
 * Аргументы запуска — зеркало llm.rs:408-427.
 * @param {{context: string, kvCache: string | null}} profile
 * @param {string} modelPath путь к .gguf
 */
export function serverArgs(profile, modelPath) {
  const args = [
    "-m",
    modelPath,
    "--host",
    "127.0.0.1",
    "--port",
    "8081",
    "-c",
    profile.context,
    "-ngl",
    "99",
    "--jinja",
    "--alias",
    MODEL_ALIAS,
  ];
  if (profile.kvCache)
    args.push("--cache-type-k", profile.kvCache, "--cache-type-v", profile.kvCache);
  return args;
}

/** Последние строки лога сервера — для сообщений об ошибке. */
function logTail(logPath) {
  try {
    const lines = readFileSync(logPath, "utf8").trimEnd().split("\n");
    return truncate(lines.slice(-8).join("\n"), 1200);
  } catch {
    return "(лог прочитать не удалось)";
  }
}

/**
 * Гарантирует запущенный llama-server на 127.0.0.1:8081.
 *
 * Сервер уже жив → {started: false}, stop() ничего не делает (чужой
 * процесс не убиваем). Сервера нет → сам запускает бинарник detached с
 * логом в .seed-cache/llama-server.log и ждёт /health до старта модели
 * (дедлайн START_TIMEOUT_MS). Бинарник/модель отсутствуют → QwenError
 * с подсказкой что сделать.
 *
 * @param {object} [options]
 * @param {boolean} [options.startIfMissing] false → не запускать, а бросить ошибку
 * @param {Function} [options.fetchJson] инжектируемый transport
 * @param {Function} [options.spawnFn] инжектируемый spawn (только для тестов)
 * @param {(msg: string) => void} [options.log] логгер (stdout скрипта)
 * @param {string} [options.cacheDir] каталог для llama-server.log
 * @param {string} [options.serverBin] путь к бинарнику (тесты)
 * @param {string} [options.modelPath] путь к модели (тесты)
 * @param {number | null} [options.ramBytes] override RAM (тесты)
 * @param {number} [options.startTimeoutMs]
 * @param {number} [options.pollMs]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @returns {Promise<{started: boolean, logPath: string | null, profile: object | null, stop: () => Promise<boolean>}>}
 */
export async function ensureServer({
  startIfMissing = true,
  fetchJson,
  spawnFn = spawn,
  log = null,
  cacheDir = process.env.SEED_VOCAB_CACHE_DIR ?? DEFAULT_CACHE_DIR,
  serverBin = SERVER_BIN,
  modelPath = MODEL_PATH,
  ramBytes = null,
  startTimeoutMs = START_TIMEOUT_MS,
  pollMs = HEALTH_POLL_MS,
  sleep = defaultSleep,
} = {}) {
  const transport = await resolveFetchJson(fetchJson);
  const noopStop = async () => false;

  const state = await checkHealth(transport);
  if (state === "ready") {
    log?.(
      "llama-server уже запущен на 127.0.0.1:8081 — используем существующий (stop() его не тронет)",
    );
    return { started: false, logPath: null, profile: null, stop: noopStop };
  }
  if (state === "loading") {
    log?.("llama-server грузится (GET /health → 503) — ждём готовности…");
    const startedAt = Date.now();
    for (;;) {
      if ((await checkHealth(transport)) === "ready") break;
      if (Date.now() - startedAt >= startTimeoutMs) {
        throw new QwenError(`llama-server не готов за ${startTimeoutMs} мс — попробуйте ещё раз`);
      }
      await sleep(pollMs);
    }
    log?.(`llama-server готов за ${((Date.now() - startedAt) / 1000).toFixed(1)} с`);
    return { started: false, logPath: null, profile: null, stop: noopStop };
  }

  if (!startIfMissing) {
    throw new QwenError(
      `llama-server недоступен на ${LLAMA_BASE_URL} — запустите приложение или разрешите автозапуск`,
    );
  }
  if (!existsSync(serverBin)) {
    throw new QwenError(
      `llama-server не найден: ${serverBin} — сначала выполните \`node scripts/fetch-llama.mjs\``,
    );
  }
  if (!existsSync(modelPath)) {
    throw new QwenError(
      `модель не найдена: ${modelPath} — запустите приложение один раз (оно скачает ${MODEL_FILE}) ` +
        `или положите файл модели в ${MODELS_DIR}`,
    );
  }

  const profile = serverMemoryProfile(ramBytes ?? os.totalmem());
  log?.(
    `llama-server: RAM ${profile.ramGiB ?? "?"} ГиБ → контекст ${profile.context}, ` +
      `kv-cache ${profile.kvCache ?? "f16"} (профиль как в src-tauri/src/llm.rs)`,
  );

  mkdirSync(cacheDir, { recursive: true });
  const logPath = path.join(cacheDir, SERVER_LOG_FILE);
  const fd = openSync(logPath, "a");
  writeSync(
    fd,
    `\n[seed-vocab] ${new Date().toISOString()} старт: RAM ${profile.ramGiB ?? "?"} ГиБ → ` +
      `-c ${profile.context}, kv-cache ${profile.kvCache ?? "f16"}\n`,
  );
  const args = serverArgs(profile, modelPath);
  let child;
  try {
    child = spawnFn(serverBin, args, { detached: true, stdio: ["ignore", fd, fd] });
  } finally {
    closeSync(fd);
  }

  let spawnError = null;
  child.on("error", (err) => {
    spawnError = err;
  });
  log?.(`запускаем llama-server (pid ${child.pid}), лог: ${path.relative(process.cwd(), logPath)}`);

  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGTERM");
        return true;
      } catch {
        return false;
      }
    }
    return false;
  };

  const startedAt = Date.now();
  for (;;) {
    if (spawnError) {
      throw new QwenError(`не удалось запустить ${serverBin}: ${spawnError.message}`);
    }
    if ((await checkHealth(transport)) === "ready") {
      log?.(`llama-server готов за ${((Date.now() - startedAt) / 1000).toFixed(1)} с`);
      return { started: true, logPath, profile, stop };
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new QwenError(
        `llama-server завершился при старте (код ${child.exitCode}, сигнал ${child.signalCode}); ` +
          `последние строки ${logPath}:\n${logTail(logPath)}`,
      );
    }
    if (Date.now() - startedAt >= startTimeoutMs) {
      await stop();
      throw new QwenError(
        `llama-server не готов за ${startTimeoutMs} мс — лог: ${logPath}\n${logTail(logPath)}`,
      );
    }
    await sleep(pollMs);
  }
}

/* ─── Разбор ответа модели ──────────────────────────────────── */

/**
 * Разбирает JSON из текстового ответа модели: снимает код fences,
 * вырезает массив/объект из окружения с мусором, отсекает обрывки.
 * @param {string} text
 * @returns {any}
 * @throws {QwenError} не разобрано (обрыв, мусор, не JSON)
 */
export function parseModelJson(text) {
  let raw = String(text ?? "").trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) raw = fence[1].trim();

  const candidates = [raw];
  const slices = [];
  const openBracket = raw.indexOf("[");
  const closeBracket = raw.lastIndexOf("]");
  if (openBracket !== -1 && closeBracket > openBracket) {
    slices.push(raw.slice(openBracket, closeBracket + 1));
  }
  const openBrace = raw.indexOf("{");
  const closeBrace = raw.lastIndexOf("}");
  if (openBrace !== -1 && closeBrace > openBrace) {
    slices.push(raw.slice(openBrace, closeBrace + 1));
  }
  // Корень-массив длиннее вложенных объектов (и наоборот) — пробуем длинный срез.
  slices.sort((a, b) => b.length - a.length);
  candidates.push(...slices);

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* следующий кандидат */
    }
  }
  throw new QwenError(`ответ модели не является JSON (обрыв или мусор): "${truncate(raw, 200)}"`);
}

/** Достаёт массив предметов из произвольного корня ответа ([] / {words|items|results|cards}). */
function coerceItems(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    for (const key of ["words", "items", "results", "cards"]) {
      if (Array.isArray(parsed[key])) return parsed[key];
    }
  }
  return null;
}

/** Очищает «сырой» объект модели: trim, выкидывание пустых строк и битых примеров. */
function cleanRaw(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const synonyms = [];
  const seen = new Set();
  for (const item of Array.isArray(raw.synonyms) ? raw.synonyms : []) {
    const value = asTrimmed(item);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    synonyms.push(value);
  }
  const cleaned = {
    word: asTrimmed(raw.word),
    phonetic: asTrimmed(raw.phonetic),
    synonyms,
  };
  const translation = asTrimmed(raw.translation);
  if (translation) cleaned.translation = translation;
  const definition = asTrimmed(raw.definition);
  if (definition) cleaned.definition = definition;
  const examples = [];
  for (const ex of Array.isArray(raw.examples) ? raw.examples : []) {
    const en = asTrimmed(ex?.en);
    if (!en) continue;
    examples.push({ en, ru: asTrimmed(ex?.ru) });
  }
  if (examples.length > 0) cleaned.examples = examples;
  return cleaned;
}

/** Нормализует IPA: модель часто отдаёт без слэшей — приводим к /…/. */
function normalizePhonetic(value) {
  const stripped = value.replace(/^\/+|\/+$/g, "");
  return stripped ? `/${stripped}/` : "";
}

/**
 * Контекстная валидация одного слова: схема + сверка с данными langeek.
 * Возвращает итоговый результат (fallback-поля — только если у источника
 * их не было) либо причину отказа.
 * @param {object | null} cleaned очищенный объект модели
 * @param {{word: string, definition: string, translation: string, examples: Array<{en: string, ru: string}>}} input
 */
export function evaluateItem(cleaned, input) {
  if (!cleaned) return { ok: false, reason: "объект ответа не является JSON-объектом" };
  const shape = rawItemSchema.safeParse(cleaned);
  if (!shape.success) {
    const paths = shape.error.issues.map((issue) => issue.path.join(".")).join(", ");
    return { ok: false, reason: `не прошла схема: ${paths || "пустой объект"}` };
  }
  if (normKey(cleaned.word) !== normKey(input.word)) {
    return { ok: false, reason: `word "${truncate(cleaned.word, 40)}" ≠ "${input.word}"` };
  }
  const phonetic = normalizePhonetic(cleaned.phonetic);
  if (!phonetic || phonetic === "//") {
    return { ok: false, reason: "пустая фонетика" };
  }
  const translation = input.translation || cleaned.translation || "";
  if (!translation)
    return { ok: false, reason: "нет ни ru-перевода источника, ни перевода модели" };
  const definition = input.definition || cleaned.definition || "";
  if (!definition) return { ok: false, reason: "нет ни определения источника, ни от модели" };

  const inputComplete =
    input.examples.length > 0 && input.examples.every((example) => example.ru !== "");
  const modelExamples = (cleaned.examples ?? []).filter((example) => example.ru !== "");
  if (!inputComplete && modelExamples.length === 0) {
    return { ok: false, reason: "источник дал неполные ru-примеры, а модель не дала своих" };
  }

  const result = { word: input.word, phonetic, synonyms: cleaned.synonyms };
  if (!input.translation) result.translation = cleaned.translation;
  if (!input.definition) result.definition = cleaned.definition;
  if (!inputComplete) result.examples = modelExamples;

  const final = enrichmentResultSchema.safeParse(result);
  if (!final.success) return { ok: false, reason: "итоговый результат не прошёл схему" };
  return { ok: true, result: final.data };
}

/* ─── Промпт и вызов модели ─────────────────────────────────── */

function buildUserPrompt(inputs) {
  const data = inputs.map((input) => ({
    word: input.word,
    pos: input.pos,
    definition: input.definition,
    translation: input.translation,
    examples: input.examples,
  }));
  return `Input data (JSON):\n${JSON.stringify(data, null, 2)}`;
}

function buildResponseFormat(mode) {
  if (mode === "json_object") return { type: "json_object" };
  return { type: "json_schema", json_schema: RESPONSE_JSON_SCHEMA };
}

/** Один POST /v1/chat/completions → разобранный JSON (или QwenError). */
async function callModel(inputs, ctx) {
  const payload = {
    model: MODEL_ALIAS,
    temperature: TEMPERATURE,
    max_tokens: maxTokensFor(inputs.length),
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: buildUserPrompt(inputs) },
    ],
    response_format: buildResponseFormat(ctx.responseFormat),
  };
  let res = await ctx.transport(CHAT_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (
    res.status !== 200 &&
    ctx.responseFormat === "json_schema" &&
    [400, 401, 415, 422, 501].includes(res.status)
  ) {
    // json_schema вдруг не поддержан этой сборкой — разовый переход на json_object.
    ctx.log?.(`json_schema не поддержан (HTTP ${res.status}) — переходим на json_object`);
    ctx.responseFormat = "json_object";
    payload.response_format = buildResponseFormat("json_object");
    res = await ctx.transport(CHAT_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  }
  if (res.status !== 200) {
    throw new QwenError(`POST ${CHAT_URL} → HTTP ${res.status}: ${truncate(res?.text)}`);
  }
  const content = res.json?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new QwenError("пустой content в ответе модели");
  }
  return parseModelJson(content);
}

/**
 * Принимает валидные объекты из ответа, возвращает список нерешённых слов.
 * Валидные слова фиксируются в ctx.results сразу (частичный успех батча).
 */
function acceptResponses(parsed, units, ctx) {
  const items = coerceItems(parsed);
  if (!items) {
    ctx.log?.("ответ модели не содержит массив объектов");
    return units;
  }
  const byKey = new Map();
  for (const raw of items) {
    const cleaned = cleanRaw(raw);
    if (!cleaned) continue;
    const key = normKey(cleaned.word);
    if (key && !byKey.has(key)) byKey.set(key, cleaned);
  }
  const unresolved = [];
  for (const unit of units) {
    const key = normKey(unit.word);
    const cleaned = byKey.get(key);
    if (!cleaned) {
      ctx.log?.(`нет объекта для слова "${unit.word}" в ответе модели`);
      unresolved.push(unit);
      continue;
    }
    const verdict = evaluateItem(cleaned, unit);
    if (verdict.ok) {
      ctx.results.set(key, verdict.result);
    } else {
      ctx.log?.(`слово "${unit.word}": ${verdict.reason}`);
      unresolved.push(unit);
    }
  }
  return unresolved;
}

/**
 * Обогащение одного батча: попытка → один повтор → деление до одиночных
 * слов → после исчерпания попыток слова остаются нерешёнными (AC-8).
 * @param {Array<object>} units входные слова батча
 * @param {object} ctx {transport, log, results, responseFormat}
 */
async function enrichUnit(units, ctx) {
  let unresolved = units;
  for (let attempt = 1; attempt <= ATTEMPTS_PER_UNIT && unresolved.length > 0; attempt++) {
    if (attempt > 1) {
      ctx.log?.(
        `повтор ${attempt}/${ATTEMPTS_PER_UNIT} для ${unresolved.length} сл. — невалидный ответ`,
      );
    }
    let parsed = null;
    try {
      parsed = await callModel(unresolved, ctx);
    } catch (err) {
      ctx.log?.(`ошибка вызова модели: ${err?.message ?? err}`);
      continue;
    }
    unresolved = acceptResponses(parsed, unresolved, ctx);
    if (unresolved.length === 0) return;
  }
  if (unresolved.length === 1) {
    ctx.log?.(`слово "${unresolved[0].word}": попытки исчерпаны — не обогащено`);
    return;
  }
  ctx.log?.(`дробим батч из ${unresolved.length} сл. до одиночных запросов`);
  const mid = Math.ceil(unresolved.length / 2);
  await enrichUnit(unresolved.slice(0, mid), ctx);
  await enrichUnit(unresolved.slice(mid), ctx);
}

/* ─── Checkpoint ────────────────────────────────────────────── */

/**
 * Путь checkpoint'а уровня: .seed-cache/qwen-{level}.json
 * (SEED_VOCAB_CHECKPOINT_DIR → SEED_VOCAB_CACHE_DIR → .seed-cache/).
 * @param {{level: string, cacheDir?: string}} options
 */
export function checkpointFile({ level, cacheDir }) {
  const dir =
    cacheDir ??
    process.env.SEED_VOCAB_CHECKPOINT_DIR ??
    process.env.SEED_VOCAB_CACHE_DIR ??
    DEFAULT_CACHE_DIR;
  return path.join(dir, `qwen-${level}.json`);
}

/**
 * Загружает checkpoint: слово → валидный результат. Невалидные записи
 * отбрасываются (будут переспрошены), битый файл → пустой checkpoint.
 * @param {string} file
 * @returns {{entries: Map<string, object>, dropped: number, corrupt: boolean}}
 */
export function loadCheckpoint(file) {
  const entries = new Map();
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    if (err?.code === "ENOENT") return { entries, dropped: 0, corrupt: false };
    return { entries, dropped: 0, corrupt: true };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { entries, dropped: 0, corrupt: true };
  }
  let dropped = 0;
  for (const [word, value] of Object.entries(data)) {
    const parsed = enrichmentResultSchema.safeParse(value);
    if (parsed.success && normKey(parsed.data.word) === normKey(word)) {
      entries.set(normKey(word), parsed.data);
    } else {
      dropped += 1;
    }
  }
  return { entries, dropped, corrupt: false };
}

/**
 * Атомарная запись checkpoint'а (tmp + rename): параллельный читатель
 * или возобновление после сбоя не увидят полфайла.
 * @param {string} file
 * @param {Map<string, object>} entries слово-ключ → результат
 */
export function saveCheckpoint(file, entries) {
  mkdirSync(path.dirname(file), { recursive: true });
  const data = {};
  for (const result of entries.values()) {
    data[result.word] = result;
  }
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(tmp, file);
}

/* ─── Планирование и обогащение уровня ──────────────────────── */

/** Превращает карточку langeek во вход модели (en-RU поля источника). */
function toInput(card) {
  const examples = (Array.isArray(card?.examples) ? card.examples : [])
    .map((example) => ({
      en: asTrimmed(example?.en),
      ru: asTrimmed(example?.ru),
    }))
    .filter((example) => example.en !== "");
  return {
    word: asTrimmed(card?.word),
    pos: asTrimmed(card?.pos),
    definition: asTrimmed(card?.definition),
    translation: asTrimmed(card?.translationRu),
    examples,
  };
}

/**
 * Планирование обогащения: дедупликация слов (первый нашедшийся выигрывает),
 * слова из checkpoint'а идут в results, остальные — в pending.
 * Чистая функция — используется и скриптом (решить, нужен ли сервер),
 * и enrichLevel.
 * @param {{cards: Array<object>, entries?: Map<string, object>}} options
 */
export function planEnrichment({ cards, entries = new Map() }) {
  const inputs = [];
  const seen = new Set();
  for (const card of cards ?? []) {
    const input = toInput(card);
    if (!input.word) continue;
    const key = normKey(input.word);
    if (seen.has(key)) continue;
    seen.add(key);
    inputs.push(input);
  }
  const results = new Map();
  let cached = 0;
  for (const input of inputs) {
    const hit = entries.get(normKey(input.word));
    if (hit) {
      results.set(normKey(input.word), hit);
      cached += 1;
    }
  }
  const pending = inputs.filter((input) => !results.has(normKey(input.word)));
  return { inputs, results, cached, pending };
}

/**
 * Обогащение уровня: батчи (--llm-batch, по умолчанию 8) → валидация →
 * checkpoint после каждого успешного батча. НЕ бросает при неудачах:
 * неудачные слова копятся в failed (сводка + ненулевой exit код в скрипте).
 *
 * @param {object} options
 * @param {Array<object>} options.cards карточки collectLevel
 * @param {string} options.level уровень CEFR (для checkpoint'а)
 * @param {number} [options.batchSize] размер батча
 * @param {Function} [options.fetchJson] инжектируемый transport
 * @param {string} [options.cacheDir] каталог checkpoint'а
 * @param {(msg: string) => void} [options.log]
 * @param {object} [options.plan] готовый planEnrichment (не пересчитывать)
 * @returns {Promise<{results: Map<string, object>, enriched: number, cached: number,
 *   failed: string[], total: number, pending: number, file: string}>}
 */
export async function enrichLevel({
  cards,
  level,
  batchSize = DEFAULT_BATCH_SIZE,
  fetchJson,
  cacheDir,
  log = null,
  plan = null,
}) {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new QwenError(`batchSize должен быть целым числом больше 0, получено ${batchSize}`);
  }
  const file = checkpointFile({ level, cacheDir });
  const { entries, dropped, corrupt } = loadCheckpoint(file);
  if (!plan) {
    if (corrupt) log?.(`checkpoint повреждён (${file}) — слова будут запрошены заново`);
    else if (dropped > 0) log?.(`checkpoint: отброшено невалидных записей ${dropped}`);
  }
  const effectivePlan = plan ?? planEnrichment({ cards, entries });

  // Накопительный словарь: записи прошлых прогонов (другие --limit) не теряем.
  const allEntries = new Map(entries);
  const results = effectivePlan.results;
  const pending = effectivePlan.pending;

  const ctx = {
    transport: await resolveFetchJson(fetchJson),
    log,
    results,
    responseFormat: "json_schema",
  };

  const totalBatches = Math.ceil(pending.length / batchSize);
  let enriched = 0;
  for (let i = 0; i < pending.length; i += batchSize) {
    const batch = pending.slice(i, i + batchSize);
    const before = results.size;
    await enrichUnit(batch, ctx);
    const added = results.size - before;
    enriched += added;
    if (added > 0) {
      for (const [key, result] of results) allEntries.set(key, result);
      saveCheckpoint(file, allEntries);
    }
    log?.(
      `батч ${Math.floor(i / batchSize) + 1}/${totalBatches}: +${added}, ` +
        `не обогащено в батче ${batch.length - added}`,
    );
  }

  const failed = pending.filter((input) => !results.has(normKey(input.word))).map((i) => i.word);
  return {
    results,
    enriched,
    cached: effectivePlan.cached,
    failed,
    total: effectivePlan.inputs.length,
    pending: pending.length,
    file,
  };
}

/**
 * Сборка объекта карточки для отчёта/F4: данные langeek + fallback Qwen.
 * translation/definition/examples источника имеют приоритет; пустые
 * ru-примеры заполняются по совпадению en (иначе берутся примеры модели,
 * если у источника их не было вовсе).
 *
 * @param {object} card карточка collectLevel
 * @param {object} result результат enrichmentResultSchema
 */
export function mergeCard(card, result) {
  const input = toInput(card);
  const examples = [];
  for (const example of input.examples) {
    if (example.ru) {
      examples.push({ ...example });
      continue;
    }
    const fill = (result.examples ?? []).find(
      (modelExample) => normKey(modelExample.en) === normKey(example.en),
    );
    examples.push({ en: example.en, ru: fill?.ru ?? "" });
  }
  if (examples.length === 0) examples.push(...(result.examples ?? []));
  return {
    word: input.word,
    pos: input.pos,
    translation: input.translation || result.translation || "",
    phonetic: result.phonetic,
    definition: input.definition || result.definition || "",
    examples,
    synonyms: result.synonyms,
  };
}
