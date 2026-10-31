import { describe, it, expect } from "vitest";
import {
  TOOL_NAMES,
  buildReaderChapterJsonPrompt,
  buildReaderChapterTextPrompt,
  buildReaderPlanPrompt,
  buildReaderRepairNote,
  buildRouterPrompt,
  toolDoc,
} from "@/agents/choreographer/prompts";
import { makeChoreographerTools } from "@/agents/choreographer/tools";

/**
 * F3: unit-часть AC-F3-1 — реестр инструментов, роутер и промпты reader'а.
 * Живой роутинг проверяется отдельно в `tests/integration/reader-routing-live.test.ts`
 * (gated LIVE_LLM=1) и этой проверкой не закрывается.
 */

const PLAN = {
  title: "The Missing Letter",
  blurb: "A quiet town, a lost letter, and one curious neighbour.",
  people: [
    { name: "Anna", role: "retired teacher" },
    { name: "Marta", role: "librarian" },
  ],
  chapters: Array.from({ length: 8 }, (_, index) => ({
    number: index + 1,
    title: `Chapter ${index + 1}`,
    summary: `Anna follows clue number ${index + 1}.`,
  })),
};

describe("startReader: реестр и роутер", () => {
  it("TOOL_DOCS содержит startReader с триггерами и анти-триггерами", () => {
    expect(TOOL_NAMES).toContain("startReader");

    const doc = toolDoc("startReader");
    expect(doc.description.length).toBeGreaterThan(0);
    expect(doc.inputs).toContain("topic: string");
    expect(doc.triggers).toEqual(
      expect.arrayContaining(["прочитай книгу", "graded reader", "new story chapter"]),
    );

    const notes = (doc.notes ?? []).join(" ");
    expect(notes).toMatch(/НЕ вызывай/);
    expect(notes).toMatch(/грамматик/);
    expect(notes).toMatch(/vocabulary/i);
    expect(notes).toMatch(/TOEFL/);
  });

  it("buildRouterPrompt содержит инструмент, пример вызова и правила приоритета", () => {
    const router = buildRouterPrompt();

    expect(router).toContain("### startReader");
    expect(router).toContain("tool call: startReader");
    expect(router).toContain('arguments: {"topic": "detective story"');
    expect(router).toContain("ЭТО startReader");
    expect(router).toContain("НЕ startReader");
  });

  it("makeChoreographerTools возвращает startReader", () => {
    const tools = makeChoreographerTools("local");
    expect(tools.startReader).toBeDefined();
    expect(typeof tools.startReader.execute).toBe("function");
  });
});

describe("startReader: промпты", () => {
  it("план: 8-10 глав, 2-6 персонажей, без бренда Bookworms", () => {
    const prompt = buildReaderPlanPrompt({ topic: "detective story", level: "A2" });

    expect(prompt).toContain("detective story");
    expect(prompt).toContain("8-10");
    expect(prompt).toContain("2-6");
    expect(prompt).toContain("A2");
    expect(prompt.toLowerCase()).not.toContain("bookworms");
  });

  it("текст главы: 500-700 слов, лимиты A2 и список известных слов", () => {
    const prompt = buildReaderChapterTextPrompt({
      plan: PLAN,
      chapter: PLAN.chapters[0],
      level: "A2",
    });

    expect(prompt).toContain("450-750");
    expect(prompt).toContain("92%");
    expect(prompt).toContain("8-12");
    expect(prompt).toContain("Maximum sentence length: 14 words");
    expect(prompt).toContain("at most 10 words");
    expect(prompt).toContain("Anna, Marta");
    expect(prompt).toContain("the, be"); // начало списка NGSL top-N
  });

  it("текст главы: B1 берёт лимиты 20/14 и не содержит заголовка главы", () => {
    const prompt = buildReaderChapterTextPrompt({
      plan: PLAN,
      chapter: PLAN.chapters[0],
      level: "B1",
    });

    expect(prompt).toContain("95%");
    expect(prompt).toContain("Maximum sentence length: 20 words");
    expect(prompt).toContain("at most 14 words");
    expect(prompt).toContain("Do not add the chapter title");
  });

  it("JSON главы: глоссарий, вопросы и evidence-подстрока, без paragraphs", () => {
    const prompt = buildReaderChapterJsonPrompt({
      plan: PLAN,
      chapter: PLAN.chapters[0],
      text: "The detective read books.",
      level: "A2",
    });

    expect(prompt).toContain("8-12");
    expect(prompt).toContain("2-3 comprehension questions");
    expect(prompt).toContain("EXACT substring");
    expect(prompt).toContain('Do NOT return a "paragraphs" field');
  });

  it("repair note: причина и не больше 6 записей", () => {
    const note = buildReaderRepairNote(["v1", "v2", "v3", "v4", "v5", "v6", "v7"]);

    expect(note).toContain("REPAIR");
    expect(note.match(/^- /gm)).toHaveLength(6);
    expect(note).toContain("v6");
    expect(note).not.toContain("v7");
  });
});
