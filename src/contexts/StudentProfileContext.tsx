import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import type {
  StudentProfile,
  GrammarLevel,
  GrammarTopic,
  WeeklyDay,
} from "@/types/student-profile";
import type { OnboardingResult, OnboardingSetup } from "@/types/onboarding";
import { generateRecommendations } from "@/lib/topicMatcher";
import { TOPIC_TEMPLATES } from "@/lib/topicDescriptions";
import { rebuildWeekCarousel } from "@/lib/utils";
import { localDateKey } from "@/lib/dates";
import { getProfileDb, upsertProfileDb } from "@/lib/db";
import { logger } from "@/lib/logger";

function getStorageKey(): string {
  return "kaginari_student_profile";
}

function buildDefaultWeeklyActivity(): WeeklyDay[] {
  const wa = rebuildWeekCarousel([], "today");
  // Mark some past days as done for the demo profile
  const today = new Date().toISOString().slice(0, 10);
  for (const day of wa) {
    if (day.date < today && day.date.slice(-2) >= "12" && day.date.slice(-2) <= "15") {
      day.status = "done";
    }
  }
  return wa;
}

/**
 * Объединение активности за неделю из двух источников (БД и localStorage).
 *
 * Дни активности не вычитаются: активность не может «исчезнуть», потому что
 * один из источников прочитан раньше другого. Для дня, присутствующего в
 * обоих источниках, берётся запись с статусом "done" (активность есть) —
 * приоритет у "done" над "missed"/"future".
 *
 * Порядок дней сохраняется (по дате), чтобы карусель оставалась корректной.
 */
