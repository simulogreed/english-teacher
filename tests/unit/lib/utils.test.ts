import { describe, expect, it } from "vitest";
import { bumpStreak } from "@/lib/utils";
import type { StudentProfile } from "@/types/student-profile";

/**
 * bumpStreak начисляет streak раз в календарный день.
 *
 * Ключевой контракт безопасности: функция возвращает ТОЛЬКО поля streak.
 * Вызывающие делают `updateProfile({ ..., ...bumpStreak(p) })`, где `p` —
 * весь профиль, поэтому возврат самого `p` (StreakState — structural, StudentProfile
 * проходит по типу) распылил бы в обновление устаревшие stats/grammarPath.
 */

function makeProfile(overrides: Partial<StudentProfile> = {}): StudentProfile {
  return {
    name: "Test Student",
    initials: "TS",
    sinceDate: "January 2026",
    lessonsPerWeek: 2,
    streakDays: 3,
    streakRecord: 3,
    cefr: {
      current: "B1",
      target: "B2",
      progress: 0,
      completedTopics: 0,
      totalTopics: 2,
    },
    stats: {
      totalHours: 42,
      vocabularySize: 0,
      accuracy: 50,
      levelGrowth: "",
      growthPeriod: "",
    },
    weeklyActivity: [],
    weeklyDone: 0,
    weeklyTotal: 7,
    goals: [],
    recommendations: [],
    grammarPath: [],
    onboardingCompleted: true,
    ...overrides,
  };
}

describe("bumpStreak", () => {
  it("raises the counter when the last active day was yesterday", () => {
    // Серия продолжается только при активности на СЛЕДУЮЩИЙ день:
    // пропущенный день её прерывает (см. profileUtils.test.ts).
    const result = bumpStreak(
      makeProfile({ streakDays: 3, streakRecord: 3, lastActiveDate: "2026-03-02" }),
      "2026-03-03",
    );
    expect(result.streakDays).toBe(4);
    expect(result.streakRecord).toBe(4);
    expect(result.lastActiveDate).toBe("2026-03-03");
  });

  it("keeps streakRecord as a high-water mark", () => {
    const result = bumpStreak(
      makeProfile({ streakDays: 3, streakRecord: 9, lastActiveDate: "2026-03-02" }),
      "2026-03-03",
    );
    expect(result.streakDays).toBe(4);
    expect(result.streakRecord).toBe(9);
  });

  it("is a no-op for the counter when the last active day is today", () => {
    const result = bumpStreak(
      makeProfile({ streakDays: 4, streakRecord: 4, lastActiveDate: "2026-03-03" }),
      "2026-03-03",
    );
    expect(result.streakDays).toBe(4);
    expect(result.lastActiveDate).toBe("2026-03-03");
  });

  // Регрессия: раньше ранний выход возвращал сам `state` — при вызове с целым
  // профилем его распыление затирало stats/grammarPath в updateProfile.
  it("never returns the whole profile object it was called with", () => {
    const profile = makeProfile({
      streakDays: 4,
      streakRecord: 4,
      lastActiveDate: "2026-03-03",
    });

    const sameDay = bumpStreak(profile, "2026-03-03");
    expect(sameDay).not.toBe(profile);
    expect(sameDay).not.toHaveProperty("stats");
    expect(sameDay).not.toHaveProperty("grammarPath");

    const nextDay = bumpStreak(profile, "2026-03-04");
    expect(nextDay).not.toBe(profile);
    expect(nextDay).not.toHaveProperty("stats");
    expect(nextDay).not.toHaveProperty("grammarPath");
  });

  it("legacy-профиль без lastActiveDate начинает серию заново", () => {
    // Неизвестно, был ли ученик активен вчера, — серию не продолжаем.
    const result = bumpStreak(makeProfile({ streakDays: 3, streakRecord: 9 }), "2026-03-03");
    expect(result.streakDays).toBe(1);
    expect(result.streakRecord).toBe(9);
    expect(result.lastActiveDate).toBe("2026-03-03");
  });

  it("spreading its result over another update leaves other fields intact", () => {
    const profile = makeProfile({
      streakDays: 4,
      streakRecord: 4,
      lastActiveDate: "2026-03-03",
    });

    const updates = {
      stats: { ...profile.stats, totalHours: profile.stats.totalHours + 0.5 },
      ...bumpStreak(profile, "2026-03-03"),
    };

    expect(updates.stats.totalHours).toBe(42.5);
  });
});
