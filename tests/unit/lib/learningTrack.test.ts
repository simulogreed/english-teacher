import { describe, it, expect } from "vitest";
import { buildFocusItems, buildFocusPrompt } from "@/lib/learningTrack";
import type { GrammarLevel } from "@/types/student-profile";

/**
 * F6 / AC-4: строки «Трека обучения» строятся из трека ошибок (error_events)
 * и grammarPath, а не из старого генератора рекомендаций.
 */

const grammarPath: GrammarLevel[] = [
  {
    id: "b1",
    code: "B1",
    name: "Intermediate",
    tagBg: "#fff",
    tagColor: "#000",
    state: "current",
    done: 0,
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
      {
        name: "Conditionals",
        status: "none",
        comment: "",
        strong: [],
        weak: [],
        tip: [],
      },
    ],
  },
];

const stat = (category: string, count: number, latestCorrect: string) => ({
  category,
  count,
  latestCorrect,
});

describe("buildFocusItems", () => {
  it("берёт имя конструкции из grammarPath, материал — из трека ошибок", () => {
    const items = buildFocusItems([stat("tenses", 4, "present perfect")], grammarPath);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      name: "Present Perfect",
      construct: "present perfect",
      count: 4,
    });
  });

  it("падает на саму конструкцию, если тема не нашлась в grammarPath", () => {
    const items = buildFocusItems([stat("misc", 2, "in spite of")], grammarPath);
    expect(items[0].name).toBe("in spite of");
  });

  it("категория без материала не попадает в блок вовсе", () => {
    const items = buildFocusItems(
      [stat("misc", 9, "   "), stat("tenses", 2, "present perfect")],
      grammarPath,
    );
    expect(items).toHaveLength(1);
    expect(items[0].name).toBe("Present Perfect");
  });

  it("ограничивает выборку (по умолчанию FOCUS_LIMIT = 5)", () => {
    const stats = [1, 2, 3, 4, 5, 6].map((n) => stat(`cat${n}`, n, `form${n}`));
    expect(buildFocusItems(stats, grammarPath)).toHaveLength(5);
    expect(buildFocusItems(stats, grammarPath, 2)).toHaveLength(2);
  });

  it("пустая выборка ошибок даёт пустой блок (состояние empty)", () => {
    expect(buildFocusItems([], grammarPath)).toEqual([]);
  });
});

describe("buildFocusPrompt", () => {
  it("детерминированная реплика тьютору с конструкцией и числом повторов", () => {
    const item = buildFocusItems([stat("tenses", 3, "present perfect")], grammarPath)[0];
    const prompt = buildFocusPrompt(item);
    expect(prompt).toContain("Present Perfect");
    expect(prompt).toContain("present perfect");
    expect(prompt).toBe(buildFocusPrompt(item));
  });
});
