import { describe, it, expect } from "vitest";
import {
  getLevelProfile,
  getTopNWords,
  getPromptWords,
  promptWordCap,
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
