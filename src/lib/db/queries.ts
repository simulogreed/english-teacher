import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { db } from "./driver";
import { runDbBatch, type DbStatement } from "./batch";
import {
  chats,
  examSessions,
  profiles,
  projects,
  roadmaps,
  roleplaySessions,
  userVocabularyProgress,
  vocabularyEntries,
  vocabularyGroups,
  errorEvents,
  readers,
  readerChapters,
  readerExercises,
} from "./schema";
import type { Chat, Project, QuizStateData } from "@/types/chat";
import type { Roadmap, RoadmapUnit } from "@/types/roadmap";
import type {
  CreateReaderInput,
  Reader,
  ReaderChapter,
  ReaderChapterInput,
  ReaderExercise,
  ReaderExerciseInput,
  ReaderGlossary,
  ReaderLibraryItem,
  ReaderPerson,
  ReaderPlan,
  ReaderQuestion,
  ReaderStatus,
  ReaderWithContent,
} from "@/types/reader";
import { tokenize } from "@/lib/reader/lemmatize";
import { normalizeReaderLevel } from "@/lib/reader/level";
import type { RoleplayCompletedResponse, RoleplaySession } from "@/types/roleplay";
import type { VocabEntry, VocabEntryWithProgress, VocabGroup } from "@/types/vocabulary";
import type {
  ExamRecommendations,
  ExamSession,
  SpeakingTaskResult,
  WritingTaskResult,
} from "@/types/toefl";
import { localDateKey, toValidDate } from "@/lib/dates";
import { isDue, reviewCard, toSrsState, type SrsRating, type SrsState } from "@/lib/srs";

// ─── ЛОКАЛЬНЫЙ ПРОФИЛЬ ───────────────────────────────────────
// Приложение работает офлайн: один локальный профиль вместо Supabase auth.

export const LOCAL_USER_ID = "local";

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Гарантирует существование локального профиля (FK для остальных таблиц). */
export async function ensureLocalProfile(): Promise<void> {
  await db
    .insert(profiles)
    // Уровень НЕ задаётся: у схемы дефолт "A1"/"B1", и строка профиля
    // создаётся до онбординга, когда уровень ещё неизвестен. Значение
    // "A1" в зеркале читалось бы как «ученик уровня A1», хотя тест ещё
    // не пройден. До онбординга уровень — null.
    .values({ id: LOCAL_USER_ID, cefrLevel: null, targetLevel: null })
    .onConflictDoNothing({ target: profiles.id });
}

export async function getProfileDb(): Promise<typeof profiles.$inferSelect | null> {
  const [row] = await db.select().from(profiles).where(eq(profiles.id, LOCAL_USER_ID)).limit(1);
  return row ?? null;
}

/**
 * Сохраняет профиль ученика.
 *
 * `profile_data` — полный JSON профиля (источник истины: из него
 * восстанавливается профиль при старте). Структурированные колонки
 * (cefr_level, target_level, onboarding_completed, goals, weekly_activity,
 * stats) — зеркало тех же данных в обычных колонках: по ним проще
 * смотреть и запрашивать состояние профиля прямо в БД, без разбора JSON.
 *
 * Раньше эти колонки не заполнялись вовсе: схема объявляла их, но ни
 * запись, ни чтение их не трогали, и данные в них расходились с
 * profile_data (в частности после сброса уровня).
 */
export async function upsertProfileDb(profileData: unknown): Promise<void> {
  await ensureLocalProfile();

  // Профиль хранится как JSON-объект; разбираем его, чтобы заполнить
  // структурированные колонки. Данные могут прийти в любом виде — при
  // неудаче пишем только profile_data, зеркало обновится при следующей
  // записи.
  const data = profileData as {
    cefr?: { current?: string; target?: string };
    goals?: unknown;
    weeklyActivity?: unknown;
    stats?: unknown;
    onboardingCompleted?: boolean;
  } | null;

  await db
    .update(profiles)
    .set({
      profileData,
      cefrLevel: data?.cefr?.current ?? null,
      targetLevel: data?.cefr?.target ?? null,
      onboardingCompleted: data?.onboardingCompleted === true,
      goals: data?.goals !== undefined ? JSON.stringify(data.goals) : null,
      weeklyActivity:
        data?.weeklyActivity !== undefined ? JSON.stringify(data.weeklyActivity) : null,
      stats: data?.stats !== undefined ? JSON.stringify(data.stats) : null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(profiles.id, LOCAL_USER_ID));
}

// ─── CHATS ───────────────────────────────────────────────────

function mapChat(row: typeof chats.$inferSelect): Chat {
  return {
    id: row.id,
    title: row.name ?? "New Chat",
    createdAt: row.createdAt ? new Date(row.createdAt) : new Date(),
    updatedAt: row.updatedAt ? new Date(row.updatedAt) : new Date(),
    projectId: row.projectId ?? null,
    messages: (row.messages as Chat["messages"] | null) ?? [],
    quizState: (row.quizState as QuizStateData | null) ?? undefined,
  };
}

export async function fetchChats(_userId?: string): Promise<Chat[]> {
  const rows = await db
    .select()
    .from(chats)
    .where(eq(chats.userId, LOCAL_USER_ID))
    .orderBy(desc(chats.updatedAt));
  return rows.map(mapChat);
}

export async function createChatDb(chat: Chat, _userId?: string): Promise<void> {
  await db
    .insert(chats)
    .values({
      id: chat.id,
      userId: LOCAL_USER_ID,
      name: chat.title,
      projectId: chat.projectId,
      messages: [],
      quizState: null,
      createdAt: new Date(chat.createdAt).toISOString(),
      updatedAt: new Date(chat.updatedAt).toISOString(),
    })
    .onConflictDoUpdate({
      target: chats.id,
      set: { name: chat.title, updatedAt: new Date().toISOString() },
    });
}

export async function updateChatMessagesDb(
  chatId: string,
  messages: Chat["messages"],
  title: string,
): Promise<void> {
  await db
    .update(chats)
    .set({ messages, name: title, updatedAt: new Date().toISOString() })
    .where(eq(chats.id, chatId));
}

export async function renameChatDb(chatId: string, title: string): Promise<void> {
  await db
    .update(chats)
    .set({ name: title, updatedAt: new Date().toISOString() })
    .where(eq(chats.id, chatId));
}

/**
 * Удаление чата вместе с его событиями ошибок.
 *
 * У error_events нет внешнего ключа на chats (ошибки переживают удаление
 * чата осознанно — трек ошибок нужен для профиля), поэтому при удалении чата
 * его события оставались сиротами: таблица росла бесконечно, а строки
 * указывали на несуществующий чат.
 */
export async function deleteChatDb(chatId: string): Promise<void> {
  await db.delete(chats).where(eq(chats.id, chatId));
  await db.delete(errorEvents).where(eq(errorEvents.chatId, chatId));
}

/**
 * Обрезка старых событий ошибок.
 *
 * Трек ошибок читается только за окно 7 дней (getRecentErrorCategoryStats),
 * поэтому события старше порога не влияют ни на фокус, ни на UI — но
 * накапливались в базе без ограничения. Обрезка выполняется при записи новых
 * событий: дешёвая DELETE в той же транзакции.
 *
 * Порог (90 дней) заведомо больше окна трека — запас нужен для того, чтобы
 * статистика не «прыгала» после обрезки и чтобы история ошибок оставалась
 * доступной для диагностики.
 */
const ERROR_EVENT_RETENTION_DAYS = 90;

/** Удаляет события ошибок старше порога хранения. */
export async function pruneErrorEvents(
  now: Date = new Date(),
  retentionDays = ERROR_EVENT_RETENTION_DAYS,
): Promise<void> {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS).toISOString();
  await db.delete(errorEvents).where(lt(errorEvents.createdAt, cutoff));
}

