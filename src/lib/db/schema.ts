import { sqliteTable, text, integer, real, index, unique } from "drizzle-orm/sqlite-core";

// ─── PROFILES (локальный профиль вместо Supabase auth) ───────

export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(),
  displayName: text("display_name"),
  cefrLevel: text("cefr_level").default("A1"),
  targetLevel: text("target_level").default("B1"),
  goals: text("goals", { mode: "json" }),
  weeklyActivity: text("weekly_activity", { mode: "json" }),
  stats: text("stats", { mode: "json" }),
  profileData: text("profile_data", { mode: "json" }),
  onboardingCompleted: integer("onboarding_completed", {
    mode: "boolean",
  }).default(false),
  createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at").$defaultFn(() => new Date().toISOString()),
});

// ─── PROJECTS ────────────────────────────────────────────────

export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    customPrompt: text("custom_prompt").default(""),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [index("idx_projects_user").on(table.userId, table.updatedAt)],
);

// ─── CHATS ───────────────────────────────────────────────────

export const chats = sqliteTable(
  "chats",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    name: text("name").default("New Chat"),
    projectId: text("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    messages: text("messages", { mode: "json" }),
    quizState: text("quiz_state", { mode: "json" }),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [index("idx_chats_user").on(table.userId, table.updatedAt)],
);

// ─── ROADMAPS ────────────────────────────────────────────────

export const roadmaps = sqliteTable(
  "roadmaps",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    chatId: text("chat_id").references(() => chats.id, {
      onDelete: "cascade",
    }),
    title: text("title").notNull(),
    units: text("units", { mode: "json" }),
    level: text("level"),
    /** Фактический CEFR ученика (A1..C2) — не целевой уровень цели. */
    cefrLevel: text("cefr_level"),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [index("idx_roadmaps_user").on(table.userId)],
);

// ─── GLOBAL VOCABULARY CONTENT (контент-пак Oxford) ──────────

export const vocabularyGroups = sqliteTable("vocabulary_groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  cefrLevel: text("cefr_level"),
  description: text("description"),
  sortOrder: integer("sort_order").default(0),
});

