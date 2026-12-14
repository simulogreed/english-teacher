import { useCallback, useState } from "react";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Стрик и свежесть снимка профиля в useProfileSync.
 *
 * Контракт:
 * - markDayActive поднимает streakDays ровно раз в календарный день (локальная
 *   дата): 20 звонков в один день → +1, два дня подряд → +2, streakRecord —
 *   high-water mark.
 * - markQuizResult читает профиль ПОСЛЕ await анализа модели: мутации,
 *   произошедшие за это время, не затираются устаревшим снимком.
 */

vi.mock("@/lib/llm/client", () => ({ llmGenerateObject: vi.fn() }));

import { llmGenerateObject } from "@/lib/llm/client";
import { useProfileSync } from "@/hooks/useProfileSync";
import type { StudentProfile } from "@/types/student-profile";
import type { ActiveQuiz } from "@/types/quiz";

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
      totalHours: 10,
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
    grammarPath: [
      {
        id: "b1",
        code: "B1",
        name: "Intermediate",
        tagBg: "",
        tagColor: "",
        state: "current",
        done: 0,
        total: 2,
        topics: [
          {
            name: "Present Perfect",
            description: "",
            status: "none",
            comment: "",
            strong: [],
            weak: [],
            tip: [],
          },
          {
            name: "Passive Voice",
            description: "",
            status: "none",
            comment: "",
            strong: [],
            weak: [],
            tip: [],
          },
        ],
      },
    ],
    onboardingCompleted: true,
    ...overrides,
  };
}

interface HarnessApi {
  sync: ReturnType<typeof useProfileSync>;
  getProfile: () => StudentProfile;
  updateProfile: (updates: Partial<StudentProfile>) => void;
}

function setup(initial: StudentProfile): HarnessApi {
  const api = {} as HarnessApi;

  function Harness() {
    const [profile, setProfile] = useState<StudentProfile>(initial);
    const updateProfile = useCallback((updates: Partial<StudentProfile>) => {
      setProfile((prev) => ({ ...prev, ...updates }));
    }, []);
    api.sync = useProfileSync({ profile, updateProfile, modelId: "local" });
    api.getProfile = () => profile;
    api.updateProfile = updateProfile;
    return null;
  }

  render(<Harness />);
  return api;
}

function makeQuiz(overrides: Partial<ActiveQuiz> = {}): ActiveQuiz {
  return {
    messageId: "m1",
    questions: [
      {
        question: "Choose the correct form",
        options: ["has gone", "have gone"],
        correctIndex: 0,
        explanation: "",
      },
    ],
    currentQuestion: 1,
    score: 1,
    userAnswers: [0],
    retryCount: 0,
    isCompleted: true,
    isPassed: true,
    answeredCurrent: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.mocked(llmGenerateObject).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useProfileSync: streak растёт раз в день", () => {
  it("20 вызовов markDayActive за один день поднимают streakDays только на 1", async () => {
    // lastActiveDate — вчера: серия продолжается. У профиля без этого поля
    // (legacy) серия не продолжается, а начинается заново — см. profileUtils.test.ts.
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const yesterdayKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
    const api = setup(
      makeProfile({ streakDays: 3, streakRecord: 5, lastActiveDate: yesterdayKey }),
    );

    await act(async () => {
      for (let i = 0; i < 20; i++) api.sync.markDayActive();
    });

    const p = api.getProfile();
    expect(p.streakDays).toBe(4);
    // record выше нового значения — high-water mark не понижается
    expect(p.streakRecord).toBe(5);
    // недельная карусель при этом продолжает работать: сегодня done
    expect(p.weeklyDone).toBe(1);
    const today = p.weeklyActivity[p.weeklyActivity.length - 1];
    expect(today.status).toBe("done");
  });

  it("вызовы в два последовательных дня дают +2 и обновляют streakRecord", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-02T09:00:00"));

    // Активен вчера (2026-03-01) — серия продолжается.
    const api = setup(
      makeProfile({ streakDays: 3, streakRecord: 3, lastActiveDate: "2026-03-01" }),
    );

    act(() => {
      api.sync.markDayActive();
    });
    expect(api.getProfile().streakDays).toBe(4);
    expect(api.getProfile().streakRecord).toBe(4);
    expect(api.getProfile().lastActiveDate).toBe("2026-03-02");

    // повтор в тот же день — счётчик не растёт
    act(() => {
      api.sync.markDayActive();
    });
    expect(api.getProfile().streakDays).toBe(4);

    vi.setSystemTime(new Date("2026-03-03T09:00:00"));
    act(() => {
      api.sync.markDayActive();
    });

    const p = api.getProfile();
    expect(p.streakDays).toBe(5);
    expect(p.streakRecord).toBe(5);
    expect(p.lastActiveDate).toBe("2026-03-03");
  });
});

describe("useProfileSync: markQuizResult не теряет мутации во время анализа", () => {
  it("изменения профиля во время await анализа выживают в итоговом обновлении", async () => {
    let resolveAnalysis!: (value: {
      strong: string[];
      weak: string[];
      tip: string[];
      comment: string;
      summary: string;
    }) => void;
    vi.mocked(llmGenerateObject).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAnalysis = resolve;
        }),
    );

    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const yesterdayKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
    const api = setup(
      makeProfile({ streakDays: 3, streakRecord: 3, lastActiveDate: yesterdayKey }),
    );

    let done!: Promise<string>;
    act(() => {
      done = api.sync.markQuizResult("Present Perfect", makeQuiz());
    });

    // Пока модель анализирует, профиль меняется другими путями
    act(() => {
      api.sync.markDayActive();
    });
    act(() => {
      api.updateProfile({
        stats: { ...api.getProfile().stats, totalHours: 42 },
      });
    });
    expect(api.getProfile().streakDays).toBe(4);
    expect(api.getProfile().stats.totalHours).toBe(42);

    await act(async () => {
      resolveAnalysis({
        strong: ["tenses"],
        weak: [],
        tip: [],
        comment: "Хорошо",
        summary: "Разбор готов",
      });
      await done;
    });

    const p = api.getProfile();
    // часы квиза посчитаны от СВЕЖЕГО снимка, а не от строкового значения до await
    expect(p.stats.totalHours).toBe(42.5);
    // сданый квиз в тот же день не раздувает streak
    expect(p.streakDays).toBe(4);
    expect(p.streakRecord).toBe(4);
    // тема квиза размечена в актуальном grammarPath
    const topic = p.grammarPath[0].topics[0];
    expect(topic.status).toBe("prog");
    expect(topic.comment).toBe("Хорошо");
  });

  it("проваленный квиз не начисляет streak и часы", async () => {
    vi.mocked(llmGenerateObject).mockResolvedValue({
      strong: [],
      weak: ["tenses"],
      tip: [],
      comment: "Повторить",
      summary: "Не сдано",
    });

    const api = setup(makeProfile({ streakDays: 3, streakRecord: 3 }));

    await act(async () => {
      await api.sync.markQuizResult(
        "Present Perfect",
        makeQuiz({ isPassed: false, score: 0, userAnswers: [1] }),
      );
    });

    const p = api.getProfile();
    expect(p.streakDays).toBe(3);
    expect(p.streakRecord).toBe(3);
    expect(p.lastActiveDate).toBeUndefined();
    expect(p.stats.totalHours).toBe(10);
  });
});
