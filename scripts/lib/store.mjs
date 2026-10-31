/**
 * F4: запись собранного словаря (langeek + Qwen) в SQLite приложения.
 *
 * Контракт записи (AC-4 — идемпотентность):
 *  - никаких DELETE и INSERT OR REPLACE: OR REPLACE — фактически DELETE+INSERT,
 *    каскадно уничтожающий user_vocabulary_progress
 *    (FK word_id → vocabulary_entries.id ON DELETE cascade, schema.ts:178-180);
 *  - запись конфликтует по цели (word, cefr_level) — уникальный индекс
 *    uq_vocab_entry_word_level (schema.ts:169); группа — по детерминированному
 *    PK id, потому что уникала на (name, cefr_level) нет (schema.ts:146-152);
 *  - UPDATE трогает только пустые колонки (NULL или '') — непустое поле
 *    не перезаписывается (побеждает первый источник), id и created_at не
 *    упоминаются в SET вовсе; повторный прогон не меняет счётчики;
 *  - пишутся только полные карточки (результат mergeCard): слово без
 *    обогащения в БД не попадает (AC-8).
 *
 * Перед записью поля нормализуются: pos → каноническая полная форма
 * (обход бага normalizePOS, queries.ts:557-572), examples[].en очищается от
 * HTML-тегов (рендер через dangerouslySetInnerHTML, LevelDetail.tsx:132),
 * examples[].ru — от маркера **…**, JSON-колонки пишутся точным JSON-текстом,
 * group_name = title урока дословно (ключ groupProgress[g.name]:
 * queries.ts:605, VocabularyDashboard.tsx:187).
 *
 * Модуль не открывает БД и не мигрирует её — передаётся готовый DatabaseSync
 * (scripts/lib/db.mjs: openDb + assertSchema до вызова, withTransaction вокруг).
 */
import { canonicalPos } from "./langeek.mjs";
import { mergeCard } from "./qwen.mjs";

/* ─── Детерминированные id ──────────────────────────────────── */

/**
 * Slug: нижний регистр, любые последовательности небуквенно-цифровых символов
 * → один дефис, дефисы по краям срезаются. Unicode-буквы сохраняются («Урок 1»
 * → «урок-1»). Пустой ввод → "" — вызывающий подставляет запасной id.
 *
 * @param {string | null | undefined} text
 * @returns {string}
 */