export async function setChatProjectDb(chatId: string, projectId: string | null): Promise<void> {
  await db
    .update(chats)
    .set({ projectId, updatedAt: new Date().toISOString() })
    .where(eq(chats.id, chatId));
}

export async function updateQuizStateDb(chatId: string, quizState: QuizStateData): Promise<void> {
  await db
    .update(chats)
    .set({ quizState, updatedAt: new Date().toISOString() })
    .where(eq(chats.id, chatId));
}

// ─── ROADMAPS ────────────────────────────────────────────────

function mapRoadmap(row: typeof roadmaps.$inferSelect): Roadmap {
  return {
    id: row.id,
    chatId: row.chatId ?? "",
    goal: row.title,
    level: row.level as Roadmap["level"],
    cefrLevel: row.cefrLevel ?? undefined,
    units: (row.units as RoadmapUnit[] | null) ?? [],
    createdAt: row.createdAt ?? new Date().toISOString(),
    updatedAt: row.updatedAt ?? new Date().toISOString(),
  };
}

export async function fetchRoadmaps(_userId?: string): Promise<Roadmap[]> {
  const rows = await db
    .select()
    .from(roadmaps)
    .where(eq(roadmaps.userId, LOCAL_USER_ID))
    .orderBy(desc(roadmaps.updatedAt));
  return rows.map(mapRoadmap);
}

export async function createRoadmapDb(roadmap: Roadmap, _userId?: string): Promise<void> {
  await db
    .insert(roadmaps)
    .values({
      id: roadmap.id,
      userId: LOCAL_USER_ID,
      chatId: roadmap.chatId,
      title: roadmap.goal,
      level: roadmap.level,
      cefrLevel: roadmap.cefrLevel,
      units: roadmap.units,
      createdAt: roadmap.createdAt,
      updatedAt: roadmap.updatedAt,
    })
    .onConflictDoUpdate({
      target: roadmaps.id,
      set: {
        title: roadmap.goal,
        level: roadmap.level,
        cefrLevel: roadmap.cefrLevel,
        units: roadmap.units,
        updatedAt: new Date().toISOString(),
      },
    });
}

export async function updateRoadmapUnitsDb(roadmapId: string, units: RoadmapUnit[]): Promise<void> {
  await db
    .update(roadmaps)
    .set({ units, updatedAt: new Date().toISOString() })
    .where(eq(roadmaps.id, roadmapId));
}

export async function deleteRoadmapDb(roadmapId: string): Promise<void> {
  await db.delete(roadmaps).where(eq(roadmaps.id, roadmapId));
}

export async function updateRoadmapChatIdDb(roadmapId: string, chatId: string): Promise<void> {
  await db
    .update(roadmaps)
    .set({ chatId, updatedAt: new Date().toISOString() })
    .where(eq(roadmaps.id, roadmapId));
}

// ─── PROJECTS ────────────────────────────────────────────────

function mapProject(row: typeof projects.$inferSelect): Project {
  return {
    id: row.id,
    name: row.name,
    customPrompt: row.customPrompt ?? "",
    createdAt: row.createdAt ? new Date(row.createdAt) : new Date(),
    updatedAt: row.updatedAt ? new Date(row.updatedAt) : new Date(),
  };
}

export async function fetchProjects(_userId?: string): Promise<Project[]> {
  const rows = await db
    .select()
    .from(projects)
    .where(eq(projects.userId, LOCAL_USER_ID))
    .orderBy(desc(projects.updatedAt));
  return rows.map(mapProject);
}

export async function createProjectDb(project: Project, _userId?: string): Promise<void> {
  await db
    .insert(projects)
    .values({
      id: project.id,
      userId: LOCAL_USER_ID,
      name: project.name,
      customPrompt: project.customPrompt,
      createdAt: new Date(project.createdAt).toISOString(),
      updatedAt: new Date(project.updatedAt).toISOString(),
    })
    .onConflictDoUpdate({
      target: projects.id,
      set: { name: project.name, updatedAt: new Date().toISOString() },
    });
}

export async function renameProjectDb(projectId: string, name: string): Promise<void> {
  await db
    .update(projects)
    .set({ name, updatedAt: new Date().toISOString() })
    .where(eq(projects.id, projectId));
}

export async function updateProjectPromptDb(
  projectId: string,
  customPrompt: string,
): Promise<void> {
  await db
    .update(projects)
    .set({ customPrompt, updatedAt: new Date().toISOString() })
    .where(eq(projects.id, projectId));
}

export async function deleteProjectDb(projectId: string): Promise<void> {
  await db.delete(projects).where(eq(projects.id, projectId));
}

// ─── ROLEPLAY SESSIONS ───────────────────────────────────────

function mapRoleplaySession(row: typeof roleplaySessions.$inferSelect): RoleplaySession {
  // json-колонка возвращает JSON.parse — timestamp там строки, не Date.
  const messages = ((row.messages as RoleplaySession["messages"] | null) ?? []).map((m) => ({
    ...m,
    timestamp: toValidDate(m.timestamp),
  }));
  return {
    sceneId: row.sceneId,
    scene: row.scene as RoleplaySession["scene"],
    messages,
    isCompleted: (row.status ?? "active") !== "active",
    completionData: (row.completionData as RoleplayCompletedResponse | null) ?? undefined,
    score: row.score ?? 0,
  };
}

export async function fetchRoleplaySessions(_userId?: string): Promise<RoleplaySession[]> {
  const rows = await db
    .select()
    .from(roleplaySessions)
    .where(eq(roleplaySessions.userId, LOCAL_USER_ID))
    .orderBy(desc(roleplaySessions.updatedAt));
  return rows.map(mapRoleplaySession);
}

export async function upsertRoleplaySessionDb(
  session: RoleplaySession,
  _userId?: string,
): Promise<void> {
  const values = {
    userId: LOCAL_USER_ID,
    sceneId: session.sceneId,
    scene: session.scene,
    character: session.scene.character,
    messages: session.messages,
    status: session.isCompleted ? "completed" : "active",
    score: session.score,
    completionData: session.completionData ?? null,
    updatedAt: new Date().toISOString(),
  };

  await db
    .insert(roleplaySessions)
    .values({ id: newId(), ...values })
    .onConflictDoUpdate({
      target: [roleplaySessions.userId, roleplaySessions.sceneId],
      set: {
        scene: values.scene,
        character: values.character,
        messages: values.messages,
        status: values.status,
        score: values.score,
        completionData: values.completionData,
        updatedAt: new Date().toISOString(),
      },
    });
}

