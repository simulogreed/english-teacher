import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useReaderGeneration } from "@/hooks/useReaderGeneration";
import { ReaderGenerationError } from "@/lib/reader/generateChapter";
import { AfterReadingGenerationError } from "@/lib/reader/generateAfterReading";
import type {
  Reader,
  ReaderChapter,
  ReaderChapterInput,
  ReaderExercise,
  ReaderExerciseInput,
  ReaderWithContent,
} from "@/types/reader";

/**
 * F5 / AC-F5-3, AC-F5-4, AC-F5-5: генерация следующей главы сохраняет её,
 * двигает guarded-прогресс, помечает книгу completed на последней главе и
 * диспатчит `reader:updated`. Ошибка прогресс не двигает.
 * F6 / AC-F6-1, AC-F6-4: after-reading сохраняется один раз и завершает книгу.
 */

const db = vi.hoisted(() => ({
  fetchReaderDb: vi.fn(),
  appendReaderChapterDb: vi.fn(),
  appendReaderExercisesDb: vi.fn(),
  updateReaderProgressDb: vi.fn(),
  updateReaderStatusDb: vi.fn(),
}));

vi.mock("@/lib/db/queries", () => db);

const generateChapterMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reader/generateChapter", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, generateChapter: generateChapterMock };
});

const generateAfterReadingMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reader/generateAfterReading", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, generateAfterReading: generateAfterReadingMock };
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function makeReader(overrides: Partial<Reader> = {}): Reader {
  return {
    id: "r1",
    chatId: null,
    title: "The Missing Letter",
    level: "A2",
    blurb: "A short detective story.",
    people: [{ name: "Anna" }],
    plan: { chapters: [], people: [] },
    glossary: [],
    chapterCount: 8,
    currentChapter: 1,
    status: "active",
    createdAt: "2026-10-24T00:00:00.000Z",
    updatedAt: "2026-10-24T00:00:00.000Z",
    ...overrides,
  };
}

function content(
  reader: Reader,
  chapters: ReaderChapter[] = [],
  exercises: ReaderExercise[] = [],
): ReaderWithContent {
  return { reader, chapters, exercises };
}

const AFTER_READING: ReaderExerciseInput[] = [
  {
    chapterNumber: null,
    type: "gap-fill",
    payload: { items: [{ sentence: "Anna read the ___." }] },
    answerKey: { items: [{ answer: "letter", evidence: "Anna read the letter" }] },
  },
  {
    chapterNumber: null,
    type: "matching",
    payload: { left: ["Anna"], right: ["student"] },
    answerKey: { pairs: [{ left: "Anna", right: "student", evidence: "Anna is a student" }] },
  },
  {
    chapterNumber: null,
    type: "discussion",
    payload: { prompts: [{ question: "What did Anna learn?" }] },
    answerKey: { samples: [{ answer: "She learned the truth.", evidence: "Anna read" }] },
  },
];

const CHAPTER_TWO: ReaderChapterInput = {
  number: 2,
  title: "The Second Clue",
  text: "Anna read the letter.",
  summary: "Anna reads the letter.",
  glossary: [],
  questions: [],
  wordCount: 4,
};

