#!/usr/bin/env node
/**
 * Заливка словаря CEFR (уроки langeek.co, обогащение phonetic/synonyms
 * страницами слов langeek, опциональный фолбэк — локальная Qwen) в файл
 * SQLite приложения напрямую через node:sqlite, минуя Tauri IPC.
 *
 * F1 (скелет): разбор CLI → открытие БД → guard схемы.
 * F2 (сбор): индекс уроков langeek + word-list каждого урока (локаль en-RU)
 * через scripts/lib/langeek.mjs — ответы кешируются в .seed-cache/, поэтому
 * повторный прогон честно офлайновый. Переменные окружения:
 *   SEED_VOCAB_CACHE_DIR — свой каталог кеша;
 *   SEED_VOCAB_OFFLINE=1 — не ходить в сеть при промахе кеша (тесты).
 * F6 (обогащение по умолчанию): scripts/lib/wordpage.mjs — phonetic и синонимы
 * со страницы слова dictionary.langeek.co/en/word/{wordEntryId}?entry={word};
 * checkpoint .seed-cache/qwen-{level}.json ОБЩИЙ с прежним Qwen-прогоном
 * (накопленные слова не переспрашиваются), страницы кешируются по wordEntryId,
 * битая/недоступная страница не роняет прогон — слово просто остаётся
 * «не обогащённым» и будет переспрошено при следующем запуске (AC-9).
 * F3 (опциональный фолбэк, --llm): scripts/lib/qwen.mjs — локальная Qwen
 * спрашивается ТОЛЬКО при --llm и ТОЛЬКО для слов, где страница не дала
 * синонимов (или не загрузилась); без флага llama-server не запрашивается
 * вообще (AC-10). --skip-llm отключает обогащение целиком (отладка).
 * F4 (запись): scripts/lib/store.mjs — детерминированные id, идемпотентный
 * upsert в ОДНУ транзакцию на прогон: обновляются только пустые поля
 * (повторный прогон не меняет счётчики и не трогает user_vocabulary_progress);
 * пишутся только слова с результатом обогащения, при нуле полных карточек БД
 * не изменяется вовсе.
 * F5 (верификация): --verify — только sqlite-запросы к БД без какой-либо
 * записи (scripts/lib/verify.mjs): группы уровня (A1 = 32 с названиями уроков
 * langeek), записи уровня (A1 = 599: 609 собранных карточек − 10 слов,
 * повторяющихся в двух уроках — уникальный индекс (word, cefr_level) держит
 * одну строку на слово), 0 строк с пустыми ключевыми полями
 * (definition/examples/phonetic/translation/group_name), статистика покрытия
 * синонимов (не валит verify — пустые разрешены, AC-5), только канонические
 * pos, нет дублей по (word, cefr_level). Каждая проверка логируется OK/FAIL
 * с числами; exit 0 только если все OK, иначе 1 (AC-1, AC-5).
 * --dry-run запись в БД не делает (только план в логе), но обогащение
 * ВЫПОЛНЯЕТ: так прогон проверяет весь пайплайн; бюджетно: --dry-run --skip-llm.
 * Тестовый хук SEED_VOCAB_QWEN_TRANSPORT подменяет transport без сети.
 *
 * Примеры:
 *   node scripts/seed-vocab.mjs --level A1 --dry-run
 *   node scripts/seed-vocab.mjs --level A1 --limit 50 --db /tmp/test.db
 *   node scripts/seed-vocab.mjs --level A1 --llm   # + Qwen-фолбэк без синонимов
 *   node scripts/seed-vocab.mjs --level A1 --verify
 */
import path from "node:path";
import os from "node:os";
import { parseCliArgs, formatUsage } from "./lib/cli.mjs";
import { openDb, assertSchema, withTransaction } from "./lib/db.mjs";
import { collectLevel } from "./lib/langeek.mjs";
import {
  DEFAULT_BATCH_SIZE,
  checkpointFile,
  enrichLevel,
  ensureServer,
  enrichmentResultSchema,
  loadCheckpoint,
  mergeCard,
  planEnrichment,
  saveCheckpoint,
} from "./lib/qwen.mjs";
import { createWordPageTransport, fetchWordPage } from "./lib/wordpage.mjs";
import { buildEntries, buildGroups, upsertEntries, upsertGroups } from "./lib/store.mjs";
import { verifyLevel } from "./lib/verify.mjs";