// ─── EXAM SESSIONS ───────────────────────────────────────────

function mapExamSession(row: typeof examSessions.$inferSelect): ExamSession {
  return {
    id: row.id,
    userId: row.userId,
    level: row.level,
    status: (row.status as ExamSession["status"]) ?? "in_progress",
    readingScore: row.readingScore,
    readingTotal: row.readingTotal,
    readingAnswers: (row.readingAnswers as ExamSession["readingAnswers"]) ?? null,
    listeningScore: row.listeningScore,
    listeningTotal: row.listeningTotal,
    listeningAnswers: (row.listeningAnswers as ExamSession["listeningAnswers"]) ?? null,
    speakingScore: row.speakingScore,
    speakingTasks: (row.speakingTasks as ExamSession["speakingTasks"]) ?? null,
    writingScore: row.writingScore,
    writingTasks: (row.writingTasks as ExamSession["writingTasks"]) ?? null,
    overallScore: row.overallScore,
    recommendations: (row.recommendations as ExamSession["recommendations"]) ?? null,
    durationSec: row.durationSec,
    completedAt: row.completedAt ?? null,
    createdAt: row.createdAt ?? new Date().toISOString(),
  };
}

export async function createExamSession(level: string): Promise<ExamSession> {
  const [row] = await db
    .insert(examSessions)
    .values({
      id: newId(),
      userId: LOCAL_USER_ID,
      level,
      status: "in_progress",
    })
    .returning();
  return mapExamSession(row);
}

export async function listExamSessions(): Promise<ExamSession[]> {
  const rows = await db
    .select()
    .from(examSessions)
    .where(eq(examSessions.userId, LOCAL_USER_ID))
    .orderBy(desc(examSessions.createdAt));
  return rows.map(mapExamSession);
}

export async function getExamSession(id: string): Promise<ExamSession | null> {
  const [row] = await db.select().from(examSessions).where(eq(examSessions.id, id)).limit(1);
  return row ? mapExamSession(row) : null;
}

export async function updateExamResults(p: {
  id: string;
  status?: string;
  readingScore?: number;
  readingTotal?: number;
  readingAnswers?: Record<number, string | string[]>;
  listeningScore?: number;
  listeningTotal?: number;
  listeningAnswers?: Record<string, Record<number, string | string[]>>;
  speakingScore?: number;
  speakingTasks?: SpeakingTaskResult[];
  writingScore?: number;
  writingTasks?: WritingTaskResult[];
  overallScore?: number;
  recommendations?: ExamRecommendations;
  durationSec?: number;
}): Promise<ExamSession> {
  const set: Partial<typeof examSessions.$inferInsert> = {};
  if (p.status !== undefined) set.status = p.status;
  if (p.readingScore !== undefined) set.readingScore = p.readingScore;
  if (p.readingTotal !== undefined) set.readingTotal = p.readingTotal;
  if (p.readingAnswers !== undefined) set.readingAnswers = p.readingAnswers;
  if (p.listeningScore !== undefined) set.listeningScore = p.listeningScore;
  if (p.listeningTotal !== undefined) set.listeningTotal = p.listeningTotal;
  if (p.listeningAnswers !== undefined) set.listeningAnswers = p.listeningAnswers;
  if (p.speakingScore !== undefined) set.speakingScore = p.speakingScore;
  if (p.speakingTasks !== undefined) set.speakingTasks = p.speakingTasks;
  if (p.writingScore !== undefined) set.writingScore = p.writingScore;
  if (p.writingTasks !== undefined) set.writingTasks = p.writingTasks;
  if (p.overallScore !== undefined) set.overallScore = p.overallScore;
  if (p.recommendations !== undefined) set.recommendations = p.recommendations;
  if (p.durationSec !== undefined) set.durationSec = p.durationSec;
  if (p.status === "completed") set.completedAt = new Date().toISOString();

  const [row] = await db.update(examSessions).set(set).where(eq(examSessions.id, p.id)).returning();
  return mapExamSession(row);
}

// ─── VOCABULARY (контент-пак + прогресс пользователя) ────────

function asJsonArray<T>(val: unknown, fallback: T[]): T[] {
  if (Array.isArray(val)) return val as T[];
  return fallback;
}

function mapVocabEntry(row: typeof vocabularyEntries.$inferSelect): VocabEntry {
  return {
    id: row.id,
    word: row.word,
    pos: row.pos ?? "",
    translation: row.translation ?? "",
    phonetic: row.phonetic ?? "",
    definition: row.definition ?? "",
    examples: asJsonArray<{ en: string; ru: string }>(row.examples, []),
    synonyms: asJsonArray<string>(row.synonyms, []),
    cefrLevel: row.cefrLevel,
    groupName: row.groupName ?? "",
    createdAt: row.createdAt ?? "",
  };
}

function mapVocabGroup(row: typeof vocabularyGroups.$inferSelect): VocabGroup {
  return {
    id: row.id,
    name: row.name,
    cefrLevel: row.cefrLevel ?? "",
    description: row.description ?? "",
    sortOrder: row.sortOrder ?? 0,
  };
}

export async function fetchVocabEntries(level?: string, group?: string): Promise<VocabEntry[]> {
  const conditions = [];
  if (level) conditions.push(eq(vocabularyEntries.cefrLevel, level));
  if (group) conditions.push(eq(vocabularyEntries.groupName, group));

  const rows = await db
    .select()
    .from(vocabularyEntries)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(vocabularyEntries.word));
  return rows.map(mapVocabEntry);
}

export async function fetchVocabGroups(level?: string): Promise<VocabGroup[]> {
  const rows = await db
    .select()
    .from(vocabularyGroups)
    .where(level ? eq(vocabularyGroups.cefrLevel, level) : undefined)
    .orderBy(asc(vocabularyGroups.sortOrder));
  return rows.map(mapVocabGroup);
}

export interface VocabOverview {
  levelProgress: Record<string, { total: number; studied: number }>;
  posCounts: Record<string, Record<string, number>>;
  groupProgress: Record<string, { total: number; studied: number }>;
  userStats: {
    total: number;
    mastered: number;
    inProgress: number;
    toReview: number;
    addedThisWeek: number;
    dueToday: number;
  };
}

function normalizePOS(pos: string | null): string {
  const lower = (pos ?? "").toLowerCase();
  if (lower.includes("n.") || lower === "noun" || lower === "n") return "noun";
  if (lower.includes("v.") || lower === "verb" || lower === "v" || lower.includes("modal"))
    return "verb";
  if (lower.includes("adj.") || lower === "adj" || lower === "adjective") return "adj";
  if (lower.includes("adv.") || lower === "adv" || lower === "adverb") return "adv";
  return "other";
}

