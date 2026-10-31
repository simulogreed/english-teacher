import { describe, it, expect } from "vitest";
import { decomposeMessage } from "@/lib/decomposeMessage";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";

function lessonMessage() {
  return {
    id: "m1",
    role: "assistant",
    parts: [
      {
        type: "tool-startLesson",
        state: "output-available",
        output: {
          parts: [
            { type: "text", text: "Отлично! Урок готов!" },
            {
              type: "tool-generateGrammarLesson",
              state: "output-available",
              output: {
                _agent: "lesson-agent",
                _tool: "generateGrammarLesson",
                title: "Present Simple",
                ruleSummary: "V + s/s для he/she/it",
              },
            },
            {
              type: "tool-generateVocabulary",
              state: "output-available",
              output: {
                _agent: "lesson-agent",
                _tool: "generateVocabulary",
                words: [
                  {
                    word: "usually",
                    partOfSpeech: "adverb",
                    translation: "обычно",
                    example: "I usually walk to work.",
                  },
                  {
                    word: "to work",
                    partOfSpeech: "verb",
                    translation: "работать",
                    example: "They work in an office.",
                  },
                ],
              },
            },
            {
              type: "tool-generateQuiz",
              state: "output-available",
              output: {
                _agent: "lesson-agent",
                _tool: "generateQuiz",
                topic: "Present Simple",
                level: "beginner",
                questions: [
                  {
                    question: "…",
                    options: ["a", "b", "c", "d"],
                    correctIndex: 0,
                    explanation: "…",
                  },
                ],
              },
            },
            { type: "hidden-summary", text: "[LESSON: …]" },
          ],
        },
      },
    ],
  } as unknown as ChoreographerMessage;
}

describe("decomposeMessage: контекст практики урока", () => {
  it("квизу урока прикладывается контекст: тема/уровень из вывода, правило и слова из карточек", () => {
    const bubbles = decomposeMessage(lessonMessage());

    const quizBubble = bubbles.find(
      (b) => b.type === "lesson-card" && b.toolName === "generateQuiz",
    );
    expect(quizBubble).toBeDefined();
    if (quizBubble?.type !== "lesson-card") return;

    expect(quizBubble.context).toEqual({
      topic: "Present Simple",
      level: "beginner",
      grammarTitle: "Present Simple",
      ruleSummary: "V + s/s для he/she/it",
      words: [
        { word: "usually", translation: "обычно", example: "I usually walk to work." },
        { word: "to work", translation: "работать", example: "They work in an office." },
      ],
    });
  });

  it("старая карточка лексики без example не получает пустого поля", () => {
    const message = {
      id: "m5",
      role: "assistant",
      parts: [
        {
          type: "tool-startLesson",
          state: "output-available",
          output: {
            parts: [
              {
                type: "tool-generateVocabulary",
                state: "output-available",
                output: {
                  _agent: "lesson-agent",
                  _tool: "generateVocabulary",
                  words: [{ word: "usually", partOfSpeech: "adverb", translation: "обычно" }],
                },
              },
              {
                type: "tool-generateQuiz",
                state: "output-available",
                output: {
                  _agent: "lesson-agent",
                  _tool: "generateQuiz",
                  topic: "Present Simple",
                  level: "beginner",
                  questions: [],
                },
              },
            ],
          },
        },
      ],
    } as unknown as ChoreographerMessage;

    const bubbles = decomposeMessage(message);
    const quizBubble = bubbles.find(
      (b) => b.type === "lesson-card" && b.toolName === "generateQuiz",
    );
    if (quizBubble?.type !== "lesson-card") throw new Error("quiz bubble missing");
    expect(quizBubble.context?.words).toEqual([{ word: "usually", translation: "обычно" }]);
  });

  it("остальные карточки урока контекста не получают", () => {
    const bubbles = decomposeMessage(lessonMessage());

    const vocabBubble = bubbles.find(
      (b) => b.type === "lesson-card" && b.toolName === "generateVocabulary",
    );
    expect(vocabBubble).toBeDefined();
    if (vocabBubble?.type !== "lesson-card") return;
    expect(vocabBubble.context).toBeUndefined();
  });

  it("одиночный квиз (startQuiz) получает хотя бы тему и уровень", () => {
    const message = {
      id: "m2",
      role: "assistant",
      parts: [
        {
          type: "tool-startQuiz",
          state: "output-available",
          output: {
            parts: [
              {
                type: "tool-generateQuiz",
                state: "output-available",
                output: {
                  _agent: "lesson-agent",
                  _tool: "generateQuiz",
                  topic: "Past Simple",
                  level: "intermediate",
                  questions: [],
                },
              },
            ],
          },
        },
      ],
    } as unknown as ChoreographerMessage;

    const bubbles = decomposeMessage(message);
    const quizBubble = bubbles.find(
      (b) => b.type === "lesson-card" && b.toolName === "generateQuiz",
    );
    if (quizBubble?.type !== "lesson-card") throw new Error("quiz bubble missing");
    expect(quizBubble.context).toEqual({ topic: "Past Simple", level: "intermediate" });
  });

  it("старый вывод квиза без темы даёт пустой контекст — PracticeHub работает по фолбэку", () => {
    const message = {
      id: "m3",
      role: "assistant",
      parts: [
        {
          type: "tool-startQuiz",
          state: "output-available",
          output: {
            parts: [
              {
                type: "tool-generateQuiz",
                state: "output-available",
                output: {
                  _agent: "lesson-agent",
                  _tool: "generateQuiz",
                  questions: [],
                },
              },
            ],
          },
        },
      ],
    } as unknown as ChoreographerMessage;

    const bubbles = decomposeMessage(message);
    const quizBubble = bubbles.find(
      (b) => b.type === "lesson-card" && b.toolName === "generateQuiz",
    );
    if (quizBubble?.type !== "lesson-card") throw new Error("quiz bubble missing");
    // Контекст-объект есть (пустой) — PracticesHub не падает на старых сообщениях.
    expect(quizBubble.context).toEqual({});
  });

  it("tool-startIntro: введение рендерится текстом, hidden-summary не даёт пузырь", () => {
    const message = {
      id: "m4",
      role: "assistant",
      parts: [
        {
          type: "tool-startIntro",
          state: "output-available",
          output: {
            parts: [
              {
                type: "text",
                text: "Привет! Сегодня начинаем тему Present Perfect — она открывает путь к твоей цели B2.",
              },
              { type: "hidden-summary", text: "[INTRO: …]" },
            ],
          },
        },
      ],
    } as unknown as ChoreographerMessage;

    const bubbles = decomposeMessage(message);

    const textBubbles = bubbles.filter((b) => b.type === "text");
    expect(textBubbles).toHaveLength(1);
    expect(
      textBubbles.some(
        (b) =>
          b.type === "text" && b.text.startsWith("Привет! Сегодня начинаем тему Present Perfect"),
      ),
    ).toBe(true);
    // hidden-summary не всплывает карточкой, а текст summary не попадает в пузыри
    expect(bubbles).toHaveLength(1);
    expect(bubbles.some((b) => b.type === "lesson-card")).toBe(false);
    expect(JSON.stringify(bubbles)).not.toContain("[INTRO: …]");
  });
});

