import { useCallback, useState } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/llm/client", () => ({ llmGenerateObject: vi.fn() }));

import { useProfileSync } from "@/hooks/useProfileSync";
import type { StudentProfile } from "@/types/student-profile";

/**
 * Reader-фокус: getProfileContext должен отдавать и темы в работе, и
 * освоенные, чтобы книга перерабатывала пройденное и не объясняла его заново.
 */

function makeLevel(
  id: string,
  state: "done" | "current" | "upcoming",
  topics: Array<{ name: string; status: "done" | "prog" | "none"; weak?: string[] }>,
) {
  return {
    id,
    code: id,
    name: id,
    tagBg: "",
    tagColor: "",
    state,
    done: topics.filter((topic) => topic.status === "done").length,
    total: topics.length,
    topics: topics.map((topic) => ({
      name: topic.name,
      description: "",
      status: topic.status,
      comment: "",
      strong: [],
      weak: topic.weak ?? [],
      tip: [],
    })),
  };
}

const PROFILE: StudentProfile = {
  name: "Test Student",
  initials: "TS",
  sinceDate: "January 2026",
  lessonsPerWeek: 2,
  streakDays: 3,
  streakRecord: 3,
  cefr: { current: "B1", target: "B2", progress: 0, completedTopics: 0, totalTopics: 5 },
  stats: { totalHours: 10, vocabularySize: 0, accuracy: 50, levelGrowth: "", growthPeriod: "" },
  weeklyActivity: [],
  weeklyDone: 0,
  weeklyTotal: 7,
  goals: [],
  recommendations: [],
  onboardingCompleted: true,
  grammarPath: [
    makeLevel("A1", "done", [
      { name: "Present Simple", status: "done" },
      { name: "Articles", status: "done" },
    ]),
    makeLevel("B1", "current", [
      { name: "Past Simple", status: "done" },
      { name: "Present Perfect", status: "prog", weak: ["dropped -ed"] },
    ]),
    makeLevel("B2", "upcoming", [{ name: "Conditionals", status: "none" }]),
  ],
};

describe("getProfileContext: темы для reader'а", () => {
  it("отдаёт темы в работе и освоенные, исключает будущие уровни", () => {
    let api: ReturnType<typeof useProfileSync> | null = null;

    function Harness() {
      const [profile, setProfile] = useState(PROFILE);
      const updateProfile = useCallback((updates: Partial<StudentProfile>) => {
        setProfile((previous) => ({ ...previous, ...updates }));
      }, []);
      api = useProfileSync({ profile, updateProfile, modelId: "local" });
      return null;
    }

    render(<Harness />);
    const context = api!.getProfileContext();

    expect(context.cefrLevel).toBe("B1");
    expect(context.currentTopicsInProgress).toEqual(["Present Perfect"]);
    expect(context.completedTopics).toEqual(["Present Simple", "Articles", "Past Simple"]);
    expect(context.completedTopics).not.toContain("Conditionals");
  });
});