const MASTERED_MASTERY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function getVocabOverview(_userId?: string): Promise<VocabOverview> {
  const entries = await db
    .select({
      id: vocabularyEntries.id,
      level: vocabularyEntries.cefrLevel,
      pos: vocabularyEntries.pos,
      group: vocabularyEntries.groupName,
    })
    .from(vocabularyEntries);

  const progress = await db
    .select()
    .from(userVocabularyProgress)
    .where(eq(userVocabularyProgress.userId, LOCAL_USER_ID));

  const entryById = new Map(entries.map((e) => [e.id, e] as const));

  const levelProgress: Record<string, { total: number; studied: number }> = {};
  const groupProgress: Record<string, { total: number; studied: number }> = {};
  const posCounts: Record<string, Record<string, number>> = {};

  for (const e of entries) {
    const lp = (levelProgress[e.level] ??= { total: 0, studied: 0 });
    lp.total++;
    const key = e.group ?? "—";
    const gp = (groupProgress[key] ??= { total: 0, studied: 0 });
    gp.total++;
  }

  const now = Date.now();
  const nowDate = new Date(now);
  const weekAgo = now - 7 * DAY_MS;
  let mastered = 0;
  let inProgress = 0;
  let toReview = 0;
  let addedThisWeek = 0;
  // SRS: к повторению сегодня — все карточки с наступившим due_at,
  // включая освоенные (mastery 5): их тоже нужно поддерживать.
  let dueToday = 0;

  for (const p of progress) {
    const mastery = p.mastery ?? 0;
    if (isDue(p.dueAt ?? null, nowDate)) dueToday++;
    if (mastery <= 0) continue;

    const last = p.lastReviewedAt ? Date.parse(p.lastReviewedAt) : null;
    if (last !== null && last >= weekAgo) addedThisWeek++;

    const entry = entryById.get(p.wordId);
    if (entry) {
      const lp = (levelProgress[entry.level] ??= { total: 0, studied: 0 });
      lp.studied++;
      const key = entry.group ?? "—";
      const gp = (groupProgress[key] ??= { total: 0, studied: 0 });
      gp.studied++;

      const posKey = normalizePOS(entry.pos);
      const levelMap = (posCounts[entry.level] ??= {});
      levelMap[posKey] = (levelMap[posKey] ?? 0) + 1;
    }

    if (mastery >= MASTERED_MASTERY) {
      mastered++;
    } else {
      inProgress++;
      if (last !== null) {
        toReview++;
      }
    }
  }

  return {
    levelProgress,
    posCounts,
    groupProgress,
    userStats: {
      total: progress.length,
      mastered,
      inProgress,
      toReview,
      addedThisWeek,
      dueToday,
    },
  };
}

export async function getVocabLevelWords(
  _userId: string,
  level: string,
): Promise<VocabEntryWithProgress[]> {
  const rows = await db
    .select({
      entry: vocabularyEntries,
      mastery: userVocabularyProgress.mastery,
      isFavorite: userVocabularyProgress.isFavorite,
      lastReviewedAt: userVocabularyProgress.lastReviewedAt,
    })
    .from(vocabularyEntries)
    .leftJoin(
      userVocabularyProgress,
      and(
        eq(userVocabularyProgress.wordId, vocabularyEntries.id),
        eq(userVocabularyProgress.userId, LOCAL_USER_ID),
      ),
    )
    .where(eq(vocabularyEntries.cefrLevel, level))
    .orderBy(asc(vocabularyEntries.word));

  return rows.map((r) => ({
    ...mapVocabEntry(r.entry),
    mastery: r.mastery ?? 0,
    isFavorite: r.isFavorite ?? false,
    lastReviewedAt: r.lastReviewedAt ?? null,
  }));
}

/**
 * Глобальный поиск слова по ВСЕМ уровням и группам (word или перевод,
 * подстрока без учёта регистра — LIKE SQLite регистронезависим для ASCII).
 * Выдача ранжирована: точное совпадение слова/перевода, затем префикс,
 * затем подстрока. Возвращает записи с прогрессом; короткий запрос в БД не идёт.
 */
export async function searchVocabWords(
  _userId: string,
  query: string,
  limit = 30,
): Promise<VocabEntryWithProgress[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const pattern = `%${q}%`;
  const rows = await db
    .select({
      entry: vocabularyEntries,
      mastery: userVocabularyProgress.mastery,
      isFavorite: userVocabularyProgress.isFavorite,
      lastReviewedAt: userVocabularyProgress.lastReviewedAt,
    })
    .from(vocabularyEntries)
    .leftJoin(
      userVocabularyProgress,
      and(
        eq(userVocabularyProgress.wordId, vocabularyEntries.id),
        eq(userVocabularyProgress.userId, LOCAL_USER_ID),
      ),
    )
    .where(or(like(vocabularyEntries.word, pattern), like(vocabularyEntries.translation, pattern)))
    // Ранжирование по силе совпадения: точное слово → точный перевод →
    // начало слова → подстрока; внутри группы — по алфавиту.
    .orderBy(
      sql`CASE
        WHEN lower(${vocabularyEntries.word}) = lower(${q}) THEN 0
        WHEN lower(${vocabularyEntries.translation}) = lower(${q}) THEN 1
        WHEN ${vocabularyEntries.word} LIKE ${`${q}%`} THEN 2
        ELSE 3
      END`,
      asc(vocabularyEntries.word),
    )
    .limit(limit);

  return rows.map((r) => ({
    ...mapVocabEntry(r.entry),
    mastery: r.mastery ?? 0,
    isFavorite: r.isFavorite ?? false,
    lastReviewedAt: r.lastReviewedAt ?? null,
  }));
}

export async function updateWordMastery(
  _userId: string,
  wordId: string,
  mastery: number,
): Promise<void> {
  await db
    .insert(userVocabularyProgress)
    .values({
      userId: LOCAL_USER_ID,
      wordId,
      mastery,
      lastReviewedAt: new Date().toISOString(),
    })
    .onConflictDoUpdate({
      target: [userVocabularyProgress.userId, userVocabularyProgress.wordId],
      set: { mastery, lastReviewedAt: new Date().toISOString() },
    });
}

/**
 * Применяет повторение по SM-2: читает текущее SRS-состояние слова,
 * пересчитывает его чистой функцией `reviewCard` и upsert-ит полный набор
 * полей (mastery, ease, интервал, серия, due_at, last_reviewed_at).
 * Возвращает новое состояние — UI показывает дату следующего повторения.
 * Строки без SRS-полей (новые и legacy) стартуют как нерасписанные карточки
 * с переносом накопленного mastery в repetitions (см. `toSrsState`).
 */