export const vocabularyEntries = sqliteTable(
  "vocabulary_entries",
  {
    id: text("id").primaryKey(),
    word: text("word").notNull(),
    pos: text("pos"),
    translation: text("translation"),
    phonetic: text("phonetic"),
    definition: text("definition"),
    examples: text("examples", { mode: "json" }),
    synonyms: text("synonyms", { mode: "json" }),
    cefrLevel: text("cefr_level").notNull(),
    groupName: text("group_name"),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [unique("uq_vocab_entry_word_level").on(table.word, table.cefrLevel)],
);

export const userVocabularyProgress = sqliteTable(
  "user_vocabulary_progress",
  {
    userId: text("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    wordId: text("word_id")
      .notNull()
      .references(() => vocabularyEntries.id, { onDelete: "cascade" }),
    mastery: integer("mastery").default(0),
    isFavorite: integer("is_favorite", { mode: "boolean" }).default(false),
    lastReviewedAt: text("last_reviewed_at"),
    // SM-2 (адаптированный под 4 градации ответа). Новые колонки имеют
    // defaults, поэтому ALTER TABLE ADD COLUMN не трогает существующие строки:
    // due_at IS NULL у них означает «карточка ещё не расписана» и не является
    // просроченной (см. src/lib/srs.ts → toSrsState для legacy-переноса).
    easeFactor: real("ease_factor").default(2.5),
    intervalDays: integer("interval_days").default(0),
    repetitions: integer("repetitions").default(0),
    dueAt: text("due_at"),
  },
  (table) => [
    unique("uq_vocab_progress").on(table.userId, table.wordId),
    index("idx_vocab_progress_word").on(table.wordId),
  ],
);

// ─── CONVERSATION ERROR TRACK ───────────────────────────────

/**
 * Ошибки свободной речи ученика, найденные параллельным разбором в tool
 * `chat` (correctionSchema). Таблица — накопительный трек (AC-1), из него
 * читаются recentErrorCategories / focusConstruct следующих фич (F2/F5/F6):
 * строки никогда не обновляются, только добавляются.
 */
export const errorEvents = sqliteTable(
  "error_events",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id"),
    messageId: text("message_id"),
    // Свободная строка из correctionSchema (schemas.ts): локальная 4B-модель
    // не выдаёт фиксированный enum стабильно, интродьюсить его запрещено.
    category: text("category").notNull(),
    wrong: text("wrong").notNull(),
    correct: text("correct").notNull(),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [index("idx_error_events_category").on(table.category)],
);

// ─── READERS (graded reader) ────────────────────────────────
// JSON-поля хранятся как text и парсятся в queries.ts с fallback: битый JSON
// не должен ронять чтение книги (AC-F2-1). chatId — set null: удаление чата
// не удаляет книгу (AC-F2-5).

export const readers = sqliteTable(
  "readers",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    chatId: text("chat_id").references(() => chats.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    level: text("level").notNull(),
    blurb: text("blurb").default(""),
    people: text("people"),
    plan: text("plan"),
    glossary: text("glossary"),
    chapterCount: integer("chapter_count").notNull().default(0),
    currentChapter: integer("current_chapter").notNull().default(0),
    status: text("status").notNull().default("active"),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [index("idx_readers_user").on(table.userId, table.updatedAt)],
);

export const readerChapters = sqliteTable(
  "reader_chapters",
  {
    id: text("id").primaryKey(),
    readerId: text("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    text: text("text").notNull(),
    summary: text("summary").default(""),
    glossary: text("glossary"),
    questions: text("questions"),
    wordCount: integer("word_count").default(0),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [
    unique("uq_reader_chapter_number").on(table.readerId, table.number),
    index("idx_reader_chapters_reader").on(table.readerId),
  ],
);

export const readerExercises = sqliteTable(
  "reader_exercises",
  {
    id: text("id").primaryKey(),
    readerId: text("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    chapterId: text("chapter_id").references(() => readerChapters.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    payload: text("payload"),
    answerKey: text("answer_key"),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [index("idx_reader_exercises_reader").on(table.readerId)],
);

// ─── EXAM SESSIONS ──────────────────────────────────────────

export const examSessions = sqliteTable(
  "exam_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    level: text("level").notNull(),
    status: text("status").default("in_progress"),
    readingScore: integer("reading_score"),
    readingTotal: integer("reading_total"),
    readingAnswers: text("reading_answers", { mode: "json" }),
    listeningScore: integer("listening_score"),
    listeningTotal: integer("listening_total"),
    listeningAnswers: text("listening_answers", { mode: "json" }),
    speakingScore: integer("speaking_score"),
    speakingTasks: text("speaking_tasks", { mode: "json" }),
    writingScore: integer("writing_score"),
    writingTasks: text("writing_tasks", { mode: "json" }),
    overallScore: integer("overall_score"),
    recommendations: text("recommendations", { mode: "json" }),
    durationSec: integer("duration_sec"),
    completedAt: text("completed_at"),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [index("idx_exam_sessions_user").on(table.userId, table.createdAt)],
);

// ─── ROLEPLAY SESSIONS ──────────────────────────────────────

export const roleplaySessions = sqliteTable(
  "roleplay_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    sceneId: text("scene_id").notNull(),
    scene: text("scene", { mode: "json" }),
    character: text("character", { mode: "json" }).notNull(),
    messages: text("messages", { mode: "json" }),
    completionData: text("completion_data", { mode: "json" }),
    status: text("status").default("active"),
    score: integer("score"),
    createdAt: text("created_at").$defaultFn(() => new Date().toISOString()),
    updatedAt: text("updated_at").$defaultFn(() => new Date().toISOString()),
  },
  (table) => [
    index("idx_roleplay_user").on(table.userId),
    unique("uq_roleplay_scene").on(table.userId, table.sceneId),
  ],
);
