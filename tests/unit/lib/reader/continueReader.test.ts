import { describe, expect, it, vi, beforeEach } from "vitest";
import type {
  ReaderChapter,
  ReaderChapterInput,
  ReaderLibraryItem,
  ReaderWithContent,
} from "@/types/reader";

/**
 * Продолжение книги из чата: детерминированный выбор активной книги,
 * генерация следующей главы, guarded-прогресс и защита от двойного запроса.
 */

const db = vi.hoisted(() => ({
  fetchReaderDb: vi.fn(),
  fetchReaderLibraryDb: vi.fn(),
  appendReaderChapterDb: vi.fn(),
  updateReaderProgressDb: vi.fn(),
  updateReaderStatusDb: vi.fn(),
}));
const generateChapterMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db/queries", () => ({
  fetchReaderDb: db.fetchReaderDb,
  fetchReaderLibraryDb: db.fetchReaderLibraryDb,
  appendReaderChapterDb: db.appendReaderChapterDb,
  updateReaderProgressDb: db.updateReaderProgressDb,
  updateReaderStatusDb: db.updateReaderStatusDb,
}));
vi.mock("@/lib/reader/generateChapter", () => ({
  generateChapter: generateChapterMock,
}));

import {
  continueReaderBook,
  ReaderContinueError,
  selectReaderForContinuation,
} from "@/lib/reader/continueReader";

const READER_ID = "r1";

function makeChapter(number: number): ReaderChapter {
  return {
    id: `c${number}`,
    readerId: READER_ID,
    number,
    title: `Chapter ${number}`,
    text: `Chapter ${number} text.`,
    summary: "",
    glossary: [],
    questions: [],
    wordCount: 5,
    createdAt: "2026-12-14T00:00:00.000Z",
  };
}

function makeContent(overrides: Partial<ReaderWithContent["reader"]> = {}): ReaderWithContent {
  return {
    reader: {
      id: READER_ID,
      chatId: null,
      title: "The Missing Letter",
      level: "B1",
      blurb: "A short mystery.",
      people: [],
      plan: { chapters: [], people: [] },
      glossary: [],
      chapterCount: 3,
      currentChapter: 1,
      status: "active",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
      ...overrides,
    },
    chapters: [makeChapter(1)],
    exercises: [],
  };
}

