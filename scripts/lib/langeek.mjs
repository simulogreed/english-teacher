/**
 * Сбор и парсинг уроков langeek.co для scripts/seed-vocab.mjs (фаза F2).
 *
 * Источники (проверены curl'ом, см. mission/research.md):
 * - индекс уровня: GET https://langeek.co/en/vocab/category/{id}/{slug}
 *   → __NEXT_DATA__.props.pageProps.initialState.static.category.subCategories[];
 * - урок: GET https://langeek.co/en-RU/vocab/subcategory/{subId}/word-list
 *   → static.subcategory.cards[]. ОДНА страница en-RU содержит и английские
 *   определения/примеры, и русские переводы — вторая локаль НЕ запрашивается.
 *
 * Транспорт инжектируется (fetchHtml): юнит-тесты не ходят в сеть. Ответы
 * кешируются на диске (.seed-cache/, имя файла = sha256(URL)) — повторные
 * прогоны честно офлайновые; { cache: false } отключает кеш, переменная
 * SEED_VOCAB_OFFLINE=1 запрещает сеть при промахе кеша.
 *
 * Вежливость (robots.txt langeek.co): только две формы пути — /vocab/category/…
 * и …/word-list (запрещённые /learn/* отклоняются), ≤2 параллельных запроса,
 * пауза ~200 мс между стартами запросов, backoff на 429/403 (3 попытки).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(SCRIPT_DIR, "..", "..");

/** Каталог дискового кеша ответов по умолчанию (в корне репозитория). */
export const DEFAULT_CACHE_DIR = path.join(ROOT_DIR, ".seed-cache");

/** Уровни CEFR и их категории langeek.co (id/slug проверены HTTP 200). */
export const LEVEL_CATEGORIES = Object.freeze({
  A1: { categoryId: 1, slug: "a1-level" },
  A2: { categoryId: 6, slug: "a2-level" },
  B1: { categoryId: 7, slug: "b1-level" },
  B2: { categoryId: 8, slug: "b2-level" },
  C1: { categoryId: 35, slug: "c1-level" },
  C2: { categoryId: 251, slug: "c2-level" },
});

const BASE_URL = "https://langeek.co";
const USER_AGENT = "english-teacher-seed-vocab/1.0 (local CEFR vocabulary seeder)";

/** robots.txt запрещает /learn/*; разрешены только эти две формы пути. */
const ALLOWED_PATH_PATTERNS = [
  /\/vocab\/category\/[^/]+\/[^/]+$/,
  /\/vocab\/subcategory\/[^/]+\/word-list$/,
];

/** Ошибка сбора/парсинга langeek: всегда содержит виноватый URL. */
export class LangeekError extends Error {
  constructor(message) {
    super(message);
    this.name = "LangeekError";
  }
}

/**
 * Канонические полные формы части речи. Сокращения ("adv.", "pron.") НЕ
 * хранятся: normalizePOS в src/lib/db/queries.ts:557-572 искажает их
 * (adv. → verb, pron. → noun), полные слова в нижнем регистре он понимает
 * корректно. Значения ниже — реальный набор langeek + типичные словарные формы.
 */
export const CANONICAL_POS = Object.freeze([
  "noun",
  "verb",
  "adjective",
  "adverb",
  "pronoun",
  "preposition",
  "conjunction",
  "determiner",
  "article",
  "interjection",
  "numeral",
  "phrase",
  "particle",
  // Реальный partOfSpeechType langeek для фразеологизмов («would rather»,
  // «break a leg»): храним дословно, иначе canonical-pos валит verify.
  "sentence",
]);

const CANONICAL_POS_SET = new Set(CANONICAL_POS);

/** Сокращения части речи → полные канонические слова. */
const POS_ABBREVIATIONS = Object.freeze({
  n: "noun",
  "n.": "noun",
  v: "verb",
  "v.": "verb",
  adj: "adjective",
  "adj.": "adjective",
  adv: "adverb",
  "adv.": "adverb",
  pron: "pronoun",
  "pron.": "pronoun",
  prep: "preposition",
  "prep.": "preposition",
  conj: "conjunction",
  "conj.": "conjunction",
  det: "determiner",
  "det.": "determiner",
  art: "article",
  "art.": "article",
  interj: "interjection",
  "interj.": "interjection",
  num: "numeral",
  "num.": "numeral",
});

