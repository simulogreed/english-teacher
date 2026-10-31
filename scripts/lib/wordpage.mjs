/**
 * F6: страница слова dictionary.langeek.co — произношение (IPA) и синонимы
 * вместо обязательной генерации локальной Qwen (mission/plan.md §F6, AC-9).
 *
 * Источник: GET https://dictionary.langeek.co/en/word/{wordEntryId}?entry={word}
 * → <script id="__NEXT_DATA__" type="application/json"> →
 * props.pageProps.initialState.static.wordEntry.words[0]:
 *   - pronunciation (+ запасной secondPronunciation) → phonetic в слэшах
 *     (второй вариант добавляется через « or », как в UI langeek);
 *   - синонимы: translations[].synonyms[].word ∪
 *     translations[].synonymCluster.translations[].wordEntry − само слово
 *     (сравнение case-insensitive trim); пустые синонимы РАЗРЕШЕНЫ (AC-5
 *     смягчён: ~24% слов лексически не имеют синонимов).
 *
 * Транспорт — паттерн scripts/lib/langeek.mjs: инжектируемый fetchHtml, битая
 * страница не роняет прогон. Дисковый кеш .seed-cache/ (ключ кеша —
 * wordEntryId, sha256(id).html: entry-параметр не плодит дубли), офлайн-режим
 * SEED_VOCAB_OFFLINE=1 (промах кеша → ошибка вместо сети), пул ≤2 параллельных
 * запроса, пауза между стартами, backoff на 429/403, guard URL до обращения
 * к сети (robots.txt dictionary.langeek.co запрещает только /_next).
 *
 * Ожидания ошибок: fetchWordPage НЕ бросает — возвращает {ok: false, error},
 * слово уходит в «не обогащено», прогон продолжается (AC-9).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_CACHE_DIR, defaultFetchHtml } from "./langeek.mjs";

/** Хост страниц слов ( Cloudflare/Next.js, ~100-180 мс, robots.txt разрешает). */
export const WORDPAGE_BASE_URL = "https://dictionary.langeek.co";
const _USER_AGENT = "english-teacher-seed-vocab/1.0 (local CEFR vocabulary seeder)";

/** Ошибка страницы слова: всегда содержит виноватый URL или причину. */
export class WordPageError extends Error {
  constructor(message) {
    super(message);
    this.name = "WordPageError";
  }
}

/**
 * URL страницы слова. wordEntryId — из карточки collectLevel (поле
 * wordEntryId), entry — косметический параметр интерфейса сайта.
 *
 * @param {number} wordEntryId id записи слова
 * @param {string} word само слово (для ?entry=)
 * @returns {string}
 */
export function wordPageUrl(wordEntryId, word) {
  return `${WORDPAGE_BASE_URL}/en/word/${wordEntryId}?entry=${encodeURIComponent(
    String(word ?? ""),
  )}`;
}

/**
 * Имя файла кеша: ключ — wordEntryId (а не URL), поэтому разные написания
 * entry одного слова не создают дублей в .seed-cache/.
 *
 * @param {number | string} wordEntryId
 * @returns {string} sha256(id) + ".html"
 */
export function wordPageCacheKey(wordEntryId) {
  return `${createHash("sha256").update(String(wordEntryId)).digest("hex")}.html`;
}

/**
 * Guard URL: только dictionary.langeek.co и путь /en/word/{digits}. Любой
 * другой URL отклоняется ДО обращения к сети.
 *
 * @param {string} url
 * @throws {WordPageError} если хост/путь не в белом списке
 */
export function assertAllowedWordPageUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new WordPageError(`некорректный URL: ${url}`);
  }
  if (parsed.hostname !== "dictionary.langeek.co") {
    throw new WordPageError(`запрещённый хост (ожидается dictionary.langeek.co): ${url}`);
  }
  if (!/^\/en\/word\/\d+$/.test(parsed.pathname)) {
    throw new WordPageError(`недопустимая форма пути (ожидается /en/word/{id}): ${url}`);
  }
}

