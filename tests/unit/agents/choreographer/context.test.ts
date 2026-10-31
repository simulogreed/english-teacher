import { describe, it, expect } from "vitest";
import { compose, type StudentContext } from "@/agents/choreographer/prompts/context";

const baseContext: StudentContext = {
  cefrLevel: "B1",
  weakAreas: ["Present Perfect"],
  currentTopicsInProgress: ["Past Simple"],
  goals: ["conversational"],
};

describe("compose: гендерная нота студенческого контекста", () => {
  it("male → маскулинные формы обращений", () => {
    const out = compose("BASE", { profile: { ...baseContext, gender: "male" } });
    expect(out).toContain(
      "Student gender: male — use masculine grammatical forms when addressing the student in Russian.",
    );
  });

  it("female → фемининные формы обращений", () => {
    const out = compose("BASE", { profile: { ...baseContext, gender: "female" } });
    expect(out).toContain(
      "Student gender: female — use feminine grammatical forms when addressing the student in Russian.",
    );
  });

  it("unspecified → нейтральные формулировки", () => {
    const out = compose("BASE", { profile: { ...baseContext, gender: "unspecified" } });
    expect(out).toContain("Student gender: not specified — keep Russian phrasing gender-neutral");
  });

  it("legacy-профиль без пола → ноты нет, остальной контекст на месте", () => {
    const out = compose("BASE", { profile: baseContext });
    expect(out).not.toContain("Student gender:");
    expect(out).toContain("STUDENT CONTEXT: Student is at B1 level.");
  });
});
