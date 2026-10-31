import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { StudentProfile } from "@/types/student-profile";

/**
 * F6 / AC-4 на настоящем экране профиля (дополнение к LearningTrack.test.tsx,
 * который рендерит только сам блок).
 *
 * Доказывает две половины утверждения:
 *  1. блок рекомендаций на экране профиля строится из трека ошибок
 *     (`getRecentErrorCategoryStats`) и `grammarPath` профиля;
 *  2. старый генератор рекомендаций (`generateRecommendations` из
 *     topicMatcher) и его разметка «RECOMMENDED NOW» на этом экране
 *     больше не используются — даже когда в профиле ещё лежит
 *     `recommendations`, записанная старым кодом.
 */

const queries = vi.hoisted(() => ({
  getActiveVocabCount: vi.fn(async () => 3),
  getRecentErrorCategoryStats: vi.fn(async () => [
    { category: "tenses", count: 4, latestCorrect: "present perfect" },
  ]),
  getDueVocabWords: vi.fn(async () => [{ word: "leap" }]),
  getDueVocabCount: vi.fn(async () => 1),
}));
vi.mock("@/lib/db/queries", () => queries);

const { generateRecommendations } = vi.hoisted(() => ({
  generateRecommendations: vi.fn(() => [
    { label: "STALE RECOMMENDATION", promptText: "старое", icon: "refresh" },
  ]),
}));
vi.mock("@/lib/topicMatcher", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/topicMatcher")>();
  return { ...actual, generateRecommendations };
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const profile = {
  name: "Alex",
  initials: "A",
  sinceDate: "октябрь 2026",
  lessonsPerWeek: 3,
  streakDays: 4,
  streakRecord: 9,
  cefr: { current: "B1", target: "C1", progress: 40, completedTopics: 2, totalTopics: 5 },
  stats: {
    totalHours: 12,
    vocabularySize: 640,
    accuracy: 78,
    levelGrowth: "+2",
    growthPeriod: "за месяц",
  },
  weeklyActivity: [
    { date: "2026-10-12", label: "Пн", status: "done" },
    { date: "2026-10-13", label: "Вт", status: "today" },
  ],
  weeklyDone: 3,
  weeklyTotal: 5,
  goals: [
    { name: "Speaking", description: "говорить", iconBg: "#fff", iconColor: "#000", icon: "1" },
  ],
  // Хвост от старого генератора: экран не должен его показывать.
  recommendations: [{ label: "STALE RECOMMENDATION", promptText: "старое", icon: "refresh" }],
  grammarPath: [
    {
      id: "b1",
      code: "B1",
      name: "Intermediate",
      tagBg: "#fff",
      tagColor: "#000",
      state: "current",
      done: 1,
      total: 2,
      topics: [
        {
          name: "Present Perfect",
          status: "prog",
          comment: "",
          strong: [],
          weak: [],
          tip: [],
        },
      ],
    },
  ],
  onboardingCompleted: true,
} as unknown as StudentProfile;

const { useStudentProfile } = vi.hoisted(() => ({ useStudentProfile: vi.fn() }));
vi.mock("@/contexts/StudentProfileContext", () => ({ useStudentProfile }));

import { StudentProfileView } from "@/components/profile/StudentProfileView";

const renderView = () =>
  render(
    <StudentProfileView onBack={vi.fn()} onRecommendationClick={vi.fn()} onStudyTopic={vi.fn()} />,
  );

beforeEach(() => {
  useStudentProfile.mockReturnValue({ profile, updateProfile: vi.fn() });
  generateRecommendations.mockClear();
  queries.getRecentErrorCategoryStats.mockClear();
});

describe("экран профиля: блок рекомендаций (AC-4)", () => {
  it("строится из трека ошибок и grammarPath, а не из старого генератора", async () => {
    renderView();

    // Строка фокуса пришла из error_events + имя темы — из grammarPath профиля.
    expect(
      await screen.findByRole("button", { name: /Present Perfect, повторов: 4/ }),
    ).toBeTruthy();
    expect(queries.getRecentErrorCategoryStats).toHaveBeenCalled();
    expect(generateRecommendations).not.toHaveBeenCalled();
  });

  it("старый блок «RECOMMENDED NOW» не отрисован, даже если recommendations лежат в профиле", async () => {
    renderView();
    await screen.findByRole("button", { name: /Present Perfect, повторов: 4/ });

    expect(screen.queryByText("STALE RECOMMENDATION")).toBeNull();
    expect(screen.queryByText("RECOMMENDED NOW")).toBeNull();
    expect(screen.queryByRole("button", { name: /STALE RECOMMENDATION/ })).toBeNull();
  });
});