function makeLibraryItem(overrides: Partial<ReaderLibraryItem> = {}): ReaderLibraryItem {
  return {
    id: READER_ID,
    title: "The Missing Letter",
    level: "B1",
    currentChapter: 1,
    chapterCount: 3,
    status: "active",
    updatedAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

const NEW_CHAPTER: ReaderChapterInput = {
  number: 2,
  title: "The Second Letter",
  text: "Anna found a second letter.",
  summary: "Anna finds another clue.",
  glossary: [{ word: "letter", translation: "письмо" }],
  questions: [
    { question: "What did Anna find?", answer: "A letter.", evidence: "a second letter" },
  ],
  wordCount: 5,
  qualityWarnings: ["coverage 0.80 < 0.86"],
};

beforeEach(() => {
  db.fetchReaderDb.mockReset();
  db.fetchReaderLibraryDb.mockReset();
  db.appendReaderChapterDb.mockReset();
  db.updateReaderProgressDb.mockReset();
  db.updateReaderStatusDb.mockReset();
  generateChapterMock.mockReset();

  db.fetchReaderDb.mockResolvedValue(makeContent());
  db.fetchReaderLibraryDb.mockResolvedValue([makeLibraryItem()]);
  db.appendReaderChapterDb.mockResolvedValue(true);
  db.updateReaderProgressDb.mockResolvedValue(2);
  db.updateReaderStatusDb.mockResolvedValue(undefined);
  generateChapterMock.mockResolvedValue(NEW_CHAPTER);
});

describe("selectReaderForContinuation", () => {
  it("без аргументов берёт последнюю активную книгу из библиотеки", async () => {
    db.fetchReaderLibraryDb.mockResolvedValue([
      makeLibraryItem({ id: "newer", status: "completed", currentChapter: 3 }),
      makeLibraryItem({ id: "older", currentChapter: 2 }),
    ]);
    db.fetchReaderDb.mockResolvedValue({ ...makeContent(), reader: { ...makeContent().reader, id: "older" } });

    const content = await selectReaderForContinuation({});

    expect(content.reader.id).toBe("older");
    expect(db.fetchReaderDb).toHaveBeenCalledWith("older");
  });

  it("по readerId читает книгу напрямую", async () => {
    const content = await selectReaderForContinuation({ readerId: "explicit" });
    expect(content.reader.id).toBe(READER_ID);
    expect(db.fetchReaderDb).toHaveBeenCalledWith("explicit");
    expect(db.fetchReaderLibraryDb).not.toHaveBeenCalled();
  });

  it("title выбирает подходящую книгу, а не первую попавшуюся", async () => {
    db.fetchReaderLibraryDb.mockResolvedValue([
      makeLibraryItem({ id: "space", title: "Journey to Mars" }),
      makeLibraryItem({ id: "detective", title: "The Detective Cat" }),
    ]);
    db.fetchReaderDb.mockResolvedValue({
      ...makeContent(),
      reader: { ...makeContent().reader, id: "detective", title: "The Detective Cat" },
    });

    const content = await selectReaderForContinuation({ title: "Detective" });

    expect(content.reader.id).toBe("detective");
    expect(db.fetchReaderDb).toHaveBeenCalledWith("detective");
  });

  it("из чата продолжается книга ЭТОГО чата, даже если другая активная новее", async () => {
    db.fetchReaderLibraryDb.mockResolvedValue([
      // Свежая, но из другого чата — не должна перехватить продолжение.
      makeLibraryItem({ id: "other-chat", title: "Newer Book", chatId: "chat-2" }),
      makeLibraryItem({ id: "this-chat", title: "Older Book", chatId: "chat-1" }),
    ]);
    db.fetchReaderDb.mockResolvedValue({
      ...makeContent(),
      reader: { ...makeContent().reader, id: "this-chat", title: "Older Book" },
    });

    const content = await selectReaderForContinuation({ chatId: "chat-1" });

    expect(content.reader.id).toBe("this-chat");
    expect(db.fetchReaderDb).toHaveBeenCalledWith("this-chat");
  });

  it("без книги в текущем чате — fallback на последнюю активную книгу пользователя", async () => {
    db.fetchReaderLibraryDb.mockResolvedValue([
      makeLibraryItem({ id: "other-chat", chatId: "chat-2" }),
      makeLibraryItem({ id: "legacy", chatId: null }),
    ]);
    db.fetchReaderDb.mockResolvedValue({
      ...makeContent(),
      reader: { ...makeContent().reader, id: "other-chat" },
    });

    const content = await selectReaderForContinuation({ chatId: "chat-1" });

    expect(content.reader.id).toBe("other-chat");
  });

  it("нет активной книги — понятная ошибка no_active_book", async () => {
    db.fetchReaderLibraryDb.mockResolvedValue([]);
    await expect(selectReaderForContinuation({})).rejects.toMatchObject({
      name: "ReaderContinueError",
      code: "no_active_book",
    });
  });

  it("все книги завершены — ошибка book_completed", async () => {
    db.fetchReaderLibraryDb.mockResolvedValue([
      makeLibraryItem({ status: "completed", currentChapter: 3 }),
    ]);
    await expect(selectReaderForContinuation({})).rejects.toMatchObject({
      code: "book_completed",
    });
  });

  it("название не нашлось — ошибка book_not_found", async () => {
    db.fetchReaderLibraryDb.mockResolvedValue([
      makeLibraryItem({ title: "The Detective Cat" }),
    ]);
    await expect(selectReaderForContinuation({ title: "Space" })).rejects.toMatchObject({
      code: "book_not_found",
    });
  });

  it("несуществующий readerId — book_not_found", async () => {
    db.fetchReaderDb.mockResolvedValue(null);
    await expect(selectReaderForContinuation({ readerId: "nope" })).rejects.toMatchObject({
      code: "book_not_found",
    });
  });
});

describe("continueReaderBook", () => {
  it("генерирует следующую главу и двигает прогресс ровно на одну", async () => {
    const result = await continueReaderBook({});

    expect(result).toMatchObject({
      readerId: READER_ID,
      chapterNumber: 2,
      chapterTitle: "The Second Letter",
      currentChapter: 2,
      completed: false,
      qualityWarnings: ["coverage 0.80 < 0.86"],
    });
    expect(generateChapterMock).toHaveBeenCalledWith(
      expect.objectContaining({
        reader: expect.objectContaining({ id: READER_ID, currentChapter: 1 }),
        previousChapter: expect.objectContaining({ number: 1 }),
      }),
    );
    expect(db.appendReaderChapterDb).toHaveBeenCalledWith(READER_ID, NEW_CHAPTER);
    expect(db.updateReaderProgressDb).toHaveBeenCalledWith(READER_ID, 1);
    expect(db.updateReaderStatusDb).not.toHaveBeenCalled();
  });

  it("последняя глава книги помечает книгу completed", async () => {
    db.fetchReaderDb.mockResolvedValue(
      makeContent({ currentChapter: 2, chapterCount: 3 }),
    );
    generateChapterMock.mockResolvedValue({ ...NEW_CHAPTER, number: 3 });
    db.updateReaderProgressDb.mockResolvedValue(3);

    const result = await continueReaderBook({});

    expect(result.completed).toBe(true);
    expect(db.updateReaderStatusDb).toHaveBeenCalledWith(READER_ID, "completed");
  });

  it("завершённую книгу не продолжает и модель не вызывает", async () => {
    db.fetchReaderDb.mockResolvedValue(makeContent({ status: "completed", currentChapter: 3 }));
    await expect(continueReaderBook({})).rejects.toBeInstanceOf(ReaderContinueError);
    expect(generateChapterMock).not.toHaveBeenCalled();
  });

  it("гонка: глава уже сохранена и прогресс уже сдвинут — не двигает его второй раз", async () => {
    db.appendReaderChapterDb.mockResolvedValue(false);
    // Первое чтение (выбор книги) — ещё глава 1; второе (после конфликта
    // записи) — параллельный запрос уже сохранил главу 2 и сдвинул прогресс.
    db.fetchReaderDb
      .mockResolvedValueOnce(makeContent({ currentChapter: 1 }))
      .mockResolvedValue({
        ...makeContent({ currentChapter: 2 }),
        chapters: [makeChapter(1), makeChapter(2)],
      });

    const result = await continueReaderBook({});

    expect(result.currentChapter).toBe(2);
    expect(db.updateReaderProgressDb).not.toHaveBeenCalled();
  });

  it("прогресс не сдвинулся после сохранения — ошибка progress_failed", async () => {
    db.updateReaderProgressDb.mockResolvedValue(null);
    db.fetchReaderDb.mockResolvedValue(makeContent({ currentChapter: 1 }));

    await expect(continueReaderBook({})).rejects.toMatchObject({
      code: "progress_failed",
    });
  });

  it("глава не сохранилась и её нет в БД — ошибка save_failed", async () => {
    db.appendReaderChapterDb.mockResolvedValue(false);
    await expect(continueReaderBook({})).rejects.toMatchObject({ code: "save_failed" });
  });
});
