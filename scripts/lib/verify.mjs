/**
 * F5/F6: верификация залитого уровня — sqlite-запросы режима --verify
 * (scripts/seed-vocab.mjs). Шесть независимых проверок, каждая логируется
 * OK/FAIL с числами; exit-код 0 только когда все проверки OK (AC-1, AC-5).
 *
 * Проверки (порядок из плана F5 + статистика синонимов из F6):
 *  1. groups  — группы уровня: для A1 ровно 32 урока langeek, имена непустые;
 *  2. entries — записи уровня: >0, точное ожидание из EXPECTED_LEVELS
 *               (уникальные слова уровня после дедупа (word, cefr_level));
 *  3. empty   — 0 строк с пустыми definition/examples/phonetic/translation/
 *               group_name (пусто = NULL или ''); строки без синонимов сюда
 *               не входят — они разрешены (AC-5 смягчён);
 *  4. synonyms— СТАТИСТИКА покрытия синонимов (N% + числа), НЕ валит verify;
 *  5. pos     — только канонические полные формы (CANONICAL_POS, langeek.mjs);
 *  6. dupes   — нет дублей по (word, cefr_level).
 *
 * Модуль БД не открывает — передаётся готовый DatabaseSync
 * (openDb + assertSchema из scripts/lib/db.mjs), как и store.mjs; сам по себе
 * он ничего не пишет (только SELECT).
 */
import { CANONICAL_POS } from "./langeek.mjs";

/**
 * Фиксированные ожидания по уровню: groups — уроки langeek, cards — карточки
 * из research (mission/research.md), entries — строк в БД после дедупа
 * уникальным индексом uq_vocab_entry_word_level (word, cefr_level).
 *
 * A1: 609 карточек − 10 слов, повторяющихся в двух уроках (orange, light, back,
 * old, right, fish, chicken, to call, to get, what) = 599 строк (обнаружено при
 * реальном прогоне F5). Межурочные дубли есть и на других уровнях — entries
 * пересчитаны по реальному сбору всех уровней 2026-10-02 (счётчик уникальных
 * слов по collectLevel): A2 1581 → 1496, B1 1850 → 1755, B2 2223 → 2157,
 * C1 2481 → 2411, C2 2152 → 2139. Число 609/1581/… из research — это КАРТОЧКИ,
 * их подтверждает сбор («слов: N» в логе), строк в БД столько никогда не будет.
 *
 * F7 (2026-10-02): entries пересчитаны с учётом фильтра неполных карточек
 * (buildEntries не пишет строки без translation и/или без examples, AC-8) и
 * дедупа по normKey (регистровые дубли вида «Mandarin»/«mandarin» дают одну
 * строку). Источник не даёт примеры 126 уник. словам B1 и перевод 14 фразам
 * B2/C1/C2 (проверено по en-RU И en word-list) — эти строки удалены из БД,
 * ожидания снижены: B1 1755 → 1631, B2 2157 → 2153, C1 2411 → 2408,
 * C2 2139 → 2131. A1/A2 без изменений. Единственное слово, не записанное по
 * недоступности источника, — «application» (B1 и C1, wordEntryId 9125):
 * страница слова стабильно отдаёт HTTP 500, обогащение невозможно, по AC-8
 * неполная карточка не пишется (повторный запуск переспросит её снова).
 */
export const EXPECTED_LEVELS = Object.freeze({
  A1: Object.freeze({ groups: 32, entries: 599, cards: 609 }),
  A2: Object.freeze({ groups: 50, entries: 1496, cards: 1581 }),
  B1: Object.freeze({ groups: 58, entries: 1631, cards: 1850 }),
  B2: Object.freeze({ groups: 64, entries: 2153, cards: 2223 }),
  C1: Object.freeze({ groups: 67, entries: 2408, cards: 2481 }),
  C2: Object.freeze({ groups: 89, entries: 2131, cards: 2152 }),
});

/**
 * Ключевые поля карточки, обязанные быть непустыми (AC-5). synonyms ЗДЕСЬ
 * НЕТ: смягчение 2026-10-02 — ~24% слов лексически без синонимов, их
 * покрытие считает отдельная статистика checkSynonymsCoverage.
 */
export const KEY_FIELDS = Object.freeze([
  "definition",
  "examples",
  "phonetic",
  "translation",
  "group_name",
]);

/** COUNT(*) из одного scalar-запроса. */
function count(db, sql, params = []) {
  const row = db.prepare(sql).get(...params);
  return Number(row?.n ?? 0);
}

