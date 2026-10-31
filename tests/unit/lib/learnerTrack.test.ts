import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Learner-трек (F2), AC-3: переходы фокуса конструкций и сборка
 * learner-контекста промпта. Переходы — чистая функция applyErrorTurn:
 * появляется при ≥2 ошибках одной категории, снимается после 2 чистых ходов
 * подряд, снятая категория возвращается только при новых ошибках.
 */

import { applyErrorTurn, buildLearnerContext, type ErrorObservation } from "@/lib/learnerTrack";
import type { ErrorCategoryStat } from "@/lib/db/queries";

const queries = vi.hoisted(() => ({
  getRecentErrorCategoryStats: vi.fn(),
  getDueVocabWords: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => queries);

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

function stat(category: string, count: number, latestCorrect = `*${category}*`): ErrorCategoryStat {
  return { category, count, latestCorrect };
}

function turn(): ErrorObservation[] {
  return [{ category: "Irregular verb", correct: "I went to school" }];
}

const CATEGORIZED_STATS: ErrorCategoryStat[] = [stat("Irregular verb", 3), stat("Articles", 2)];

describe("applyErrorTurn: появление фокуса", () => {
  it("без фокуса: категория с ≥2 ошибками даёт фокус с конструкцией", () => {
    const patch = applyErrorTurn({}, turn(), CATEGORIZED_STATS);
    expect(patch).toEqual({
      focus: { category: "Irregular verb", construct: "*Irregular verb*", successes: 0 },
      releasedFocus: null,
    });
  });

  it("нет категории с ≥2 ошибками — фокус не появляется", () => {
    expect(applyErrorTurn({}, turn(), [stat("Articles", 1)])).toBeNull();
    expect(applyErrorTurn({}, turn(), [])).toBeNull();
  });

  it("пустой latestCorrect — без материала конструкции фокус не берётся", () => {
    expect(applyErrorTurn({}, turn(), [stat("Irregular verb", 3, "  ")])).toBeNull();
  });

  it("лидер не годится, а вторая категория годится — берётся вторая", () => {
    const patch = applyErrorTurn({}, turn(), [stat("Irregular verb", 3, ""), stat("Articles", 2)]);
    expect(patch?.focus?.category).toBe("Articles");
  });

  it("регистр категории не важен", () => {
    const patch = applyErrorTurn(
      {},
      [{ category: "irregular VERB", correct: "x" }],
      [stat("Irregular verb", 5)],
    );
    expect(patch?.focus?.category).toBe("Irregular verb");
  });
});

describe("applyErrorTurn: снятие после ≥2 чистых ходов (AC-3)", () => {
  const focus = { category: "Irregular verb", construct: "I went to school", successes: 0 };
  const released = { category: "Irregular verb", count: 3 };

  it("ошибка фокуса прерывает цепочку: счётчик обнуляется", () => {
    expect(applyErrorTurn({ focus: { ...focus, successes: 1 } }, turn(), [])?.focus).toMatchObject({
      successes: 0,
    });
  });

  it("ошибка фокуса при нулевом счётчике — состояние не меняется", () => {
    expect(applyErrorTurn({ focus }, turn(), [])).toBeNull();
  });

  it("первый чистый ход: счётчик растёт, фокус держится", () => {
    const patch = applyErrorTurn({ focus }, [], CATEGORIZED_STATS);
    expect(patch?.focus).toMatchObject({ successes: 1 });
  });

  it("ошибка ЧУЖОЙ категории не прерывает чистую серию фокуса", () => {
    // AC-3 говорит «реплики подряд без ошибок ЭТОЙ категории»: опечатка в другой
    // теме не должна обнулять прогресс по конструкции фокуса.
    const patch = applyErrorTurn(
      { focus: { ...focus, successes: 1 } },
      [{ category: "Articles", correct: "an apple" }],
      CATEGORIZED_STATS,
    );
    expect(patch).toEqual({ focus: null, releasedFocus: { category: "Irregular verb", count: 3 } });
  });

  it("фокус ставится по данным БД даже когда в этом ходу ошибок не было", () => {
    // Накопленный трек (≥2 ошибки за 7 дней) — источник истины для появления
    // фокуса; текущий ход может быть чистым.
    const patch = applyErrorTurn({}, [], [stat("Irregular verb", 2)]);
    expect(patch?.focus).toMatchObject({ category: "Irregular verb", successes: 0 });
  });

  it("второй чистый ход подряд: фокус снят, releasedFocus зафиксирован", () => {
    const patch = applyErrorTurn({ focus: { ...focus, successes: 1 } }, [], CATEGORIZED_STATS);
    expect(patch).toEqual({
      focus: null,
      releasedFocus: { category: "Irregular verb", count: 3 },
    });
  });

  it("гистерезис: снятая категория не возвращается, пока ошибок не прибавилось", () => {
    // годится только снятая категория (Articles не доросла до порога)
    expect(
      applyErrorTurn({ releasedFocus: released }, turn(), [
        stat("Irregular verb", 3),
        stat("Articles", 1),
      ]),
    ).toBeNull();
  });
  // после снятия очередь доходит до следующей категории ≥2 (проверяется ниже и
  // в тесте «лидер не годится, а вторая категория годится»).

  it("после снятия появились НОВЫЕ ошибки — фокус возвращается", () => {
    const patch = applyErrorTurn({ releasedFocus: released }, turn(), [stat("Irregular verb", 5)]);
    expect(patch?.focus?.category).toBe("Irregular verb");
    expect(patch?.releasedFocus).toBeNull();
  });

  it("лидер снят и не вырос, а другая категория доросла до порога — берётся она", () => {
    const patch = applyErrorTurn(
      { releasedFocus: released },
      [],
      [stat("Irregular verb", 3), stat("Articles", 2)],
    );
    expect(patch).toEqual({
      focus: { category: "Articles", construct: "*Articles*", successes: 0 },
      releasedFocus: null,
    });
  });
});

describe("buildLearnerContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("собирает top-3 категории, фокус и одно due-слово", async () => {
    queries.getRecentErrorCategoryStats.mockResolvedValue([
      stat("A", 4, "correct A"),
      stat("B", 3, "correct B"),
      stat("C", 2),
      stat("D", 1),
    ]);
    queries.getDueVocabWords.mockResolvedValue([{ word: "commit" }]);

    const ctx = await buildLearnerContext({
      focus: { category: "A", construct: "correct A", successes: 0 },
    });

    expect(ctx).toEqual({
      recentErrorCategories: ["A", "B", "C"],
      focusCategory: "A",
      focusConstruct: "correct A",
      recallWord: "commit",
    });
    expect(queries.getRecentErrorCategoryStats).toHaveBeenCalledWith(
      undefined,
      undefined,
      expect.anything(),
    );
    expect(queries.getDueVocabWords).toHaveBeenCalledWith(undefined, 1, expect.anything());
  });

  it("нет данных вовсе — null (блока в промпте не будет)", async () => {
    queries.getRecentErrorCategoryStats.mockResolvedValue([]);
    queries.getDueVocabWords.mockResolvedValue([]);
    expect(await buildLearnerContext(null)).toBeNull();
  });

  it("есть только категории — контекст без фокуса и слова", async () => {
    queries.getRecentErrorCategoryStats.mockResolvedValue([stat("A", 2)]);
    queries.getDueVocabWords.mockResolvedValue([]);
    const ctx = await buildLearnerContext(undefined);
    expect(ctx).toEqual({ recentErrorCategories: ["A"] });
  });

  it("фокус из профиля попадает в контекст даже без категорий", async () => {
    queries.getRecentErrorCategoryStats.mockResolvedValue([]);
    queries.getDueVocabWords.mockResolvedValue([]);
    const ctx = await buildLearnerContext({
      focus: { category: "A", construct: "correct A", successes: 1 },
    });
    expect(ctx).toEqual({
      recentErrorCategories: [],
      focusCategory: "A",
      focusConstruct: "correct A",
    });
  });

  it("сбой БД не роняет отправку: null, ошибка в лог", async () => {
    queries.getRecentErrorCategoryStats.mockRejectedValue(new Error("db down"));
    await expect(buildLearnerContext({ focus: null })).resolves.toBeNull();
  });
});