/** Ключ слова — трим + нижний регистр (как в planEnrichment, qwen.mjs). */
const normKey = (word) =>
  String(word ?? "")
    .trim()
    .toLowerCase();

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Транспорт страницы слова: дисковый кеш + офлайн-режим + лимит параллельных
 * запросов + пауза между стартами + backoff на 429/403 (паттерн langeek.mjs).
 * Возвращает async get(url) → HTML; имя файла кеша — от wordEntryId в URL.
 *
 * @param {object} [options]
 * @param {(url: string) => Promise<string>} [options.fetchHtml] инжектируемая сеть
 * @param {boolean} [options.cache] читать/писать дисковый кеш (по умолчанию true)
 * @param {string} [options.cacheDir] каталог кеша (SEED_VOCAB_CACHE_DIR, иначе .seed-cache/)
 * @param {boolean} [options.offline] при промахе кеша — ошибка вместо сети
 * @param {number} [options.maxConcurrent] максимум параллельных запросов (≤2)
 * @param {number} [options.spacingMs] пауза между стартами сетевых запросов
 * @param {number} [options.maxAttempts] попыток на 429/403 (затем ошибка)
 * @param {number} [options.backoffMs] база экспоненциального backoff'а
 * @param {(ms: number) => Promise<void>} [options.sleep] для детерминированных тестов
 * @param {() => number} [options.now] монотонные «часы» для пауз (тесты)
 * @param {(msg: string) => void} [options.log] логгер прогресса (stdout скрипта)
 * @returns {{ get: (url: string) => Promise<string> }}
 */
export function createWordPageTransport({
  fetchHtml = defaultFetchHtml,
  cache = true,
  cacheDir = process.env.SEED_VOCAB_CACHE_DIR ?? DEFAULT_CACHE_DIR,
  offline = false,
  maxConcurrent = 2,
  spacingMs = 200,
  maxAttempts = 3,
  backoffMs = 500,
  sleep = defaultSleep,
  now = () => Date.now(),
  log = null,
} = {}) {
  let active = 0;
  const waiters = [];
  let lastStartedAt = null;

  function acquire() {
    if (active < maxConcurrent) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiters.push(resolve));
  }

  function release() {
    const next = waiters.shift();
    if (next)
      next(); // слот передаётся дальше, active не меняется
    else active -= 1;
  }

  // Пауза между СТАРТАМИ сетевых запросов (кеш-хиты не ждут и не занимают слот).
  async function pace() {
    if (spacingMs > 0 && lastStartedAt !== null) {
      const wait = lastStartedAt + spacingMs - now();
      if (wait > 0) await sleep(wait);
    }
    lastStartedAt = now();
  }

  async function fetchWithRetry(url) {
    let lastErr = null;
    let attemptsUsed = 0;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await pace();
      attemptsUsed = attempt;
      try {
        log?.(`GET ${url}`);
        return await fetchHtml(url);
      } catch (err) {
        lastErr = err;
        const status = err?.status;
        const retryable = status === 429 || status === 403;
        if (!retryable || attempt >= maxAttempts) break;
        const delay = backoffMs * 2 ** (attempt - 1);
        log?.(`HTTP ${status} — повтор через ${delay} мс (попытка ${attempt}/${maxAttempts})`);
        await sleep(delay);
      }
    }
    const status = lastErr?.status;
    if (status) {
      throw new WordPageError(
        `не удалось получить ${url}: HTTP ${status} (попытка ${attemptsUsed} из ${maxAttempts})`,
      );
    }
    throw new WordPageError(`не удалось получить ${url}: ${lastErr?.message ?? String(lastErr)}`);
  }

  function cacheFile(url) {
    const id = url.match(/\/en\/word\/(\d+)/)?.[1];
    if (!id) throw new WordPageError(`в URL нет id страницы слова: ${url}`);
    return path.join(cacheDir, wordPageCacheKey(id));
  }

  async function get(url) {
    assertAllowedWordPageUrl(url);

    if (cache) {
      try {
        return readFileSync(cacheFile(url), "utf8");
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
      }
    }
    if (offline) {
      throw new WordPageError(`офлайн-режим: нет кеша для ${url} (SEED_VOCAB_OFFLINE=1)`);
    }

    await acquire();
    try {
      const html = await fetchWithRetry(url);
      if (cache) {
        const file = cacheFile(url);
        mkdirSync(cacheDir, { recursive: true });
        const tmp = `${file}.tmp-${process.pid}`;
        writeFileSync(tmp, html);
        renameSync(tmp, file); // атомарная запись — параллельный читатель не увидит обрезок
      }
      return html;
    } finally {
      release();
    }
  }

  return { get };
}

/** Собирает транспорт из опций: готовый transport имеет приоритет. */
function resolveTransport(opts = {}) {
  return opts.transport ?? createWordPageTransport(opts);
}

/* ─── Парсинг ──────────────────────────────────────────────── */

/** IPA в слэшах: "həˈloʊ" → "/həˈloʊ/", уже обёрнутое не трогаем. */
function slashify(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") return "";
  return text.startsWith("/") && text.endsWith("/") ? text : `/${text}/`;
}

/**
 * phonetic из pronunciation + запасного secondPronunciation: второй вариант
 * добавляется через « or » (так же показывает UI langeek), дубликат и пустой
 * запасной не добавляются. Пустой основной → берётся запасной, оба пустые → "".
 *
 * @param {string | null | undefined} primary words[0].pronunciation
 * @param {string | null | undefined} secondary words[0].secondPronunciation
 * @returns {string}
 */
