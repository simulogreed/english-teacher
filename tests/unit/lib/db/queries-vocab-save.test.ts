import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Сохранение слов из чата в словарь пользователя (issue №13):
 * upsert vocabulary_entries по (word, cefr_level) + строка прогресса
 * mastery 0. jsdom не имеет IPC, поэтому invoke замокан и разруливается
 * по SQL: db_run → { rowsAffected, lastInsertId }, db_all → строки,
 * db_run_batch → одна транзакция на весь пакет (null).
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  CHAT_VOCAB_GROUP,
  LOCAL_USER_ID,
  fetchSavedVocabWords,
  saveVocabularyWord,
  saveVocabularyWords,
  type SaveVocabWordInput,
} from "@/lib/db/queries";

/** Строка vocabulary_entries в порядке колонок схемы (sqlite-proxy отдаёт массивы). */
function entryRow(word: string, level = "B1") {
  return [
    `entry-${word}`, // id — «прочитанный назад» стабильный id
    word,
    "verb",
    `перевод «${word}»`,
    "",
    "",
    JSON.stringify([{ en: `I ${word} every day.`, ru: "" }]),
    "[]",
    level,
    CHAT_VOCAB_GROUP,
    "2026-01-01T00:00:00.000Z",
  ];
}

/** Ответы db_all по виду запроса. */
let joinRows: unknown[][] = [];

/** Одно выражение пакетной транзакции db_run_batch (см. @/lib/db/batch). */
interface BatchStatement {
  sql: string;
  params: unknown[];
}

beforeEach(() => {
  joinRows = [];
  invoke.mockReset();
  invoke.mockImplementation(
    async (
      cmd: string,
      args?: { sql?: string; params?: unknown[]; statements?: BatchStatement[] },
    ) => {
      const sql = args?.sql ?? "";
      if (cmd === "db_run") return { rowsAffected: 1, lastInsertId: 0 };
      if (cmd === "db_run_batch") return null;
      if (cmd === "db_all") {
        if (/inner join/i.test(sql)) return joinRows;
        if (/from "vocabulary_entries"/i.test(sql)) {
          return [entryRow(String(args?.params?.[0]))];
        }
        return [];
      }
      return undefined;
    },
  );
});

type RunCall = [cmd: string, args: { sql: string; params: unknown[] }];

const runCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === "db_run") as RunCall[];

const entryUpserts = () =>
  runCalls().filter(([, a]) => /^insert into "vocabulary_entries"/.test(a.sql));

const progressInserts = () =>
  runCalls().filter(([, a]) => /^insert into "user_vocabulary_progress"/.test(a.sql));

type BatchCall = [cmd: string, args: { statements: BatchStatement[] }];

const batchCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === "db_run_batch") as BatchCall[];

/** Все выражения из всех пакетов db_run_batch — в порядке отправки. */
const batchStatements = () => batchCalls().flatMap(([, a]) => a.statements ?? []);

const batchEntryUpserts = () =>
  batchStatements().filter((s) => /^insert into "vocabulary_entries"/.test(s.sql));

const batchProgressInserts = () =>
  batchStatements().filter((s) => /^insert into "user_vocabulary_progress"/.test(s.sql));

function word(overrides: Partial<SaveVocabWordInput> = {}): SaveVocabWordInput {
  return {
    word: "commit",
    cefrLevel: "B1",
    pos: "Verb ",
    translation: "совершать",
    example: "I commit to daily practice.",
    ...overrides,
  };
}

describe("saveVocabularyWord", () => {
  it("upsert записи по (word, cefr_level) через on conflict do update", async () => {
    const saved = await saveVocabularyWord(word());

    expect(entryUpserts()).toHaveLength(1);
    const { sql, params } = entryUpserts()[0][1];
    expect(sql).toContain(
      'on conflict ("vocabulary_entries"."word", "vocabulary_entries"."cefr_level") do update set',
    );
    // id генерируется на клиенте, но перечитывается из БД — он стабилен между вызовами
    expect(params).toContain("commit");
    expect(params).toContain("B1");
    expect(params).toContain(CHAT_VOCAB_GROUP);

    // возвращаем запись с id, взятым из БД (не клиентским uuid)
    expect(saved.id).toBe("entry-commit");
    expect(saved.word).toBe("commit");
    expect(saved.cefrLevel).toBe("B1");
  });

  it("POS канонизируется в lowercase-английский", async () => {
    await saveVocabularyWord(word({ pos: "  Verb " }));

    const { params } = entryUpserts()[0][1];
    expect(params).toContain("verb");
    expect(params).not.toContain("  Verb ");
  });

  it("создаёт строку прогресса mastery 0 с on conflict do nothing", async () => {
    await saveVocabularyWord(word());

    expect(progressInserts()).toHaveLength(1);
    const { sql, params } = progressInserts()[0][1];
    expect(sql).toContain(
      'on conflict ("user_vocabulary_progress"."user_id", "user_vocabulary_progress"."word_id") do nothing',
    );
    expect(params).toContain(LOCAL_USER_ID);
    // id записи из БД, а не клиентский uuid
    expect(params).toContain("entry-commit");
    expect(params).toContain(0);
  });

  it("полную карточку (phonetic/definition/synonyms/exampleRu) сохраняет и в update-ветке конфликта", async () => {
    await saveVocabularyWord(
      word({
        phonetic: "/kəˈmɪt/",
        definition: "to promise or dedicate",
        synonyms: ["pledge", "dedicate"],
        exampleRu: "Я посвящаю время практике каждый день.",
      }),
    );

    const { sql, params } = entryUpserts()[0][1];
    expect(sql).toContain('"phonetic"');
    expect(sql).toContain('"definition"');
    expect(sql).toContain('"synonyms"');
    expect(params).toContain("/kəˈmɪt/");
    expect(params).toContain("to promise or dedicate");
    // синонимы уходят в БД json-строкой
    expect(params).toContain(JSON.stringify(["pledge", "dedicate"]));
    // пример с переводом → examples[0].ru
    expect(params).toContain(
      JSON.stringify([
        { en: "I commit to daily practice.", ru: "Я посвящаю время практике каждый день." },
      ]),
    );
  });

  it("пустые поля полной карточки не попадают в update-ветку конфликта (сейв из чата не затирает их)", async () => {
    await saveVocabularyWord(word());

    const { sql } = entryUpserts()[0][1];
    // do update set содержит только базовые поля
    const updateClause = sql.slice(sql.indexOf("do update"));
    expect(updateClause).toContain('"pos"');
    expect(updateClause).toContain('"translation"');
    expect(updateClause).not.toContain('"phonetic"');
    expect(updateClause).not.toContain('"definition"');
    expect(updateClause).not.toContain('"synonyms"');
  });

  it("массив examples (генерация карточки) сохраняется целиком вместо одиночного примера", async () => {
    await saveVocabularyWord(
      word({
        examples: [
          { en: "He committed to the plan.", ru: "Он взял обязательство по плану." },
          { en: "They committed a mistake.", ru: "Они совершили ошибку." },
          { en: "  ", ru: "пустой пример отфильтровывается" },
        ],
      }),
    );

    const { params } = entryUpserts()[0][1];
    expect(params).toContain(
      JSON.stringify([
        { en: "He committed to the plan.", ru: "Он взял обязательство по плану." },
        { en: "They committed a mistake.", ru: "Они совершили ошибку." },
      ]),
    );
  });
});

