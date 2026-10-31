/**
 * Сбой генерации урока приходит не ошибкой, а текстом-заглушкой внутри
 * tool-startLesson (`tools.ts`, startLesson ловит ошибку и `yield`-ит текст).
 * Поток при этом завершается «успешно», поэтому сбой детектируется по тексту:
 * иначе юнит плана закрывается как completed (run-7, F2).
 */
const LESSON_FAILURE_MARKER = "Извините, произошла ошибка при генерации урока";

/**
 * Текст сбоя среди частей сообщения ассистента или вложенного вывода
 * инструмента (tool-startLesson отдаёт свои части в output.parts).
 */
export function hasLessonGenerationFailure(parts: readonly unknown[]): boolean {
  return parts.some((raw) => {
    if (!raw || typeof raw !== "object") return false;
    const part = raw as { type?: string; text?: unknown; output?: unknown };
    if (typeof part.text === "string" && part.text.includes(LESSON_FAILURE_MARKER)) return true;
    if (part.type !== "tool-startLesson") return false;
    const output = part.output as { parts?: unknown } | null;
    return Array.isArray(output?.parts) && hasLessonGenerationFailure(output.parts);
  });
}
