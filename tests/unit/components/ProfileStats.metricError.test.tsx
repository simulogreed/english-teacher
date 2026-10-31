import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { logger } from "@/lib/logger";
import type { ProfileStats as ProfileStatsType } from "@/types/student-profile";

/**
 * F6 / AC-11j: сбой локальной БД при подсчёте «слов в активном запасе» не роняет
 * экран профиля — плитка показывает прочерк, ошибка уходит в лог.
 * Кейс вынесен в отдельный файл: смешивание отказа метрики с кейсами рендера
 * самой плитки в одном файле даёт необработанный reject на уровне vitest.
 */

const stats: ProfileStatsType = {
  totalHours: 12,
  vocabularySize: 2847,
  accuracy: 78,
  levelGrowth: "+1",
  growthPeriod: "за месяц",
};

const getActiveVocabCount = vi.fn();
vi.mock("@/lib/db/queries", () => ({
  getActiveVocabCount: (...a: unknown[]) => getActiveVocabCount(...a),
  // трек обучения тоже падает — секция остаётся в своём error-состоянии
  getRecentErrorCategoryStats: () => Promise.reject(new Error("track down")),
  getDueVocabWords: () => Promise.reject(new Error("track down")),
  getDueVocabCount: () => Promise.reject(new Error("track down")),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const useStudentProfile = vi.fn();
vi.mock("@/contexts/StudentProfileContext", () => ({ useStudentProfile }));

beforeEach(() => {
  getActiveVocabCount.mockReset();
  vi.mocked(logger.error).mockClear();
  useStudentProfile.mockReturnValue({
    profile: {
      name: "Emma",
      initials: "E",
      sinceDate: "October 2026",
      lessonsPerWeek: 3,
      streakDays: 2,
      cefr: { current: "B1", target: "B2", progress: 0, completedTopics: 0, totalTopics: 7 },
      stats,
      weeklyActivity: [],
      weeklyDone: 0,
      weeklyTotal: 7,
      goals: [],
      grammarPath: [],
    },
    updateProfile: vi.fn(),
  });
});

describe("StudentProfileView — сбой подсчёта активного запаса", () => {
  it("считает один раз, ошибка в лог, плитка показывает прочерк с пометкой", async () => {
    getActiveVocabCount.mockRejectedValue(new Error("db down"));
    const { StudentProfileView } = await import("@/components/profile/StudentProfileView");

    render(<StudentProfileView onBack={vi.fn()} onRecommendationClick={vi.fn()} />);
    expect(getActiveVocabCount).toHaveBeenCalledTimes(1);

    await waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        "[profile]",
        "не удалось посчитать слова в активном запасе",
        expect.any(Error),
      ),
    );
    // сбой отличим от «ещё считается» — та же «—», но с явной пометкой
    await waitFor(() => expect(screen.getByText(/failed to load/)).toBeTruthy());
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText(/Words in active vocabulary/)).toBeTruthy();
    // экран цел: заголовок профиля на месте
    expect(screen.getByText("Profile")).toBeTruthy();
  });
});
