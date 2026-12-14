import { describe, it, expect } from "vitest";
import {
  TOOL_NAMES,
  buildReaderChapterJsonPrompt,
  buildReaderChapterTextPrompt,
  buildReaderJsonRepairNote,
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
    expect(doc.inputs).toContain("topic?: string");
    expect(doc.triggers).toEqual(expect.arrayContaining(["прочитай книгу", "graded reader"]));
    // Продолжение существующей книги больше не маскируется под startReader.
    expect(doc.triggers).not.toContain("new story chapter");
    expect(doc.triggers).not.toContain("chapter");

    const notes = (doc.notes ?? []).join(" ");
    expect(notes).toMatch(/НЕ вызывай/);
    expect(notes).toMatch(/грамматик/);
    expect(notes).toMatch(/vocabulary/i);
    expect(notes).toMatch(/TOEFL/);
    expect(notes).toMatch(/continueReader/);
  });

  it("TOOL_DOCS содержит continueReader — продолжение, а не новая книга", () => {
    expect(TOOL_NAMES).toContain("continueReader");
    const doc = toolDoc("continueReader");
    expect(doc.inputs).toContain("readerId?");
    expect(doc.inputs).toContain("title?");
    expect(doc.triggers).toEqual(
      expect.arrayContaining(["следующая глава", "продолжи книгу", "new story chapter"]),
    );
    const notes = (doc.notes ?? []).join(" ");
    expect(notes).toMatch(/НЕ создавай новую книгу/);
    expect(notes).toMatch(/последнюю активную книгу/);
    expect(notes).toMatch(/startReader/);
  });

  it("buildRouterPrompt содержит инструмент, пример вызова и правила приоритета", () => {
    const router = buildRouterPrompt();

    expect(router).toContain("### startReader");
    expect(router).toContain("tool call: startReader");
    expect(router).toContain('arguments: {"topic": "detective story"');
    expect(router).toContain("ЭТО startReader");
    expect(router).toContain("НЕ startReader");
    // Продолжение книги — отдельный инструмент и явное правило приоритета.
    expect(router).toContain("### continueReader");
    expect(router).toContain("tool call: continueReader");
    expect(router).toContain("ЭТО continueReader");
    expect(router).toContain("НЕ startReader и НЕ continueReader");
  });

  it("makeChoreographerTools возвращает startReader и continueReader", () => {
    const tools = makeChoreographerTools("local");
    expect(tools.startReader).toBeDefined();
    expect(typeof tools.startReader.execute).toBe("function");
    expect(tools.continueReader).toBeDefined();
    expect(typeof tools.continueReader.execute).toBe("function");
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
    expect(prompt).toContain("appear at least twice");
  });

  it("JSON-промпт получает детерминированный список новых слов главы", () => {
    const prompt = buildReaderChapterJsonPrompt({
      plan: PLAN,
      chapter: PLAN.chapters[0],
      text: "The detective saw the detective. The footage showed the footage.",
      level: "B1",
      newWords: ["detective", "footage"],
    });
    expect(prompt).toContain("## NEW WORDS IN THIS CHAPTER");
    expect(prompt).toContain("detective, footage");
    expect(prompt).toContain("ONLY from this list");
    expect(prompt).toContain("do not add any other word");
  });

  it("без newWords секция кандидатов не появляется", () => {
    const prompt = buildReaderChapterJsonPrompt({
      plan: PLAN,
      chapter: PLAN.chapters[0],
      text: "The detective saw the detective.",
      level: "B1",
    });
    expect(prompt).not.toContain("## NEW WORDS IN THIS CHAPTER");
  });

  it("полный CEFR: C1 получает свои лимиты и грамматику, а не A2/B1-константы", () => {
    const prompt = buildReaderChapterTextPrompt({
      plan: PLAN,
      chapter: PLAN.chapters[0],
      level: "C1",
    });
    expect(prompt).toContain("LEVEL LIMITS (C1)");
    expect(prompt).toContain("600-900 words");
    expect(prompt).toContain("Maximum sentence length: 28 words");
    expect(prompt).toContain("C1 grammar: complex tenses");
    // Старые захардкоженные хвосты не должны перебивать профиль уровня.
    expect(prompt).not.toContain("longer than 750 words");
    expect(prompt).not.toContain("max 16 words");
  });

  it("A1 — самый мягкий профиль: короткая глава и простые предложения", () => {
    const prompt = buildReaderChapterTextPrompt({
      plan: PLAN,
      chapter: PLAN.chapters[0],
      level: "A1",
    });
    expect(prompt).toContain("250-450 words");
    expect(prompt).toContain("Maximum sentence length: 10 words");
    expect(prompt).toContain("A1 grammar: present simple");
  });

  it("учебный фокус попадает в промпты плана и текста и ограничивает перегруз", () => {
    const learning = {
      currentTopics: ["Present Perfect", "Past Simple", "Conditionals"],
      masteredTopics: ["Articles"],
      weakAreas: ["Present Perfect"],
      goals: ["travel"],
      activeTargets: ["Present Perfect", "Past Simple"],
      omittedCurrentTopics: 2,
      omittedMasteredTopics: 0,
      hasProfile: true,
    };
    const plan = buildReaderPlanPrompt({
      topic: "detective story",
      level: "B1",
      learning,
    });
    const text = buildReaderChapterTextPrompt({
      plan: PLAN,
      chapter: PLAN.chapters[0],
      level: "B1",
      learning,
    });
    for (const prompt of [plan, text]) {
      expect(prompt).toContain("## LEARNER CONTEXT");
      expect(prompt).toContain("Present Perfect, Past Simple");
      expect(prompt).toContain("Topics already learned");
      expect(prompt).toContain("2 more topic(s) in progress");
      expect(prompt).toContain("Do NOT try to cover everything");
    }
  });

  it("без профиля/фокуса блока LEARNER CONTEXT нет", () => {
    const prompt = buildReaderChapterTextPrompt({
      plan: PLAN,
      chapter: PLAN.chapters[0],
      level: "A2",
      learning: null,
    });
    expect(prompt).not.toContain("## LEARNER CONTEXT");
    const empty = buildReaderPlanPrompt({
      topic: "detective story",
      level: "A2",
      learning: {
        currentTopics: [],
        masteredTopics: [],
        weakAreas: [],
        goals: [],
        activeTargets: [],
        omittedCurrentTopics: 0,
        omittedMasteredTopics: 0,
        hasProfile: true,
      },
    });
    expect(empty).not.toContain("## LEARNER CONTEXT");
  });

  it("json-repair объясняет и evidence, и глоссарий", () => {
    const note = buildReaderJsonRepairNote(["glossary: not in text: banana"]);
    expect(note).toContain("REPAIR");
    expect(note).toContain("glossary");
    expect(note).toContain("appears at least twice");
  });

  it("repair note: причина и не больше 6 записей", () => {
    const note = buildReaderRepairNote(["v1", "v2", "v3", "v4", "v5", "v6", "v7"]);

    expect(note).toContain("REPAIR");
    expect(note.match(/^- /gm)).toHaveLength(6);
    expect(note).toContain("v6");
    expect(note).not.toContain("v7");
  });
});
