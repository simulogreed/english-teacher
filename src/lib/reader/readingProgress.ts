/**
 * Локальное сохранение ответов на вопросы главы: возврат к книге не должен
 * начинать вопросы заново. Хранится в localStorage по (readerId, chapterNumber);
 * это UI-прогресс, не данные БД.
 */

const PREFIX = "reader:questions";
const SCROLL_PREFIX = "reader:scroll";
const CHAPTER_PREFIX = "reader:selected-chapter";
const MAX_ANSWER_LENGTH = 400;

export interface ReaderQuestionProgress {
  answers: Record<number, string>;
  revealed: boolean;
  skipped: boolean;
}

export function readerQuestionProgressKey(readerId: string, chapterNumber: number): string {
  return `${PREFIX}:${readerId}:${chapterNumber}`;
}

function normalizeAnswers(value: unknown): Record<number, string> {
  const result: Record<number, string> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0) continue;
    if (typeof raw !== "string") continue;
    result[index] = raw.slice(0, MAX_ANSWER_LENGTH);
  }
  return result;
}

/** Читает сохранённый прогресс; битый JSON/отсутствие storage — это «нет прогресса». */
export function loadReaderQuestionProgress(
  readerId: string,
  chapterNumber: number,
): ReaderQuestionProgress | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(
      readerQuestionProgressKey(readerId, chapterNumber),
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    return {
      answers: normalizeAnswers(record.answers),
      revealed: record.revealed === true,
      skipped: record.skipped === true,
    };
  } catch {
    return null;
  }
}

/** Последняя выбранная учеником глава книги (оглавление/«К текущей главе»). */
export function loadReaderSelectedChapter(readerId: string): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${CHAPTER_PREFIX}:${readerId}`);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function saveReaderSelectedChapter(readerId: string, chapterNumber: number): void {
  if (typeof window === "undefined") return;
  if (!Number.isInteger(chapterNumber) || chapterNumber <= 0) return;
  try {
    window.localStorage.setItem(`${CHAPTER_PREFIX}:${readerId}`, String(chapterNumber));
  } catch {
    // Нет доступа к storage — выбор главы просто не запоминается.
  }
}

/** Ключ позиции чтения (scrollTop) для книги и главы. */
export function readerScrollPositionKey(readerId: string, chapterNumber: number): string {
  return `${SCROLL_PREFIX}:${readerId}:${chapterNumber}`;
}

/** Последняя сохранённая позиция скролла главы; null — позиции ещё нет. */
export function loadReaderScrollPosition(readerId: string, chapterNumber: number): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(readerScrollPositionKey(readerId, chapterNumber));
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

export function saveReaderScrollPosition(
  readerId: string,
  chapterNumber: number,
  scrollTop: number,
): void {
  if (typeof window === "undefined") return;
  if (!Number.isFinite(scrollTop) || scrollTop < 0) return;
  try {
    window.localStorage.setItem(
      readerScrollPositionKey(readerId, chapterNumber),
      String(Math.round(scrollTop)),
    );
  } catch {
    // Нет доступа к storage — позиция просто не сохраняется, чтение работает.
  }
}

export function saveReaderQuestionProgress(
  readerId: string,
  chapterNumber: number,
  progress: ReaderQuestionProgress,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      readerQuestionProgressKey(readerId, chapterNumber),
      JSON.stringify({
        answers: progress.answers,
        revealed: progress.revealed,
        skipped: progress.skipped,
      }),
    );
  } catch {
    // Нет доступа к storage — прогресс просто не сохраняется, чтение работает.
  }
}