function mergeWeeklyActivity(fromDb: WeeklyDay[], fromStorage: WeeklyDay[]): WeeklyDay[] {
  const byDate = new Map<string, WeeklyDay>();

  for (const day of fromDb) {
    if (day.date) byDate.set(day.date, day);
  }
  for (const day of fromStorage) {
    if (!day.date) continue;
    const existing = byDate.get(day.date);
    if (!existing) {
      byDate.set(day.date, day);
      continue;
    }
    const done = existing.status === "done" || day.status === "done";
    byDate.set(day.date, { ...existing, status: done ? "done" : existing.status });
  }

  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Профиль НОВОГО пользователя: без имени, без целей, без статистики.
 *
 * Демо-профиль (DEFAULT_PROFILE ниже) — витрина для скриншотов и пустого
 * состояния профиля в разрабо��ке. Раньше он же подставлялся новому
 * пользователю, у которого ещё нет ни профиля в БД, ни записи в
 * localStorage, и затем СОХРАНЯЛСЯ в оба хранилища: «Alex Kim», 47 дней
 * серии, 124 часа, 2847 слов. Это чужие данные, и они переживали онбординг.
 */
function createEmptyProfile(): StudentProfile {
  return {
    name: "",
    initials: "",
    sinceDate: "",
    lessonsPerWeek: 3,
    streakDays: 0,
    streakRecord: 0,
    onboardingCompleted: false,
    cefr: {
      current: "A1",
      target: "A2",
      progress: 0,
      completedTopics: 0,
      totalTopics: 0,
    },
    stats: {
      totalHours: 0,
      vocabularySize: 0,
      accuracy: 0,
      levelGrowth: "",
      growthPeriod: "",
    },
    weeklyActivity: rebuildWeekCarousel([], "today"),
    weeklyDone: 0,
    weeklyTotal: 7,
    goals: [],
    recommendations: [],
    grammarPath: [],
  };
}

/**
 * Сравнение профилей по содержимому.
 *
 * Нужно для одного случая: при загрузке из БД мы могли бы заменить профиль
 * его же копией. Сравнение по ссылке не годится — migrateGrammarPath всегда
 * возвращает новый объект, а сравнение по содержимому отсекает бесполезный
 * setProfile → новое значение контекста → лишний рендер всех потребителей.
 */
function profilesEqual(a: StudentProfile, b: StudentProfile): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Профиль нового пользователя — пустой: без имени, целей и статистики.
 * Такой профиль не записывается в хранилища: он появляется там после
 * онбординга, когда у ученика есть имя, цели и уровень.
 */
function isEmptyProfile(profile: StudentProfile): boolean {
  return (
    profile.name.trim() === "" && profile.goals.length === 0 && profile.onboardingCompleted !== true
  );
}

const DEFAULT_PROFILE: StudentProfile = {
  name: "Alex Kim",
  initials: "AK",
  sinceDate: "September 2024",
  lessonsPerWeek: 2,
  streakDays: 47,
  streakRecord: 47,
  onboardingCompleted: false,
  cefr: {
    current: "B1",
    target: "B2",
    progress: 43,
    completedTopics: 3,
    totalTopics: 7,
  },
  stats: {
    totalHours: 124,
    vocabularySize: 2847,
    accuracy: 78,
    levelGrowth: "+1 level",
    growthPeriod: "in 8 months",
  },
  weeklyActivity: buildDefaultWeeklyActivity(),
  weeklyDone: 4,
  weeklyTotal: 7,
  goals: [
    {
      name: "IELTS / TOEFL",
      description:
        "Подготовка к международному экзамену для поступления в университеты и иммиграции",
      iconBg: "#EAF3DE",
      iconColor: "#27500A",
      icon: "certificate",
    },
    {
      name: "Business English",
      description: "Деловая переписка, переговоры, презентации. Работа в международной компании",
      iconBg: "#E6F1FB",
      iconColor: "#0C447C",
      icon: "briefcase",
    },
    {
      name: "Movies without subtitles",
      description: "Понимание фильмов и сериалов на английском без субтитров. Разговорная речь",
      iconBg: "#FAEEDA",
      iconColor: "#633806",
      icon: "tv",
    },
  ],
  recommendations: [
    {
      label: "2nd Conditional",
      promptText: "Give exercises on 2nd Conditional for B1 level",
      icon: "arrow-right",
    },
    {
      label: "Passive Voice",
      promptText: "Explain Passive Voice for B1 level with examples",
      icon: "arrow-right",
    },
    {
      label: "Present Perfect — review",
      promptText: "Explain the difference between Present Perfect and Past Simple with exercises",
      icon: "refresh",
    },
    {
      label: "IELTS Writing Task 2",
      promptText: "Give IELTS Writing Task 2 essay practice for B1 level",
      icon: "edit",
    },
  ],
  grammarPath: [
    {
      id: "a1",
      code: "A1",
      name: "Beginner",
      tagBg: "#E1F5EE",
      tagColor: "#085041",
      state: "done",
      done: TOPIC_TEMPLATES.A1.length,
      total: TOPIC_TEMPLATES.A1.length,
      topics: TOPIC_TEMPLATES.A1.map((t) => ({
        name: t.name,
        description: t.description,
        status: "done" as const,
        comment: "",
        strong: [],
        weak: [],
        tip: [],
      })),
    },
    {
      id: "a2",
      code: "A2",
      name: "Elementary",
      tagBg: "#EAF3DE",
      tagColor: "#27500A",
      state: "done",
      done: TOPIC_TEMPLATES.A2.length,
      total: TOPIC_TEMPLATES.A2.length,
      topics: TOPIC_TEMPLATES.A2.map((t) => ({
        name: t.name,
        description: t.description,
        status: "done" as const,
        comment: "",
        strong: [],
        weak: [],
        tip: [],
      })),
    },
    {
      id: "b1",
      code: "B1",
      name: "Intermediate",
      tagBg: "#E6F1FB",
      tagColor: "#0C447C",
      state: "current",
      done: 0,
      total: TOPIC_TEMPLATES.B1.length,
      topics: TOPIC_TEMPLATES.B1.map((t) => ({
        name: t.name,
        description: t.description,
        status: "none" as const,
        comment: "",
        strong: [],
        weak: [],
        tip: [],
      })),
    },
    {
      id: "b2",
      code: "B2",
      name: "Upper-Intermediate",
      tagBg: "#EEEDFE",
      tagColor: "#3C3489",
      state: "upcoming",
      done: 0,
      total: 18,
      topics: [],
    },
    {
      id: "c1",
      code: "C1",
      name: "Advanced",
      tagBg: "#FAECE7",
      tagColor: "#4A1B0C",
      state: "upcoming",
      done: 0,
      total: 13,
      topics: [],
    },
    {
      id: "c2",
      code: "C2",
      name: "Mastery",
      tagBg: "#EDE7F0",
      tagColor: "#4A148C",
      state: "upcoming",
      done: 0,
      total: 9,
      topics: [],
    },
  ],
};

/**
 * Результат чтения профиля из localStorage.
 *
 * `corrupted` означает: данные в хранилище были, но разобрать их не удалось.
 * В этом случае возвращается демо-профиль ТОЛЬКО для отрисовки — затирать
 * им чужие сохранённые данные нельзя (см. persist-гейт в провайдере).
 */
interface StoredProfileLoad {
  profile: StudentProfile;
  /** В хранилище были данные и они успешно разобрались. */
  hasStored: boolean;
  /** Данные были, но разбор не удался — молча заменять их демо-профилем нельзя. */
  corrupted: boolean;
}

const PROFILE_LOAD_ERROR =
  "Не удалось прочитать сохранённый профиль — данные в хранилище повреждены.";

function loadProfileFromStorage(key: string): StoredProfileLoad {
  try {
    const stored = localStorage.getItem(key);
    if (!stored) {
      // Ничего не сохранено — это новый пользователь. Профиль ПУСТОЙ, а не
      // демо-профиль: подставлять витринные данные и сохранять их в БД
      // нельзя (новый ученик видел бы «Alex Kim», 47 дней серии и 124 часа).
      return { profile: createEmptyProfile(), hasStored: false, corrupted: false };
    }
    const parsed = JSON.parse(stored) as StudentProfile;
    if (parsed.onboardingCompleted === undefined && parsed.name !== DEFAULT_PROFILE.name) {
      parsed.onboardingCompleted = true;
    }
    // Migrate old weekly activity (no date field) to carousel format
    if (parsed.weeklyActivity.length > 0 && !parsed.weeklyActivity[0].date) {
      parsed.weeklyActivity = rebuildWeekCarousel([], "today");
    }
    return { profile: parsed, hasStored: true, corrupted: false };
  } catch {
    // Данные есть, но не читаются: профиль ПУСТОЙ, а не демо-профиль —
    // и persist-гейт не даст пустому профилю затереть испорченные данные.
    return { profile: createEmptyProfile(), hasStored: false, corrupted: true };
  }
}

/**
 * Приводит счётчик серии в соответствие с реальностью на момент загрузки.
 *
 * Серия обнуляется в bumpStreak — при следующей активности. Но между
 * активностями профиль хранит ПРОШЛОЕ значение: ученик не заходил 10 дней,
 * а в шапке профиля всё ещё стояло «12 day streak». Показывать неверную
 * метрику нельзя — она пересчитывается при каждой загрузке профиля.
 *
 * Правило то же, что и в bumpStreak: серия жива, только если последний
 * активный день был вчера (или сегодня). Иначе текущая серия = 0, а
 * личный рекорд сохраняется.
 */
function reconcileStreakOnLoad(profile: StudentProfile): StudentProfile {
  const lastActive = profile.lastActiveDate;
  if (lastActive === undefined) return profile;
  if (profile.streakDays === 0) return profile;

  const today = localDateKey();
  if (lastActive >= today) return profile;

  const dayMs = 24 * 60 * 60 * 1000;
  const yesterday = new Date(`${today}T00:00:00Z`).getTime() - dayMs;
  const lastActiveMs = new Date(`${lastActive}T00:00:00Z`).getTime();

  // Активность была вчера — серия жива, ничего не меняем.
  if (lastActiveMs === yesterday) return profile;

  // Серия прервана пропуском: текущая серия обнуляется, рекорд сохраняется.
  return { ...profile, streakDays: 0 };
}

function migrateGrammarPath(profile: StudentProfile): StudentProfile {
  if (!profile.onboardingCompleted) return profile;

  const newGrammarPath = profile.grammarPath.map((level) => {
    if (level.topics.length > 0) return level;

    const templates = TOPIC_TEMPLATES[level.code];
    if (!templates) return level;

    return {
      ...level,
      topics: templates.map((t) => ({
        name: t.name,
        description: t.description,
        status: "none" as const,
        comment: "",
        strong: [],
        weak: [],
        tip: [],
      })),
      total: templates.length,
      done: 0,
    };
  });

  return { ...profile, grammarPath: newGrammarPath };
}

const CEFR_ORDER = ["A1", "A2", "B1", "B2", "C1", "C2"];

const GRAMMAR_PATH_TEMPLATES: Array<{
  id: string;
  code: string;
  name: string;
  tagBg: string;
  tagColor: string;
  total: number;
}> = [
  { id: "a1", code: "A1", name: "Beginner", tagBg: "#E1F5EE", tagColor: "#085041", total: 16 },
  { id: "a2", code: "A2", name: "Elementary", tagBg: "#EAF3DE", tagColor: "#27500A", total: 18 },
  { id: "b1", code: "B1", name: "Intermediate", tagBg: "#E6F1FB", tagColor: "#0C447C", total: 17 },
  {
    id: "b2",
    code: "B2",
    name: "Upper-Intermediate",
    tagBg: "#EEEDFE",
    tagColor: "#3C3489",
    total: 18,
  },
  { id: "c1", code: "C1", name: "Advanced", tagBg: "#FAECE7", tagColor: "#4A1B0C", total: 13 },
  { id: "c2", code: "C2", name: "Mastery", tagBg: "#EDE7F0", tagColor: "#4A148C", total: 9 },
];

function generateGrammarPathForLevel(level: string): GrammarLevel[] {
  const currentIdx = CEFR_ORDER.indexOf(level);
  return GRAMMAR_PATH_TEMPLATES.map((tmpl, i) => {
    const state = (
      i < currentIdx ? "done" : i === currentIdx ? "current" : "upcoming"
    ) as GrammarLevel["state"];

    const topicTemplates = TOPIC_TEMPLATES[tmpl.code] ?? [];
    let done: number;
    let topics: GrammarTopic[];

    if (state === "done") {
      done = topicTemplates.length;
      topics = topicTemplates.map((t) => ({
        name: t.name,
        description: t.description,
        status: "done" as const,
        comment: "",
        strong: [],
        weak: [],
        tip: [],
      }));
    } else if (state === "current") {
      done = 0;
      topics = topicTemplates.map((t) => ({
        name: t.name,
        description: t.description,
        status: "none" as const,
        comment: "",
        strong: [],
        weak: [],
        tip: [],
      }));
    } else {
      done = 0;
      topics = [];
    }

    return {
      id: tmpl.id,
      code: tmpl.code,
      name: tmpl.name,
      tagBg: tmpl.tagBg,
      tagColor: tmpl.tagColor,
      state,
      done,
      total: topicTemplates.length > 0 ? topicTemplates.length : tmpl.total,
      topics,
    };
  });
}

const GOAL_PRESETS: Record<
  string,
  { name: string; description: string; iconBg: string; iconColor: string; icon: string }
> = {
  ielts: {
    name: "IELTS / TOEFL",
    description: "Подготовка к международному экзамену для поступления в университеты и иммиграции",
    iconBg: "#EAF3DE",
    iconColor: "#27500A",
    icon: "certificate",
  },
  business: {
    name: "Business English",
    description: "Деловая переписка, переговоры, презентации. Работа в международной компании",
    iconBg: "#E6F1FB",
    iconColor: "#0C447C",
    icon: "briefcase",
  },
  travel: {
    name: "Travel English",
    description:
      "Общение в путешествиях, аэропортах, отелях, ресторанах. Свободное общение с иностранцами",
    iconBg: "#FAEEDA",
    iconColor: "#633806",
    icon: "plane",
  },
  general: {
    name: "General English",
    description: "Общий уровень владения языком. Чтение, письмо, говорение, аудирование",
    iconBg: "#E1F5EE",
    iconColor: "#085041",
    icon: "book",
  },
  movies: {
    name: "Movies without subtitles",
    description: "Понимание фильмов и сериалов на английском без субтитров. Разговорная речь",
    iconBg: "#EEEDFE",
    iconColor: "#3C3489",
    icon: "tv",
  },
  conversation: {
    name: "Conversational English",
    description: "Свободное общение на любые темы. Уверенность в разговоре с носителями",
    iconBg: "#E1F5EE",
    iconColor: "#085041",
    icon: "chat",
  },
  pronunciation: {
    name: "Pronunciation",
    description: "Чёткое произношение, интонация, ударение. Понятная речь для любого собеседника",
    iconBg: "#FCE8E6",
    iconColor: "#8C3A3A",
    icon: "mic",
  },
  academic: {
    name: "Academic English",
    description: "Академическое письмо, эссе, исследования. Подготовка к учебе за рубежом",
    iconBg: "#E8EAF6",
    iconColor: "#303F9F",
    icon: "graduation",
  },
  grammar: {
    name: "Grammar foundation",
    description: "Прочная база грамматики. Уверенное использование всех времён и конструкций",
    iconBg: "#FFF3E0",
    iconColor: "#E65100",
    icon: "book",
  },
  job: {
    name: "Job interview",
    description: "Подготовка к собеседованию. Ответы на вопросы, самопрезентация, резюме",
    iconBg: "#E0F2F1",
    iconColor: "#00695C",
    icon: "briefcase",
  },
  daily: {
    name: "Daily communication",
    description: "Повседневное общение. Покупки, транспорт, бытовые вопросы, общение с соседями",
    iconBg: "#F3E5F5",
    iconColor: "#6A1B9A",
    icon: "chat",
  },
};

export function createProfileFromOnboarding(
  result: OnboardingResult,
  setup: OnboardingSetup,
): Partial<StudentProfile> {
  const currentIdx = CEFR_ORDER.indexOf(result.cefrLevel);
  const target = currentIdx < CEFR_ORDER.length - 1 ? CEFR_ORDER[currentIdx + 1] : "C2";
  const sinceDate = new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" });

  const nameParts = setup.name.trim().split(/\s+/);
  const initials = nameParts
    .map((p) => p[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const grammarPath = generateGrammarPathForLevel(result.cefrLevel);
  const recommendations = generateRecommendations(grammarPath);

  const goals = setup.goals
    .map((goalId) => {
      const preset = GOAL_PRESETS[goalId];
      return preset
        ? {
            name: preset.name,
            description: preset.description,
            iconBg: preset.iconBg,
            iconColor: preset.iconColor,
            icon: preset.icon,
          }
        : null;
    })
    .filter(Boolean) as StudentProfile["goals"];

  return {
    onboardingCompleted: true,
    name: setup.name,
    initials,
    gender: setup.gender,
    sinceDate,
    lessonsPerWeek: setup.lessonsPerWeek,
    streakDays: 0,
    streakRecord: 0,
    cefr: {
      current: result.cefrLevel,
      target,
      progress: 0,
      completedTopics: 0,
      totalTopics: grammarPath.find((l) => l.state === "current")?.total ?? 7,
    },
    stats: {
      totalHours: 0,
      vocabularySize: 0,
      accuracy: 0,
      levelGrowth: "",
      growthPeriod: "",
    },
    weeklyActivity: rebuildWeekCarousel([], "today"),
    weeklyDone: 0,
    weeklyTotal: 7,
    goals,
    recommendations,
    grammarPath,
  };
}

/**
 * Сброс уровня перед повторным онбордингом.
 *
 * Сбрасывается ТОЛЬКО то, что определяется тестом уровня:
 *  - cefr (текущий/целевой уровень, прогресс, счётчик тем);
 *  - grammarPath (путь по грамматике — он строится из уровня);
 *  - recommendations (они производные от grammarPath).
 *
 * Сохраняется всё, что тест не определяет и что накоплено за время работы:
 *  - цели обучения (их ученик выбирает сам — они не зависят от уровня);
 *  - имя, пол, уроков в неделю;
 *  - streak, недельная активность, статистика (totalHours, accuracy);
 *  - словарь и прогресс повторения — они в БД, профиль их не хранит.
 *
 * Раньше сброс был «всё или ничего»: `updateProfile({ onboardingCompleted: false })`
 * оставлял grammarPath и cefr от прошлого теста, и после нового теста
 * профиль смешивал старый и новый уровень.
 */
export function resetLevelForRetest(profile: StudentProfile): Partial<StudentProfile> {
  // Путь по грамматике пересобирается от текущего уровня; пока уровень
  // неизвестен (тест ещё не пройден) — пустой путь со всеми уровнями
  // в состоянии "upcoming".
  const grammarPath: GrammarLevel[] = GRAMMAR_PATH_TEMPLATES.map((tmpl) => ({
    id: tmpl.id,
    code: tmpl.code,
    name: tmpl.name,
    tagBg: tmpl.tagBg,
    tagColor: tmpl.tagColor,
    state: "upcoming",
    done: 0,
    total: tmpl.total,
    topics: [],
  }));

  return {
    onboardingCompleted: false,
    cefr: {
      current: profile.cefr.current,
      target: profile.cefr.target,
      progress: 0,
      completedTopics: 0,
      totalTopics: 0,
    },
    grammarPath,
    recommendations: [],
  };
}

function saveProfileToStorage(profile: StudentProfile, key: string): void {
  try {
    localStorage.setItem(key, JSON.stringify(profile));
  } catch (err) {
    logger.error("StudentProfileContext", "Failed to save student profile to localStorage", err);
  }
}

async function saveProfileToDb(profile: StudentProfile): Promise<void> {
  try {
    await upsertProfileDb(profile);
  } catch (err) {
    logger.error("StudentProfileContext", "Failed to save profile to DB", err);
  }
}

async function loadProfileFromDb(): Promise<StudentProfile | null> {
  try {
    const row = await getProfileDb();
    if (!row?.profileData) return null;
    return row.profileData as StudentProfile;
  } catch {
    return null;
  }
}

interface StudentProfileContextValue {
  profile: StudentProfile;
  isProfileVisible: boolean;
  showProfile: () => void;
  hideProfile: () => void;
  updateProfile: (updates: Partial<StudentProfile>) => void;
  /**
   * Сбросить уровень перед повторным тестом: сбрасывается только то, что
   * определяется тестом (cefr, grammarPath, recommendations). Цели, streak,
   * статистика и словарь сохраняются.
   */
  resetLevel: () => void;
  /** Непусто, если сохранённый профиль повреждён и его данные не восстановлены. */
  loadError: string | null;
}

const StudentProfileContext = createContext<StudentProfileContextValue | null>(null);

export function StudentProfileProvider({ children }: { children: ReactNode }) {
  const [boot] = useState(() => loadProfileFromStorage(getStorageKey()));
  const [profile, setProfile] = useState<StudentProfile>(() =>
    reconcileStreakOnLoad(migrateGrammarPath(boot.profile)),
  );
  const [isProfileVisible, setIsProfileVisible] = useState(false);
  // isLoaded = «загрузка из БД завершена» (успех или честный пустой результат):
  // persist-эффект не пишет ни в localStorage, ни в SQLite, пока она не готова.
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(
    boot.corrupted ? PROFILE_LOAD_ERROR : null,
  );

  // Load profile from local SQLite on mount; persist ждёт её завершения.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const dbProfile = await loadProfileFromDb();
        if (cancelled) return;

        const local = loadProfileFromStorage(getStorageKey());
        if (dbProfile) {
          const merged = reconcileStreakOnLoad(migrateGrammarPath(dbProfile));

          // Активность за неделю: объединяем источники, а не заменяем.
          //
          // Раньше массив из localStorage ПОЛНОСТЬЮ заменял массив из БД, и
          // вместе с ним терялись дни активности, записанные в БД. Плюс
          // weeklyDone брался из localStorage как есть, из-за чего он мог
          // не совпадать с числом отмеченных дней в массиве (3 против 1).
          //
          // Теперь: дни активности — ОБЪЕДИНЕНИЕ обоих источников (активность
          // не вычитается — её нельзя «потерять»), а weeklyDone всегда
          // пересчитывается из объединённого массива.
          if (
            local.hasStored &&
            local.profile.weeklyActivity.length > 0 &&
            local.profile.weeklyActivity[0].date
          ) {
            merged.weeklyActivity = mergeWeeklyActivity(
              merged.weeklyActivity,
              local.profile.weeklyActivity,
            );
            merged.weeklyDone = merged.weeklyActivity.filter((d) => d.status === "done").length;
            saveProfileToDb(merged);
          } else if (merged.weeklyActivity.length > 0 && !merged.weeklyActivity[0].date) {
            // Migrate old data (no date field) to carousel format
            merged.weeklyActivity = rebuildWeekCarousel([], "today");
          }

          setLoadError(null);
          setProfile(merged);
        } else if (local.corrupted) {
          // Читаемых данных нет: профиль остаётся пустым в памяти —
          // persist-гейт не даст ему затереть испорченные данные, а loadError
          // сообщает UI о сбое.
          setLoadError(PROFILE_LOAD_ERROR);
        } else {
          // Профиля в БД нет. Если в localStorage есть настоящий профиль —
          // переносим его в БД. Если нет (новый пользователь) — профиль
          // пустой, и в БД он НЕ пишется: заглушка в базе создала бы
          // профиль-запись, который пришлось бы отличать от настоящего.
          const localProfile = reconcileStreakOnLoad(migrateGrammarPath(local.profile));
          // setProfile только когда профиль РЕАЛЬНО отличается от текущего.
          // Иначе пустой профиль нового пользователя (совпадающий с
          // начальным состоянием) заменялся бы новым объектом → новое
          // значение контекста → лишний рендер всех потребителей.
          setProfile((prev) => (profilesEqual(prev, localProfile) ? prev : localProfile));
          if (!isEmptyProfile(localProfile)) {
            saveProfileToDb(localProfile);
          }
        }
      } finally {
        if (!cancelled) setIsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist to localStorage and local SQLite — только после завершения
  // загрузки из БД.
  //
  // Гейты записи:
  //  1) loadError — данные в хранилище были, но не прочитались: запись
  //     пустого профиля затерла бы то, что ещё можно восстановить;
  //  2) профиль нового пользователя (пустой, без имени) — запись создала бы
  //     в БД профиль-заглушку, который потом пришлось бы отличать от
  //     настоящего. Он появится в БД после онбординга.
  useEffect(() => {
    if (!isLoaded) return;
    if (loadError !== null) return;
    if (isEmptyProfile(profile)) return;
    saveProfileToStorage(profile, getStorageKey());
    saveProfileToDb(profile);
  }, [profile, isLoaded, loadError]);

  const showProfile = useCallback(() => setIsProfileVisible(true), []);
  const hideProfile = useCallback(() => setIsProfileVisible(false), []);

  const updateProfile = useCallback((updates: Partial<StudentProfile>) => {
    setProfile((prev) => ({ ...prev, ...updates }));
  }, []);

  const resetLevel = useCallback(() => {
    setProfile((prev) => ({ ...prev, ...resetLevelForRetest(prev) }));
  }, []);

  // Мемоизация значения: профиль и флаги видимости меняются редко, но новый
  // объект на каждый рендер провайдера заставлял всех потребителей
  // перерендериваться без причины.
  const value = useMemo<StudentProfileContextValue>(
    () => ({
      profile,
      isProfileVisible,
      showProfile,
      hideProfile,
      updateProfile,
      resetLevel,
      loadError,
    }),
    [profile, isProfileVisible, showProfile, hideProfile, updateProfile, resetLevel, loadError],
  );

  return <StudentProfileContext.Provider value={value}>{children}</StudentProfileContext.Provider>;
}

export function useStudentProfile() {
  const ctx = useContext(StudentProfileContext);
  if (!ctx) throw new Error("useStudentProfile must be used within StudentProfileProvider");
  return ctx;
}

/**
 * Профиль без требования Provider'а: null вне StudentProfileProvider.
 * Для карточек, которые рендерятся и в изолированных тестах (VocabularyCard).
 */
export function useOptionalStudentProfile(): StudentProfile | null {
  return useContext(StudentProfileContext)?.profile ?? null;
}