export async function applyVocabReview(
  _userId: string,
  wordId: string,
  rating: SrsRating,
  now: Date = new Date(),
): Promise<SrsState> {
  const [row] = await db
    .select()
    .from(userVocabularyProgress)
    .where(
      and(
        eq(userVocabularyProgress.userId, LOCAL_USER_ID),
        eq(userVocabularyProgress.wordId, wordId),
      ),
    )
    .limit(1);

  const prev = toSrsState({
    easeFactor: row?.easeFactor ?? null,
    intervalDays: row?.intervalDays ?? null,
    repetitions: row?.repetitions ?? null,
    dueAt: row?.dueAt ?? null,
    mastery: row?.mastery ?? null,
  });
  const next = reviewCard(prev, rating, now);
  const reviewedAt = now.toISOString();

  await db
    .insert(userVocabularyProgress)
    .values({
      userId: LOCAL_USER_ID,
      wordId,
      mastery: next.mastery,
      easeFactor: next.easeFactor,
      intervalDays: next.intervalDays,
      repetitions: next.repetitions,
      dueAt: next.dueAt,
      lastReviewedAt: reviewedAt,
    })
    .onConflictDoUpdate({
      target: [userVocabularyProgress.userId, userVocabularyProgress.wordId],
      set: {
        mastery: next.mastery,
        easeFactor: next.easeFactor,
        intervalDays: next.intervalDays,
        repetitions: next.repetitions,
        dueAt: next.dueAt,
        lastReviewedAt: reviewedAt,
      },
    });

  return next;
}

/**
 * Прогресс повторения для слова, возвращённого в речь ученика (F7, AC-12).
 * Запись каталога ищется по паре (word, cefrLevel) — уровень приходит из той
 * строки `vocabulary_entries`, из которой due-слово было выбрано. Слова вне
 * каталога прогресса не получают: возвращается false, записи не создаётся.
 * Само обновление — обычное повторение SM-2 (applyVocabReview).
 */
export async function touchRecalledWord(
  word: string,
  cefrLevel: string,
  rating: SrsRating,
  now: Date = new Date(),
): Promise<boolean> {
  const [entry] = await db
    .select({ id: vocabularyEntries.id })
    .from(vocabularyEntries)
    .where(and(eq(vocabularyEntries.word, word), eq(vocabularyEntries.cefrLevel, cefrLevel)))
    .limit(1);

  if (!entry) return false;
  await applyVocabReview(LOCAL_USER_ID, entry.id, rating, now);
  return true;
}

/** Дословная карточка к повторению: due_at не пуст и уже наступил. */
function dueCondition(now: Date) {
  return and(
    isNotNull(userVocabularyProgress.dueAt),
    lte(userVocabularyProgress.dueAt, now.toISOString()),
  );
}

/**
 * Словá в активном запасе: строки прогресса, которые ученик уже повторял
 * (mastery > 0) — это и есть «слова в работе», в отличие от всего словаря.
 * Основа плитки «слов в активном запасе» в профиле (F6).
 */
export async function getActiveVocabCount(_userId?: string): Promise<number> {
  const [row] = await db
    .select({ active: sql<number>`count(*)` })
    .from(userVocabularyProgress)
    .where(
      and(eq(userVocabularyProgress.userId, LOCAL_USER_ID), gt(userVocabularyProgress.mastery, 0)),
    );
  return Number(row?.active ?? 0);
}

/** Число слов, которые нужно повторить сейчас (для карточки статистики). */
export async function getDueVocabCount(_userId?: string, now: Date = new Date()): Promise<number> {
  const [row] = await db
    .select({ due: sql<number>`count(*)` })
    .from(userVocabularyProgress)
    .where(and(eq(userVocabularyProgress.userId, LOCAL_USER_ID), dueCondition(now)));
  return row?.due ?? 0;
}

/** Слова для сессии повторения: due_at <= now, начиная с самых просроченных. */
export async function getDueVocabWords(
  _userId?: string,
  limit = 20,
  now: Date = new Date(),
): Promise<VocabEntryWithProgress[]> {
  const rows = await db
    .select({
      entry: vocabularyEntries,
      mastery: userVocabularyProgress.mastery,
      isFavorite: userVocabularyProgress.isFavorite,
      lastReviewedAt: userVocabularyProgress.lastReviewedAt,
    })
    .from(userVocabularyProgress)
    .innerJoin(vocabularyEntries, eq(vocabularyEntries.id, userVocabularyProgress.wordId))
    .where(and(eq(userVocabularyProgress.userId, LOCAL_USER_ID), dueCondition(now)))
    .orderBy(asc(userVocabularyProgress.dueAt))
    .limit(limit);

  return rows.map((r) => ({
    ...mapVocabEntry(r.entry),
    mastery: r.mastery ?? 0,
    isFavorite: r.isFavorite ?? false,
    lastReviewedAt: r.lastReviewedAt ?? null,
  }));
}

// ─── VOCABULARY SAVE (слова из чата/уроков → словарь пользователя) ──

/** Группа для слов, добавленных из чата (вне контент-пака Oxford). */
export const CHAT_VOCAB_GROUP = "Из чата";

/** Вход сохранения слова. Ключ уникальности записи — word + cefrLevel. */
export interface SaveVocabWordInput {
  word: string;
  cefrLevel: string;
  /** Часть речи; приводится к каноническому lowercase-английскому (verb/noun/…). */
  pos?: string;
  translation?: string;
  /** Пример употребления (en); сохраняется в examples[0]. */
  example?: string;
  /** Перевод примера (ru); сохраняется в examples[0].ru вместе с example. */
  exampleRu?: string;
  /**
   * Полный список примеров (генерация карточки из глобального поиска).
   * Если задан, используется вместо одиночных example/exampleRu.
   */
  examples?: { en: string; ru: string }[];
  /**
   * Транскрипция IPA / определение / синонимы — поля полной карточки
   * (генерация из глобального поиска). При конфликте перезаписывают
   * существующие значения только если заданы непустыми.
   */
  phonetic?: string;
  definition?: string;
  synonyms?: string[];
  /** Только при создании записи; существующую группу (контент-пак) не перезаписывает. */
  groupName?: string;
}

/**
 * Канонический POS для хранения: reads через normalizePOS ждут
 * verb / noun / adjective / adverb / … — без сокращений и регистра.
 */
function canonicalPos(pos: string | undefined): string {
  return (pos ?? "").trim().toLowerCase();
}

/**
 * Upsert одной записи `vocabulary_entries` по уникальному (word, cefrLevel)
 * + создание строки `user_vocabulary_progress` (mastery 0) для локального
 * пользователя. Идемпотентно: повторный вызов не дублирует запись и не
 * сбрасывает уже заработанный mastery. Возвращает сохранённую запись со
 * стабильным id из БД (нужен для связи с прогрессом).
 */
/** Нормализация входа сохранения — общая для одиночного и пакетного пути. */
interface PreparedVocabWord {
  word: string;
  cefrLevel: string;
  pos: string;
  translation: string;
  examples: { en: string; ru: string }[];
  phonetic: string;
  definition: string;
  synonyms: string[];
  groupName: string;
}

