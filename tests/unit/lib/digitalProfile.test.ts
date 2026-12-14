import { describe, expect, it } from "vitest";
import { applyErrorTurn } from "@/lib/learnerTrack";
import type { ErrorCategoryStat } from "@/lib/db/queries";

/**
 * Цифровой профиль: категории ошибок приходят от локальной модели как
 * свободные строки (см. correctionSchema: "Short error category label"),
 * поэтому их написание и регистр МЕНЯЮТСЯ от вызова к вызову:
 * "Present Perfect" / "present perfect" / "Present perfect".
 *
 * Внутри трека категория сравнивалась в двух местах по-разному: где-то через
 * errKey (без регистра), где-то — точным равенством. Из-за этого:
 *  - при снятии фокуса терялась частота категории (count → 0), и снятый фокус
 *    возвращался при ЛЮБЫХ двух новых ошибках — гистерезис не работал;
 *  - проверка releasedFocus не срабатывала при отличии в регистре, и фокус
 *    возвращался сразу после снятия.
 */

function stat(category: string, count: number, latestCorrect = `*${category}*`): ErrorCategoryStat {
  return { category, count, latestCorrect };
}

describe("категории ошибок: регистр не влияет на трек", () => {
  it("фокус снимается с правильной частотой категории (регистр отличается)", () => {
    const stats = [stat("Present Perfect", 3)];
    // Фокус записан с другим регистром — так возвращает модель.
    const current = {
      focus: { category: "present perfect", construct: "have gone", successes: 1 },
    };

    const patch = applyErrorTurn(current, [], stats);

    expect(patch?.focus).toBeNull();
    // Частота должна быть 3 (из stats), а не 0.
    // При count=0 снятый фокус возвращался бы при любых двух новых ошибках.
    expect(patch?.releasedFocus?.count).toBe(3);
  });

  it("снятый фокус не возвращается при отличии в регистре", () => {
    // Категория в releasedFocus — с заглавной, в stats — строчная.
    const stats = [stat("present perfect", 2)];
    const current = {
      focus: null,
      releasedFocus: { category: "Present Perfect", count: 5 },
    };

    const patch = applyErrorTurn(current, [], stats);

    // Новых ошибок сверх 5 не было (2 < 5) — фокус не должен возвращаться.
    expect(patch).toBeNull();
  });

  it("фокус возвращается, когда новых ошибок стало больше, чем было при снятии", () => {
    const stats = [stat("present perfect", 7)];
    const current = {
      focus: null,
      releasedFocus: { category: "Present Perfect", count: 5 },
    };

    const patch = applyErrorTurn(current, [], stats);

    expect(patch?.focus?.category).toBe("present perfect");
  });

  it("ошибка в другом регистре разрывает цепочку успешных употреблений", () => {
    const stats = [stat("Present Perfect", 3)];
    const current = {
      focus: { category: "present perfect", construct: "have gone", successes: 1 },
    };

    const patch = applyErrorTurn(
      current,
      [{ category: "Present Perfect", correct: "have gone" }],
      stats,
    );

    // Регистр не должен прятать ошибку: successes обнуляется.
    expect(patch?.focus?.successes).toBe(0);
  });

  it("категории в stats сравниваются без учета регистра", () => {
    // Фокус снят с частотой 5; в stats та же категория строчными и с частотой 5
    // (не выше) — возврата быть не должно.
    const stats = [stat("Present perfect", 5)];
    const current = {
      focus: null,
      releasedFocus: { category: "present perfect", count: 5 },
    };

    expect(applyErrorTurn(current, [], stats)).toBeNull();
  });
});