/** Пустое поле: NULL или '' — как в условии AC-5. */
const isEmptySql = (field) => `(${field} IS NULL OR ${field} = '')`;

/** Плейсхолдеры ? для списка канонических частей речи. */
const POS_PLACEHOLDERS = CANONICAL_POS.map(() => "?").join(", ");

/**
 * Проверка 1: группы уровня. Ожидаемое число — EXPECTED_LEVELS[level].groups
 * (или явный expectedGroups); для уровней без ожидания — просто >0. Имена
 * уроков дословно от langeek, поэтому пустое name тоже FAIL.
 *
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} level уровень CEFR
 * @param {number | null} [expectedGroups] ожидаемое число групп (null → >0)
 * @returns {{id: string, title: string, ok: boolean, detail: string}}
 */
export function checkGroups(db, level, expectedGroups = null) {
  const expected = expectedGroups ?? EXPECTED_LEVELS[level]?.groups ?? null;
  const total = count(db, "SELECT COUNT(*) AS n FROM vocabulary_groups WHERE cefr_level = ?", [
    level,
  ]);
  const unnamed = count(
    db,
    "SELECT COUNT(*) AS n FROM vocabulary_groups WHERE cefr_level = ? AND " +
      "(name IS NULL OR name = '')",
    [level],
  );
  const ok = (expected === null ? total > 0 : total === expected) && unnamed === 0;
  const expectation = expected === null ? ">0" : `ожидалось ${expected}`;
  return {
    id: "groups",
    title: "группы уровня",
    ok,
    detail: `группы ${level}: ${total} (${expectation}), без имени ${unnamed}`,
  };
}

/**
 * Проверка 2: записи уровня. Ожидаемое число — EXPECTED_LEVELS[level].entries
 * (или явный expectedEntries); всегда обязано быть >0.
 *
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} level уровень CEFR
 * @param {number | null} [expectedEntries] ожидаемое число записей (null → >0)
 * @returns {{id: string, title: string, ok: boolean, detail: string}}
 */
export function checkEntries(db, level, expectedEntries = null) {
  const expected = expectedEntries ?? EXPECTED_LEVELS[level]?.entries ?? null;
  const total = count(db, "SELECT COUNT(*) AS n FROM vocabulary_entries WHERE cefr_level = ?", [
    level,
  ]);
  const ok = total > 0 && (expected === null || total === expected);
  const expectation = expected === null ? ">0" : `ожидалось ${expected}`;
  return {
    id: "entries",
    title: "записи уровня",
    ok,
    detail: `записи ${level}: ${total} (${expectation})`,
  };
}

/**
 * Проверка 3: ни одной строки с пустым ключевым полем (пусто = NULL или '').
 * При FAIL detail перечисляет, в каких полях сколько пустых значений.
 *
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} level уровень CEFR
 * @returns {{id: string, title: string, ok: boolean, detail: string}}
 */
export function checkEmptyFields(db, level) {
  const rows = count(
    db,
    `SELECT COUNT(*) AS n FROM vocabulary_entries WHERE cefr_level = ? AND ` +
      KEY_FIELDS.map(isEmptySql).join(" OR "),
    [level],
  );
  const perField = KEY_FIELDS.map((field) => ({
    field,
    n: count(
      db,
      `SELECT COUNT(*) AS n FROM vocabulary_entries WHERE cefr_level = ? AND ${isEmptySql(field)}`,
      [level],
    ),
  }));
  const total = count(db, "SELECT COUNT(*) AS n FROM vocabulary_entries WHERE cefr_level = ?", [
    level,
  ]);
  const bad = perField.filter((item) => item.n > 0);
  const ok = rows === 0;
  return {
    id: "empty-fields",
    title: "пустые ключевые поля",
    ok,
    detail: ok
      ? `строк с пустыми полями: 0 из ${total} (${KEY_FIELDS.join(", ")})`
      : `строк с пустыми полями: ${rows} из ${total} — ` +
        bad.map((item) => `${item.field}=${item.n}`).join(", "),
  };
}

/**
 * Проверка 4 (статистика F6): покрытие синонимами. НЕ валит verify (AC-5
 * смягчён — ~24% слов лексически без синонимов), но число строк без
 * синонимов и процент обязаны быть в логе честно.
 *
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} level уровень CEFR
 * @returns {{id: string, title: string, ok: boolean, detail: string}}
 */