function prepareVocabWord(input: SaveVocabWordInput): PreparedVocabWord {
  const word = input.word.trim();
  const cefrLevel = input.cefrLevel.trim();
  const pos = canonicalPos(input.pos);
  const translation = input.translation ?? "";
  const list = input.examples?.filter((e) => e.en.trim()) ?? [];
  const examples = list.length
    ? list.map((e) => ({ en: e.en.trim(), ru: e.ru?.trim() ?? "" }))
    : input.example?.trim()
      ? [{ en: input.example.trim(), ru: input.exampleRu?.trim() ?? "" }]
      : [];
  return {
    word,
    cefrLevel,
    pos,
    translation,
    examples,
    phonetic: input.phonetic?.trim() ?? "",
    definition: input.definition?.trim() ?? "",
    synonyms: input.synonyms?.filter((s) => s.trim()).map((s) => s.trim()) ?? [],
    groupName: input.groupName ?? CHAT_VOCAB_GROUP,
  };
}

/**
 * Upsert записи по уникальному (word, cefrLevel): обновляются только данные
 * текущего урока (pos, translation, examples) — id, группа и поля
 * контент-пака существующей записи не трогаются.
 */
function vocabEntryUpsert(p: PreparedVocabWord) {
  return db
    .insert(vocabularyEntries)
    .values({
      id: newId(),
      word: p.word,
      pos: p.pos,
      translation: p.translation,
      phonetic: p.phonetic,
      definition: p.definition,
      examples: p.examples,
      synonyms: p.synonyms,
      cefrLevel: p.cefrLevel,
      groupName: p.groupName,
    })
    .onConflictDoUpdate({
      target: [vocabularyEntries.word, vocabularyEntries.cefrLevel],
      set: {
        pos: p.pos,
        translation: p.translation,
        examples: p.examples,
        // Поля полной карточки перезаписывают существующие только когда
        // заданы: сейв из чата не должен затирать транскрипцию и определение.
        ...(p.phonetic ? { phonetic: p.phonetic } : {}),
        ...(p.definition ? { definition: p.definition } : {}),
        ...(p.synonyms.length > 0 ? { synonyms: p.synonyms } : {}),
      },
    });
}

/**
 * INSERT строки прогресса с word_id подзапросом: id записи заранее неизвестен
 * (upsert мог обновить существующую строку), а транзакция не возвращает rows —
 * подзапрос резолвит id в той же транзакции, без гонки «прочитать-и-вставить».
 */
function progressInsertStatement(p: PreparedVocabWord): DbStatement {
  return {
    sql:
      `insert into "user_vocabulary_progress" ("user_id", "word_id", "mastery") ` +
      `values (?, (select "id" from "vocabulary_entries" where "word" = ? and "cefr_level" = ?), ?) ` +
      `on conflict ("user_id", "word_id") do nothing`,
    params: [LOCAL_USER_ID, p.word, p.cefrLevel, 0],
  };
}

/**
 * Читает запись обратно по (word, cefrLevel): lastInsertId не годится
 * (id — текстовый uuid), поэтому стабильный id берётся из БД.
 */
async function readVocabEntryRow(p: PreparedVocabWord) {
  const [row] = await db
    .select()
    .from(vocabularyEntries)
    .where(and(eq(vocabularyEntries.word, p.word), eq(vocabularyEntries.cefrLevel, p.cefrLevel)))
    .limit(1);

  if (!row) {
    throw new Error(`saveVocabularyWord: запись "${p.word}" (${p.cefrLevel}) исчезла после upsert`);
  }
  return row;
}

/**
 * Upsert одной записи `vocabulary_entries` по уникальному (word, cefrLevel)
 * + создание строки `user_vocabulary_progress` (mastery 0) для локального
 * пользователя. Идемпотентно: повторный вызов не дублирует запись и не
 * сбрасывает уже заработанный mastery. Возвращает сохранённую запись со
 * стабильным id из БД (нужен для связи с прогрессом).
 */
export async function saveVocabularyWord(input: SaveVocabWordInput): Promise<VocabEntry> {
  const p = prepareVocabWord(input);

  await ensureLocalProfile();

  await vocabEntryUpsert(p);

  const row = await readVocabEntryRow(p);

  await db
    .insert(userVocabularyProgress)
    .values({ userId: LOCAL_USER_ID, wordId: row.id, mastery: 0 })
    .onConflictDoNothing({
      target: [userVocabularyProgress.userId, userVocabularyProgress.wordId],
    });

  return mapVocabEntry(row);
}

/**
 * Пакетное сохранение слов (автосейв урока / кнопка «Сохранить всё»).
 * Дубли внутри пакета схлопываются по ключу word::cefrLevel. Весь пакет
 * уходит ОДНОЙ транзакцией (db_run_batch): профиль, upsert'ы записей и
 * строки прогресса применяются целиком либо откатываются целиком — раньше
 * упавший шаг оставлял записанные предыдущие. Ошибка БД пробрасывается
 * наружу — вызывающий код решает, ломать ли поток.
 */
export async function saveVocabularyWords(inputs: SaveVocabWordInput[]): Promise<VocabEntry[]> {
  const unique = new Map<string, SaveVocabWordInput>();
  for (const input of inputs) {
    const key = `${input.word.trim()}::${input.cefrLevel.trim()}`;
    if (!unique.has(key)) unique.set(key, input);
  }
  if (unique.size === 0) return [];

  const prepared = Array.from(unique.values(), prepareVocabWord);

  // Профиль (FK строки прогресса) — первой строкой той же транзакции.
  const statements: DbStatement[] = [
    db
      .insert(profiles)
      .values({ id: LOCAL_USER_ID })
      .onConflictDoNothing({ target: profiles.id })
      .toSQL(),
  ];
  for (const p of prepared) {
    statements.push(vocabEntryUpsert(p).toSQL());
    statements.push(progressInsertStatement(p));
  }
  await runDbBatch(statements);

  // Читаем записи назад уже после коммита — стабильный id из БД.
  const saved: VocabEntry[] = [];
  for (const p of prepared) {
    saved.push(mapVocabEntry(await readVocabEntryRow(p)));
  }
  return saved;
}

/**
 * Словá из списка, которые уже в словаре пользователя (есть строка
 * прогресса) — на любом уровне. Основа для состояния «Сохранено» в UI.
 */
export async function fetchSavedVocabWords(words: string[]): Promise<Set<string>> {
  const unique = Array.from(new Set(words.map((w) => w.trim()).filter(Boolean)));
  if (unique.length === 0) return new Set();

  const rows = await db
    .select({ word: vocabularyEntries.word })
    .from(vocabularyEntries)
    .innerJoin(
      userVocabularyProgress,
      and(
        eq(userVocabularyProgress.wordId, vocabularyEntries.id),
        eq(userVocabularyProgress.userId, LOCAL_USER_ID),
      ),
    )
    .where(inArray(vocabularyEntries.word, unique));

  return new Set(rows.map((r) => r.word));
}

// ─── ERROR EVENTS (трек ошибок разговора, AC-1) ──────────────

