import { describe, expect, it } from "vitest";
import { checkGlossary } from "@/lib/reader/validate";

/**
 * Глоссарий — обещание ученику. Проверяем, что слово реально введено в
 * главе, не является базовой лексикой уровня, повторяется и не дублируется.
 */

const TEXT =
  "The detective found the detective. A mysterious key was in the book. " +
  "The book was old. The surveillance watched the surveillance.";

describe("checkGlossary", () => {
  it("согласованный глоссарий проходит", () => {
    const result = checkGlossary(
      [{ word: "detective" }, { word: "surveillance" }],
      TEXT,
      "A2",
      [],
    );
    expect(result.ok).toBe(true);
    expect(result.missingInText).toEqual([]);
  });

  it("слово не из текста помечается missingInText", () => {
    const result = checkGlossary([{ word: "banana" }], TEXT, "A2", []);
    expect(result.ok).toBe(false);
    expect(result.missingInText).toEqual(["banana"]);
  });

  it("известное слово уровня — не новое слово", () => {
    const result = checkGlossary([{ word: "book" }], TEXT, "A2", []);
    expect(result.ok).toBe(false);
    expect(result.knownWords).toEqual(["book"]);
  });

  it("off-list слово с частотой 1 помечается notRepeated", () => {
    const result = checkGlossary([{ word: "mysterious" }], TEXT, "A2", []);
    expect(result.ok).toBe(false);
    expect(result.notRepeated).toEqual(["mysterious"]);
  });

  it("дубликаты и формы одного слова ловятся по лемме", () => {
    const result = checkGlossary(
      [{ word: "detective" }, { word: "detectives" }],
      TEXT,
      "A2",
      [],
    );
    expect(result.ok).toBe(false);
    expect(result.duplicates).toHaveLength(1);
  });

  it("имена персонажей не штрафуются как известные/неповторённые слова", () => {
    const text = "Anna met Anna. Anna smiled.";
    const result = checkGlossary([{ word: "Anna" }], text, "A2", ["Anna"]);
    // Anna повторяется, но даже однократное имя не должно считаться
    // «новым словом»: properNouns исключают его из бюджета.
    expect(result.knownWords).toEqual([]);
    expect(result.notRepeated).toEqual([]);
  });

  it("многословная единица проверяется как последовательность лемм", () => {
    const result = checkGlossary([{ word: "look after" }], "She looks after the cat.", "A2", []);
    expect(result.missingInText).toEqual([]);
  });
});