const DEFAULT_DB_PATH = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  "com.english-teacher.app",
  "english-teacher.db",
);

/** Сколько слов показывать в отчёте сбора (все поля карточки). */
const SAMPLE_SIZE = 3;
/** Сколько обогащённых карточек показывать в сводке обогащения. */
const ENRICH_SAMPLE_SIZE = 2;
/** Сколько страниц слов обрабатывается между записями checkpoint'а (F6). */
const WORDPAGE_BATCH = 32;

/** Ключ слова для поиска результатов обогащения: трим + нижний регистр. */
const wordKey = (word) =>
  String(word ?? "")
    .trim()
    .toLowerCase();

/** Список слов для лога: длинный список обрезается до max с счётчиком. */
function formatWords(words, max = 10) {
  return words.length <= max
    ? words.join(", ")
    : `${words.slice(0, max).join(", ")} … (+${words.length - max})`;
}

function log(msg) {
  process.stdout.write(`[seed-vocab] ${msg}\n`);
}

/** Первые N слов собранного уровня в порядке уроков. */
function takeSample(lessons, size) {
  const sample = [];
  for (const lesson of lessons) {
    for (const card of lesson.cards) {
      sample.push(card);
      if (sample.length >= size) return sample;
    }
  }
  return sample;
}

/**
 * Сводка обогащения Qwen (F3, фаза --llm): обогащено / из checkpoint /
 * не удалось + 1-2 примера карточек в JSON. Слова, которые модель не смогла
 * дать валидными, = ненулевой exit-код (AC-8).
 */
function reportEnrichment({ cards, summary, log: writeLog }) {
  writeLog(
    `обогащение Qwen: обогащено ${summary.enriched}, из checkpoint ${summary.cached}, ` +
      `не удалось ${summary.failed.length} (слов ${summary.total})`,
  );
  const byKey = new Map(cards.map((card) => [card.word.trim().toLowerCase(), card]));
  let shown = 0;
  for (const [key, result] of summary.results) {
    if (shown >= ENRICH_SAMPLE_SIZE) break;
    const card = byKey.get(key);
    if (!card || !result) continue;
    writeLog(`обогащение: пример ${shown + 1}: ${JSON.stringify(mergeCard(card, result))}`);
    shown += 1;
  }
  if (summary.failed.length > 0) {
    writeLog(`не обогащены (${summary.failed.length}): ${summary.failed.join(", ")}`);
    writeLog("повторный запуск переспросит только эти слова — успешные уже в checkpoint");
    process.exitCode = 1;
  }
}

/**
 * F6: сводка обогащения страницами слов: сколько получено со страниц, сколько
 * из них без синонимов (разрешены, AC-5), сколько страниц не дало данных
 * (не роняет прогон, AC-9) + 1-2 примера собранных карточек в JSON.
 */
function reportWordpage({ cards, plan, stats, log: writeLog }) {
  writeLog(
    `обогащение (страница слова): со страниц ${stats.enriched}, без синонимов ${stats.noSynonyms}, ` +
      `без данных ${stats.failed.length} (к обработке ${plan.pending.length}, из checkpoint ${plan.cached})`,
  );
  if (stats.failed.length > 0) {
    writeLog(`страницы без данных (${stats.failed.length}): ${formatWords(stats.failed)}`);
    writeLog("эти слова не обогащены — повторный запуск переспросит только их страницы");
  }
  const byKey = new Map(cards.map((card) => [wordKey(card.word), card]));
  let shown = 0;
  for (const input of plan.pending) {
    if (shown >= ENRICH_SAMPLE_SIZE) break;
    const key = wordKey(input.word);
    const result = plan.results.get(key);
    const card = byKey.get(key);
    if (!result || !card) continue;
    writeLog(
      `обогащение (страница слова): пример ${shown + 1}: ${JSON.stringify(mergeCard(card, result))}`,
    );
    shown += 1;
  }
}

