import { describe, expect, it } from "vitest";
import { detectGrammarFeatures, quizScopeIssue } from "@/lib/quizScope";

const PERFECT_MATERIAL =
  "Present Perfect Simple: Subject + have/has + past participle. " +
  "She has finished her homework. They have lived in Moscow for five years. " +
  "Present Perfect Continuous: have/has been + verb-ing. He has been working all morning.";

describe("detectGrammarFeatures", () => {
  it("узнаёт Present Perfect и Present Perfect Continuous", () => {
    expect(detectGrammarFeatures("She has finished her work")).toContain("present_perfect");
    expect(detectGrammarFeatures("He has been working since morning")).toContain(
      "present_perfect_continuous",
    );
  });

  it("узнаёт Future Simple, going to и вопросы в Past Simple", () => {
    expect(detectGrammarFeatures("I will call you tomorrow")).toContain("future_will");
    expect(detectGrammarFeatures("We are going to move")).toContain("going_to");
    expect(detectGrammarFeatures("Did you see him yesterday?")).toContain("past_simple");
  });

  it("не путает Present Continuous с Present Perfect Continuous", () => {
    const features = detectGrammarFeatures("She is reading a book");
    expect(features).toContain("present_continuous");
    expect(features).not.toContain("present_perfect_continuous");
  });
});

describe("quizScopeIssue: вопрос вне материала юнита", () => {
  it("ловит to be в юните Present Perfect", () => {
    const issue = quizScopeIssue("___ you ready?", "Are", PERFECT_MATERIAL);
    expect(issue).toContain("вне материала юнита");
  });

  it("ловит Past Simple в юните Present Perfect", () => {
    const issue = quizScopeIssue("I ___ to the cinema yesterday.", "went", PERFECT_MATERIAL);
    expect(issue).toContain("вне материала юнита");
  });

  it("принимает вопрос по материалу юнита", () => {
    expect(
      quizScopeIssue("She ___ her homework already.", "has finished", PERFECT_MATERIAL),
    ).toBeNull();
  });

  it("не применяет проверку к meaning-вопросам с пересказом в ответе", () => {
    expect(
      quizScopeIssue(
        "What does 'She has been reading for two hours' indicate?",
        "She started reading and is still reading now",
        PERFECT_MATERIAL,
      ),
    ).toBeNull();
  });

  it("без материала проверка не применяется", () => {
    expect(quizScopeIssue("___ you ready?", "Are", undefined)).toBeNull();
    expect(quizScopeIssue("___ you ready?", "Are", "   ")).toBeNull();
  });

  it("в лексическом юните без грамматических признаков проверка не применяется", () => {
    const material = "At the airport: check-in, luggage, boarding pass, gate.";
    expect(quizScopeIssue("___ you ready?", "Are", material)).toBeNull();
  });
});
