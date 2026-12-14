import { describe, expect, it } from "vitest";
import { buildGrammarPrompt } from "@/agents/choreographer/prompts/grammar";
import { buildVocabularyPrompt } from "@/agents/choreographer/prompts/vocabulary";

describe("buildGrammarPrompt: контракт со схемой", () => {
  it("не просит больше правил и сценариев, чем допускает grammarSchema", () => {
    const prompt = buildGrammarPrompt({ topic: "Present Simple", level: "B1" });
    expect(prompt).toContain("RULES (3-8 entries)");
    expect(prompt).toContain("USAGE SCENARIOS (2-4 entries)");
    expect(prompt).not.toContain("RULES (3-10 entries)");
    expect(prompt).not.toContain("USAGE SCENARIOS (2-6 entries)");
  });

  it("понимает CEFR-код, а не только legacy-enum", () => {
    const intermediate = buildGrammarPrompt({ topic: "Present Simple", level: "B1" });
    expect(intermediate).toContain("Include all main forms");
    expect(intermediate).not.toContain("register differences");

    const advanced = buildGrammarPrompt({ topic: "Inversion", level: "C1" });
    expect(advanced).toContain("register differences");
  });

  it("добавляет objectives и не требует искусственных форм для не-глагольных тем", () => {
    const prompt = buildGrammarPrompt({ topic: "Артикли a / an", level: "A1" });
    expect(prompt).toContain("### 8. OBJECTIVES");
    expect(prompt).toContain("do NOT invent artificial");
  });

  it("передаёт unit scope в промпт", () => {
    const prompt = buildGrammarPrompt({
      topic: "Present Perfect",
      level: "B1",
      scope: "Только результат к настоящему моменту, без Past Simple.",
    });
    expect(prompt).toContain("Только результат к настоящему моменту, без Past Simple.");
  });
});

describe("buildVocabularyPrompt: scope и грамматика урока", () => {
  it("передаёт описание юнита и грамматический контекст", () => {
    const prompt = buildVocabularyPrompt({
      topic: "Present Perfect",
      level: "B1",
      description: "Результат действия важен сейчас",
      grammarContext: "have/has + V3",
    });
    expect(prompt).toContain("LESSON SCOPE: Результат действия важен сейчас");
    expect(prompt).toContain("LESSON GRAMMAR (use it naturally in examples): have/has + V3");
  });

  it("корректно определяет CEFR C1", () => {
    const prompt = buildVocabularyPrompt({ topic: "Leadership", level: "C1" });
    expect(prompt).toContain("CEFR C1–C2");
    expect(prompt).toContain("precise, less frequent words");
  });
});

describe("buildGrammarPrompt: точность материала (F8)", () => {
  it("требует согласования формулы со всеми названными подлежащими", () => {
    const prompt = buildGrammarPrompt({ topic: "Future plans", level: "B1" });
    expect(prompt).toContain("A formula must be TRUE for every subject it names");
    expect(prompt).toContain('BAD: "I/He/She/We/They are going to + verb"');
  });

  it("различает will (спонтанно) и going to (план) и не даёт футурных ошибок", () => {
    const prompt = buildGrammarPrompt({ topic: "Future forms", level: "B1" });
    expect(prompt).toContain("FUTURE FORMS");
    expect(prompt).toContain("spontaneous decision made at the moment of speaking");
    expect(prompt).toContain("normally a PLAN, not a spontaneous decision");
  });

  it("запрещает ярлыки правил, описывающие отсутствующий контент", () => {
    const prompt = buildGrammarPrompt({ topic: "Present Perfect", level: "B1" });
    expect(prompt).toContain("RULE LABELS");
    expect(prompt).toContain("Отсутствие действия");
  });
});

describe("buildVocabularyPrompt: запрет грамматических конструкций в словах (F8)", () => {
  it("запрещает вспомогательные конструкции как словарную единицу", () => {
    const prompt = buildVocabularyPrompt({ topic: "Present Perfect", level: "B1" });
    expect(prompt).toContain('NEVER list an auxiliary construction as a word');
    expect(prompt).toContain('"been working"');
    expect(prompt).toContain("content words from the lesson examples");
  });
});
