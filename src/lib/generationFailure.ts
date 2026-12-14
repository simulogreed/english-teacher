/**
 * Сбой генерации урока приходит не ошибкой, а текстом-заглушкой внутри
 * tool-startLesson (`tools.ts`, startLesson ловит ошибку и `yield`-ит текст).
 * Поток при этом завершается «успешно», поэтому сбой детектируется по тексту:
 * иначе юнит плана закрывается как completed (run-7, F2).
 */
const LESSON_FAILURE_MARKERS = [
  "Извините, произошла ошибка при генерации урока",
  "Не удалось собрать полноценный практический урок",
];

/**
 * Текст сбоя среди частей сообщения ассистента или вложенного вывода
 * инструмента (tool-startLesson отдаёт свои части в output.parts).
 */
export function hasLessonGenerationFailure(parts: readonly unknown[]): boolean {
  return parts.some((raw) => {
    if (!raw || typeof raw !== "object") return false;
    const part = raw as { type?: string; text?: unknown; output?: unknown };
    const text = typeof part.text === "string" ? part.text : null;
    if (text && LESSON_FAILURE_MARKERS.some((marker) => text.includes(marker))) {
      return true;
    }
    if (part.type !== "tool-startLesson" && part.type !== "tool-startPracticalLesson") return false;
    const output = part.output as { parts?: unknown } | null;
    return Array.isArray(output?.parts) && hasLessonGenerationFailure(output.parts);
  });
}
