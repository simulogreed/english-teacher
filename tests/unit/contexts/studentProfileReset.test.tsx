import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor, act } from "@testing-library/react";
import { StudentProfileProvider, useStudentProfile } from "@/contexts/StudentProfileContext";
import { resetLevelForRetest } from "@/contexts/StudentProfileContext";
import type { StudentProfile } from "@/types/student-profile";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

/**
 * Сброс уровня перед повторным тестом.
 *
 * Сбрасываться должно ТОЛЬКО то, что определяется тестом уровня
 * (cefr, grammarPath, recommendations). Цели, streak, статистика и имя —
 * накопленное за время работы, они должны сохраниться.
 */

const PROFILE: StudentProfile = {
  name: "Иван Петров",
  initials: "ИП",
  gender: "male",
  sinceDate: "September 2024",
  lessonsPerWeek: 3,
  streakDays: 12,
  streakRecord: 20,
  onboardingCompleted: true,
  cefr: { current: "B1", target: "B2", progress: 40, completedTopics: 5, totalTopics: 17 },
  stats: {
    totalHours: 12,
    vocabularySize: 300,
    accuracy: 78,
    levelGrowth: "+1 level",
    growthPeriod: "in 8 months",
  },
  weeklyActivity: [],
  weeklyDone: 3,
  weeklyTotal: 7,
  goals: [
    {
      name: "IELTS / TOEFL",
      description: "Подготовка к экзамену",
      iconBg: "#EAF3DE",
      iconColor: "#27500A",
      icon: "certificate",
    },
  ],
  recommendations: [
    { label: "Passive Voice", promptText: "Explain Passive Voice", icon: "arrow-right" },
  ],
  grammarPath: [
    {
      id: "a1",
      code: "A1",
      name: "Beginner",
      tagBg: "#E1F5EE",
      tagColor: "#085041",
      state: "done",
      done: 16,
      total: 16,
      topics: [
        {
          name: "Present Simple",
          description: "d",
          status: "done",
          comment: "",
          strong: [],
          weak: [],
          tip: [],
        },
      ],
    },
    {
      id: "b1",
      code: "B1",
      name: "Intermediate",
      tagBg: "#E6F1FB",
      tagColor: "#0C447C",
      state: "current",
      done: 5,
      total: 17,
      topics: [
        {
          name: "Passive Voice",
          description: "d",
          status: "prog",
          comment: "",
          strong: [],
          weak: [],
          tip: [],
        },
      ],
    },
  ],
};

describe("resetLevelForRetest: чистый сброс уровня", () => {
  it("сбрасывает cefr, grammarPath и recommendations", () => {
    const patch = resetLevelForRetest(PROFILE);

    expect(patch.onboardingCompleted).toBe(false);
    expect(patch.cefr?.completedTopics).toBe(0);
    expect(patch.cefr?.progress).toBe(0);
    expect(patch.recommendations).toEqual([]);
    // Путь по грамматике обнулён: ни одна тема не «в процессе» и не «освоена».
    for (const level of patch.grammarPath ?? []) {
      expect(level.state).toBe("upcoming");
      expect(level.done).toBe(0);
      expect(level.topics).toEqual([]);
    }
  });

  it("сохраняет цели, streak, статистику и имя", () => {
    const patch = resetLevelForRetest(PROFILE);

    expect(patch.name).toBeUndefined(); // не трогаем — остаётся прежним
    expect(patch.goals).toBeUndefined();
    expect(patch.stats).toBeUndefined();
    expect(patch.streakDays).toBeUndefined();
    expect(patch.weeklyDone).toBeUndefined();
  });

  it("не изменяет исходный профиль (чистая функция)", () => {
    const before = JSON.stringify(PROFILE);
    resetLevelForRetest(PROFILE);
    expect(JSON.stringify(PROFILE)).toBe(before);
  });
});

describe("StudentProfileContext: resetLevel в провайдере", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_all") {
        return [
          [
            "local",
            "Иван Петров",
            "B1",
            "B2",
            null,
            null,
            null,
            JSON.stringify(PROFILE),
            1,
            "2026-01-01T00:00:00.000Z",
            "2026-01-01T00:00:00.000Z",
          ],
        ];
      }
      return { rowsAffected: 0, lastInsertId: 0 };
    });
  });

  it("сброс сохраняет цели и статистику, но обнуляет уровень", async () => {
    let ctx: ReturnType<typeof useStudentProfile> | null = null;
    function Probe() {
      ctx = useStudentProfile();
      return null;
    }

    render(
      <StudentProfileProvider>
        <Probe />
      </StudentProfileProvider>,
    );

    await waitFor(() => expect(ctx).not.toBeNull());
    await act(async () => {
      await Promise.resolve();
    });

    expect(ctx!.profile.onboardingCompleted).toBe(true);
    expect(ctx!.profile.goals.length).toBe(1);
    expect(ctx!.profile.streakDays).toBe(12);

    act(() => {
      ctx!.resetLevel();
    });

    // Уровень сброшен
    expect(ctx!.profile.onboardingCompleted).toBe(false);
    expect(ctx!.profile.cefr.completedTopics).toBe(0);
    expect(ctx!.profile.cefr.progress).toBe(0);
    expect(ctx!.profile.recommendations).toEqual([]);
    expect(ctx!.profile.grammarPath.every((l) => l.state === "upcoming")).toBe(true);

    // Накопленное сохранено
    expect(ctx!.profile.goals.length).toBe(1);
    expect(ctx!.profile.streakDays).toBe(12);
    expect(ctx!.profile.stats.totalHours).toBe(12);
    expect(ctx!.profile.stats.accuracy).toBe(78);
    expect(ctx!.profile.name).toBe("Иван Петров");
  });
});