/**
 * F6: обогащение pending-слов страницами dictionary.langeek.co (без LLM).
 * Батчи WORDPAGE_BATCH: страницы тянутся через ОДИН транспорт (пул ≤2,
 * backoff на 429/403), после каждого успешного батча результаты пишутся в
 * checkpoint (только записи, проходящие enrichmentResultSchema: пустые
 * synonyms в checkpoint не попадают, но остаются в памяти прогона и пишутся
 * в БД — AC-5). Сетевые/структурные сбои копятся в stats.failed, прогон НЕ
 * роняется (AC-9): слово остаётся «не обогащённым» и будет переспрошено.
 *
 * @param {object} options
 * @param {Array<object>} options.inputs pending-слова planEnrichment
 * @param {Map<string, object>} options.results рабочая карта результатов
 * @param {Array<object>} options.cards карточки collectLevel (wordEntryId)
 * @param {Map<string, object>} options.baseEntries записи checkpoint'а до фазы
 * @param {string} options.file путь checkpoint'а
 * @param {boolean} options.offline офлайн-режим (SEED_VOCAB_OFFLINE=1)
 * @param {(msg: string) => void} options.log
 * @returns {Promise<{enriched: number, noSynonyms: number, failed: string[]}>}
 */
async function enrichFromWordPages({
  inputs,
  results,
  cards,
  baseEntries,
  file,
  offline,
  log: writeLog,
}) {
  const idByKey = new Map();
  for (const card of cards) {
    const key = wordKey(card.word);
    if (key !== "" && !idByKey.has(key) && Number.isInteger(card.wordEntryId)) {
      idByKey.set(key, card.wordEntryId);
    }
  }

  // Один транспорт на всю фазу — общий пул ≤2 параллельных запроса.
  const transport = createWordPageTransport({ offline, log: writeLog });
  const stats = { enriched: 0, noSynonyms: 0, failed: [] };
  const totalBatches = Math.ceil(inputs.length / WORDPAGE_BATCH);

  for (let i = 0; i < inputs.length; i += WORDPAGE_BATCH) {
    const batch = inputs.slice(i, i + WORDPAGE_BATCH);
    const outcomes = await Promise.all(
      batch.map((input) => {
        const wordEntryId = idByKey.get(wordKey(input.word));
        if (wordEntryId === undefined) {
          return Promise.resolve({
            word: input.word,
            wordEntryId: null,
            ok: false,
            error: "в карточке нет wordEntryId",
          });
        }
        return fetchWordPage({ wordEntryId, word: input.word, transport });
      }),
    );

    let added = 0;
    let batchFailed = 0;
    for (const outcome of outcomes) {
      if (!outcome.ok) {
        stats.failed.push(outcome.word);
        batchFailed += 1;
        writeLog(`страница слова недоступна: ${outcome.word} — ${outcome.error}`);
        continue;
      }
      if (outcome.phonetic === "") {
        stats.failed.push(outcome.word);
        batchFailed += 1;
        writeLog(`страница слова без произношения: ${outcome.word} — слово не обогащено`);
        continue;
      }
      results.set(wordKey(outcome.word), {
        word: outcome.word,
        phonetic: outcome.phonetic,
        synonyms: outcome.synonyms,
      });
      stats.enriched += 1;
      if (outcome.synonyms.length === 0) stats.noSynonyms += 1;
      added += 1;
    }

    if (added > 0) {
      // Checkpoint после каждого успешного батча: записи прошлых прогонов
      // (другой --limit) накапливаются, пустые synonyms не попадают (AC-8).
      const accumulated = new Map(baseEntries);
      for (const [key, result] of results) {
        if (enrichmentResultSchema.safeParse(result).success) accumulated.set(key, result);
      }
      saveCheckpoint(file, accumulated);
    }
    writeLog(
      `страница слова: батч ${Math.floor(i / WORDPAGE_BATCH) + 1}/${totalBatches}: ` +
        `+${added}, без данных ${batchFailed}`,
    );
  }
  return stats;
}

