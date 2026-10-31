/**
 * Программная проверка карточек практики (F9): локальная 4B-модель
 * перечисляет в `wordsUsed`/`usedWords` слова, которых нет в тексте, выдаёт
 * число результатов перевода, не совпадающее с числом предложений, и
 * придумывает ошибки в письме. Промпты просят модель не врать, здесь —
 * детерминированный гейт: неверное отбрасывается или пересчитывается.
 */

const LATIN_RE = /[A-Za-z]/;
const CYRILLIC_RE = /[А-Яа-яЁё]/;

/** Минимум слов урока, которые обязаны реально быть в тексте. */
const MIN_WORDS_USED = 2;
const MIN_READING_LENGTH = 60;
const MAX_READING_LENGTH = 1500;
const MAX_WRITING_ERRORS = 6;
/** Оценка ниже этой при пустых (после чистки) ошибках — штраф за выдумку. */
const SUSPICIOUS_SCORE = 50;
const FALLBACK_SCORE = 60;

export type QualityResult<T> =
  { ok: true; data: T; reason?: string } | { ok: false; data?: undefined; reason: string };

export interface ReadingTextData {
  title: string;
  text: string;
  translation: string;
  wordsUsed: string[];
}

export interface TranslationPackData {
  sentences: Array<{ ru: string; en: string }>;
}

export interface TranslationResult {
  isCorrect: boolean;
  corrected: string;
  comment: string;
}

export interface WritingFeedbackData {
  score: number;
  verdict: string;
  errors: Array<{ wrong: string; correct: string; explanation: string }>;
  praised: string;
  usedWords: string[];
}

/** Токены текста: lowercase, без пунктуации. */
function textTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Слово урока встречается в тексте: токен совпал или (для слов от 4 букв)
 * является словоформой — совпадает первые 4 символа (`work` → `works`).
 * shortcut: 4-символьный префикс ловит и ложные пары вроде read/ready —
 * для гейта «слово реально в тексте» этого достаточно.
 */
function wordOccurs(lessonWord: string, tokens: string[]): boolean {
  const wordTokens = textTokens(lessonWord);
  if (wordTokens.length === 0) return false;
  // «to work» — словарная форма глагола: инфинитивное «to» в тексте не обязательно.
  const significant =
    wordTokens.length > 1 && wordTokens[0] === "to" ? wordTokens.slice(1) : wordTokens;
  return significant.every((wordToken) => {
    const prefix = wordToken.slice(0, 4);
    return tokens.some(
      (token) => token === wordToken || (wordToken.length >= 4 && token.startsWith(prefix)),
    );
  });
}

/** Слова урока, реально встречающиеся в тексте: дедуп, порядок урока. */
function pickUsedWords(lessonWords: Array<{ word: string }>, text: string): string[] {
  const tokens = textTokens(text);
  const seen = new Set<string>();
  const used: string[] = [];
  for (const { word } of lessonWords) {
    const trimmed = word?.trim() ?? "";
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key) || !wordOccurs(trimmed, tokens)) continue;
    seen.add(key);
    used.push(trimmed);
  }
  return used;
}

export function sanitizeReading(
  data: ReadingTextData,
  words: Array<{ word: string }>,
): QualityResult<ReadingTextData> {
  const text = data?.text?.trim() ?? "";
  const translation = data?.translation?.trim() ?? "";
  const title = data?.title?.trim() ?? "";

  if (text.length < MIN_READING_LENGTH || text.length > MAX_READING_LENGTH) {
    return { ok: false, reason: `текст ${text.length} символов (нужно 60-1500)` };
  }
  if (!LATIN_RE.test(text)) return { ok: false, reason: "в тексте нет латиницы" };
  if (!CYRILLIC_RE.test(translation)) return { ok: false, reason: "пересказ без кириллицы" };

  // Без списка слов урока сверяем собственный список модели с текстом —
  // иначе «Чтение» было бы недоступно на уроке без словаря.
  const wordsUsed =
    words.length > 0
      ? pickUsedWords(words, text)
      : pickUsedWords(
          (data.wordsUsed ?? []).map((word) => ({ word })),
          text,
        );

  if (words.length > 0 && wordsUsed.length < MIN_WORDS_USED) {
    return {
      ok: false,
      reason: `в тексте ${wordsUsed.length} слов урока (нужно ≥${MIN_WORDS_USED})`,
    };
  }

  return { ok: true, data: { title, text, translation, wordsUsed } };
}

export function sanitizeTranslationPack(
  data: TranslationPackData,
): QualityResult<TranslationPackData> {
  const sentences = (data?.sentences ?? []).map((s) => ({
    ru: s?.ru?.trim() ?? "",
    en: s?.en?.trim() ?? "",
  }));

  if (sentences.length < 4 || sentences.length > 5) {
    return { ok: false, reason: `предложений ${sentences.length} (нужно 4-5)` };
  }
  const seenRu = new Set<string>();
  for (const sentence of sentences) {
    if (!CYRILLIC_RE.test(sentence.ru)) {
      return { ok: false, reason: `предложение без русского текста: «${sentence.ru}»` };
    }
    if (!LATIN_RE.test(sentence.en)) {
      return { ok: false, reason: `эталон без английского текста: «${sentence.en}»` };
    }
    const key = sentence.ru.toLowerCase();
    if (seenRu.has(key)) return { ok: false, reason: `дубль предложения: «${sentence.ru}»` };
    seenRu.add(key);
  }
  return { ok: true, data: { sentences } };
}

/** Ровно `count` результатов: лишние отброшены, недостающие — `null`. */
export function alignTranslationResults(
  results: TranslationResult[] | undefined,
  count: number,
): Array<TranslationResult | null> {
  return Array.from({ length: Math.max(0, count) }, (_, i) => results?.[i] ?? null);
}

export function sanitizeWritingFeedback(
  feedback: WritingFeedbackData,
  studentText: string,
  words: Array<{ word: string }>,
): QualityResult<WritingFeedbackData> {
  const verdict = feedback?.verdict?.trim() ?? "";
  const praised = feedback?.praised?.trim() ?? "";
  if (!verdict) return { ok: false, reason: "пустой вердикт" };
  if (!praised) return { ok: false, reason: "пустая похвала" };

  const haystack = studentText.toLowerCase();
  const errors = (feedback.errors ?? [])
    .filter((error) => {
      const wrong = error?.wrong?.trim() ?? "";
      const correct = error?.correct?.trim() ?? "";
      return (
        !!wrong &&
        !!correct &&
        wrong.toLowerCase() !== correct.toLowerCase() &&
        haystack.includes(wrong.toLowerCase())
      );
    })
    .slice(0, MAX_WRITING_ERRORS);

  const score = Math.min(100, Math.max(0, Math.round(Number(feedback.score) || 0)));
  const inventedPenalty = errors.length === 0 && score < SUSPICIOUS_SCORE;
  const usedWords = pickUsedWords(words, studentText);

  return {
    ok: true,
    data: {
      score: inventedPenalty ? FALLBACK_SCORE : score,
      verdict,
      errors,
      praised,
      usedWords,
    },
    reason: inventedPenalty
      ? `0 реальных ошибок при score ${score} — оценка поднята до ${FALLBACK_SCORE}`
      : undefined,
  };
}
