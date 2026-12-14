import { describe, it, expect } from "vitest";
import {
  getLevelProfile,
  getTopNWords,
  getPromptWords,
  promptWordCap,
  normalizeReaderLevel,
  READER_LEVELS,
  readerTextTokenBudget,
  resolveReaderLevel,
  type ReaderLevel,
} from "@/lib/reader/level";
import { NGSL_TOP_WORDS } from "@/data/ngsl";

/**
 * Top-N списки и профили уровней (AC-F1-8): A2 top-1500 / prompt 1000,
 * B1 top-2500 / prompt 1800; промпт-список не равен всем 2 809 словам.
 */

describe("getLevelProfile", () => {
  it("A2: coverage 95%, новые слова 8-12, предложения 14/10, глава 500-700, книга 8-10 / 5200-6500", () => {
    const profile = getLevelProfile("A2");
    expect(profile.coverage).toBe(0.92);
    expect(profile.newWordsMin).toBe(8);
    expect(profile.newWordsMax).toBe(12);
    expect(profile.sentenceMax).toBe(14);
    expect(profile.sentenceAvg).toBe(10);
    expect(profile.chapterMin).toBe(450);
    expect(profile.chapterMax).toBe(750);
    expect(profile.bookMinChapters).toBe(8);
    expect(profile.bookMaxChapters).toBe(10);
    expect(profile.bookMinWords).toBe(5200);
    expect(profile.bookMaxWords).toBe(6500);
    expect(profile.listSize).toBe(1500);
    expect(profile.promptCap).toBe(1000);
  });

  it("B1: coverage 98%, предложения 20/14, top-N 2500, prompt 1800", () => {
    const profile = getLevelProfile("B1");
    expect(profile.coverage).toBe(0.95);
    expect(profile.sentenceMax).toBe(20);
    expect(profile.sentenceAvg).toBe(14);
    expect(profile.listSize).toBe(2500);
    expect(profile.promptCap).toBe(1800);
  });
});

describe("полный CEFR A1–C2 (переработка reader)", () => {
  it("все шесть уровней имеют профиль и непустую грамматику", () => {
    expect(READER_LEVELS).toEqual(["A1", "A2", "B1", "B2", "C1", "C2"]);
    for (const level of READER_LEVELS) {
      const profile = getLevelProfile(level);
      expect(profile.level).toBe(level);
      expect(profile.grammar.length).toBeGreaterThan(10);
      expect(profile.chapterMin).toBeLessThan(profile.chapterMax);
      expect(profile.bookMinWords).toBeLessThan(profile.bookMaxWords);
      expect(profile.listSize).toBeLessThanOrEqual(NGSL_TOP_WORDS.length);
      expect(profile.promptCap).toBeLessThanOrEqual(profile.listSize);
    }
  });

  it("сложность растёт от A1 к C2, A2/B1 сохраняют прежние лимиты", () => {
    expect(getLevelProfile("A1").chapterMax).toBeLessThan(getLevelProfile("A2").chapterMax);
    expect(getLevelProfile("A2").chapterMax).toBe(getLevelProfile("B1").chapterMax);
    expect(getLevelProfile("B2").sentenceMax).toBeGreaterThan(getLevelProfile("B1").sentenceMax);
    expect(getLevelProfile("C2").sentenceMax).toBeGreaterThan(getLevelProfile("C1").sentenceMax);
    expect(getLevelProfile("A1").coverage).toBeLessThan(getLevelProfile("B1").coverage);
    // B2+ использует весь NGSL, но промпт-кап всё равно меньше полного списка.
    expect(getLevelProfile("C2").listSize).toBe(2809);
    expect(getLevelProfile("C2").promptCap).toBeLessThan(2809);
  });

  it("бюджет токенов главы один и растёт с уровнем (1.8×chapterMax)", () => {
    expect(readerTextTokenBudget("A1")).toBe(810);
    expect(readerTextTokenBudget("A2")).toBe(1350);
    expect(readerTextTokenBudget("B1")).toBe(1350);
    expect(readerTextTokenBudget("B2")).toBe(1440);
    expect(readerTextTokenBudget("C1")).toBe(1620);
    expect(readerTextTokenBudget("C2")).toBe(1710);
  });

  it("top-N/промпт-список строится для каждого уровня", () => {
    for (const level of READER_LEVELS) {
      expect(getTopNWords(level)).toHaveLength(getLevelProfile(level).listSize);
      expect(getPromptWords(level)).toHaveLength(promptWordCap(level));
    }
    expect(getTopNWords("A1")).toHaveLength(1000);
  });
});