/**
 * F6+F3: обогащение собранного уровня. Порядок: checkpoint (накопленное не
 * переспрашивается) → страницы слов (по умолчанию, без LLM) → опциональный
 * Qwen-фолбэк (--llm) для слов, где страница не дала синонимов. Слова без
 * данных страниц копятся в сводку, но прогон завершается кодом 0 (AC-9);
 * ненулевой exit-код остаётся за неудачами модели при --llm (AC-8).
 *
 * @param {object} opts CLI-опции уровня
 * @param {Array<object>} cards карточки collectLevel всех уроков
 * @returns {Promise<Map<string, object>>} слово-ключ → результат обогащения
 *   (пустая Map при --skip-llm — F4 не найдёт полных карточек)
 */
async function enrichPhase(opts, cards) {
  if (opts.skipLlm) {
    log("skip-llm: обогащение пропущено (phonetic/synonyms останутся пустыми)");
    return new Map();
  }

  const file = checkpointFile({ level: opts.level });
  const { entries, dropped, corrupt } = loadCheckpoint(file);
  if (corrupt) log(`checkpoint повреждён (${file}) — слова будут запрошены заново`);
  else if (dropped > 0) log(`checkpoint: отброшено невалидных записей ${dropped}`);

  const plan = planEnrichment({ cards, entries });
  if (plan.pending.length === 0) {
    log(`обогащение: все ${plan.cached} сл. уже в checkpoint — вызовов модели не будет (${file})`);
    reportEnrichment({
      cards,
      summary: {
        results: plan.results,
        enriched: 0,
        cached: plan.cached,
        failed: [],
        total: plan.inputs.length,
      },
      log,
    });
    return plan.results;
  }

  // ── F6: страницы слов langeek — источник phonetic/synonyms по умолчанию ──
  log(
    `обогащение (страница слова): к обработке ${plan.pending.length} сл., из checkpoint ${plan.cached}`,
  );
  const stats = await enrichFromWordPages({
    inputs: plan.pending,
    results: plan.results,
    cards,
    baseEntries: entries,
    file,
    offline: process.env.SEED_VOCAB_OFFLINE === "1",
    log,
  });
  reportWordpage({ cards, plan, stats, log });

  // ── F3: опциональный фолбэк Qwen (--llm) — слова без синонимов/результата ──
  if (opts.llm) {
    const lacking = plan.inputs.filter((input) => {
      const result = plan.results.get(wordKey(input.word));
      return !result || !Array.isArray(result.synonyms) || result.synonyms.length === 0;
    });
    if (lacking.length === 0) {
      log("страница слова дала синонимы всем словам — вызовов Qwen не будет");
    } else {
      const batchSize = opts.llmBatch ?? DEFAULT_BATCH_SIZE;
      log(`обогащение Qwen: к обработке ${lacking.length} сл., из checkpoint 0, батч ${batchSize}`);
      // Отдельная map результатов модели: enrichLevel копит checkpoint сам и
      // не должен затереть записи страниц (и наоборот — страницы с пустыми
      // synonyms в его checkpoint не попадут).
      const qwenResults = new Map();
      const qwenPlan = { inputs: lacking, results: qwenResults, cached: 0, pending: lacking };
      const server = await ensureServer({ startIfMissing: true, log });
      try {
        const summary = await enrichLevel({
          cards,
          level: opts.level,
          batchSize,
          log,
          plan: qwenPlan,
        });
        // Приоритет фонетики источника (F3): страница дала phonetic → оставляем
        // его, модель добирает только синонимы.
        for (const [key, result] of summary.results) {
          const site = plan.results.get(key);
          plan.results.set(key, site?.phonetic ? { ...result, phonetic: site.phonetic } : result);
        }
        reportEnrichment({ cards, summary, log });
      } finally {
        await server.stop();
      }
    }
  }

  return plan.results;
}

/**
 * F5: режим --verify — только sqlite-запросы к уже залитой БД, никакой
 * записи и никакой сети (сбор/обогащение не запускаются). Каждая проверка
 * логируется OK/FAIL с числами; провал любой → process.exitCode = 1.
 *
 * @param {object} opts CLI-опции уровня (--level/--db)
 */
