import { beforeEach, describe, expect, it } from "vitest";
import {
  loadReaderQuestionProgress,
  loadReaderScrollPosition,
  loadReaderSelectedChapter,
  readerQuestionProgressKey,
  readerScrollPositionKey,
  saveReaderQuestionProgress,
  saveReaderScrollPosition,
  saveReaderSelectedChapter,
} from "@/lib/reader/readingProgress";

/**
 * Ответы на вопросы главы переживают закрытие книги. Хранилище — localStorage
 * по (readerId, chapterNumber); битые данные не должны ломать главу.
 */

beforeEach(() => {
  window.localStorage.clear();
});

describe("readerQuestionProgress", () => {
  it("сохраняет и читает ответы, reveal и skip", () => {
    saveReaderQuestionProgress("r1", 2, {
      answers: { 0: "A letter.", 1: "Marta" },
      revealed: true,
      skipped: false,
    });

    expect(window.localStorage.getItem(readerQuestionProgressKey("r1", 2))).toBeTruthy();
    expect(loadReaderQuestionProgress("r1", 2)).toEqual({
      answers: { 0: "A letter.", 1: "Marta" },
      revealed: true,
      skipped: false,
    });
    // Другая глава/книга — свой ключ.
    expect(loadReaderQuestionProgress("r1", 3)).toBeNull();
    expect(loadReaderQuestionProgress("r2", 2)).toBeNull();
  });

  it("битый JSON и не-объект — null, без исключения", () => {
    window.localStorage.setItem(readerQuestionProgressKey("r1", 2), "{oops");
    expect(loadReaderQuestionProgress("r1", 2)).toBeNull();

    window.localStorage.setItem(readerQuestionProgressKey("r1", 2), "[]");
    expect(loadReaderQuestionProgress("r1", 2)).toBeNull();

    window.localStorage.setItem(readerQuestionProgressKey("r1", 2), JSON.stringify(null));
    expect(loadReaderQuestionProgress("r1", 2)).toBeNull();
  });

  it("нормализует ответы: только строки, валидные индексы, лимит длины", () => {
    window.localStorage.setItem(
      readerQuestionProgressKey("r1", 2),
      JSON.stringify({
        answers: { 0: "ok", 1: 42, "-1": "nope", x: "nope", 2: "x".repeat(1000) },
        revealed: "yes",
        skipped: 1,
      }),
    );

    const progress = loadReaderQuestionProgress("r1", 2);
    expect(progress?.answers).toEqual({ 0: "ok", 2: "x".repeat(400) });
    expect(progress?.revealed).toBe(false);
    expect(progress?.skipped).toBe(false);
  });

  it("нет данных — null", () => {
    expect(loadReaderQuestionProgress("r1", 1)).toBeNull();
  });
});

describe("readerScrollPosition", () => {
  it("сохраняет и читает позицию скролла по книге и главе", () => {
    saveReaderScrollPosition("r1", 2, 321.6);
    expect(window.localStorage.getItem(readerScrollPositionKey("r1", 2))).toBe("322");
    expect(loadReaderScrollPosition("r1", 2)).toBe(322);
    expect(loadReaderScrollPosition("r1", 3)).toBeNull();
  });

  it("игнорирует отрицательные/нечисловые значения и битые данные", () => {
    saveReaderScrollPosition("r1", 2, -10);
    saveReaderScrollPosition("r1", 2, Number.NaN);
    expect(loadReaderScrollPosition("r1", 2)).toBeNull();

    window.localStorage.setItem(readerScrollPositionKey("r1", 2), "not-a-number");
    expect(loadReaderScrollPosition("r1", 2)).toBeNull();
  });
});

describe("selectedChapter", () => {
  it("сохраняет и читает выбранную главу книги", () => {
    saveReaderSelectedChapter("r1", 3);
    expect(loadReaderSelectedChapter("r1")).toBe(3);
    expect(loadReaderSelectedChapter("r2")).toBeNull();
  });

  it("отклоняет нулевые/отрицательные/дробные значения и битые данные", () => {
    saveReaderSelectedChapter("r1", 0);
    saveReaderSelectedChapter("r1", -2);
    saveReaderSelectedChapter("r1", 1.5);
    expect(loadReaderSelectedChapter("r1")).toBeNull();

    window.localStorage.setItem("reader:selected-chapter:r1", "abc");
    expect(loadReaderSelectedChapter("r1")).toBeNull();
  });
});