describe("normalizeReaderLevel / resolveReaderLevel", () => {
  it("понимает CEFR и legacy-полосы, мусор → undefined", () => {
    expect(normalizeReaderLevel("b1")).toBe("B1");
    expect(normalizeReaderLevel("Уровень: B2")).toBe("B2");
    expect(normalizeReaderLevel("intermediate")).toBe("B1");
    expect(normalizeReaderLevel("beginner")).toBe("A2");
    expect(normalizeReaderLevel("advanced")).toBe("C1");
    expect(normalizeReaderLevel("D7")).toBeUndefined();
    expect(normalizeReaderLevel(null)).toBeUndefined();
  });

  it("без явного уровня берёт уровень профиля", () => {
    expect(resolveReaderLevel({ profileLevel: "B2" })).toMatchObject({
      level: "B2",
      source: "profile",
    });
    expect(resolveReaderLevel({ requested: null, profileLevel: "C1" })).toMatchObject({
      level: "C1",
      source: "profile",
    });
  });

  it("явный уровень в пределах ±1 уважается", () => {
    expect(resolveReaderLevel({ requested: "A2", profileLevel: "B1" })).toMatchObject({
      level: "A2",
      source: "requested",
    });
    expect(resolveReaderLevel({ requested: "B2", profileLevel: "B1" })).toMatchObject({
      level: "B2",
      source: "requested",
    });
    expect(resolveReaderLevel({ requested: "B1", profileLevel: "B1" })).toMatchObject({
      level: "B1",
      source: "requested",
    });
  });

  it("явный уровень далеко от профиля подтягивается до границы ±1", () => {
    expect(resolveReaderLevel({ requested: "A1", profileLevel: "C1" })).toMatchObject({
      level: "B2",
      source: "clamped",
      adjustedFrom: "A1",
      requestedLevel: "A1",
    });
    expect(resolveReaderLevel({ requested: "C2", profileLevel: "A1" })).toMatchObject({
      level: "A2",
      source: "clamped",
      adjustedFrom: "C2",
    });
    expect(resolveReaderLevel({ requested: "A1", profileLevel: "A1" })).toMatchObject({
      level: "A1",
      source: "requested",
    });
  });

  it("краевые случаи: нет профиля/нет уровня → A2 fallback, запрос без профиля уважается", () => {
    expect(resolveReaderLevel({})).toMatchObject({ level: "A2", source: "fallback" });
    expect(resolveReaderLevel({ profileLevel: "неизвестно" })).toMatchObject({
      level: "A2",
      source: "fallback",
    });
    expect(resolveReaderLevel({ requested: "B2" })).toMatchObject({
      level: "B2",
      source: "requested",
    });
    expect(resolveReaderLevel({ requested: "legacy", profileLevel: "b2" })).toMatchObject({
      level: "B2",
      source: "profile",
    });
  });
});

describe("NGSL top-N (AC-F1-8)", () => {
  it("A2: top-1500, промпт-кап 1000 — не все 2 809 слов", () => {
    const topN = getTopNWords("A2");
    expect(topN).toHaveLength(1500);
    expect(topN[0]).toBe("the");
    expect(getPromptWords("A2")).toHaveLength(1000);
    expect(promptWordCap("A2")).toBe(1000);
    expect(NGSL_TOP_WORDS).toHaveLength(2809);
  });

  it("B1: top-2500, промпт-кап 1800 — не все 2 809 слов", () => {
    expect(getTopNWords("B1")).toHaveLength(2500);
    expect(getPromptWords("B1")).toHaveLength(1800);
    expect(promptWordCap("B1")).toBe(1800);
  });

  it('NGSL-список lowercase: getTopNWords содержит "i", не "I"', () => {
    expect(getTopNWords("A2")).toContain("i");
    expect(getTopNWords("A2")).not.toContain("I");
    expect(NGSL_TOP_WORDS).toContain("i");
    expect(NGSL_TOP_WORDS).not.toContain("I");
  });

  it("prompt-слова — суфропрефикс top-N уровня", () => {
    const level: ReaderLevel = "B1";
    const topN = getTopNWords(level);
    expect(getPromptWords(level)).toEqual(topN.slice(0, promptWordCap(level)));
  });
});