function runVerify(opts) {
  const dbPath = opts.db ?? DEFAULT_DB_PATH;
  const db = openDb(dbPath);
  try {
    assertSchema(db);
    log(`verify: уровень ${opts.level}, база: ${dbPath}`);
    const result = verifyLevel(db, { level: opts.level });
    for (const check of result.checks) {
      log(`verify: ${check.ok ? "OK " : "FAIL"} ${check.title} — ${check.detail}`);
    }
    if (result.ok) {
      log(`verify: ИТОГ OK — проверок ${result.checks.length}`);
    } else {
      const failed = result.checks.filter((check) => !check.ok).length;
      log(`verify: ИТОГ FAIL — провалено ${failed} из ${result.checks.length}`);
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

async function main(argv) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    process.stdout.write(formatUsage());
    return;
  }

  if (opts.verify) {
    runVerify(opts);
    return;
  }

  const dbPath = opts.db ?? DEFAULT_DB_PATH;
  const db = openDb(dbPath);
  try {
    // Guard до первой записи: схема не готова → ошибка и exit 1 (AC-7).
    assertSchema(db);

    log(`уровень: ${opts.level}`);
    log(`база: ${dbPath}`);
    log(
      `флаги: limit=${opts.limit ?? "нет"} dry-run=${opts.dryRun} skip-llm=${opts.skipLlm} ` +
        `llm=${opts.llm} llm-batch=${opts.llmBatch ?? DEFAULT_BATCH_SIZE}`,
    );

    // F2: сбор уроков langeek (en-RU): индекс уровня + word-list каждого урока.
    // Сеть/кеш — в scripts/lib/langeek.mjs; здесь только отчёт о результате.
    const collected = await collectLevel({
      level: opts.level,
      limit: opts.limit,
      log,
      offline: process.env.SEED_VOCAB_OFFLINE === "1",
    });

    log(
      `сбор langeek: уроков ${collected.counts.lessons} из ${collected.counts.indexLessons}, ` +
        `слов: ${collected.counts.words}` +
        (opts.limit !== null ? ` (лимит ${opts.limit})` : ""),
    );
    takeSample(collected.lessons, SAMPLE_SIZE).forEach((card, i) =>
      log(`карточка ${i + 1}: ${JSON.stringify(card)}`),
    );
    if (collected.unknownPosTypes.length > 0) {
      log(
        `неизвестные части речи (хранятся в нижнем регистре): ` +
          collected.unknownPosTypes.join(", "),
      );
    }

    // F3: обогащение недостающих полей (IPA, синонимы, ru-fallback).
    const results = await enrichPhase(
      opts,
      collected.lessons.flatMap((lesson) => lesson.cards),
    );

    // F4: запись — одна транзакция на прогон, семантика «заполняем только
    // пустое». Пишутся только полные карточки (слово есть в results);
    // при нуле полных карточек (--skip-llm, все слова не обогащены) БД не
    // трогаем вовсе — без пустых записей и без пустых групп в дашборде.
    const groups = buildGroups({ level: opts.level, lessons: collected.lessons });
    const built = buildEntries({ level: opts.level, lessons: collected.lessons, results });

    if (opts.dryRun) {
      log(
        `dry-run: запись в БД отключена — группы: ${groups.length}, ` +
          `записи: ${built.entries.length}, пропущено: ${built.skipped} (ничего не записано)`,
      );
    } else if (built.entries.length === 0) {
      log(`запись пропущена: полных карточек нет (пропущено ${built.skipped}) — БД не изменена`);
    } else {
      const seededAt = new Date().toISOString();
      const summary = withTransaction(db, () => ({
        groups: upsertGroups(db, groups, { now: seededAt }),
        entries: upsertEntries(db, built.entries, { now: seededAt }),
      }));
      log(
        `запись: группы +${summary.groups.inserted} обновлено ${summary.groups.updated} ` +
          `без изменений ${summary.groups.unchanged}; ` +
          `записи +${summary.entries.inserted} обновлено ${summary.entries.updated} ` +
          `без изменений ${summary.entries.unchanged}, пропущено ` +
          `${built.skipped + summary.entries.skipped}`,
      );
    }
  } finally {
    db.close();
  }
}

main(process.argv.slice(2)).catch((err) => {
  process.stderr.write(`[seed-vocab] ERROR: ${err?.message ?? err}\n`);
  process.exit(1);
});
