import { useCallback, useState } from "react";
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/llm/client", () => ({ llmGenerateObject: vi.fn() }));

import { llmGenerateObject } from "@/lib/llm/client";
import { useProfileSync } from "@/hooks/useProfileSync";
import type { StudentProfile } from "@/types/student-profile";
import type { ActiveQuiz } from "@/types/quiz";

/**
 * Регрессии useProfileSync:
 *  - завершение уровня не должно оставлять ДВА уровня в состоянии "current";
 *  - accuracy должна учитывать провальные попытки.
 */

function makeLevel(
  id: string,
  code: string,
  state: "done" | "current" | "upcoming",
  topics: Array<{ name: string; status: "done" | "prog" | "none" }>,
) {
  return {
    id,
    code,
    name: code,
    tagBg: "",
    tagColor: "",
    state,
    done: topics.filter((t) => t.status === "done").length,
    total: topics.length,
    topics: topics.map((t) => ({
      name: t.name,
      description: "",
      status: t.status,
      comment: "",
      strong: [],
      weak: [],
      tip: [],
    })),
  };
}

function makeProfile(overrides: Partial<StudentProfile> = {}): StudentProfile {
  return {
    name: "Test Student",
    initials: "TS",
    sinceDate: "January 2026",
    lessonsPerWeek: 2,
    streakDays: 3,
    streakRecord: 3,
    cefr: { current: "B1", target: "B2", progress: 0, completedTopics: 0, totalTopics: 2 },
    stats: { totalHours: 10, vocabularySize: 0, accuracy: 50, levelGrowth: "", growthPeriod: "" },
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

interface HarnessApi {
  sync: ReturnType<typeof useProfileSync>;
  getProfile: () => StudentProfile;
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
    return null;
  }
  render(<Harness />);
  return api;
}

const RESULTS = { strong: [], weak: [], tip: [], comment: "ok" };

beforeEach(() => {
  vi.mocked(llmGenerateObject).mockReset();
  vi.mocked(llmGenerateObject).mockResolvedValue({
    strong: [],
    weak: [],
    tip: [],
    comment: "ok",
    summary: "",
  } as never);
});

describe("переход между уровнями грамматики", () => {
  it("после завершения уровня текущим становится СЛЕДУЮЩИЙ, а не завершённый", () => {
    const profile = makeProfile({
      grammarPath: [
        makeLevel("b1", "B1", "current", [
          { name: "Present Perfect", status: "done" },
          { name: "Passive Voice", status: "done" },
        ]),
        makeLevel("b2", "B2", "upcoming", [{ name: "Conditionals", status: "none" }]),
      ],
    });
    const api = setup(profile);

    act(() => {
      api.sync.markTopicCompletedFromRoadmap("Passive Voice", RESULTS);
    });

    const path = api.getProfile().grammarPath;
    const currentLevels = path.filter((l) => l.state === "current");

    // Раньше завершённый уровень оставался "current", и в пути оказывалось
    // ДВА текущих уровня: findIndex находил завершённый, и cefr.progress
    // залипал на 100% вместо сброса для нового уровня.
    expect(currentLevels).toHaveLength(1);
    expect(currentLevels[0].code).toBe("B2");
    expect(path.find((l) => l.code === "B1")?.state).toBe("done");
  });

  it("прогресс уровня обнуляется для нового уровня", () => {
    const profile = makeProfile({
      cefr: { current: "B1", target: "B2", progress: 100, completedTopics: 2, totalTopics: 2 },
      grammarPath: [
        makeLevel("b1", "B1", "current", [
          { name: "Present Perfect", status: "done" },
          { name: "Passive Voice", status: "done" },
        ]),
        makeLevel("b2", "B2", "upcoming", [
          { name: "Conditionals", status: "none" },
          { name: "Modals", status: "none" },
        ]),
      ],
    });
    const api = setup(profile);

    act(() => {
      api.sync.markTopicCompletedFromRoadmap("Passive Voice", RESULTS);
    });

    // Новый уровень начат с нуля — прогресс не остаётся на 100%.
    expect(api.getProfile().cefr.progress).toBe(0);
  });
});

describe("accuracy учитывает провальные попытки", () => {
  const quiz = (isPassed: boolean, score = 0): ActiveQuiz =>
    ({
      messageId: "m1",
      questions: [
        { question: "Q1", options: ["a", "b"], correctIndex: 0, explanation: "" },
        { question: "Q2", options: ["a", "b"], correctIndex: 0, explanation: "" },
      ],
      currentQuestion: 2,
      score,
      userAnswers: [0, 0],
      retryCount: 0,
      isCompleted: true,
      isPassed,
      answeredCurrent: true,
    }) as ActiveQuiz;

  it("каждая попытка учитывается: пять провалов подряд снижают accuracy", async () => {
    // Профиль с явным счётчиком попыток: accuracy 80 при 4 попытках.
    const profile = makeProfile({
      cefr: { current: "B1", target: "B2", progress: 0, completedTopics: 3, totalTopics: 3 },
      stats: {
        totalHours: 10,
        vocabularySize: 0,
        accuracy: 80,
        levelGrowth: "",
        growthPeriod: "",
        quizAttempts: 4,
      },
    });
    const api = setup(profile);

    // markQuizResult асинхронен (ждёт анализ модели) — ждём каждый вызов.
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await api.sync.markQuizResult("Present Perfect", quiz(false, 0));
      });
    }

    // Раньше знаменателем был completedTopics (3), он не рос от провалов,
    // и после первых провалов accuracy переставала меняться.
    expect(api.getProfile().stats.quizAttempts).toBe(9);
    expect(api.getProfile().stats.accuracy).toBeLessThan(80);
  });

  it("каждый провал продолжает снижать accuracy (а не только первые)", async () => {
    const profile = makeProfile({
      stats: {
        totalHours: 10,
        vocabularySize: 0,
        accuracy: 80,
        levelGrowth: "",
        growthPeriod: "",
        quizAttempts: 4,
      },
    });
    const api = setup(profile);

    const accuracies: number[] = [];
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await api.sync.markQuizResult("Present Perfect", quiz(false, 0));
      });
      accuracies.push(api.getProfile().stats.accuracy);
    }

    // Каждый следующий провал должен давать строго меньшую точность.
    for (let i = 1; i < accuracies.length; i++) {
      expect(accuracies[i]).toBeLessThan(accuracies[i - 1]);
    }
  });

  it("число попыток сохраняется в профиле", async () => {
    const profile = makeProfile();
    const api = setup(profile);

    await act(async () => {
      await api.sync.markQuizResult("Present Perfect", quiz(true, 2));
    });

    // У legacy-профиля без quizAttempts стартовое значение берётся из
    // completedTopics, чтобы накопленная точность не обнулялась.
    expect(api.getProfile().stats.quizAttempts).toBe(1);
  });
});