/** Ошибка реплики ученика, распарсенная correctionSchema в tool `chat`. */
export interface ErrorEventInput {
  chatId: string | null;
  messageId: string | null;
  category: string;
  wrong: string;
  correct: string;
}

/**
 * Пакетная запись ошибок одной реплики (до 4 из correctionSchema): все строки
 * одной транзакцией db_run_batch — один IPC-вызов вместо INSERT на событие.
 * Пустой список — no-op: реплика без ошибок ничего не пишет.
 */
/**
 * Канонический вид категории ошибки.
 *
 * Категория приходит от локальной модели как свободная строка (correctionSchema:
 * "Short error category label"), и её написание МЕНЯЕТСЯ от вызова к вызову:
 * "Present Perfect", "present perfect", "Present perfect". Без нормализации
 * GROUP BY по категории разбивал одну и ту же ошибку на несколько групп, а
 * индекс idx_error_events_category работал по десяткам разных строк.
 *
 * Нормализация: схлопывание пробелов + trim. Регистр НЕ меняется: категория
 * показывается ученику («Subject-verb agreement»), и приводить её к нижнему
 * регистру в БД значило бы терять исходную форму модели. Сравнения, где
 * регистр не важен, выполняются через errKey (см. learnerTrack.ts).
 */
export function normalizeErrorCategory(category: string): string {
  return category.trim().replace(/\s+/g, " ");
}

/**
 * Локальная дата последней обрезки событий ошибок (YYYY-MM-DD).
 *
 * Модульный уровень: приложение однопользовательское и однопроцессное, так
 * что достаточно помнить дату в памяти — переживать перезапуск не нужно:
 * после перезапуска обрезка просто выполнится ещё раз.
 */
let lastPruneDate: string | null = null;

/**
 * Сброс памяти об обрезке — для тестов.
 *
 * Обрезка выполняется раз в сутки, и её состояние живёт в модуле: между
 * тестами одного файла «сегодняшняя» отметка сохранялась, и проверка обрезки
 * зависела от порядка выполнения. Сброс делает тесты независимыми.
 */
export function resetErrorEventPruneState(): void {
  lastPruneDate = null;
}

export async function saveErrorEvents(events: ErrorEventInput[]): Promise<void> {
  if (events.length === 0) return;
  const statements = events.map((e) =>
    db
      .insert(errorEvents)
      .values({
        id: newId(),
        chatId: e.chatId,
        messageId: e.messageId,
        category: normalizeErrorCategory(e.category),
        wrong: e.wrong,
        correct: e.correct,
      })
      .toSQL(),
  );

  // Обрезка старых событий — в той же транзакции, что и запись. Запускается
  // не каждый ход, а раз в сутки (по локальной дате последней обрезки), чтобы
  // не платить лишний DELETE за каждую реплику.
  const today = localDateKey();
  if (lastPruneDate !== today) {
    lastPruneDate = today;
    const cutoff = new Date(Date.now() - ERROR_EVENT_RETENTION_DAYS * DAY_MS).toISOString();
    statements.push(db.delete(errorEvents).where(lt(errorEvents.createdAt, cutoff)).toSQL());
  }

  await runDbBatch(statements);
}

/** Частота одной категории ошибок за окно дней + материал для конструкции. */
export interface ErrorCategoryStat {
  category: string;
  /** Сколько ошибок категории за окно (7 дней). */
  count: number;
  /** Правильная форма последней ошибки категории — исходник focusConstruct. */
  latestCorrect: string;
}

/**
 * Статистика категорий ошибок за окно (по умолчанию 7 дней). Источник данных —
 * таблица error_events, созданная в F1. Отсортировано по частоте (при равной
 * частоте — по свежести последнего события), лимит ограничивает число категорий.
 * latestCorrect — коррелированный подзапрос: правильная форма последней ошибки
 * категории нужна для focusConstruct без второго запроса.
 */
export async function getRecentErrorCategoryStats(
  days = 7,
  limit = 5,
  now: Date = new Date(),
): Promise<ErrorCategoryStat[]> {
  const since = new Date(now.getTime() - days * DAY_MS).toISOString();
  const latestAt = sql<string>`max(${errorEvents.createdAt})`;
  const rows = await db
    .select({
      category: errorEvents.category,
      count: sql<number>`count(*)`,
      latestCorrect: sql<string>`
        (select e2."correct" from "error_events" as e2
         where e2."category" = ${errorEvents.category} and e2."created_at" >= ${since}
         order by e2."created_at" desc limit 1)`,
    })
    .from(errorEvents)
    .where(gte(errorEvents.createdAt, since))
    .groupBy(errorEvents.category)
    .orderBy(desc(sql`count(*)`), desc(latestAt))
    .limit(limit);
  return rows.map((r) => ({
    category: r.category,
    count: Number(r.count ?? 0),
    latestCorrect: r.latestCorrect ?? "",
  }));
}

// ─── READERS (graded reader, F2) ─────────────────────────────
// JSON-колонки — text + безопасный parse: битый или пустой JSON даёт
// fallback, а не исключение при чтении книги (AC-F2-1).

function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseJsonArray<T>(raw: string | null): T[] {
  const parsed = parseJson(raw);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

function parseJsonObject<T>(raw: string | null, fallback: T): T {
  const parsed = parseJson(raw);
  return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as T)
    : fallback;
}

function mapReader(row: typeof readers.$inferSelect): Reader {
  return {
    id: row.id,
    chatId: row.chatId ?? null,
    title: row.title,
    // Legacy/битое значение уровня в БД не должно ронять чтение: книга, как и
    // раньше, открывается на A2, но новые книги идут с полным CEFR A1–C2.
    level: normalizeReaderLevel(row.level) ?? "A2",
    blurb: row.blurb ?? "",
    people: parseJsonArray<ReaderPerson>(row.people),
    plan: parseJsonObject<ReaderPlan>(row.plan, { chapters: [], people: [] }),
    glossary: parseJsonArray<ReaderGlossary[number]>(row.glossary),
    chapterCount: row.chapterCount ?? 0,
    currentChapter: row.currentChapter ?? 0,
    status: (row.status as ReaderStatus) ?? "active",
    createdAt: row.createdAt ?? new Date().toISOString(),
    updatedAt: row.updatedAt ?? new Date().toISOString(),
  };
}

function mapReaderChapter(row: typeof readerChapters.$inferSelect): ReaderChapter {
  return {
    id: row.id,
    readerId: row.readerId,
    number: row.number,
    title: row.title,
    text: row.text,
    summary: row.summary ?? "",
    glossary: parseJsonArray<ReaderGlossary[number]>(row.glossary),
    questions: parseJsonArray<ReaderQuestion>(row.questions),
    wordCount: row.wordCount ?? 0,
    createdAt: row.createdAt ?? new Date().toISOString(),
  };
}

function mapReaderExercise(row: typeof readerExercises.$inferSelect): ReaderExercise {
  return {
    id: row.id,
    readerId: row.readerId,
    chapterId: row.chapterId ?? null,
    type: row.type,
    payload: parseJson(row.payload),
    answerKey: parseJson(row.answerKey),
    createdAt: row.createdAt ?? new Date().toISOString(),
  };
}

