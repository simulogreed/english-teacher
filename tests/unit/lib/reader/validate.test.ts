import { describe, it, expect } from "vitest";
import {
  checkCoverage,
  checkNewWords,
  checkSentenceLength,
  checkEvidence,
  checkCarryOver,
  checkChapterVolume,
  checkBookVolume,
  validateReaderChapter,
  validateReaderBook,
} from "@/lib/reader/validate";

/**
 * Гейт level engine (AC-F1-1..AC-F1-8): coverage по top-N, бюджет новых слов,
 * длина предложений, evidence, carry-over, объём главы/книги.
 */

const A2_PROPER_NOUNS = ["Anna"];

/** A2-текст: повторяющиеся частотные слова — счёт coverage идёт по токенам. */
const A2_REPEAT_TEXT = [
  "The dog and the man ran in the park.",
  "The dog and the man ran in the park.",
  "The dog and the man ran in the park.",
].join(" ");

const B1_TEXT = "The old night was long and the case was big.";

const KVOTHE_TEXT = "Kvothe read the old book in the night.";

/**
 * Фикстры новых слов: каждая off-list лемма встречается ДВАЖДЫ — бюджет
 * считает только частотные (≥2) леммы (калибровка live 2026-10-27).
 */
function twice(sentences: string[]): string[] {
  return [...sentences, ...sentences];
}

const NEW_8_SENTENCES = [
  "The detective read the footage.",
  "The surveillance read the mysterious.",
  "The puzzled read the frantic.",
  "The vanished read the brave.",
];

const TEXT_NEW_8 = twice(NEW_8_SENTENCES).join(" ");

const TEXT_NEW_7 = twice([
  "The detective read the footage.",
  "The surveillance read the mysterious.",
  "The puzzled read the frantic.",
  "The brave read the dog.",
]).join(" ");

const NEW_12_SENTENCES = [
  ...NEW_8_SENTENCES,
  "The frightened read the crumbling.",
  "The whispering read the hungry.",
];

const TEXT_NEW_12 = twice(NEW_12_SENTENCES).join(" ");

const TEXT_NEW_13 = [
  ...twice(NEW_12_SENTENCES),
  "The xyzzy read the dog.",
  "The xyzzy read the night.",
].join(" ");

const A2_LONG_SENTENCE = "The small dog ran to the old park and the big man slept fast today."; // 15 слов
const A2_AVG_SENTENCE =
  "The small old cat slept near the big bed today now. The big dog ran to the old park with fast.";
const B1_LONG_SENTENCE =
  "The old man walked to the small store and the dog ran fast today very well indeed please now yes ok."; // 21 слово
const B1_AVG_SENTENCE = "The small old cat slept near the big bed today now please ok yes very."; // 15 слов
const A2_BOUNDARY_SENTENCE = "The small dog ran to the old park and the big man slept fast."; // 14 слова
const B1_BOUNDARY_SENTENCE =
  "The old man walked to the small store and the dog ran fast today very well indeed please now ok."; // 20 слов
const A2_AVG_BOUNDARY_TEXT = "The small old cat slept near the big bed today."; // 10 слов
const B1_AVG_BOUNDARY_TEXT = "The small old cat slept near the big bed today now please ok yes."; // 14 слов
const A2_BOUNDARY_TEXT = `${A2_BOUNDARY_SENTENCE} The cat sat.`;
const B1_BOUNDARY_TEXT = `${B1_BOUNDARY_SENTENCE} The cat sat.`;

const VOLUME_WORDS = [
  "the",
  "old",
  "man",
  "dog",
  "ran",
  "to",
  "park",
  "food",
  "night",
  "book",
  "day",
  "cat",
  "bed",
  "small",
  "big",
  "walked",
  "bought",
  "read",
  "paid",
  "slept",
];

function makeText(tokenCount: number): string {
  return Array.from({ length: tokenCount }, (_, i) => VOLUME_WORDS[i % VOLUME_WORDS.length]).join(
    " ",
  );
}

// ─── AC-F1-1: coverage ───────────────────────────────────────────────────

