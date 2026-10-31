import { describe, it, expect } from "vitest";
import { lemmatize, lemmatizeText, tokenize } from "@/lib/reader/lemmatize";

/**
 * Гейт лемматизатора (AC-F1-2): суффиксы -s/-es/-ies, -ed/-ing, irregulars,
 * contractions, неизвестное слово, determinism, idempotency.
 */

describe("reader lemmatize: tokenize", () => {
  it("разбивает текст на lowercase-слова, апострофы и дефисы внутри токена не разбивают", () => {
    expect(tokenize("Hello, World! Don't stop.")).toEqual(["hello", "world", "don't", "stop"]);
    expect(tokenize("Mother-in-law")).toEqual(["mother-in-law"]);
  });
});

describe("reader lemmatize: word forms", () => {
  it("plurals: -s и -es сводятся к базе", () => {
    expect(lemmatize("dogs")).toBe("dog");
    expect(lemmatize("days")).toBe("day");
    expect(lemmatize("boxes")).toBe("box");
  });

  it("-ed и -ing сводятся к базе с вычитанием удвоенной согласной", () => {
    expect(lemmatize("walked")).toBe("walk");
    expect(lemmatize("stopped")).toBe("stop");
    expect(lemmatize("running")).toBe("run");
    expect(lemmatize("stopping")).toBe("stop");
  });

  it("-ies -> -y", () => {
    expect(lemmatize("cities")).toBe("city");
  });

  it("-ied -> -y: studied → study, carried → carry, tried → try", () => {
    expect(lemmatize("studied")).toBe("study");
    expect(lemmatize("carried")).toBe("carry");
    expect(lemmatize("tried")).toBe("try");
  });

  it("irregulars: ran → run, slept → sleep, pronoun-as-lemma", () => {
    expect(lemmatize("ran")).toBe("run");
    expect(lemmatize("slept")).toBe("sleep");
    expect(lemmatize("his")).toBe("he");
    expect(lemmatize("them")).toBe("they");
  });

  it("silent-e: -ed формы сводятся к базе", () => {
    expect(lemmatize("used")).toBe("use");
    expect(lemmatize("moved")).toBe("move");
    expect(lemmatize("hoped")).toBe("hope");
    expect(lemmatize("smiled")).toBe("smile");
    expect(lemmatize("danced")).toBe("dance");
    expect(lemmatize("decided")).toBe("decide");
    expect(lemmatize("created")).toBe("create");
    expect(lemmatize("lived")).toBe("live");
    expect(lemmatize("loved")).toBe("love");
    expect(lemmatize("liked")).toBe("like");
    expect(lemmatize("closed")).toBe("close");
    expect(lemmatize("changed")).toBe("change");
  });

  it("irregular map", () => {
    expect(lemmatize("went")).toBe("go");
    expect(lemmatize("children")).toBe("child");
  });

  it("contractions -> база", () => {
    expect(lemmatize("don't")).toBe("do");
    expect(lemmatize("cant")).toBe("can");
  });

  it("неизвестное слово остаётся собой", () => {
    expect(lemmatize("xyzzy")).toBe("xyzzy");
  });
});

describe("reader lemmatize: lemmatizeText", () => {
  it("нормализует: lowercase, леммы, одиночный пробел", () => {
    expect(lemmatizeText("He walked to the store.")).toBe("he walk to the store");
  });
});

describe("reader lemmatize: determinism / idempotency", () => {
  it("одинаковый вход даёт одинаковый вывод; лемматизация идемпотентна", () => {
    const input = "The dogs walked to the store, don't they?";
    expect(lemmatizeText(input)).toBe(lemmatizeText(input));
    expect(lemmatize(lemmatize("walked"))).toBe(lemmatize("walked"));
    expect(lemmatize(lemmatize("dogs"))).toBe(lemmatize("dogs"));
  });
});