/**
 * Приводит partOfSpeechType из langeek к каноничной полной форме (lowercase).
 * Неизвестные типы нормализуются к lowercase-форме и попадают в отчёт
 * collectLevel.unknownPosTypes — их видно в логе прогона.
 *
 * @param {string | null | undefined} raw partOfSpeechType из langeek
 * @returns {string} каноническая форма или "" если часть речи не указана
 */
export function canonicalPos(raw) {
  if (raw === null || raw === undefined) return "";
  const type = String(raw).trim().toLowerCase();
  if (type === "") return "";
  return POS_ABBREVIATIONS[type] ?? type;
}

/** true, если каноническая форма входит в известный набор CANONICAL_POS. */
export function isKnownPos(canonical) {
  return CANONICAL_POS_SET.has(canonical);
}

/**
 * Дефолтный транспорт: настоящий fetch с вежливым User-Agent.
 * Не-2xx → ошибка со свойством status (429/403 ретраит createTransport).
 *
 * @param {string} url
 * @returns {Promise<string>} HTML страницы
 */
export async function defaultFetchHtml(url) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml",
    },
    redirect: "follow",
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} ${res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return await res.text();
}

/**
 * Guard URL: только хост langeek.co и две белые формы пути (robots.txt запрещает
 * /learn/*). Любой другой URL отклоняется ДО обращения к сети.
 *
 * @param {string} url
 * @throws {LangeekError} если путь не в белом списке
 */
