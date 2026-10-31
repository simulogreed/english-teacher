import { describe, it, expect } from "vitest";
import {
  buildDialoguePrompt,
  buildDialogueReplyPrompt,
} from "@/agents/choreographer/prompts/practice";

// ─── «Диалог»: материал заканчивается репликой, на которую ученик отвечает ──

const VARS = {
  topic: "Present Simple",
  level: "beginner",
  ruleSummary: "V + s для he/she/it",
  words: [{ word: "usually", translation: "обычно" }],
};

describe("buildDialoguePrompt: интерактивная фаза", () => {
  it("требует завершить диалог вопросом тьютора и выдержать чередование", () => {
    const prompt = buildDialoguePrompt(VARS);

    expect(prompt).toMatch(/END with a tutor QUESTION/i);
    expect(prompt).toMatch(/strictly alternating tutor\/student/i);
    expect(prompt).toMatch(/3 student lines/i);
    expect(prompt).toContain("Present Simple");
    expect(prompt).toContain("V + s для he/she/it");
  });
});

describe("buildDialogueReplyPrompt: проверка ответа ученика", () => {
  const tutorLine = "What do you usually do on Sundays?";
  const studentReply = "I usually go to the park with my friends.";

  it("передаёт правило урока, реплику тьютора и ответ ученика", () => {
    const prompt = buildDialogueReplyPrompt(VARS, tutorLine, studentReply);

    expect(prompt).toContain("V + s для he/she/it");
    expect(prompt).toContain(tutorLine);
    expect(prompt).toContain(studentReply);
    expect(prompt).toContain("Present Simple");
    expect(prompt).toContain("beginner");
  });

  it("разрешает любой естественный вариант и запрещает выдумывать ошибки", () => {
    const prompt = buildDialogueReplyPrompt(VARS, tutorLine, studentReply);

    expect(prompt).toMatch(/любой естественный вариант/);
    expect(prompt).toMatch(/Не выдумывай ошибок/);
    expect(prompt).toContain("corrected");
    expect(prompt).toContain("comment");
  });

  it("без ruleSummary опирается на тему урока", () => {
    const prompt = buildDialogueReplyPrompt(
      { topic: "Past Simple", level: "beginner" },
      tutorLine,
      studentReply,
    );

    expect(prompt).toContain("ПРАВИЛО УРОКА: Past Simple");
  });
});