function chapterValues(readerId: string, chapter: ReaderChapterInput, createdAt: string) {
  return {
    id: newId(),
    readerId,
    number: chapter.number,
    title: chapter.title,
    text: chapter.text,
    summary: chapter.summary ?? "",
    glossary: JSON.stringify(chapter.glossary ?? []),
    questions: JSON.stringify(chapter.questions ?? []),
    wordCount: chapter.wordCount ?? tokenize(chapter.text).length,
    createdAt,
  };
}

function exerciseValues(
  readerId: string,
  exercise: ReaderExerciseInput,
  chapterIdByNumber: Map<number, string>,
  createdAt: string,
) {
  return {
    id: newId(),
    readerId,
    chapterId:
      exercise.chapterNumber == null
        ? null
        : (chapterIdByNumber.get(exercise.chapterNumber) ?? null),
    type: exercise.type,
    payload: JSON.stringify(exercise.payload ?? null),
    answerKey: JSON.stringify(exercise.answerKey ?? null),
    createdAt,
  };
}

/**
 * Атомарно создаёт книгу: reader, все главы и упражнения уходят одним
 * db_run_batch. Ошибка любого шага откатывает всё — частичных строк нет
 * (AC-F2-2). Возвращает id книги.
 */
export async function createReaderDb(input: CreateReaderInput): Promise<string> {
  await ensureLocalProfile();

  const now = new Date().toISOString();
  const readerId = newId();
  const chapters = (input.chapters ?? []).map((chapter) => chapterValues(readerId, chapter, now));
  const chapterIdByNumber = new Map(chapters.map((c) => [c.number, c.id] as const));
  const exercises = (input.exercises ?? []).map((exercise) =>
    exerciseValues(readerId, exercise, chapterIdByNumber, now),
  );
  const currentChapter = chapters.reduce((max, c) => Math.max(max, c.number), 0);

  await runDbBatch([
    db
      .insert(readers)
      .values({
        id: readerId,
        userId: LOCAL_USER_ID,
        chatId: input.chatId ?? null,
        title: input.title,
        level: input.level,
        blurb: input.blurb ?? "",
        people: JSON.stringify(input.people ?? []),
        plan: JSON.stringify(input.plan),
        glossary: JSON.stringify(input.glossary ?? []),
        chapterCount: input.chapterCount,
        currentChapter,
        status: "active",
        createdAt: now,
        updatedAt: now,
      })
      .toSQL(),
    ...chapters.map((values) => db.insert(readerChapters).values(values).toSQL()),
    ...exercises.map((values) => db.insert(readerExercises).values(values).toSQL()),
  ]);

  return readerId;
}

/** Книга с главами (по номеру) и упражнениями; null — книги нет. */
export async function fetchReaderDb(readerId: string): Promise<ReaderWithContent | null> {
  const [row] = await db.select().from(readers).where(eq(readers.id, readerId)).limit(1);
  if (!row) return null;

  const chapters = await db
    .select()
    .from(readerChapters)
    .where(eq(readerChapters.readerId, readerId))
    .orderBy(asc(readerChapters.number));
  const exercises = await db
    .select()
    .from(readerExercises)
    .where(eq(readerExercises.readerId, readerId))
    .orderBy(asc(readerExercises.createdAt));

  return {
    reader: mapReader(row),
    chapters: chapters.map(mapReaderChapter),
    exercises: exercises.map(mapReaderExercise),
  };
}

/**
 * Добавляет главу. Повторный номер у той же книги отклоняется unique-ключом
 * (readerId, number) — второй строки не появляется (AC-F2-4).
 */
export async function appendReaderChapterDb(
  readerId: string,
  chapter: ReaderChapterInput,
): Promise<boolean> {
  const [row] = await db
    .insert(readerChapters)
    .values(chapterValues(readerId, chapter, new Date().toISOString()))
    .onConflictDoNothing({
      target: [readerChapters.readerId, readerChapters.number],
    })
    .returning({ id: readerChapters.id });
  return row !== undefined;
}

/**
 * Guarded-прогресс: двигает currentChapter ровно на +1 только если он всё ещё
 * равен expectedChapter. Устаревший expected (двойной клик, гонка) не двигает
 * прогресс. Возвращает новый номер главы или null, если обновления не было.
 */
export async function updateReaderProgressDb(
  readerId: string,
  expectedChapter: number,
): Promise<number | null> {
  const [row] = await db
    .update(readers)
    .set({
      currentChapter: sql`${readers.currentChapter} + 1`,
      updatedAt: new Date().toISOString(),
    })
    .where(and(eq(readers.id, readerId), eq(readers.currentChapter, expectedChapter)))
    .returning({ currentChapter: readers.currentChapter });
  return row?.currentChapter ?? null;
}

/**
 * Добавляет after-reading упражнения книги (`chapterId = null`) одним batch.
 * Пустой список и повторный вызов для книги, у которой after-reading уже есть,
 * возвращают false — дублей не появляется (F6).
 */
export async function appendReaderExercisesDb(
  readerId: string,
  exercises: ReaderExerciseInput[],
): Promise<boolean> {
  if (exercises.length === 0) return false;

  const [existing] = await db
    .select({ id: readerExercises.id })
    .from(readerExercises)
    .where(and(eq(readerExercises.readerId, readerId), isNull(readerExercises.chapterId)))
    .limit(1);
  if (existing) return false;

  const now = new Date().toISOString();
  await runDbBatch(
    exercises.map((exercise) =>
      db
        .insert(readerExercises)
        .values(exerciseValues(readerId, exercise, new Map(), now))
        .toSQL(),
    ),
  );
  return true;
}

/** Статус книги: `completed` ставится после сохранения последней главы (F5). */
export async function updateReaderStatusDb(readerId: string, status: ReaderStatus): Promise<void> {
  await db
    .update(readers)
    .set({ status, updatedAt: new Date().toISOString() })
    .where(eq(readers.id, readerId));
}

/** Список библиотеки: проекция без текста глав, свежие книги первыми (AC-F2-6). */
export async function fetchReaderLibraryDb(): Promise<ReaderLibraryItem[]> {
  const rows = await db
    .select({
      id: readers.id,
      title: readers.title,
      level: readers.level,
      currentChapter: readers.currentChapter,
      chapterCount: readers.chapterCount,
      status: readers.status,
      updatedAt: readers.updatedAt,
      chatId: readers.chatId,
    })
    .from(readers)
    .where(eq(readers.userId, LOCAL_USER_ID))
    .orderBy(desc(readers.updatedAt));

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    level: row.level as ReaderLibraryItem["level"],
    currentChapter: row.currentChapter ?? 0,
    chapterCount: row.chapterCount ?? 0,
    status: (row.status as ReaderStatus) ?? "active",
    updatedAt: row.updatedAt ?? "",
    chatId: row.chatId ?? null,
  }));
}