export function formatPhonetic(primary, secondary) {
  const first = slashify(primary);
  const second = slashify(secondary);
  if (first === "") return second;
  if (second !== "" && second !== first) return `${first} or ${second}`;
  return first;
}

/**
 * Синонимы одной карточки слова: translations[].synonyms[].word ∪
 * translations[].synonymCluster.translations[].wordEntry − само слово
 * (case-insensitive trim), дубликаты в порядке первого вхождения.
 *
 * @param {object} word words[0] из wordEntry
 * @param {string} selfKey нормализованное «само слово»
 * @returns {string[]}
 */
function collectSynonyms(word, selfKey) {
  const synonyms = [];
  const seen = new Set();
  const add = (candidate) => {
    const text =
      typeof candidate === "string"
        ? candidate
        : typeof candidate?.wordEntry === "string"
          ? candidate.wordEntry
          : typeof candidate?.word === "string"
            ? candidate.word
            : "";
    const trimmed = text.trim();
    if (trimmed === "") return;
    const key = trimmed.toLowerCase();
    if (key === selfKey || seen.has(key)) return;
    seen.add(key);
    synonyms.push(trimmed);
  };
  for (const translation of Array.isArray(word.translations) ? word.translations : []) {
    for (const synonym of Array.isArray(translation?.synonyms) ? translation.synonyms : []) {
      add(synonym);
    }
    const cluster = translation?.synonymCluster;
    for (const member of Array.isArray(cluster?.translations) ? cluster.translations : []) {
      add(member);
    }
  }
  return synonyms;
}

/**
 * Чистый парсер страницы слова: HTML → {phonetic, synonyms} | null.
 * null — страница без __NEXT_DATA__, битый JSON или отсутствует
 * wordEntry.words[0] (вызывающая сторона трактует это как «не обогащено»).
 * Никогда не бросает и не ходит в сеть — только строки.
 *
 * @param {string} html HTML страницы слова
 * @param {string} [selfWord] запасное «само слово», если на странице нет word
 * @returns {{phonetic: string, synonyms: string[]} | null}
 */
export function parseWordPage(html, selfWord = "") {
  const match = String(html ?? "").match(
    /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/,
  );
  if (!match) return null;
  let data;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return null;
  }
  const wordEntry = data?.props?.pageProps?.initialState?.static?.wordEntry;
  const first = Array.isArray(wordEntry?.words) ? wordEntry.words[0] : undefined;
  if (!first || typeof first !== "object") return null;

  const selfKey = normKey(first.word ?? wordEntry.entry ?? selfWord);
  return {
    phonetic: formatPhonetic(first.pronunciation, first.secondPronunciation),
    synonyms: collectSynonyms(first, selfKey),
  };
}

/**
 * GET страницы слова → фонетика и синонимы. Никогда не бросает:
 * сетевая ошибка, офлайн-промах, битая/пустая страница → {ok: false, error}
 * (AC-9 — битая страница не роняет прогон). phonetic может быть "", если сайт
 * не дал произношение — такая карточка не считается обогащённой.
 *
 * @param {object} options
 * @param {number} options.wordEntryId id слова из карточки collectLevel
 * @param {string} options.word слово (для ?entry= и сообщений)
 * @param {(url: string) => Promise<string>} [options.fetchHtml] инжектируемая сеть
 * @param {boolean} [options.offline] офлайн-режим (SEED_VOCAB_OFFLINE=1)
 * @param {object} [options.transport] готовый транспорт (приоритет)
 * @returns {Promise<
 *   {ok: true, word: string, wordEntryId: number, phonetic: string, synonyms: string[]} |
 *   {ok: false, word: string, wordEntryId: number | null, error: string}>}
 */
export async function fetchWordPage({ wordEntryId, word, ...transportOpts }) {
  const id = Number(wordEntryId);
  const label = { word: String(word ?? ""), wordEntryId: Number.isFinite(id) ? id : null };
  if (!Number.isInteger(id) || id <= 0) {
    return { ...label, ok: false, error: `некорректный wordEntryId: ${wordEntryId}` };
  }
  const url = wordPageUrl(id, word);
  let html;
  try {
    html = await resolveTransport(transportOpts).get(url);
  } catch (err) {
    return { ...label, ok: false, error: err?.message ?? String(err) };
  }
  const parsed = parseWordPage(html, word);
  if (!parsed) {
    return {
      ...label,
      ok: false,
      error: `на странице нет wordEntry.words[0] (битая или пустая структура): ${url}`,
    };
  }
  return { ...label, ok: true, phonetic: parsed.phonetic, synonyms: parsed.synonyms };
}
