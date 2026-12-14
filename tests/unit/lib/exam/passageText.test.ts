// ─────────────────────────────────────────────────────────────────────────────
// Разбор текста TOEFL-пассажа, полученного от локальной модели обычным
// текстом (не JSON): модель теряет JSON-структуру, поэтому пассаж
// генерируется в текстовом формате с метками.
//
// Регрессии, которые закрывает файл:
//  - значение метки может стоять на следующей строке (модель так пишет);
//  - модель может не написать WORD/CONTEXT/INSERT — тогда поля
//    достраиваются из самого текста;
//  - лишние пустые строки внутри абзаца не должны его рвать.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect } from "vitest";
import { parsePassageText, fillMissingPassageFields } from "@/lib/exam/passageText";

const FULL = `TITLE: The Impact of Climate Change

P1: Climate change is having a profound impact on global food production.
Rising temperatures and changing precipitation patterns affect crop yields.

P2: One of the most significant impacts is the loss of biodiversity.

P3: The economic consequences compound the physical ones.

P4: Governments are responding with subsidies and research programmes.

WORD: biodiversity
CONTEXT: The loss of biodiversity leaves agriculture vulnerable.
INSERT: Furthermore, resilient practices are crucial to adaptation.`;

describe("parsePassageText", () => {
  it("разбирает полный ответ: заголовок, 4 абзаца и поля", () => {
    const parsed = parsePassageText(FULL);
    expect(parsed.title).toBe("The Impact of Climate Change");
    expect(parsed.paragraphs).toHaveLength(4);
    expect(parsed.paragraphs[0]).toContain("profound impact");
    expect(parsed.vocabularyWord).toBe("biodiversity");
    expect(parsed.vocabularyContext).toContain("loss of biodiversity");
    expect(parsed.insertSentence).toContain("resilient practices");
  });

  it("принимает значение метки на следующей строке", () => {
    const raw = `TITLE: Sleep and Memory

P1: First paragraph about sleep.
P2: Second paragraph about memory.
P3: Third paragraph about consolidation.
P4: Fourth paragraph about learning.

WORD:
biodiversity

CONTEXT:
The loss of biodiversity matters.

INSERT:
Furthermore, sleep helps.`;
    const parsed = parsePassageText(raw);
    expect(parsed.vocabularyWord).toBe("biodiversity");
    expect(parsed.vocabularyContext).toContain("loss of biodiversity");
    expect(parsed.insertSentence).toContain("Furthermore, sleep helps.");
  });

  it("не теряет абзац из-за пустой строки внутри него", () => {
    const raw = `TITLE: T

P1: First part of the paragraph.

Still the first paragraph.

P2: Second paragraph.
P3: Third paragraph.
P4: Fourth paragraph.`;
    const parsed = parsePassageText(raw);
    expect(parsed.paragraphs).toHaveLength(4);
    expect(parsed.paragraphs[0]).toContain("Still the first paragraph.");
  });

  it("не принимает за абзац текст после поля WORD", () => {
    const raw = `TITLE: T

P1: One.
P2: Two.
P3: Three.
P4: Four.

WORD: x
CONTEXT: y
INSERT: z`;
    const parsed = parsePassageText(raw);
    expect(parsed.paragraphs).toHaveLength(4);
  });
});

describe("fillMissingPassageFields", () => {
  it("достраивает WORD и CONTEXT, если модель их пропустила", () => {
    const raw = `TITLE: T

P1: The homogenisation of crops is a documented agricultural concern.
P2: Another paragraph here.
P3: Yet another paragraph here.
P4: A final paragraph here.`;
    const parsed = fillMissingPassageFields(parsePassageText(raw));
    expect(parsed.vocabularyWord.length).toBeGreaterThan(0);
    expect(parsed.vocabularyContext.length).toBeGreaterThan(0);
    expect(parsed.insertSentence.length).toBeGreaterThan(0);
    expect(parsed.title).toBe("T");
  });

  it("не затирает заполненные моделью поля", () => {
    const parsed = fillMissingPassageFields(parsePassageText(FULL));
    expect(parsed.vocabularyWord).toBe("biodiversity");
    expect(parsed.insertSentence).toContain("resilient practices");
  });

  it("подставляет заголовок по умолчанию, если его нет", () => {
    const parsed = fillMissingPassageFields(parsePassageText("P1: a\nP2: b\nP3: c\nP4: d"));
    expect(parsed.title).toBe("Reading Passage");
  });
});
