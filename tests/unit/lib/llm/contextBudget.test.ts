import { describe, it, expect } from "vitest";
import {
  CONTEXT_RESERVE_TOKENS,
  FALLBACK_CONTEXT_TOKENS,
  TRUNCATION_MARKER,
  budgetForContext,
  estimateHistoryTokens,
  estimateTokens,
  fitHistoryToBudget,
  messageText,
  type BudgetMessage,
} from "@/lib/llm/contextBudget";

/** Длинная реплика ~300 токенов: 16 предложений по 75 латинских символов. */
const LONG_TEXT = "The student practises English every day and reviews the lesson notes. ".repeat(
  16,
);
/** Реплика с кириллицей — токенизируется мельче латиницы. */
const RUSSIAN_TEXT = "Сегодня повторяем времена и разбираем ошибки в речи ученика. ".repeat(20);

function user(text: string, id: string): BudgetMessage & { id: string } {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

function assistant(text: string, id: string): BudgetMessage & { id: string } {
  return { id, role: "assistant", parts: [{ type: "text", text }] };
}

/** История ~18k токенов: якорь + 60 длинных реплик. */
function longHistory(): Array<BudgetMessage & { id: string }> {
  const messages: Array<BudgetMessage & { id: string }> = [
    user("Меня зовут Аня, я работаю в банке и учу английский для поездок.", "anchor"),
  ];
  for (let i = 0; i < 60; i++) {
    messages.push(
      i % 2 === 0
        ? assistant(`${LONG_TEXT} Lesson ${i}.`, `a${i}`)
        : user(`${LONG_TEXT} Answer ${i}.`, `u${i}`),
    );
  }
  return messages;
}

/** JSON урока ~6.8 КБ — как настоящая tool-часть в истории (4–7 КБ на урок). */
function lessonOutput(n: number): Record<string, unknown> {
  const examples = Array.from({ length: 5 }, (_, i) => ({
    sentence: `I have already finished task ${i} and the result is visible now.`,
    translation: `Я уже закончил задание ${i}, и результат виден сейчас.`,
  }));
  return {
    _agent: "lesson-agent",
    _tool: "generateLesson",
    lesson: {
      id: `lesson-${n}`,
      title: `Present Perfect — lesson ${n}`,
      goals: ["use have/has + V3", "ask questions", "tell about results"],
      sections: Array.from({ length: 4 }, (_, s) => ({
        title: `Section ${s}: form and meaning`,
        explanation: "We use the present perfect when the result matters now. ".repeat(6),
        examples,
        exercises: Array.from(
          { length: 6 },
          (_, e) => `Complete sentence ${e} with the correct form.`,
        ),
      })),
      vocabulary: Array.from({ length: 20 }, (_, v) => ({
        word: `word-${v}`,
        translation: `слово-${v}`,
      })),
    },
  };
}

/** История реального урока: 6 ответов с JSON-уроком в tool-части. */
function lessonHistory(): Array<BudgetMessage & { id: string }> {
  const messages: Array<BudgetMessage & { id: string }> = [user("Меня зовут Аня.", "anchor")];
  for (let i = 0; i < 6; i++) {
    messages.push(user(`Turn ${i}: I practice every day.`, `u${i}`));
    messages.push({
      id: `a${i}`,
      role: "assistant",
      parts: [
        { type: "text", text: `Отлично, разобрали урок ${i}.` },
        {
          type: "tool-generateLesson",
          input: { level: "A2", focus: "Present Perfect" },
          output: lessonOutput(i),
        },
      ],
    });
  }
  return messages;
}

/**
 * Реальные токены этого `lessonHistory()`: `messageText` каждого сообщения,
 * склеенные через "\n", прогнаны через `POST /tokenize` llama-server
 * (Qwen3-4B Q4_K_M). Фикстура — регресс F1 r3: JSON tool-частей раньше не
 * считался, оценка была ~200 токенов и бюджет ничего не резал.
 */
const MEASURED_LESSON_HISTORY_TOKENS = 9795;

/**
 * Эталоны измерены на локальном llama-server (`POST /tokenize`, Qwen3-4B
 * Q4_K_M) — то, что реально уходит в окно контекста. Оценка обязана быть
 * НЕ ниже: бюджетирование может ошибаться только в безопасную сторону.
 */
const MEASURED_ON_SERVER: ReadonlyArray<{ name: string; text: string; tokens: number }> = [
  {
    name: "реплика ученика по-русски",
    text: "Сегодня повторяем времена и разбираем ошибки в речи ученика.",
    tokens: 21,
  },
  {
    name: "объяснение тьютора (RU + примеры EN)",
    text: "Отлично! Давай разберём Present Perfect. Мы используем это время, когда результат действия важен сейчас, а не момент его совершения. Сравни: I lost my keys (я потерял ключи когда-то) и I have lost my keys (я потерял и сейчас их нет). Попробуй составить три предложения о своём дне.",
    tokens: 81,
  },
  {
    name: "обратная связь с ошибками",
    text: "Молодец, почти всё верно! В предложении «She have finished» ошибка: с she нужен has. Запомни схему: he/she/it + has + V3. А вот второе предложение составлено правильно — там ты использовал маркер just, он всегда ставится между have и глаголом.",
    tokens: 78,
  },
  {
    name: "материал урока по-английски",
    text: "The student practises English every day and reviews the lesson notes before the class. We use the present perfect to describe an action that happened at an unspecified time before now, and the result is important in the present moment.",
    tokens: 44,
  },
  {
    name: "смешанное задание",
    text: "Задание: составь 5 предложений в Present Perfect про свои путешествия. Используй маркеры already, just, yet, ever, never. Example: I have already visited London. Не забудь про неправильные глаголы: go → gone, see → seen, take → taken.",
    tokens: 70,
  },
  {
    name: "грамматический блок",
    text: "Грамматика: Present Perfect образуется по формуле have/has + past participle (третья форма глагола). Отрицание — have not (haven't) / has not (hasn't) + V3. Вопрос — Have/Has на первое место: Have you ever been to Paris? Краткий ответ — Yes, I have / No, I haven't.",
    tokens: 87,
  },
];

describe("estimateTokens", () => {
  it("пустой текст — 0 токенов", () => {
    expect(estimateTokens("")).toBe(0);
  });

  it.each(MEASURED_ON_SERVER)("не ниже реальных токенов: $name", ({ text, tokens }) => {
    expect(estimateTokens(text)).toBeGreaterThanOrEqual(tokens);
  });

  it("латиница — 3.5 симв./токен с safety-множителем (400 симв. → 134)", () => {
    expect(estimateTokens("abcd".repeat(100))).toBe(134);
  });

  it("кириллица считается мельче латиницы", () => {
    expect(estimateTokens("абвг".repeat(100))).toBe(253);
    expect(estimateTokens("абвг".repeat(100))).toBeGreaterThan(estimateTokens("abcd".repeat(100)));
  });

  it("смешанный текст — сумма обеих оценок", () => {
    expect(estimateTokens(`${"abcd".repeat(100)}${"абвг".repeat(100)}`)).toBe(387);
  });
});

describe("messageText", () => {
  it("склеивает content и text-части", () => {
    const message = {
      role: "assistant",
      content: "первая",
      parts: [
        { type: "text", text: "вторая" },
        { type: "text", text: "третья" },
      ],
    };
    expect(messageText(message)).toBe("первая\nвторая\nтретья");
  });

  it("включает JSON tool- и data-частей: они тоже уходят в промпт", () => {
    const message = {
      role: "assistant",
      parts: [
        { type: "text", text: "Урок готов." },
        {
          type: "tool-generateGrammarLesson",
          state: "output-available",
          input: { level: "A2" },
          output: { lesson: { title: "Present Perfect" } },
        },
        { type: "data-attachment", data: { filename: "essay.md", text: "Essay body" } },
        { type: "tool-broken", errorText: "boom" },
      ],
    };
    const text = messageText(message);
    expect(text).toContain("Урок готов.");
    expect(text).toContain('"level":"A2"');
    expect(text).toContain("Present Perfect");
    expect(text).toContain("Essay body");
    expect(text).toContain("boom");
  });

  it("не падает на несериализуемой части", () => {
    const cyclic: Record<string, unknown> = { type: "tool-cyclic" };
    cyclic.self = cyclic;
    expect(messageText({ role: "assistant", parts: [cyclic] })).not.toContain("tool-cyclic");
  });
});

describe("budgetForContext (AC-F1-3)", () => {
  it("без статуса — fallback-контекст минус резерв и доля запаса, с запасом до 16384", () => {
    expect(FALLBACK_CONTEXT_TOKENS).toBe(8192);
    expect(budgetForContext(null)).toBe(3481);
    expect(budgetForContext(undefined)).toBe(3481);
    expect(budgetForContext(null)).toBeLessThan(16384 - CONTEXT_RESERVE_TOKENS);
  });

  it("мусор вместо контекста не ломает бюджет", () => {
    expect(budgetForContext(0)).toBe(3481);
    expect(budgetForContext(-1)).toBe(3481);
    expect(budgetForContext(Number.NaN)).toBe(3481);
  });

  it("контекст сервера 16384 → бюджет истории ≤ 10.5k (system+tools+ответ влезают)", () => {
    // (16384 - 4096) * 0.85 = 10444: живой прогон с бюджетом 12288 давал
    // 17 234 токена в запросе и 400 от llama-server.
    expect(budgetForContext(16384)).toBe(10444);
    expect(budgetForContext(16384)).toBeLessThanOrEqual(10_500);
    expect(budgetForContext(8192)).toBe(3481);
  });
});

describe("fitHistoryToBudget (AC-F1-1)", () => {
  it("пустая история — пустой результат", () => {
    expect(fitHistoryToBudget([], { budgetTokens: 1000 })).toEqual([]);
  });

  it("фикстура ~18k токенов укладывается в бюджет, anchor/защищённое/свежее сохранены", () => {
    const history = longHistory();
    const budget = budgetForContext(16384);
    expect(estimateHistoryTokens(history)).toBeGreaterThan(16000);

    const protectedMessage = history[31];
    const fitted = fitHistoryToBudget(history, {
      budgetTokens: budget,
      protect: [protectedMessage],
    });

    expect(estimateHistoryTokens(fitted)).toBeLessThanOrEqual(budget);
    // Бюджет с запасом: 18k-история не может занять всё окно 16384.
    expect(estimateHistoryTokens(fitted)).toBeLessThanOrEqual(10_500);
    expect(fitted.length).toBeLessThan(history.length);
    // Первое user-сообщение (якорь) — на месте и не обрезано.
    expect(fitted[0].id).toBe("anchor");
    expect(messageText(fitted[0])).toContain("Аня");
    // Защищённое сообщение передано объектом — сохранено.
    expect(fitted.some((message) => message.id === protectedMessage.id)).toBe(true);
    // Самая свежая реплика тоже на месте.
    expect(fitted[fitted.length - 1]?.id).toBe(history[history.length - 1]?.id);
    // Середина выброшена, исходный порядок сохранён.
    const indices = fitted.map((message) => history.findIndex((item) => item.id === message.id));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
    expect(fitted.some((message) => message.id === "a2")).toBe(false);
  });

  it("защита по индексу работает так же", () => {
    const history = longHistory();
    const fitted = fitHistoryToBudget(history, {
      budgetTokens: 4000,
      protect: [history.length - 20],
    });
    expect(fitted.some((message) => message.id === history[history.length - 20].id)).toBe(true);
    expect(estimateHistoryTokens(fitted)).toBeLessThanOrEqual(4000);
  });

  it("сообщение больше бюджета обрезается с пометкой, а не теряется", () => {
    const huge = user(RUSSIAN_TEXT.repeat(10), "huge");
    const fitted = fitHistoryToBudget([huge], { budgetTokens: 500 });

    expect(fitted).toHaveLength(1);
    expect(estimateHistoryTokens(fitted)).toBeLessThanOrEqual(500);
    expect(messageText(fitted[0])).toContain(TRUNCATION_MARKER);
  });

  it("в маленькой истории ничего не режет", () => {
    const history = [
      user("Привет!", "u1"),
      assistant("Hello! How are you?", "a1"),
      user("Fine, thanks.", "u2"),
    ];
    expect(fitHistoryToBudget(history, { budgetTokens: 4000 })).toEqual(history);
  });

  it("не мутирует входную историю", () => {
    const history = longHistory();
    const snapshot = history.map((message) => messageText(message));
    fitHistoryToBudget(history, { budgetTokens: 2000 });
    expect(history.map((message) => messageText(message))).toEqual(snapshot);
  });
});

describe("tool-части в истории (F1 rework 3)", () => {
  it("оценка не ниже реальных токенов истории с JSON уроков", () => {
    const history = lessonHistory();
    // 6 уроков × ~6.8 КБ JSON = 40 983 симв. → 9 795 токенов на сервере.
    expect(history.map(messageText).join("\n")).toHaveLength(40_983);
    expect(estimateHistoryTokens(history)).toBeGreaterThanOrEqual(MEASURED_LESSON_HISTORY_TOKENS);
  });

  it("fitHistoryToBudget реально режет историю с tool-частями", () => {
    const history = lessonHistory();
    const budget = budgetForContext(16384);
    expect(estimateHistoryTokens(history)).toBeGreaterThan(budget);

    const fitted = fitHistoryToBudget(history, { budgetTokens: budget });

    expect(fitted.length).toBeLessThan(history.length);
    expect(estimateHistoryTokens(fitted)).toBeLessThanOrEqual(budget);
    expect(fitted[0].id).toBe("anchor");
  });

  it("обрезка сообщения выбрасывает JSON tool-части, а не оставляет их рядом с текстом", () => {
    const hugeToolMessage = lessonHistory()[2]; // assistant: text + урок на 6.8 КБ
    const fitted = fitHistoryToBudget([hugeToolMessage], { budgetTokens: 500 });

    expect(fitted).toHaveLength(1);
    expect(messageText(fitted[0])).toContain(TRUNCATION_MARKER);
    expect(estimateHistoryTokens(fitted)).toBeLessThanOrEqual(500);
  });
});