export function assertAllowedUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new LangeekError(`некорректный URL: ${url}`);
  }
  if (parsed.hostname !== "langeek.co") {
    throw new LangeekError(`запрещённый хост (ожидается langeek.co): ${url}`);
  }
  const pathname = parsed.pathname;
  if (pathname.includes("/learn/")) {
    throw new LangeekError(`robots.txt запрещает /learn/* — запрос отклонён: ${url}`);
  }
  if (!ALLOWED_PATH_PATTERNS.some((pattern) => pattern.test(pathname))) {
    throw new LangeekError(
      `недопустимая форма пути (разрешены только /vocab/category/… и …/word-list): ${url}`,
    );
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Транспорт сбора: дисковый кеш + офлайн-режим + лимит параллельных запросов
 * + пауза между стартами + backoff на 429/403. Возвращает async get(url) → HTML.
 *
 * @param {object} [options]
 * @param {(url: string) => Promise<string>} [options.fetchHtml] инжектируемая сеть
 * @param {boolean} [options.cache] читать/писать дисковый кеш (по умолчанию true)
 * @param {string} [options.cacheDir] каталог кеша (по умолчанию SEED_VOCAB_CACHE_DIR
 *   из окружения, иначе .seed-cache/)
 * @param {boolean} [options.offline] при промахе кеша — ошибка вместо сети
 * @param {number} [options.maxConcurrent] максимум параллельных запросов (≤2)
 * @param {number} [options.spacingMs] пауза между стартами запросов
 * @param {number} [options.maxAttempts] попыток на 429/403 (затем ошибка)
 * @param {number} [options.backoffMs] база экспоненциального backoff'а
 * @param {(ms: number) => Promise<void>} [options.sleep] для детерминированных тестов
 * @param {() => number} [options.now] монотонные «часы» для пауз (тесты)
 * @param {(msg: string) => void} [options.log] логгер прогресса (stdout скрипта)
 * @returns {{ get: (url: string) => Promise<string> }}
 */
export function createTransport({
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
      throw new LangeekError(
        `не удалось получить ${url}: HTTP ${status} (попытка ${attemptsUsed} из ${maxAttempts})`,
      );
    }
    throw new LangeekError(`не удалось получить ${url}: ${lastErr?.message ?? String(lastErr)}`);
  }

  function cacheFile(url) {
    const hash = createHash("sha256").update(url).digest("hex");
    return path.join(cacheDir, `${hash}.html`);
  }

  async function get(url) {
    assertAllowedUrl(url);

    if (cache) {
      try {
        return readFileSync(cacheFile(url), "utf8");
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
      }
    }
    if (offline) {
      throw new LangeekError(`офлайн-режим: нет кеша для ${url} (SEED_VOCAB_OFFLINE=1)`);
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
  return opts.transport ?? createTransport(opts);
}

/**
 * Достаёт и проверяет __NEXT_DATA__ из HTML страницы Next.js.
 *
 * @param {string} html
 * @param {string} url для сообщения об ошибке
 * @returns {object} разобранный JSON
 * @throws {LangeekError} если блока нет или JSON не разбирается
 */
function extractNextData(html, url) {
  const match = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) {
    throw new LangeekError(`в ответе нет __NEXT_DATA__ (страница не загрузилась?): ${url}`);
  }
  try {
    return JSON.parse(match[1]);
  } catch (err) {
    throw new LangeekError(`__NEXT_DATA__ не является валидным JSON: ${url}; ${err?.message}`);
  }
}

/** subCategories из страницы индекса уровня ([] если путь структуры отсутствует). */
function extractSubCategories(html, url) {
  const data = extractNextData(html, url);
  const subs = data?.props?.pageProps?.initialState?.static?.category?.subCategories;
  return Array.isArray(subs) ? subs : [];
}

/**
 * GET индекса уровня: уроки langeek (урок = группа будущей заливки), отсортированные
 * по position. 0 уроков → ошибка с URL (защита от изменения структуры/редиректов).
 *
 * @param {object} options
 * @param {string} options.level уровень CEFR (A1…C2)
 * @param {(url: string) => Promise<string>} [options.fetchHtml] транспорт
 * @returns {Promise<{level: string, categoryId: number, slug: string, lessons: Array<object>}>}
 * @throws {LangeekError}
 */
export async function fetchLevelIndex({ level, ...transportOpts }) {
  const category = LEVEL_CATEGORIES[level];
  if (!category) {
    throw new LangeekError(
      `неизвестный уровень "${level}"; допустимые: ${Object.keys(LEVEL_CATEGORIES).join(", ")}`,
    );
  }
  const url = `${BASE_URL}/en/vocab/category/${category.categoryId}/${category.slug}`;
  const html = await resolveTransport(transportOpts).get(url);
  const subs = extractSubCategories(html, url);
  if (subs.length === 0) {
    throw new LangeekError(`langeek вернул 0 уроков для уровня ${level} — проверьте URL ${url}`);
  }

  const lessons = subs
    .map((sub) => {
      const subId = Number(sub?.id);
      const position = Number(sub?.position);
      const wordsCount = Number(sub?.wordsCount);
      return {
        subId,
        position: Number.isFinite(position) ? position : 0,
        title: String(sub?.title ?? ""),
        originalTitle: String(sub?.originalTitle ?? ""),
        wordsCount: Number.isFinite(wordsCount) ? wordsCount : 0,
      };
    })
    .filter((lesson) => Number.isFinite(lesson.subId))
    .sort((a, b) => a.position - b.position);

  return { level, categoryId: category.categoryId, slug: category.slug, lessons };
}

/** Одна карточка word-list → поля карточки сид-скрипта (AC-2). */
function parseCard(card) {
  const main = card?.mainTranslation ?? {};
  const wordEntry = main?.word?.wordEntry;
  const wordEntryId = Number(wordEntry?.id);
  return {
    word: String(main?.title ?? "") || String(wordEntry?.entry ?? ""),
    wordEntryId: Number.isFinite(wordEntryId) ? wordEntryId : null,
    pos: canonicalPos(main?.partOfSpeech?.partOfSpeechType),
    definition: String(main?.translation ?? ""),
    translationRu: String(main?.localizedProperties?.translation ?? ""),
    examples: (Array.isArray(main?.examples) ? main.examples : []).map((example) => {
      const id = Number(example?.id);
      return {
        id: Number.isFinite(id) ? id : null,
        en: String(example?.example ?? ""),
        ru: String(example?.localizedProperties?.example ?? ""),
      };
    }),
  };
}

/**
 * GET урока (word-list, локаль en-RU): карточки с ВСЕМИ полями, которые даёт
 * сайт — word/pos/definition (EN) + translationRu + примеры {id, en, ru}.
 * 0 карточек → ошибка с URL.
 *
 * @param {object} options
 * @param {number} options.subId id урока из fetchLevelIndex
 * @param {(url: string) => Promise<string>} [options.fetchHtml] транспорт
 * @returns {Promise<{subId: number, title: string, cards: Array<object>}>}
 * @throws {LangeekError}
 */
export async function fetchLesson({ subId, ...transportOpts }) {
  const id = Number(subId);
  if (!Number.isFinite(id)) {
    throw new LangeekError(`некорректный subId урока: ${subId}`);
  }
  const url = `${BASE_URL}/en-RU/vocab/subcategory/${id}/word-list`;
  const html = await resolveTransport(transportOpts).get(url);
  const data = extractNextData(html, url);
  const subcategory = data?.props?.pageProps?.initialState?.static?.subcategory;
  const cards = Array.isArray(subcategory?.cards) ? subcategory.cards : [];
  if (cards.length === 0) {
    throw new LangeekError(`langeek вернул 0 карточек для урока ${id} — проверьте URL ${url}`);
  }
  return {
    subId: id,
    title: String(subcategory?.title ?? ""),
    cards: cards.map(parseCard),
  };
}

/**
 * Сбор уровня целиком: индекс + word-list каждого урока (транспорт общий —
 * лимит ≤2 запроса действует на весь сбор). limit — бюджет КАРТОЧЕК (как
 * --limit в CLI): уроки берутся по порядку, пока накоплено wordsCount ≥ limit,
 * последний урок обрезается ровно до limit.
 *
 * @param {object} options
 * @param {string} options.level уровень CEFR (A1…C2)
 * @param {number | null} [options.limit] бюджет карточек (null — все)
 * @param {(url: string) => Promise<string>} [options.fetchHtml] транспорт
 * @param {boolean} [options.cache] использовать дисковый кеш
 * @returns {Promise<{
 *   level: string, categoryId: number, slug: string,
 *   lessons: Array<{subId: number, position: number, title: string,
 *     originalTitle: string, wordsCount: number, cards: Array<object>}>,
 *   counts: {lessons: number, words: number, indexLessons: number},
 *   unknownPosTypes: string[],
 * }>}
 * @throws {LangeekError}
 */
export async function collectLevel({ level, limit = null, ...transportOpts }) {
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
    throw new LangeekError(`limit должен быть целым числом больше 0, получено ${limit}`);
  }
  const transport = resolveTransport(transportOpts);
  const shared = { ...transportOpts, transport };

  const index = await fetchLevelIndex({ level, ...shared });

  // Бюджет карточек: берём уроки по порядку, пока их wordsCount не покроют limit.
  let selected = index.lessons;
  if (limit !== null) {
    selected = [];
    let accumulated = 0;
    for (const lesson of index.lessons) {
      selected.push(lesson);
      accumulated += lesson.wordsCount;
      if (accumulated >= limit) break;
    }
  }

  const fetched = await Promise.all(
    selected.map(async (lesson) => {
      try {
        return await fetchLesson({ subId: lesson.subId, ...shared });
      } catch (err) {
        throw new LangeekError(
          `урок "${lesson.title}" (subId ${lesson.subId}): ${err?.message ?? err}`,
        );
      }
    }),
  );

  const unknownPos = new Set();
  const lessons = [];
  let budget = limit === null ? Infinity : limit;
  let words = 0;
  for (let i = 0; i < selected.length && budget > 0; i++) {
    const cards = fetched[i].cards.slice(0, budget);
    if (cards.length === 0) continue;
    budget -= cards.length;
    words += cards.length;
    for (const card of cards) {
      if (card.pos && !isKnownPos(card.pos)) unknownPos.add(card.pos);
    }
    lessons.push({
      ...selected[i],
      title: selected[i].title || fetched[i].title,
      cards,
    });
  }

  return {
    level: index.level,
    categoryId: index.categoryId,
    slug: index.slug,
    lessons,
    counts: { lessons: lessons.length, words, indexLessons: index.lessons.length },
    unknownPosTypes: [...unknownPos].sort(),
  };
}
