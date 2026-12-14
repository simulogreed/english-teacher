/**
 * Graded reader (F2): persisted book, its chapters and exercises.
 * Plain TS contracts shared by the DB layer (F2), the tool (F3) and the UI
 * (F4–F7). LLM output is validated by Zod schemas in schemas.ts, not here.
 */

import type { ReaderLevel } from "@/lib/reader/level";
import type { ReaderLearningFocus } from "@/lib/reader/learningFocus";

export type ReaderStatus = "active" | "completed";

/** Персонаж книги — источник секции People в карточке (F4). */
export interface ReaderPerson {
  name: string;
  role?: string;
  description?: string;
}

/** План главы: номер, название и краткое содержание (EN). */
export interface ReaderChapterPlan {
  number: number;
  title: string;
  summary: string;
  /** Новые слова, запланированные на главу. */
  newWords?: string[];
}

/** План книги, из которого генерируются следующие главы (F5). */
export interface ReaderPlan {
  chapters: ReaderChapterPlan[];
  people: ReaderPerson[];
  /**
   * Учебный фокус, выбранный на старте книги (темы в работе/освоенные).
   * Хранится в JSON-плане, чтобы следующие главы держали тот же фокус.
   */
  learningFocus?: ReaderLearningFocus;
}

/** Термин накопительного глоссария книги. */
export interface ReaderGlossaryEntry {
  word: string;
  translation: string;
  definition?: string;
  /** Пример из текста главы (F3+). */
  example?: string;
}

export type ReaderGlossary = ReaderGlossaryEntry[];

/** Вопрос на понимание с ответом и evidence-подстрокой из текста главы. */
export interface ReaderQuestion {
  question: string;
  answer: string;
  /** Альтернативные формулировки, которые тоже считаются верными. */
  acceptIf?: string[];
  evidence?: string;
}

export interface Reader {
  id: string;
  chatId: string | null;
  title: string;
  level: ReaderLevel;
  blurb: string;
  people: ReaderPerson[];
  plan: ReaderPlan;
  /** Накопительный глоссарий книги (глава дополняет его). */
  glossary: ReaderGlossary;
  chapterCount: number;
  /** 0 — глав ещё нет, N — сохранена глава N. */
  currentChapter: number;
  status: ReaderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ReaderChapter {
  id: string;
  readerId: string;
  number: number;
  title: string;
  text: string;
  summary: string;
  glossary: ReaderGlossary;
  questions: ReaderQuestion[];
  wordCount: number;
  createdAt: string;
}

export interface ReaderExercise {
  id: string;
  readerId: string;
  /** null — after-reading упражнения книги, не привязанные к главе. */
  chapterId: string | null;
  type: string;
  payload: unknown;
  answerKey: unknown;
  createdAt: string;
}

/** Книга с содержимым: reader + главы по порядку + упражнения. */
export interface ReaderWithContent {
  reader: Reader;
  chapters: ReaderChapter[];
  exercises: ReaderExercise[];
}

/** Проекция для списка библиотеки (F7) — без текста глав. */
export interface ReaderLibraryItem {
  id: string;
  title: string;
  level: ReaderLevel;
  currentChapter: number;
  chapterCount: number;
  status: ReaderStatus;
  updatedAt: string;
  /**
   * Чат, в котором книга создана (null — книги до привязки/вне чата).
   * Нужен continueReader: из чата продолжается «своя» книга, а не просто
   * последняя активная у пользователя.
   */
  chatId?: string | null;
}

export interface ReaderChapterInput {
  number: number;
  title: string;
  text: string;
  summary?: string;
  glossary?: ReaderGlossary;
  questions?: ReaderQuestion[];
  /** Если не задан, считается по токенам текста. */
  wordCount?: number;
  /**
   * Нарушения level gate после repair — delivery-first (F8b): качество
   * фиксируется, глава сохраняется. В БД не хранится, миграций нет.
   */
  qualityWarnings?: string[];
}

// After-reading (F6): payload не содержит ответов и evidence — они в answerKey,
// чтобы UI не мог показать их до явного reveal.
export interface ReaderGapFillPayload {
  items: { sentence: string }[];
}

export interface ReaderGapFillAnswerKey {
  items: { answer: string; acceptIf?: string[]; evidence: string }[];
}

export interface ReaderMatchingPayload {
  left: string[];
  right: string[];
}

export interface ReaderMatchingAnswerKey {
  pairs: { left: string; right: string; evidence: string }[];
}

export interface ReaderDiscussionPayload {
  prompts: { question: string }[];
}

export interface ReaderDiscussionAnswerKey {
  samples: { answer: string; evidence: string }[];
}

export type ReaderExercisePayload =
  ReaderGapFillPayload | ReaderMatchingPayload | ReaderDiscussionPayload;

export type ReaderExerciseAnswerKey =
  ReaderGapFillAnswerKey | ReaderMatchingAnswerKey | ReaderDiscussionAnswerKey;

export interface ReaderExerciseInput {
  /** Номер главы, к которой относится упражнение; null/undefined — after-reading. */
  chapterNumber?: number | null;
  type: string;
  payload: unknown;
  answerKey: unknown;
}

export interface CreateReaderInput {
  chatId?: string | null;
  title: string;
  level: ReaderLevel;
  blurb?: string;
  people?: ReaderPerson[];
  plan: ReaderPlan;
  glossary?: ReaderGlossary;
  /** Плановое число глав книги (из плана), не число сохранённых. */
  chapterCount: number;
  chapters?: ReaderChapterInput[];
  exercises?: ReaderExerciseInput[];
}