export function checkSynonymsCoverage(db, level) {
  const total = count(db, "SELECT COUNT(*) AS n FROM vocabulary_entries WHERE cefr_level = ?", [
    level,
  ]);
  const filled = count(
    db,
    `SELECT COUNT(*) AS n FROM vocabulary_entries WHERE cefr_level = ? AND NOT ${isEmptySql(
      "synonyms",
    )}`,
    [level],
  );
  const empty = total - filled;
  const percent = total === 0 ? 0 : Math.round((filled / total) * 100);
  return {
    id: "synonyms-coverage",
    title: "покрытие синонимов (статистика)",
    ok: true,
    detail:
      `покрытие ${percent}%: с синонимами ${filled} из ${total}, без ${empty} ` +
      "(пустые синонимы разрешены, AC-5)",
  };
}

/**
 * Проверка 5: только канонические полные формы pos (полные слова в нижнем
 * регистре — сокращения вида «adv.» искажает normalizePOS, queries.ts:557-572).
 * NULL/пустое pos тоже считается неканоническим.
 *
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} level уровень CEFR
 * @returns {{id: string, title: string, ok: boolean, detail: string}}
 */
export function checkCanonicalPos(db, level) {
  const bad = `(pos IS NULL OR pos = '' OR pos NOT IN (${POS_PLACEHOLDERS}))`;
  const rows = count(
    db,
    `SELECT COUNT(*) AS n FROM vocabulary_entries WHERE cefr_level = ? AND ${bad}`,
    [level, ...CANONICAL_POS],
  );
  const ok = rows === 0;
  let detail = `неканонических pos: ${rows} (формы: ${CANONICAL_POS.join(", ")})`;
  if (!ok) {
    const samples = db
      .prepare(
        `SELECT DISTINCT pos FROM vocabulary_entries WHERE cefr_level = ? AND ${bad} LIMIT 5`,
      )
      .all(level, ...CANONICAL_POS)
      .map((row) => (row.pos === null ? "NULL" : JSON.stringify(String(row.pos))));
    detail += `; примеры: ${samples.join(", ")}`;
  }
  return { id: "canonical-pos", title: "канонические pos", ok, detail };
}

/**
 * Проверка 6: нет дублей по (word, cefr_level) — тот же GROUP BY/HAVING, что
 * в sqlite3-проверках scripts/AGENTS.md. Уникальный индекс
 * uq_vocab_entry_word_level не даёт возникнуть дублю в здоровой базе, но
 * проверка не полагается на его существование.
 *
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} level уровень CEFR
 * @returns {{id: string, title: string, ok: boolean, detail: string}}
 */
export function checkDuplicates(db, level) {
  const rows = db
    .prepare(
      "SELECT word, COUNT(*) AS c FROM vocabulary_entries WHERE cefr_level = ? " +
        "GROUP BY word, cefr_level HAVING COUNT(*) > 1 ORDER BY word",
    )
    .all(level);
  const ok = rows.length === 0;
  const detail = ok
    ? "дубликатов (word, cefr_level): 0"
    : `дубликатов (word, cefr_level): ${rows.length} — ` +
      rows
        .slice(0, 3)
        .map((row) => `${row.word}×${row.c}`)
        .join(", ");
  return { id: "duplicates", title: "дубли (word, cefr_level)", ok, detail };
}

/**
 * Все шесть проверок уровня одной структурой. Порядок: groups → entries →
 * empty → synonyms-coverage (статистика, всегда ok) → pos → dupes; результат
 * удобно логировать построчно (OK/FAIL + detail с числами) и сворачивать в
 * exit-код: 0 только при ok === true.
 *
 * @param {import("node:sqlite").DatabaseSync} db открытая БД (только чтение)
 * @param {object} options
 * @param {string} options.level уровень CEFR
 * @param {number} [options.expectedGroups] переопределение ожидания групп
 * @param {number} [options.expectedEntries] переопределение ожидания записей
 * @returns {{level: string, ok: boolean,
 *   checks: Array<{id: string, title: string, ok: boolean, detail: string}>}}
 */
export function verifyLevel(db, { level, expectedGroups, expectedEntries } = {}) {
  const checks = [
    checkGroups(db, level, expectedGroups ?? null),
    checkEntries(db, level, expectedEntries ?? null),
    checkEmptyFields(db, level),
    checkSynonymsCoverage(db, level),
    checkCanonicalPos(db, level),
    checkDuplicates(db, level),
  ];
  return { level, ok: checks.every((check) => check.ok), checks };
}
