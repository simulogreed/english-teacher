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
      return { profile: DEFAULT_PROFILE, hasStored: false, corrupted: false };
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
    return { profile: DEFAULT_PROFILE, hasStored: false, corrupted: true };
  }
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
  /** Непусто, если сохранённый профиль повреждён и его данные не восстановлены. */
  loadError: string | null;
}

const StudentProfileContext = createContext<StudentProfileContextValue | null>(null);

export function StudentProfileProvider({ children }: { children: ReactNode }) {
  const [boot] = useState(() => loadProfileFromStorage(getStorageKey()));
  const [profile, setProfile] = useState<StudentProfile>(() => migrateGrammarPath(boot.profile));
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
          const merged = migrateGrammarPath(dbProfile);

          // Don't overwrite fresh weekly activity from localStorage —
          // только если там были реальные данные (hasStored), а не демо-дефолт.
          if (
            local.hasStored &&
            local.profile.weeklyActivity.length > 0 &&
            local.profile.weeklyActivity[0].date
          ) {
            merged.weeklyActivity = local.profile.weeklyActivity;
            merged.weeklyDone = local.profile.weeklyDone;
            saveProfileToDb(merged);
          } else if (merged.weeklyActivity.length > 0 && !merged.weeklyActivity[0].date) {
            // Migrate old data (no date field) to carousel format
            merged.weeklyActivity = rebuildWeekCarousel([], "today");
          }

          setLoadError(null);
          setProfile(merged);
        } else if (local.corrupted) {
          // Читаемых данных нет: демо-профиль остаётся только в памяти —
          // persist-гейт не даст ему затереть чужие данные, а loadError
          // сообщает UI о сбое.
          setLoadError(PROFILE_LOAD_ERROR);
        } else {
          // No DB profile yet — push current localStorage profile
          const localProfile = migrateGrammarPath(local.profile);
          setProfile(localProfile);
          saveProfileToDb(localProfile);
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
  // загрузки из БД и только если текущий профиль — не нетронутый демо-дефолт
  // после сбоя разбора localStorage (иначе он затёр бы реальные данные).
  useEffect(() => {
    if (!isLoaded) return;
    if (loadError !== null && profile === DEFAULT_PROFILE) return;
    saveProfileToStorage(profile, getStorageKey());
    saveProfileToDb(profile);
  }, [profile, isLoaded, loadError]);

  const showProfile = useCallback(() => setIsProfileVisible(true), []);
  const hideProfile = useCallback(() => setIsProfileVisible(false), []);

  const updateProfile = useCallback((updates: Partial<StudentProfile>) => {
    setProfile((prev) => ({ ...prev, ...updates }));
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
      loadError,
    }),
    [profile, isProfileVisible, showProfile, hideProfile, updateProfile, loadError],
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