describe("decomposeMessage: карточка книги (startReader)", () => {
  function message(parts: unknown[]) {
    return { id: "reader-1", role: "assistant", parts } as unknown as ChoreographerMessage;
  }

  it("output-available с внутренним tool-startReader даёт одну reader-card, а не JSON", () => {
    const bubbles = decomposeMessage(
      message([
        {
          type: "tool-startReader",
          state: "output-available",
          output: {
            parts: [
              {
                type: "tool-startReader",
                state: "output-available",
                output: {
                  readerId: "rid-1",
                  title: "The Lost Key",
                  level: "A2",
                  chapterCount: 8,
                  firstChapterNumber: 1,
                },
              },
              { type: "hidden-summary", text: "[READER: …]" },
            ],
          },
        },
      ]),
    );

    expect(bubbles).toHaveLength(1);
    expect(bubbles[0]).toMatchObject({
      type: "reader-card",
      result: { readerId: "rid-1", title: "The Lost Key", level: "A2" },
    });
    expect(JSON.stringify(bubbles)).not.toContain("[READER: …]");
    expect(JSON.stringify(bubbles)).not.toContain("hidden-summary");
  });

  it("input-available даёт generating-карточку с темой и уровнем, без кнопок-пузырей", () => {
    const bubbles = decomposeMessage(
      message([
        {
          type: "tool-startReader",
          state: "input-available",
          input: { topic: "A detective story", level: "A2" },
        },
      ]),
    );

    expect(bubbles).toEqual([
      {
        type: "reader-card",
        result: { generating: true, topic: "A detective story", level: "A2" },
      },
    ]);
  });

  it("input-streaming без input даёт generating-карточку", () => {
    const bubbles = decomposeMessage(
      message([{ type: "tool-startReader", state: "input-streaming" }]),
    );

    expect(bubbles).toEqual([{ type: "reader-card", result: { generating: true } }]);
  });

  it("failed inner-output даёт error-карточку и не дублирует sibling text", () => {
    const bubbles = decomposeMessage(
      message([
        {
          type: "tool-startReader",
          state: "output-available",
          output: {
            parts: [
              { type: "text", text: "Не удалось создать книгу: таймаут" },
              {
                type: "tool-startReader",
                state: "output-available",
                output: { failed: true, error: "таймаут" },
              },
            ],
          },
        },
      ]),
    );

    expect(bubbles).toHaveLength(1);
    expect(bubbles[0]).toEqual({ type: "reader-card", result: { failed: true, error: "таймаут" } });
  });

  it("output-error внешнего tool-part даёт error-карточку", () => {
    const bubbles = decomposeMessage(
      message([{ type: "tool-startReader", state: "output-error", errorText: "timeout" }]),
    );

    expect(bubbles).toEqual([{ type: "reader-card", result: { failed: true, error: "timeout" } }]);
  });

  it("failed-output без parts тоже рендерится error-карточкой", () => {
    const bubbles = decomposeMessage(
      message([
        {
          type: "tool-startReader",
          state: "output-available",
          output: { failed: true, error: "Модель недоступна" },
        },
      ]),
    );

    expect(bubbles).toEqual([
      { type: "reader-card", result: { failed: true, error: "Модель недоступна" } },
    ]);
  });
});