beforeEach(() => {
  Object.values(db).forEach((mock) => mock.mockReset());
  generateChapterMock.mockReset();
  generateAfterReadingMock.mockReset();
  db.fetchReaderDb.mockResolvedValue(content(makeReader()));
  db.appendReaderChapterDb.mockResolvedValue(true);
  db.appendReaderExercisesDb.mockResolvedValue(true);
  db.updateReaderProgressDb.mockResolvedValue(2);
  db.updateReaderStatusDb.mockResolvedValue(undefined);
  generateChapterMock.mockResolvedValue(CHAPTER_TWO);
  generateAfterReadingMock.mockResolvedValue(AFTER_READING);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useReaderGeneration: загрузка", () => {
  it("читает книгу из БД на mount", async () => {
    const { result } = renderHook(() => useReaderGeneration("r1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(db.fetchReaderDb).toHaveBeenCalledWith("r1");
    expect(result.current.reader?.id).toBe("r1");
    expect(result.current.error).toBeNull();
    expect(result.current.notFound).toBe(false);
  });

  it("отсутствующая книга даёт notFound", async () => {
    db.fetchReaderDb.mockResolvedValue(null);
    const { result } = renderHook(() => useReaderGeneration("r1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.notFound).toBe(true);
    expect(result.current.reader).toBeNull();
  });

  it("ошибка чтения БД не роняет хук", async () => {
    db.fetchReaderDb.mockRejectedValue(new Error("db is locked"));
    const { result } = renderHook(() => useReaderGeneration("r1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Не удалось загрузить книгу.");
  });
});

describe("useReaderGeneration: generateNextChapter", () => {
  it("сохраняет главу, двигает прогресс и диспатчит reader:updated", async () => {
    const updated = makeReader({ currentChapter: 2 });
    db.fetchReaderDb
      .mockResolvedValueOnce(content(makeReader()))
      .mockResolvedValue(content(updated));
    const dispatch = vi.spyOn(window, "dispatchEvent");

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.generateNextChapter();
    });

    expect(generateChapterMock).toHaveBeenCalledWith({
      reader: expect.objectContaining({ id: "r1" }),
      previousChapter: undefined,
      chapters: [],
    });
    expect(db.appendReaderChapterDb).toHaveBeenCalledWith("r1", CHAPTER_TWO);
    expect(db.updateReaderProgressDb).toHaveBeenCalledWith("r1", 1);
    expect(db.updateReaderStatusDb).not.toHaveBeenCalled();

    const event = dispatch.mock.calls
      .map(([candidate]) => candidate as Event)
      .find((candidate) => candidate.type === "reader:updated") as CustomEvent | undefined;
    expect(event?.detail).toEqual({ readerId: "r1" });

    expect(result.current.reader?.currentChapter).toBe(2);
    expect(result.current.generationError).toBeNull();
    expect(result.current.generating).toBe(false);
  });

  it("ошибка генерации не двигает прогресс и снова активирует кнопку", async () => {
    generateChapterMock.mockRejectedValue(
      new ReaderGenerationError("Глава не прошла проверку.", ["coverage"]),
    );

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.generateNextChapter();
    });

    expect(db.appendReaderChapterDb).not.toHaveBeenCalled();
    expect(db.updateReaderProgressDb).not.toHaveBeenCalled();
    expect(result.current.reader?.currentChapter).toBe(1);
    expect(result.current.generationError).toContain("проверку уровня");
    expect(result.current.generating).toBe(false);
  });

  it("двойной клик — один запрос", async () => {
    let resolveChapter: (chapter: ReaderChapterInput) => void = () => {};
    generateChapterMock.mockReturnValue(
      new Promise<ReaderChapterInput>((resolve) => {
        resolveChapter = resolve;
      }),
    );

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      const first = result.current.generateNextChapter();
      const second = result.current.generateNextChapter();
      resolveChapter(CHAPTER_TWO);
      await Promise.all([first, second]);
    });

    expect(generateChapterMock).toHaveBeenCalledTimes(1);
    expect(db.appendReaderChapterDb).toHaveBeenCalledTimes(1);
  });

  it("последняя глава помечает книгу completed", async () => {
    const lastReader = makeReader({ currentChapter: 7, chapterCount: 8 });
    db.fetchReaderDb.mockResolvedValue(content(lastReader));
    db.updateReaderProgressDb.mockResolvedValue(8);
    generateChapterMock.mockResolvedValue({ ...CHAPTER_TWO, number: 8 });

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.generateNextChapter();
    });

    expect(db.updateReaderProgressDb).toHaveBeenCalledWith("r1", 7);
    expect(db.updateReaderStatusDb).toHaveBeenCalledWith("r1", "completed");
  });
});

const EXERCISE_ROW: ReaderExercise = {
  id: "e1",
  readerId: "r1",
  chapterId: null,
  type: "gap-fill",
  payload: { items: [{ sentence: "Anna read the ___." }] },
  answerKey: { items: [{ answer: "letter", evidence: "Anna read the letter" }] },
  createdAt: "2026-10-24T00:00:00.000Z",
};

