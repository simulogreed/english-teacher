import { useCallback, useEffect, useRef, useState } from "react";
import {
  appendReaderChapterDb,
  appendReaderExercisesDb,
  fetchReaderDb,
  updateReaderProgressDb,
  updateReaderStatusDb,
} from "@/lib/db/queries";
import { generateChapter, ReaderGenerationError } from "@/lib/reader/generateChapter";
import {
  generateAfterReading as generateAfterReadingExercises,
  AfterReadingGenerationError,
} from "@/lib/reader/generateAfterReading";
import { logger } from "@/lib/logger";
import type { Reader, ReaderChapter, ReaderExercise } from "@/types/reader";

/**
 * Состояние полноэкранного чтения (F5): книга + главы из БД, генерация
 * следующей главы и guarded-прогресс. After-reading (F6): генерация трёх
 * групп упражнений по книге и завершение книги. После сохранения диспатчит
 * `reader:updated` — карточка книги в чате перечитывает прогресс (F4).
 */
export function useReaderGeneration(readerId: string) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [reader, setReader] = useState<Reader | null>(null);
  const [chapters, setChapters] = useState<ReaderChapter[]>([]);
  const [exercises, setExercises] = useState<ReaderExercise[]>([]);
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [afterReadingGenerating, setAfterReadingGenerating] = useState(false);
  const [afterReadingError, setAfterReadingError] = useState<string | null>(null);
  const generatingRef = useRef(false);
  const afterReadingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const data = await fetchReaderDb(readerId);
      if (!data) {
        setReader(null);
        setChapters([]);
        setExercises([]);
        setNotFound(true);
        setError(null);
        return;
      }
      setReader(data.reader);
      setChapters(data.chapters);
      setExercises(data.exercises);
      setNotFound(false);
      setError(null);
    } catch (err) {
      logger.error("[useReaderGeneration]", "failed to load reader", err);
      setError("Не удалось загрузить книгу.");
    } finally {
      setLoading(false);
    }
  }, [readerId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const generateNextChapter = useCallback(async () => {
    if (generatingRef.current || !reader) return;
    if (reader.currentChapter >= reader.chapterCount) return;

    generatingRef.current = true;
    setGenerating(true);
    setGenerationError(null);
    try {
      const previousChapter = chapters.find((chapter) => chapter.number === reader.currentChapter);
      const chapter = await generateChapter({ reader, previousChapter, chapters });
      const appended = await appendReaderChapterDb(readerId, chapter);
      if (!appended) throw new Error("глава уже есть");
      const progress = await updateReaderProgressDb(readerId, reader.currentChapter);
      if (progress === null) throw new Error("прогресс не обновлён");
      if (chapter.number === reader.chapterCount) {
        await updateReaderStatusDb(readerId, "completed");
      }
      window.dispatchEvent(new CustomEvent("reader:updated", { detail: { readerId } }));
      await load();
    } catch (err) {
      logger.error("[useReaderGeneration]", "failed to generate chapter", err);
      setGenerationError(
        err instanceof ReaderGenerationError && err.violations.length > 0
          ? `Глава не прошла проверку уровня: ${err.violations.slice(0, 3).join("; ")}`
          : "Не удалось сгенерировать главу. Попробуйте ещё раз.",
      );
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  }, [reader, chapters, readerId, load]);

  const generateAfterReading = useCallback(async () => {
    if (afterReadingRef.current || !reader) return;
    // Идемпотентность: у книги уже есть after-reading — второй генерации нет.
    if (exercises.some((exercise) => exercise.chapterId === null)) return;

    afterReadingRef.current = true;
    setAfterReadingGenerating(true);
    setAfterReadingError(null);
    try {
      const items = await generateAfterReadingExercises({ reader, chapters });
      const appended = await appendReaderExercisesDb(readerId, items);
      if (!appended) throw new Error("упражнения уже есть");
      window.dispatchEvent(new CustomEvent("reader:updated", { detail: { readerId } }));
      await load();
    } catch (err) {
      logger.error("[useReaderGeneration]", "failed to generate after-reading", err);
      setAfterReadingError(
        err instanceof AfterReadingGenerationError && err.violations.length > 0
          ? `Упражнения не прошли проверку evidence: ${err.violations.slice(0, 3).join("; ")}`
          : "Не удалось подготовить упражнения. Попробуйте ещё раз.",
      );
    } finally {
      afterReadingRef.current = false;
      setAfterReadingGenerating(false);
    }
  }, [reader, chapters, exercises, readerId, load]);

  const completeAfterReading = useCallback(async (): Promise<boolean> => {
    setAfterReadingError(null);
    try {
      await updateReaderStatusDb(readerId, "completed");
      window.dispatchEvent(new CustomEvent("reader:updated", { detail: { readerId } }));
      await load();
      return true;
    } catch (err) {
      logger.error("[useReaderGeneration]", "failed to complete reader", err);
      setAfterReadingError("Не удалось завершить книгу. Попробуйте ещё раз.");
      return false;
    }
  }, [readerId, load]);

  return {
    loading,
    error,
    notFound,
    reader,
    chapters,
    exercises,
    generating,
    generationError,
    afterReadingGenerating,
    afterReadingError,
    generateNextChapter,
    generateAfterReading,
    completeAfterReading,
    reload: load,
  };
}