export function slug(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * FNV-1a (32 бит) → base36: запасной суффикс id, когда slug двух РАЗНЫХ слов
 * совпал. Чистая детерминированная функция — id стабилен между прогонами.
 *
 * @param {string} text
 * @returns {string}
 */
function shortHash(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Детерминированный id группы: `${level}-${slug(title)}` → «a1-hello».
 * Два урока одного уровня могут называться одинаково → второй (и далее)
 * получает суффикс `-{subId}`. `used` — id, уже занятые в рамках уровня:
 * уроки обрабатываются в порядке position, поэтому присвоение детерминировано
 * (прогон с --limit охватывает префикс того же порядка — id не «прыгают»).
 *
 * @param {string} level уровень CEFR (A1…C2)
 * @param {string} title title урока (дословно)
 * @param {number} subId id урока langeek — суффикс при коллизии
 * @param {Set<string>} [used] id, занятые в рамках уровня (накапливается)
 * @returns {string}
 */
export function groupId(level, title, subId, used = new Set()) {
  const prefix = String(level).toLowerCase();
  const base = slug(title);
  const baseId = base ? `${prefix}-${base}` : `${prefix}-lesson-${subId}`;
  const id = used.has(baseId) ? `${baseId}-${subId}` : baseId;
  used.add(id);
  return id;
}

/**
 * Детерминированный id записи: `${level}-${slug(word)}` → «a1-hello».
 * Одинаково для слова в двух уроках одного уровня: конфликт по
 * (word, cefr_level) решается в пользу первой встречи, id не меняется — на
 * него ссылается user_vocabulary_progress. PK-коллизия двух РАЗНЫХ слов с
 * одним slug'ом добирается в upsertEntries суффиксом shortHash(word).
 *
 * @param {string} level
 * @param {string} word
 * @returns {string}
 */
export function entryId(level, word) {
  const prefix = String(level).toLowerCase();
  const base = slug(word);
  return base ? `${prefix}-${base}` : `${prefix}-w-${shortHash(String(word ?? ""))}`;
}

/* ─── Санитизация ───────────────────────────────────────────── */

/**
 * Вырезает HTML-теги, оставляя видимый текст: `<b>x</b>` → `x`,
 * `<br>` → пробел (соседние слова не слипаются). Нужно LevelDetail — примеры
 * рендерятся через dangerouslySetInnerHTML (LevelDetail.tsx:132).
 *
 * @param {string | null | undefined} text
 * @returns {string}
 */
export function stripHtml(text) {
  return String(text ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Снимает markdown-акценты: `**…**` (langeek и Qwen отдают ru-примеры с
 * маркером жирного — «**Привет**, я студент») и непарные `*слово*`
 * (звёздочки по краям текста не трогаются — «5 * 3» останется «5 * 3»).
 *
 * @param {string | null | undefined} text
 * @returns {string}
 */
export function stripMarkdownEmphasis(text) {
  return String(text ?? "")
    .replace(/\*\*/g, "")
    .replace(/\*([^\s*](?:[^*]*[^\s*])?)\*/g, "$1")
    .trim();
}

/* ─── Сборка строк из данных F2 + F3 ────────────────────────── */

/**
 * Группы уровня из уроков langeek: id детерминированный (коллизия slug'а →
 * `-{subId}`), name — title дословно, cefr_level — уровень, sort_order —
 * позиция урока (в этом порядке дашборд и показывает уроки), description —
 * originalTitle («Lesson 1»), если он есть.
 *
 * @param {object} options
 * @param {string} options.level уровень CEFR
 * @param {Array<object>} options.lessons уроки collectLevel (порядок position)
 * @returns {Array<{id: string, name: string, cefrLevel: string,
 *   description: string | null, sortOrder: number}>}
 */
export function buildGroups({ level, lessons }) {
  const used = new Set();
  return (lessons ?? []).map((lesson) => ({
    id: groupId(level, lesson?.title, lesson?.subId, used),
    name: String(lesson?.title ?? ""),
    cefrLevel: level,
    description: lesson?.originalTitle ? String(lesson.originalTitle) : null,
    sortOrder: Number.isFinite(lesson?.position) ? lesson.position : 0,
  }));
}

/**
 * Ключ слова — как в нормализации checkpoint'а planEnrichment (qwen.mjs:168):
 * трим + нижний регистр, чтобы результаты обогащения находились точно.
 *
 * @param {string | null | undefined} word
 * @returns {string}
 */
const wordKey = (word) =>
  String(word ?? "")
    .trim()
    .toLowerCase();

/**
 * Полные карточки уровня: mergeCard(langeek, результат обогащения) + cefrLevel
 * + groupName (title урока дословно). Слово без результата обогащения
 * пропускается и считается skipped — неполная карточка в БД не пишется (AC-8).
 * Неполной считается и карточка без ru-перевода или без примеров: если
 * источник (en-RU) их не дал, строка с пустым полем не пишется — AC-5/AC-10
 * требуют 0 пустых translation/examples, а AC-8 — что неполная карточка в
 * БД не пишется (F7: 123 слова B1 без примеров и 14 фраз без перевода —
 * свойство источника, не баг парсинга; удалены из БД разово).
 * Дедупликация по normKey (трим+lowercase, как planEnrichment): слово,
 * встреченное в двух уроках (в т.ч. с разным регистром — «Mandarin»/«mandarin»),
 * даёт ОДНУ запись — первый источник выигрывает. Иначе регистрозависимый
 * уникальный индекс (word, cefr_level) держал бы две строки на одно слово.
 *
 * @param {object} options
 * @param {string} options.level уровень CEFR
 * @param {Array<object>} options.lessons уроки collectLevel
 * @param {Map<string, object>} [options.results] слово-ключ → enrichmentResult
 * @returns {{entries: Array<object>, skipped: number}}
 */
export function buildEntries({ level, lessons, results = new Map() }) {
  const entries = [];
  const seen = new Set();
  let skipped = 0;
  for (const lesson of lessons ?? []) {
    for (const card of lesson?.cards ?? []) {
      const word = typeof card?.word === "string" ? card.word.trim() : "";
      const key = wordKey(word);
      if (key === "" || seen.has(key)) continue;
      seen.add(key);
      const result = results.get(key);
      if (!result) {
        skipped += 1;
        continue;
      }
      const merged = mergeCard(card, result);
      if (merged.translation === "" || merged.examples.length === 0) {
        skipped += 1;
        continue;
      }
      entries.push({
        word: merged.word,
        pos: merged.pos,
        translation: merged.translation,
        phonetic: merged.phonetic,
        definition: merged.definition,
        examples: merged.examples,
        synonyms: merged.synonyms,
        cefrLevel: level,
        groupName: lesson?.title ?? "",
      });
    }
  }
  return { entries, skipped };
}

/* ─── Upset ─────────────────────────────────────────────────── */

const INSERT_GROUP_SQL = `
  INSERT INTO vocabulary_groups (id, name, cefr_level, description, sort_order)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    cefr_level = excluded.cefr_level,
    description = excluded.description,
    sort_order = excluded.sort_order`;

/**
 * Запись: INSERT … ON CONFLICT(word, cefr_level) DO UPDATE, где каждая колонка
 * обновляется ТОЛЬКО если сейчас NULL или ''. id/created_at в SET нет вообще;
 * строка с уже существующим (word, cefr_level) резолвится в UPDATE той же
 * строки (проверено: PK id того же row не мешает — конфликт-цель совпадает).
 */
const INSERT_ENTRY_SQL = `
  INSERT INTO vocabulary_entries
    (id, word, pos, translation, phonetic, definition, examples, synonyms,
     cefr_level, group_name, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(word, cefr_level) DO UPDATE SET
    pos = CASE WHEN vocabulary_entries.pos IS NULL OR vocabulary_entries.pos = ''
      THEN excluded.pos ELSE vocabulary_entries.pos END,
    translation = CASE WHEN vocabulary_entries.translation IS NULL OR vocabulary_entries.translation = ''
      THEN excluded.translation ELSE vocabulary_entries.translation END,
    phonetic = CASE WHEN vocabulary_entries.phonetic IS NULL OR vocabulary_entries.phonetic = ''
      THEN excluded.phonetic ELSE vocabulary_entries.phonetic END,
    definition = CASE WHEN vocabulary_entries.definition IS NULL OR vocabulary_entries.definition = ''
      THEN excluded.definition ELSE vocabulary_entries.definition END,
    examples = CASE WHEN vocabulary_entries.examples IS NULL OR vocabulary_entries.examples = ''
      THEN excluded.examples ELSE vocabulary_entries.examples END,
    synonyms = CASE WHEN vocabulary_entries.synonyms IS NULL OR vocabulary_entries.synonyms = ''
      THEN excluded.synonyms ELSE vocabulary_entries.synonyms END,
    group_name = CASE WHEN vocabulary_entries.group_name IS NULL OR vocabulary_entries.group_name = ''
      THEN excluded.group_name ELSE vocabulary_entries.group_name END`;

/** Пустое поле: NULL/undefined/'' — то же, что SQL `IS NULL OR = ''`. */
const isEmpty = (value) => value === null || value === undefined || value === "";

/** Текстовое поле: трим; пусто → null (колонка остаётся «пустой» для fill). */
function toText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text === "" ? null : text;
}

/** now — ISO-строка или функция, её возвращающая; по умолчанию текущий момент. */
function resolveNow(now) {
  if (typeof now === "function") return String(now());
  if (now !== undefined && now !== null) return String(now);
  return new Date().toISOString();
}

/** examples/synonyms → точный JSON-текст массива; пусто → null (колонка «пустая»). */
function jsonColumn(list) {
  return list.length > 0 ? JSON.stringify(list) : null;
}

/** examples → [{en, ru}] с санитизацией; пустые пары отбрасываются. */
function normalizeExamples(value) {
  const list = Array.isArray(value) ? value : [];
  return list
    .map((example) => ({
      en: stripHtml(example?.en),
      ru: stripMarkdownEmphasis(example?.ru),
    }))
    .filter((example) => example.en !== "" || example.ru !== "");
}

/** synonyms → массив непустых строк без markdown-акцентов. */
function normalizeSynonyms(value) {
  const list = Array.isArray(value) ? value : [];
  return list.map((item) => stripMarkdownEmphasis(item)).filter((text) => text !== "");
}

/**
 * Идемпотентный upsert групп: INSERT … ON CONFLICT(id) DO UPDATE (так обходит
 * отсутствие уникала (name, cefr_level) без миграции). Поля детерминированы от
 * урока: совпадающие строки не трогаются (unchanged — файл не пишется),
 * изменившиеся обновляются целиком (это метаданные источника, а не
 * пользовательские данные; NULL-описание заполняется).
 *
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {Array<{id: string, name: string, cefrLevel?: string,
 *   description?: string | null, sortOrder?: number}>} groups из buildGroups
 * @param {{now?: string | (() => string)}} [options] now принят для
 *   единообразия API с upsertEntries — у групп нет колонки created_at
 * @returns {{inserted: number, updated: number, unchanged: number}}
 */
export function upsertGroups(db, groups, { now: _now } = {}) {
  const counters = { inserted: 0, updated: 0, unchanged: 0 };
  const select = db.prepare(
    "SELECT name, cefr_level, description, sort_order FROM vocabulary_groups WHERE id = ?",
  );
  const upsert = db.prepare(INSERT_GROUP_SQL);
  for (const group of groups) {
    const id = String(group.id);
    const name = String(group.name ?? "");
    const cefrLevel =
      group.cefrLevel === undefined || group.cefrLevel === null ? null : String(group.cefrLevel);
    const description =
      group.description === undefined || group.description === null
        ? null
        : String(group.description);
    const sortOrder = Number.isFinite(group.sortOrder) ? group.sortOrder : 0;

    const existing = select.get(id);
    if (existing === undefined) {
      upsert.run(id, name, cefrLevel, description, sortOrder);
      counters.inserted += 1;
      continue;
    }
    const unchanged =
      existing.name === name &&
      (existing.cefr_level ?? null) === cefrLevel &&
      (existing.description ?? null) === description &&
      Number(existing.sort_order ?? 0) === sortOrder;
    if (unchanged) {
      counters.unchanged += 1;
      continue;
    }
    upsert.run(id, name, cefrLevel, description, sortOrder);
    counters.updated += 1;
  }
  return counters;
}

/**
 * Идемпотентный upsert записей: INSERT … ON CONFLICT(word, cefr_level)
 * DO UPDATE (цель конфликта — уникальный индекс uq_vocab_entry_word_level).
 * Каждая колонка обновляется только когда сейчас NULL или '': в SQL — CASE, в
 * JS — та же проверка перед запуском, поэтому «unchanged»-строки вообще не
 * пишутся в файл. id/created_at в SET не входят; DELETE и INSERT OR REPLACE
 * не используются — user_vocabulary_progress переживает повторные прогоны.
 *
 * Защита от PK-коллизии: id = entryId(level, word), но slug двух разных слов
 * может совпасть («ice cream» / «ice-cream») — занятый id добирает суффикс
 * shortHash(word); суффикс детерминирован, а существующие строки при повторном
 * прогоне находятся по (word, cefr_level) и свой id не меняют.
 *
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {Array<object>} entries полные карточки (buildEntries)
 * @param {{now?: string | (() => string)}} [options] now — ISO-строка
 *   created_at (или функция, её возвращающая); по умолчанию текущий момент
 * @returns {{inserted: number, updated: number, unchanged: number, skipped: number}}
 */
export function upsertEntries(db, entries, { now } = {}) {
  const counters = { inserted: 0, updated: 0, unchanged: 0, skipped: 0 };
  const createdAt = resolveNow(now);
  const select = db.prepare(
    "SELECT id, pos, translation, phonetic, definition, examples, synonyms, group_name " +
      "FROM vocabulary_entries WHERE word = ? AND cefr_level = ?",
  );
  const byId = db.prepare("SELECT word FROM vocabulary_entries WHERE id = ?");
  const upsert = db.prepare(INSERT_ENTRY_SQL);

  for (const entry of entries) {
    const word = typeof entry.word === "string" ? entry.word.trim() : "";
    const level = typeof entry.cefrLevel === "string" ? entry.cefrLevel.trim() : "";
    if (word === "" || level === "") {
      counters.skipped += 1;
      continue;
    }

    const row = {
      pos: toText(canonicalPos(entry.pos)),
      translation: toText(entry.translation),
      phonetic: toText(entry.phonetic),
      definition: toText(entry.definition),
      // JSON-колонки — точный JSON-текст; пустой массив → NULL, чтобы колонка
      // считалась пустой и заполнялась следующим прогоном
      examples: jsonColumn(normalizeExamples(entry.examples)),
      synonyms: jsonColumn(normalizeSynonyms(entry.synonyms)),
      // дословно, без трима: в приложении это ключ поиска groupProgress[g.name
      // === vocabulary_groups.name]
      groupName:
        entry.groupName === undefined || entry.groupName === null ? null : String(entry.groupName),
    };

    const existing = select.get(word, level);
    if (existing === undefined) {
      upsert.run(resolveEntryId(byId, level, word), word, ...toParams(row, level, createdAt));
      counters.inserted += 1;
      continue;
    }

    const fills = [];
    if (isEmpty(existing.pos) && row.pos !== null) fills.push("pos");
    if (isEmpty(existing.translation) && row.translation !== null) fills.push("translation");
    if (isEmpty(existing.phonetic) && row.phonetic !== null) fills.push("phonetic");
    if (isEmpty(existing.definition) && row.definition !== null) fills.push("definition");
    if (isEmpty(existing.examples) && row.examples !== null) fills.push("examples");
    if (isEmpty(existing.synonyms) && row.synonyms !== null) fills.push("synonyms");
    if (isEmpty(existing.group_name) && row.groupName !== null && row.groupName !== "") {
      fills.push("group_name");
    }
    if (fills.length === 0) {
      counters.unchanged += 1;
      continue;
    }
    upsert.run(existing.id, word, ...toParams(row, level, createdAt));
    counters.updated += 1;
  }
  return counters;
}

/** Параметры строки записи после id и word (порядок INSERT_ENTRY_SQL). */
function toParams(row, level, createdAt) {
  return [
    row.pos,
    row.translation,
    row.phonetic,
    row.definition,
    row.examples,
    row.synonyms,
    level,
    row.groupName,
    createdAt,
  ];
}

/**
 * id новой строки: базовый entryId, а если он занят другой строкой (slug двух
 * разных слов совпал) — детерминированный суффикс shortHash(word).
 *
 * @param {{get: (id: string) => object | undefined}} byId запрос по PK
 * @param {string} level
 * @param {string} word
 * @returns {string}
 */
function resolveEntryId(byId, level, word) {
  const base = entryId(level, word);
  if (byId.get(base) === undefined) return base;
  const suffixed = `${base}-${shortHash(word)}`;
  if (byId.get(suffixed) === undefined) return suffixed;
  let attempt = 2;
  while (byId.get(`${suffixed}-${attempt}`) !== undefined) attempt += 1;
  return `${suffixed}-${attempt}`;
}
