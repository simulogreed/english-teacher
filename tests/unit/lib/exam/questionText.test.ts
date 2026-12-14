// ─────────────────────────────────────────────────────────────────────────────
// Разбор вопросов TOEFL, полученных обычным текстом.
//
// Регрессии:
//  - вопрос без строки CORRECT не принимается (иначе ключ был бы угадан);
//  - CORRECT с буквой вне диапазона не принимается;
//  - у Q10 правильных ответов ровно три (в тексте — через запятую);
//  - лишние строки между вопросами не ломают разбор.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect } from "vitest";
import { parseQuestionsText } from "@/lib/exam/questionText";

const TWO = `Q1 | What is the main idea?
A | first option
B | second option
C | third option
D | fourth option
CORRECT | B

Q2 | What is the detail?
A | option one
B | option two
C | option three
D | option four
CORRECT | D`;

describe("parseQuestionsText", () => {
  it("разбирает два вопроса с вариантами и ответами", () => {
    const parsed = parseQuestionsText(TWO);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].questionNumber).toBe(1);
    expect(parsed[0].question).toBe("What is the main idea?");
    expect(parsed[0].options).toEqual([
      "first option",
      "second option",
      "third option",
      "fourth option",
    ]);
    expect(parsed[0].correct).toEqual(["B"]);
    expect(parsed[1].correct).toEqual(["D"]);
  });

  it("вопрос без строки CORRECT не принимается", () => {
    const raw = `Q1 | What is the main idea?
A | first option
B | second option
C | third option
D | fourth option`;
    expect(parseQuestionsText(raw)).toHaveLength(0);
  });

  it("вопрос с CORRECT вне диапазона не принимается", () => {
    const raw = `Q1 | What is the main idea?
A | first option
B | second option
C | third option
D | fourth option
CORRECT | Z`;
    expect(parseQuestionsText(raw)).toHaveLength(0);
  });

  it("разбирает proseSummary с тремя правильными буквами", () => {
    const raw = `Q10 | Select three main ideas.
A | idea one
B | idea two
C | idea three
D | idea four
E | idea five
F | idea six
CORRECT | A, C, E`;
    const parsed = parseQuestionsText(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].options).toHaveLength(6);
    expect(parsed[0].correct).toEqual(["A", "C", "E"]);
  });

  it("варианты сортируются по букве, а не по порядку в ответе", () => {
    const raw = `Q1 | Question?
D | fourth
B | second
A | first
C | third
CORRECT | A`;
    const parsed = parseQuestionsText(raw);
    expect(parsed[0].options).toEqual(["first", "second", "third", "fourth"]);
  });

  it("пустой ответ даёт пустой список", () => {
    expect(parseQuestionsText("")).toHaveLength(0);
    expect(parseQuestionsText("just prose without labels")).toHaveLength(0);
  });
});