describe("checkCoverage (AC-F1-1)", () => {
  it("A2: текст с повторяющимися частотными словами → coverage 1.0 и проходит (≥95%)", () => {
    const result = checkCoverage(A2_REPEAT_TEXT, "A2", []);
    expect(result.coverage).toBe(1);
    expect(result.ok).toBe(true);
  });

  it("A2: coverage считается по токенам — повторы учитываются в знаменателе", () => {
    const result = checkCoverage(A2_REPEAT_TEXT, "A2", []);
    expect(result.knownLemmas).toBe(27);
    expect(result.totalLemmas).toBe(27);
  });

  it("B1: coverage ≥98% — текст из известных лемм проходит", () => {
    const result = checkCoverage(B1_TEXT, "B1", []);
    expect(result.coverage).toBe(1);
    expect(result.ok).toBe(true);
  });

  it("proper nouns исключаются из знаменателя", () => {
    const withProper = checkCoverage(KVOTHE_TEXT, "A2", ["Kvothe"]);
    expect(withProper.ok).toBe(true);
    expect(withProper.coverage).toBe(1);
    expect(withProper.totalLemmas).toBe(7);

    const withoutProper = checkCoverage(KVOTHE_TEXT, "A2", []);
    expect(withoutProper.ok).toBe(false);
    expect(withoutProper.coverage).toBeCloseTo(7 / 8, 10);
  });

  it("пустой текст → coverage 0", () => {
    const result = checkCoverage("", "A2", []);
    expect(result.coverage).toBe(0);
    expect(result.ok).toBe(false);
  });

  it("текст с off-list леммой не проходит порог coverage", () => {
    const result = checkCoverage(
      "The detective studied the strange case. The old night was long and the case was big.",
      "B1",
      [],
    );
    expect(result.ok).toBe(false);
    expect(result.coverage).toBeLessThan(0.95);
  });
});

// ─── AC-F1-3: new words budget ───────────────────────────────────────────

describe("checkNewWords (AC-F1-3)", () => {
  it("8 частотных (≥2) off-list лемм проходит бюджет", () => {
    const result = checkNewWords(TEXT_NEW_8, "A2", []);
    expect(result.ok).toBe(true);
    expect(result.newWordsCount).toBe(8);
    expect(result.missing).toEqual([]);
    expect(result.missingCount).toBe(0);
    expect(result.extra).toEqual([]);
  });

  it("одноразовые off-list леммы — фон, не новые слова (калибровка live)", () => {
    // detective ×2 — введённое слово; footage ×1, sky/bright/alone ×1 — фон сюжета.
    const text =
      "The detective read the footage. The detective read the old book at night under the bright sky alone.";
    const result = checkNewWords(text, "A2", []);
    expect(result.newWords.sort()).toEqual(["detective"]);
    expect(result.ok).toBe(false); // 1 < 8 — глава без словаря не проходит
  });

  it("7 off-list лемм → не проходит, deficit = 1 (missing-слова не вычислимы)", () => {
    const result = checkNewWords(TEXT_NEW_7, "A2", []);
    expect(result.ok).toBe(false);
    expect(result.newWordsCount).toBe(7);
    expect(result.missing).toEqual([]);
    expect(result.missingCount).toBe(1);
  });

  it("12 off-list лемм проходит бюджет (максимум)", () => {
    const result = checkNewWords(TEXT_NEW_12, "A2", []);
    expect(result.ok).toBe(true);
    expect(result.newWordsCount).toBe(12);
    expect(result.extra).toEqual([]);
  });

  it("13 off-list лемм → не проходит, возвращается список extra", () => {
    const result = checkNewWords(TEXT_NEW_13, "A2", []);
    expect(result.ok).toBe(false);
    expect(result.newWordsCount).toBe(13);
    expect(result.extra).toHaveLength(1);
    expect(result.extra[0]).toBe("xyzzy");
  });

  it("proper nouns не считаются новыми словами", () => {
    const result = checkNewWords(KVOTHE_TEXT, "A2", ["Kvothe"]);
    expect(result.newWordsCount).toBe(0);
  });

  // Live e2e 2026-10-27: 36 > 12 почти целиком из топонимов и кличек, которых
  // нет в plan.people. Регресс: имена из текста и многословные имена персонажей.
  it("многословное имя персонажа («Mr Black») не даёт новых слов", () => {
    const text = "Mr Black saw Anna in the old house near the park.";
    expect(checkNewWords(text, "A2", ["Mr Black"]).newWords).toEqual([]);
  });

  it("имена/топонимы из текста (Whiskers, Maple Street) не сжигают бюджет", () => {
    const text = "The dog Whiskers lived on Maple Street, and Anna liked Whiskers.";
    const result = checkNewWords(text, "A2", []);
    expect(result.newWords).toEqual([]);
  });

  it("слово с заглавной только в начале предложения не становится proper noun", () => {
    // «Detective» открывает предложение и больше нигде с заглавной не встречается —
    // это обычное (off-list) слово, а не имя. Имя собственное из плана (Anna) исключается.
    const text = "Detective Anna read the old note. Detective saw Anna again.";
    const result = checkNewWords(text, "A2", ["Anna"]);
    expect(result.newWords).toContain("detective");
  });
});