describe("useReaderGeneration: after-reading", () => {
  it("load отдаёт exercises из БД", async () => {
    db.fetchReaderDb.mockResolvedValue(content(makeReader(), [], [EXERCISE_ROW]));

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.exercises).toEqual([EXERCISE_ROW]);
  });

  it("генерирует упражнения, сохраняет их и диспатчит reader:updated", async () => {
    const dispatch = vi.spyOn(window, "dispatchEvent");
    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.generateAfterReading();
    });

    expect(generateAfterReadingMock).toHaveBeenCalledWith({
      reader: expect.objectContaining({ id: "r1" }),
      chapters: [],
    });
    expect(db.appendReaderExercisesDb).toHaveBeenCalledWith("r1", AFTER_READING);

    const event = dispatch.mock.calls
      .map(([candidate]) => candidate as Event)
      .find((candidate) => candidate.type === "reader:updated") as CustomEvent | undefined;
    expect(event?.detail).toEqual({ readerId: "r1" });
    expect(result.current.afterReadingError).toBeNull();
    expect(result.current.afterReadingGenerating).toBe(false);
  });

  it("ошибка evidence не сохраняет упражнения и снова активирует retry", async () => {
    generateAfterReadingMock.mockRejectedValue(
      new AfterReadingGenerationError("Упражнения не прошли проверку.", ["gapFill 1: evidence"]),
    );

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.generateAfterReading();
    });

    expect(db.appendReaderExercisesDb).not.toHaveBeenCalled();
    expect(result.current.afterReadingError).toContain("evidence");
    expect(result.current.afterReadingGenerating).toBe(false);
  });

  it("двойной клик — одна генерация", async () => {
    let resolveExercises: (value: ReaderExerciseInput[]) => void = () => {};
    generateAfterReadingMock.mockReturnValue(
      new Promise<ReaderExerciseInput[]>((resolve) => {
        resolveExercises = resolve;
      }),
    );

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      const first = result.current.generateAfterReading();
      const second = result.current.generateAfterReading();
      resolveExercises(AFTER_READING);
      await Promise.all([first, second]);
    });

    expect(generateAfterReadingMock).toHaveBeenCalledTimes(1);
    expect(db.appendReaderExercisesDb).toHaveBeenCalledTimes(1);
  });

  it("не генерирует повторно, если after-reading уже сохранён", async () => {
    db.fetchReaderDb.mockResolvedValue(content(makeReader(), [], [EXERCISE_ROW]));

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.generateAfterReading();
    });

    expect(generateAfterReadingMock).not.toHaveBeenCalled();
  });

  it("после успешной генерации повторный вызов не создаёт вторую запись", async () => {
    db.fetchReaderDb
      .mockResolvedValueOnce(content(makeReader()))
      .mockResolvedValue(content(makeReader(), [], [EXERCISE_ROW]));

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.generateAfterReading();
    });
    await act(async () => {
      await result.current.generateAfterReading();
    });

    expect(generateAfterReadingMock).toHaveBeenCalledTimes(1);
    expect(db.appendReaderExercisesDb).toHaveBeenCalledTimes(1);
  });

  it("отказ записи (гонка) показывает ошибку, а не тихий успех", async () => {
    db.appendReaderExercisesDb.mockResolvedValue(false);

    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.generateAfterReading();
    });

    expect(result.current.afterReadingError).not.toBeNull();
    expect(result.current.afterReadingGenerating).toBe(false);
  });

  it("completeAfterReading помечает книгу completed", async () => {
    const dispatch = vi.spyOn(window, "dispatchEvent");
    const { result } = renderHook(() => useReaderGeneration("r1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ok = false;
    await act(async () => {
      ok = await result.current.completeAfterReading();
    });

    expect(ok).toBe(true);
    expect(db.updateReaderStatusDb).toHaveBeenCalledWith("r1", "completed");
    expect(
      dispatch.mock.calls
        .map(([candidate]) => candidate as Event)
        .some((candidate) => candidate.type === "reader:updated"),
    ).toBe(true);
  });
});
