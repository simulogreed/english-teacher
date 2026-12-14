import { describe, expect, it } from "vitest";
import { buildFocusItems } from "@/lib/learningTrack";
import type { ErrorCategoryStat } from "@/lib/db/queries";

/**
 * «Трек обучения» в профиле показывает строки фокуса.
 *
 * Профиль и трек должны согласованы: если категория СНЯТА из фокуса
 * (гистерезис releasedFocus), трек не должен предлагать потренировать её
 * снова — иначе UI противоречит профилю (профиль говорит «снято», трек —
 * «давай ещё»), и ученик получает бессмысленную нагрузку.
 */

function stat(category: string, count: number): ErrorCategoryStat {
  return { category, count, latestCorrect: "have gone" };
}

describe("buildFocusItems: снятая категория не показывается", () => {
  it("категория из releasedFocus исключена, пока частота не выросла", () => {
    const stats = [stat("Present Perfect", 3)];
    const items = buildFocusItems(stats, [], 5, { category: "Present Perfect", count: 3 });
    expect(items).toHaveLength(0);
  });

  it("категория возвращается, когда частота выросла", () => {
    const stats = [stat("Present Perfect", 7)];
    const items = buildFocusItems(stats, [], 5, { category: "Present Perfect", count: 5 });
    expect(items).toHaveLength(1);
    expect(items[0].construct).toBe("have gone");
  });

  it("сравнение нечувствительно к регистру", () => {
    const stats = [stat("present perfect", 2)];
    const items = buildFocusItems(stats, [], 5, { category: "Present Perfect", count: 5 });
    expect(items).toHaveLength(0);
  });

  it("без releasedFocus поведение прежнее — все категории видны", () => {
    const stats = [stat("Present Perfect", 3), stat("Articles", 2)];
    const items = buildFocusItems(stats, [], 5, null);
    expect(items).toHaveLength(2);
  });
});