// ─── AC-F1-4: sentence length ────────────────────────────────────────────

describe("checkSentenceLength (AC-F1-4)", () => {
  it("A2: предложение из 15 слов отклоняется с индексом", () => {
    const result = checkSentenceLength(A2_LONG_SENTENCE, "A2");
    expect(result.ok).toBe(false);
    expect(result.violations).toEqual([{ sentenceIndex: 0, wordCount: 15 }]);
  });

  it("A2: средняя длина >10 отклоняется (все предложения в пределах max)", () => {
    const result = checkSentenceLength(A2_AVG_SENTENCE, "A2");
    expect(result.ok).toBe(false);
    expect(result.violations).toEqual([]);
    expect(result.avgWords).toBe(10.5);
  });

  it("B1: предложение длиннее 20 слов отклоняется с индексом", () => {
    const result = checkSentenceLength(B1_LONG_SENTENCE, "B1");
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.wordCount).toBe(21);
  });

  it("B1: средняя длина >14 отклоняется", () => {
    const result = checkSentenceLength(B1_AVG_SENTENCE, "B1");
    expect(result.ok).toBe(false);
    expect(result.violations).toEqual([]);
    expect(result.avgWords).toBe(15);
  });

  it("границы: A2 14 слов и B1 20 слов проходят", () => {
    expect(checkSentenceLength(A2_BOUNDARY_TEXT, "A2").ok).toBe(true);
    expect(checkSentenceLength(B1_BOUNDARY_TEXT, "B1").ok).toBe(true);
  });

  it("границы: средняя длина 10 (A2) / 14 (B1) проходит", () => {
    expect(checkSentenceLength(A2_AVG_BOUNDARY_TEXT, "A2").ok).toBe(true);
    expect(checkSentenceLength(B1_AVG_BOUNDARY_TEXT, "B1").ok).toBe(true);
  });
});

// ─── AC-F1-5: evidence ────────────────────────────────────────────────────

describe("checkEvidence (AC-F1-5)", () => {
  it("корректная подстрока проходит", () => {
    const result = checkEvidence(
      "the dog likes to run in the park",
      "The dog likes to run in the park.",
    );
    expect(result.ok).toBe(true);
    expect(result.found).toBe(true);
  });

  it("другой регистр и лишние пробелы → ok (normalizeEvidence)", () => {
    const result = checkEvidence(
      "THE  DOG Likes To Run In The Park",
      "The dog likes to run in the park.",
    );
    expect(result.ok).toBe(true);
    expect(result.found).toBe(true);
  });

  it("неподходящая подстрока не проходит", () => {
    const result = checkEvidence(
      "She went to Paris yesterday",
      "The dog likes to run in the park.",
    );
    expect(result.ok).toBe(false);
    expect(result.found).toBe(false);
  });
});

// ─── AC-F1-6: carry-over ──────────────────────────────────────────────────

