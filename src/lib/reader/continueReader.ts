/**
 * Продолжение существующей книги из чата: выбрать активную книгу, сгенерировать
 * следующую главу, сохранить её и сдвинуть guarded-прогресс.
 *
 * Вынесено из инструмента, чтобы:
 *  - «какую книгу продолжать» было детерминированным правилом, а не решением LLM;
 *  - гонка двойного запроса не сдвигала прогресс дважды (append + guarded-update);
 *  - тесты не зависели от React и сообщений ассистента.
 */

import {
  appendReaderChapterDb,
  fetchReaderDb,
  fetchReaderLibraryDb,
  updateReaderProgressDb,
  updateReaderStatusDb,
} from "@/lib/db/queries";
import { generateChapter } from "./generateChapter";
import type { ReaderLevel } from "./level";
import type { ReaderWithContent } from "@/types/reader";

export type ReaderContinueErrorCode =
  | "no_active_book"
  | "book_not_found"
  | "book_completed"
  | "save_failed"
  | "progress_failed";

export class ReaderContinueError extends Error {
  readonly code: ReaderContinueErrorCode;

  constructor(message: string, code: ReaderContinueErrorCode) {
    super(message);
    this.name = "ReaderContinueError";
    this.code = code;
  }
}

export interface ContinueReaderInput {
  /** Явный id книги, если он известен из контекста. */
  readerId?: string;
  /** Название или часть названия, если ученик назвал книгу. */
  title?: string;
  /**
   * Чат, из которого просят продолжить. Книги этого чата предпочтительнее:
   * в одном чате продолжается «своя» книга, а не последняя активная у
   * пользователя целиком (иначе две вкладки/два чата мешали бы друг другу).
   */
  chatId?: string | null;
}

export interface ContinueReaderResult {
  readerId: string;
  title: string;
  level: ReaderLevel;
  chapterCount: number;
  /** Актуальный прогресс после сохранения главы. */
  currentChapter: number;
  chapterNumber: number;
  chapterTitle: string;
  completed: boolean;
  /** Нарушения level gate после repair — книга всё равно сохранена. */
  qualityWarnings: string[];
}

function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Сравнение названия книги с просьбой ученика: полное совпадение или
 * содержательная часть (≥4 символов) в любую сторону. Короткие слова вроде
 * «the» не должны делать все книги «совпавшими».
 */
function titleMatches(bookTitle: string, requested: string): boolean {
  const book = normalizeTitle(bookTitle);
  const query = normalizeTitle(requested);
  if (!book || !query) return false;
  if (book === query) return true;
  return (
    (query.length >= 4 && book.includes(query)) ||
    (book.length >= 4 && query.includes(book))
  );
}

/**
 * Выбор книги для продолжения:
 *  1. явный readerId — доверяем ему;
 *  2. если передан title — ищем среди совпавших названий;
 *  3. иначе последняя активная книга с непрочитанными главами (библиотека уже
 *     отсортирована по updatedAt desc), с приоритетом книг текущего чата.
 */
export async function selectReaderForContinuation(
  input: ContinueReaderInput,
): Promise<ReaderWithContent> {
  if (input.readerId) {
    const content = await fetchReaderDb(input.readerId);
    if (!content) throw new ReaderContinueError("Книга не найдена.", "book_not_found");
    return content;
  }

  const library = await fetchReaderLibraryDb();
  const requestedTitle = input.title?.trim() ?? "";
  const candidates = requestedTitle
    ? library.filter((item) => titleMatches(item.title, requestedTitle))
    : library;

  if (requestedTitle && candidates.length === 0) {
    throw new ReaderContinueError(
      `Книга «${requestedTitle}» не найдена в библиотеке.`,
      "book_not_found",
    );
  }

  const active = candidates.filter(
    (item) => item.status === "active" && item.currentChapter < item.chapterCount,
  );
  const chatId = input.chatId ?? null;
  const preferred =
    chatId !== null ? active.find((item) => item.chatId === chatId) : undefined;
  const chosen = preferred ?? active[0];
  if (!chosen) {
    const hasFinished = candidates.some(
      (item) => item.status === "completed" || item.currentChapter >= item.chapterCount,
    );
    if (hasFinished) {
      throw new ReaderContinueError(
        "Все главы этой книги уже написаны. Можно начать новую: «Прочитай книгу про…».",
        "book_completed",
      );
    }
    throw new ReaderContinueError(
      "Нет активной книги для продолжения. Начните новую: «Прочитай книгу про…».",
      "no_active_book",
    );
  }

  const content = await fetchReaderDb(chosen.id);
  if (!content) throw new ReaderContinueError("Книга не найдена.", "book_not_found");
  return content;
}

export async function continueReaderBook(
  input: ContinueReaderInput,
): Promise<ContinueReaderResult> {
  const content = await selectReaderForContinuation(input);
  const { reader, chapters } = content;

  if (reader.status === "completed" || reader.currentChapter >= reader.chapterCount) {
    throw new ReaderContinueError(
      "Все главы этой книги уже написаны. Можно начать новую: «Прочитай книгу про…».",
      "book_completed",
    );
  }

  const previousChapter = chapters.find(
    (chapter) => chapter.number === reader.currentChapter,
  );
  const chapter = await generateChapter({ reader, previousChapter, chapters });

  // Глава могла быть сохранена параллельным запросом (двойной клик/повтор).
  // Тогда не сдвигаем прогресс второй раз: guarded-update ниже — основной
  // предохранитель, а повторный append отсекается unique-ключом.
  const appended = await appendReaderChapterDb(reader.id, chapter);
  let savedProgress: number;

  if (appended) {
    const progress = await updateReaderProgressDb(reader.id, reader.currentChapter);
    if (progress === null) {
      const latest = await fetchReaderDb(reader.id);
      if ((latest?.reader.currentChapter ?? 0) <= reader.currentChapter) {
        throw new ReaderContinueError(
          "Не удалось обновить прогресс книги. Попробуйте ещё раз.",
          "progress_failed",
        );
      }
      savedProgress = latest!.reader.currentChapter;
    } else {
      savedProgress = progress;
    }
  } else {
    const latest = await fetchReaderDb(reader.id);
    const chapterExists = latest?.chapters.some((item) => item.number === chapter.number);
    if (!chapterExists) {
      throw new ReaderContinueError("Не удалось сохранить главу. Попробуйте ещё раз.", "save_failed");
    }
    if ((latest?.reader.currentChapter ?? 0) < chapter.number) {
      throw new ReaderContinueError(
        "Глава уже есть, но прогресс не обновлён. Откройте книгу и проверьте её.",
        "progress_failed",
      );
    }
    savedProgress = latest!.reader.currentChapter;
  }

  const completed = chapter.number >= reader.chapterCount;
  if (completed) {
    await updateReaderStatusDb(reader.id, "completed");
  }

  return {
    readerId: reader.id,
    title: reader.title,
    level: reader.level,
    chapterCount: reader.chapterCount,
    currentChapter: savedProgress,
    chapterNumber: chapter.number,
    chapterTitle: chapter.title,
    completed,
    qualityWarnings: chapter.qualityWarnings ?? [],
  };
}