describe("saveVocabularyWords", () => {
  it("схлопывает дубли внутри пакета по word::cefrLevel", async () => {
    const dup = word();
    await saveVocabularyWords([
      dup,
      word({ word: "deadline" }),
      word({ word: "commit", pos: "noun", translation: "передача" }), // дубль
    ]);

    const upserts = batchEntryUpserts();
    expect(upserts).toHaveLength(2);
    expect(upserts.map((s) => s.params)).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(["commit"]),
        expect.arrayContaining(["deadline"]),
      ]),
    );
    expect(batchProgressInserts()).toHaveLength(2);
  });

  it("повторное сохранение идемпотентно: конфликтные клаузы в SQL", async () => {
    await saveVocabularyWords([word()]);
    await saveVocabularyWords([word()]);

    // один пакет на вызов: upsert + progress на каждый, оба идут в конфликт
    expect(batchCalls()).toHaveLength(2);
    expect(batchEntryUpserts()).toHaveLength(2);
    expect(batchProgressInserts()).toHaveLength(2);
    for (const s of batchProgressInserts()) {
      expect(s.sql).toContain("do nothing");
      expect(s.sql).toContain('("user_id", "word_id")');
      // word_id резолвится подзапросом в той же транзакции — запись не
      // расщепляется на «upsert без прогресса» или на два прогресса
      expect(s.sql).toContain('(select "id" from "vocabulary_entries"');
    }
    const words = batchProgressInserts().map((s) => s.params[1]);
    expect(new Set(words).size).toBe(1);
  });

  it("пустой пакет не делает ни одного вызова в БД", async () => {
    const result = await saveVocabularyWords([]);
    expect(result).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("saveVocabularyWords — атомарная транзакция", () => {
  it("весь пакет — один вызов db_run_batch: профиль + (upsert + прогресс) на слово", async () => {
    await saveVocabularyWords([word(), word({ word: "deadline" })]);

    expect(batchCalls()).toHaveLength(1);
    const statements = batchStatements();
    expect(statements).toHaveLength(5);
    // профиль (FK прогресса) — первой строкой той же транзакции
    expect(statements[0].sql).toMatch(/^insert into "profiles"/);
    expect(statements[0].params[0]).toBe(LOCAL_USER_ID);
    expect(statements[0].sql).toContain("do nothing");
    // после транзакции — только чтение назад
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "db_run")).toHaveLength(0);
  });

  it("строка прогресса создаётся подзапросом word_id внутри транзакции", async () => {
    await saveVocabularyWords([word()]);

    const [progress] = batchProgressInserts();
    expect(progress.sql).toContain(
      'insert into "user_vocabulary_progress" ("user_id", "word_id", "mastery")',
    );
    expect(progress.sql).toContain(
      'values (?, (select "id" from "vocabulary_entries" where "word" = ? and "cefr_level" = ?), ?)',
    );
    expect(progress.params).toEqual([LOCAL_USER_ID, "commit", "B1", 0]);
  });

  it("ошибка транзакции валит пакет целиком — чтения назад не бывает", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_run_batch") throw new Error("db lock: poisoned");
      if (cmd === "db_run") return { rowsAffected: 1, lastInsertId: 0 };
      if (cmd === "db_all") return [];
      return undefined;
    });

    await expect(saveVocabularyWords([word()])).rejects.toThrow("db lock: poisoned");
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "db_all")).toHaveLength(0);
  });
});

describe("fetchSavedVocabWords", () => {
  it("возвращает множество сохранённых слов (join с прогрессом)", async () => {
    joinRows = [["commit"], ["deadline"]];

    const saved = await fetchSavedVocabWords(["commit", "deadline", "review"]);

    expect(saved).toEqual(new Set(["commit", "deadline"]));
    const joinCall = invoke.mock.calls.find(
      ([cmd, args]) => cmd === "db_all" && /inner join/i.test((args as { sql: string }).sql),
    );
    expect(joinCall).toBeTruthy();
  });

  it("пустой список не уходит в БД", async () => {
    const saved = await fetchSavedVocabWords([]);
    expect(saved.size).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
  });
});
