import type { FocusState, ReleasedFocus } from "./learner-track";

export type LevelState = "done" | "current" | "upcoming";

export type TopicStatus = "done" | "prog" | "none";

export type DayStatus = "done" | "today" | "missed" | "future";

export interface GrammarTopic {
  name: string;
  description?: string;
  status: TopicStatus;
  comment: string;
  strong: string[];
  weak: string[];
  tip: string[];
}

export interface GrammarLevel {
  id: string;
  code: string;
  name: string;
  tagBg: string;
  tagColor: string;
  state: LevelState;
  done: number;
  total: number;
  topics: GrammarTopic[];
}

export interface StudentGoal {
  name: string;
  description: string;
  iconBg: string;
  iconColor: string;
  icon: string;
}

export interface Recommendation {
  label: string;
  promptText: string;
  icon: string;
}

export interface WeeklyDay {
  date: string;
  label: string;
  status: DayStatus;
}

export interface ProfileCEFR {
  current: string;
  target: string;
  progress: number;
  completedTopics: number;
  totalTopics: number;
}

export interface ProfileStats {
  totalHours: number;
  vocabularySize: number;
  accuracy: number;
  levelGrowth: string;
  growthPeriod: string;
  /**
   * Число завершённых попыток квиза — знаменатель для расчёта accuracy.
   *
   * Раньше знаменателем был `cefr.completedTopics` (число освоенных тем), но
   * он растёт только при успешном прохождении. Проваленные попытки в
   * среднем не учитывались: после трёх успехов и пяти провалов accuracy
   * «съедала» 20 процентных пунктов и больше не менялась.
   *
   * Необязательное поле: у legacy-профилей его нет — там знаменателем
   * остаётся completedTopics (см. accuracyDenominator в useProfileSync.ts).
   */
  quizAttempts?: number;
}

export type StudentGender = "male" | "female" | "unspecified";

export interface StudentProfile {
  name: string;
  initials: string;
  /**
   * Пол студента — нужен репетитору для согласования рода обращений
   * (см. STUDENT CONTEXT в prompts/context.ts). Необязательное поле:
   * у legacy-профилей его нет — тогда обращения нейтральные.
   */
  gender?: StudentGender;
  sinceDate: string;
  lessonsPerWeek: number;
  streakDays: number;
  streakRecord: number;
  /**
   * Локальная дата последнего активного дня (YYYY-MM-DD). Пишется вместе со
   * streakDays, чтобы повторная активность в тот же день не раздувала счётчик.
   * Необязательное поле: у legacy-профилей отсутствует.
   */
  lastActiveDate?: string;
  cefr: ProfileCEFR;
  stats: ProfileStats;
  weeklyActivity: WeeklyDay[];
  weeklyDone: number;
  weeklyTotal: number;
  goals: StudentGoal[];
  recommendations: Recommendation[];
  grammarPath: GrammarLevel[];
  onboardingCompleted?: boolean;
  /**
   * Активный фокус learner-трека (F2): конструкция, которую тьютор обязан дать
   * ученику употребить в следующей реплике. Появляется при ≥2 ошибках одной
   * категории за 7 дней, снимается после ≥2 успешных употреблений подряд.
   * Необязательное поле — legacy-профили валидны без него.
   */
  focus?: FocusState | null;
  /** Последний снятый фокус — гистерезис против мгновенного возвращения. */
  releasedFocus?: ReleasedFocus | null;
  /**
   * Проактивная инициация тьютора (F5): выключатель в профиле.
   * Необязательное поле: у legacy-профилей его нет — тогда инициатива
   * включена (только `false` выключает её полностью).
   */
  proactiveEnabled?: boolean;
}