describe("checkCarryOver (AC-F1-6)", () => {
  it("≥3 повторения лемм из предыдущего глоссария — проходит", () => {
    const result = checkCarryOver({
      chapterLemmas: ["dog", "cat", "run", "book"],
      chapterSentences: ["The dog likes to run in the park."],
      previousGlossaryLemmas: ["dog", "cat", "run"],
      previousSentences: ["The dog likes to run in the park."],
    });
    expect(result.ok).toBe(true);
    expect(result.repeatedLemmas).toEqual(["dog", "cat", "run"]);
    expect(result.duplicates).toEqual(["The dog likes to run in the park."]);
  });

  it("<3 повторения — не проходит", () => {
    const result = checkCarryOver({
      chapterLemmas: ["dog", "cat"],
      previousGlossaryLemmas: ["dog", "cat", "run"],
      previousSentences: [],
    });
    expect(result.ok).toBe(false);
    expect(result.repeatedLemmas).toEqual(["dog", "cat"]);
  });

  it("chapterLemmas с дублями считаются уникально", () => {
    const result = checkCarryOver({
      chapterLemmas: ["dog", "cat", "run", "dog", "run"],
      previousGlossaryLemmas: ["dog", "cat", "run"],
      previousSentences: [],
    });
    expect(result.ok).toBe(true);
    expect(result.repeatedLemmas).toEqual(["dog", "cat", "run"]);
  });
});

// ─── AC-F1-7: volume ──────────────────────────────────────────────────────

describe("checkChapterVolume (AC-F1-7)", () => {
  it("449/450/750/751 слов главы — границы проходят/не проходят", () => {
    expect(checkChapterVolume(makeText(449), "A2").ok).toBe(false);
    expect(checkChapterVolume(makeText(450), "A2").ok).toBe(true);
    expect(checkChapterVolume(makeText(750), "A2").ok).toBe(true);
    expect(checkChapterVolume(makeText(751), "A2").ok).toBe(false);
  });
});

describe("checkBookVolume (AC-F1-7)", () => {
  it("книга 7/8/10/11 глав и сумма 5199/5200/6500/6501", () => {
    expect(checkBookVolume(new Array(7).fill(650), "A2").ok).toBe(false);
    expect(checkBookVolume(new Array(8).fill(650), "A2").ok).toBe(true);
    expect(checkBookVolume(new Array(10).fill(650), "A2").ok).toBe(true);
    expect(checkBookVolume(new Array(11).fill(650), "A2").ok).toBe(false);

    expect(checkBookVolume([650, 650, 650, 650, 650, 650, 650, 649], "A2").ok).toBe(false);
    expect(checkBookVolume([650, 650, 650, 650, 650, 650, 650, 650], "A2").ok).toBe(true);
    expect(checkBookVolume([650, 650, 650, 650, 650, 650, 650, 650, 650, 650], "A2").ok).toBe(true);
    expect(checkBookVolume([651, 650, 650, 650, 650, 650, 650, 650, 650, 650], "A2").ok).toBe(
      false,
    );
  });
});

// ─── Оркестраторы ────────────────────────────────────────────────────────

describe("validateReaderChapter", () => {
  it("собирает violations: провальная глава → ok=false с code нарушения", () => {
    const result = validateReaderChapter({
      level: "A2",
      text: A2_LONG_SENTENCE,
      properNouns: [],
    });
    expect(result.ok).toBe(false);
    const sentenceViolation = result.violations.find(
      (violation) => violation.code === "sentenceLength",
    );
    expect(sentenceViolation?.sentenceIndexes).toEqual([0]);
  });

  it("собирает coverage-violation с числом coverage", () => {
    const result = validateReaderChapter({
      level: "B1",
      text: "The detective studied the strange case. The old night was long and the case was big.",
      properNouns: [],
    });
    expect(result.ok).toBe(false);
    expect(result.violations.some((violation) => violation.code === "coverage")).toBe(true);
  });
});

describe("validateReaderBook", () => {
  it("валидная книга из 8 глав по 650 слов проходит", () => {
    const result = validateReaderBook(
      { chapters: Array.from({ length: 8 }, () => ({ text: makeText(650) })) },
      "A2",
    );
    expect(result.ok).toBe(true);
    expect(result.chapterCount).toBe(8);
    expect(result.totalWords).toBe(5200);
  });
});
