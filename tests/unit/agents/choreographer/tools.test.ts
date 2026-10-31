import { describe, it, expect, vi, beforeEach } from "vitest";
import { toChatMessages } from "@/agents/choreographer/chatHistory";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import { grammarSchema } from "@/agents/choreographer/schemas";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import { LessonQualityError } from "@/lib/lessonQuality";
import { logger } from "@/lib/logger";

// startVocabulary вызывает LLM (generateText) и автосохраняет слова в словарь
// (saveVocabularyWords). Оба зависимостия мокаются на уровне модулей.
const generateTextMock = vi.hoisted(() => vi.fn());
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, generateText: generateTextMock };
});

const saveVocabularyWordsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/queries", () => ({
  saveVocabularyWords: saveVocabularyWordsMock,
}));

/**
 * Окно истории инструмента chat: MAX_CHAT_HISTORY = 10 последних сообщений.
 * Первое сообщение пользователя — якорь: в длинном чате оно должно оставаться
 * в окне, иначе репетитор «забывает» представление ученика (e2e mixed-20
 * падал на «What was my name?» дважды: модель отвечала «не знаю имени»).
 */

const MAX_WINDOW = 10;

function msg(id: string, role: "user" | "assistant", text: string): ChoreographerMessage {
  return { id, role, parts: [{ type: "text", text }] };
}

function dialog(n: number): ChoreographerMessage[] {
  const messages: ChoreographerMessage[] = [
    msg("m0", "user", "Здравствуйте! Меня зовут Дмитрий, я программист."),
  ];
  for (let i = 1; i < n; i++) {
    messages.push(msg(`m${i}`, i % 2 === 1 ? "assistant" : "user", `сообщение ${i}`));
  }
  return messages;
}

describe("toChatMessages: окно истории с якорем", () => {
  it("короткий чат: якорь не дублируется, окно целиком", () => {
    const messages = dialog(5);
    const result = toChatMessages(messages);
    expect(result).toHaveLength(5);
    expect(result[0]?.content).toContain("Дмитрий");
  });

  it("длинный чат: первое сообщение пользователя остаётся в окне", () => {
    const messages = dialog(30);
    const result = toChatMessages(messages);
    // Якорь + последние 10; якорь уже не входит в окно (m0 далеко от хвоста).
    expect(result).toHaveLength(1 + MAX_WINDOW);
    expect(result[0]?.content).toContain("Дмитрий");
    expect(result[1]?.content).toContain("сообщение 20");
    expect(result[result.length - 1]?.content).toContain("сообщение 29");
  });

  it("первое сообщение на границе окна не дублируется", () => {
    // m0 — первый элемент окна из 10 последних: якорь не нужен.
    const messages = dialog(MAX_WINDOW);
    const result = toChatMessages(messages);
    expect(result).toHaveLength(MAX_WINDOW);
    expect(result.filter((m) => m.content.includes("Дмитрий"))).toHaveLength(1);
  });

  it("сообщения без текста пропускаются, но якорь всё равно ставится первым", () => {
    const messages: ChoreographerMessage[] = [
      msg("m0", "user", "Меня зовут Дмитрий"),
      { id: "a0", role: "assistant", parts: [] },
      ...dialog(12).slice(1),
    ];
    const result = toChatMessages(messages);
    expect(result[0]?.content).toContain("Дмитрий");
    expect(result.every((m) => m.content.trim().length > 0)).toBe(true);
  });
});

// ─── Вложения: содержимое файла уходит в промпт модели ─────────────────

function attachmentMsg(parts: unknown[]): ChoreographerMessage {
  return { id: "att1", role: "user", parts } as unknown as ChoreographerMessage;
}

const attachmentPart = {
  type: "data-attachment",
  data: {
    filename: "essay.md",
    kind: "md",
    size: 538,
    text: "I think take a gap year is very usefulness.",
    truncated: false,
  },
};

describe("toChatMessages: вложения", () => {
  it("текст и вложение одного сообщения склеиваются в одну user-реплику", () => {
    const messages: ChoreographerMessage[] = [
      attachmentMsg([{ type: "text", text: "Проверь моё сочинение" }, attachmentPart]),
    ];
    const result = toChatMessages(messages);
    expect(result).toHaveLength(1);
    expect(result[0].role).toBe("user");
    expect(result[0].content).toContain("Проверь моё сочинение");
    expect(result[0].content).toContain("[Attached file: essay.md]");
    expect(result[0].content).toContain("very usefulness");
    expect(result[0].content).toContain("[/Attached file]");
  });

  it("сообщение только из вложения становится user-репликой с блоком", () => {
    const result = toChatMessages([attachmentMsg([attachmentPart])]);
    expect(result).toHaveLength(1);
    expect(result[0].role).toBe("user");
    expect(result[0].content).toContain("[Attached file: essay.md]");
  });

  it("два вложения в одном сообщении идут в одном блоке-реплике", () => {
    const second = {
      ...attachmentPart,
      data: { ...attachmentPart.data, filename: "notes.txt", text: "plain notes" },
    };
    const result = toChatMessages([attachmentMsg([attachmentPart, second])]);
    expect(result).toHaveLength(1);
    expect(result[0].content).toContain("[Attached file: essay.md]");
    expect(result[0].content).toContain("[Attached file: notes.txt]");
  });

  it("вложения ассистента не появляются: data-часть игнорируется", () => {
    const assistant = {
      id: "a1",
      role: "assistant",
      parts: [{ type: "text", text: "ok" }, attachmentPart],
    } as unknown as ChoreographerMessage;
    const result = toChatMessages([assistant]);
    expect(result).toHaveLength(1);
    expect(result[0].content).toBe("ok");
  });
});

// ─── startVocabulary: автосохранение слов в словарь (issue №13) ────────

interface ToolPart {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
}

/** Прогоняет execute генератора startVocabulary и собирает все yield-ы. */
async function runStartVocabulary(input: { topic: string; level?: string }) {
  const tools = makeChoreographerTools("local");
  const execute = tools.startVocabulary.execute as unknown as (
    args: { topic: string; level?: string },
    options: unknown,
  ) => AsyncGenerator<{ parts: ToolPart[] }>;
  const chunks: { parts: ToolPart[] }[] = [];
  for await (const chunk of execute(input, { toolCallId: "test", messages: [] })) {
    chunks.push(chunk);
  }
  return chunks;
}

// 8 слов, релевантных контексту темы "Present Perfect" (тема + описание —
// startVocabulary не получает текст грамматики): порог AC-F7-2 ≥8.
const vocabWords = [
  {
    word: "already",
    partOfSpeech: "adverb",
    translation: "уже",
    example: "I have already finished the task.",
  },
  {
    word: "just",
    partOfSpeech: "adverb",
    translation: "только что",
    example: "She has just called me.",
  },
  {
    word: "ever",
    partOfSpeech: "adverb",
    translation: "когда-либо",
    example: "Have you ever visited London?",
  },
  {
    word: "never",
    partOfSpeech: "adverb",
    translation: "никогда",
    example: "They have never seen the sea.",
  },
  {
    word: "yet",
    partOfSpeech: "adverb",
    translation: "ещё",
    example: "Has he finished yet?",
  },
  {
    word: "present",
    partOfSpeech: "noun",
    translation: "настоящее",
    example: "The present moment matters.",
  },
  {
    word: "perfect",
    partOfSpeech: "adjective",
    translation: "идеальный",
    example: "The plan seems perfect.",
  },
  {
    word: "past",
    partOfSpeech: "noun",
    translation: "прошлое",
    example: "The past cannot change.",
  },
];

// Валидный урок: программный гейт F6 (sanitizeGrammarLesson) отбрасывает
// битую грамматику, поэтому мок генерации обязан отдавать пригодный материал.
const grammarLesson = {
  title: "Present Perfect",
  subtitle: "Сегодня разберём связь прошлого с настоящим.",
  ruleSummary: "Формула: have/has + V3.",
  rules: [
    {
      label: "Утверждение",
      formula: "Subject + have/has + V3",
      explanation: "Перед причастием прошедшего времени стоит have или has.",
      examples: [
        { sentence: "I have finished the task.", translation: "Я закончил задачу." },
        { sentence: "She has left already.", translation: "Она уже ушла." },
      ],
    },
    {
      label: "Отрицание",
      formula: "Subject + have/has not + V3",
      explanation: "Частица not ставится между have и причастием.",
      examples: [
        { sentence: "We have not seen this film.", translation: "Мы не видели этот фильм." },
        { sentence: "He has not called yet.", translation: "Он ещё не позвонил." },
      ],
    },
    {
      label: "Вопрос",
      formula: "Have/Has + subject + V3?",
      explanation: "Вспомогательный глагол выходит в начало вопроса.",
      examples: [
        { sentence: "Have you read the book?", translation: "Ты прочитал книгу?" },
        { sentence: "Has she arrived?", translation: "Она приехала?" },
      ],
    },
  ],
  usageScenarios: [
    {
      situation: "Результат к настоящему",
      description: "Действие завершено, но важен его результат сейчас.",
      examples: [{ sentence: "I have lost my keys.", translation: "Я потерял ключи." }],
    },
    {
      situation: "Опыт в жизни",
      description: "Говорим о пережитом опыте без точной даты.",
      examples: [{ sentence: "They have visited London.", translation: "Они бывали в Лондоне." }],
    },
  ],
  memoryHook: "Present Perfect — мост из прошлого в сейчас.",
};

describe("startVocabulary: автосохранение в словарь", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    generateTextMock.mockResolvedValue({ output: { words: vocabWords } });
    saveVocabularyWordsMock.mockReset();
    saveVocabularyWordsMock.mockResolvedValue([]);
  });

  it("сохраняет сгенерированные слова с CEFR-уровнем урока", async () => {
    const chunks = await runStartVocabulary({ topic: "Present Perfect", level: "beginner" });

    expect(saveVocabularyWordsMock).toHaveBeenCalledTimes(1);
    const saved = saveVocabularyWordsMock.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(saved).toHaveLength(8);
    expect(saved[0]).toEqual({
      word: "already",
      cefrLevel: "A2",
      pos: "adverb",
      translation: "уже",
      example: "I have already finished the task.",
    });

    const vocabPart = chunks[0].parts.find((p) => p.type === "tool-generateVocabulary");
    expect(vocabPart?.output?.cefrLevel).toBe("A2");
    expect(vocabPart?.output?.words).toEqual(vocabWords);
  });

  it("без уровня урок считается intermediate и сохраняется как B1", async () => {
    await runStartVocabulary({ topic: "Present Perfect" });

    const saved = saveVocabularyWordsMock.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(saved.every((w) => w.cefrLevel === "B1")).toBe(true);
  });

  it("ошибка БД не ломает инструмент: карточка со словами всё равно возвращается", async () => {
    saveVocabularyWordsMock.mockRejectedValue(new Error("db unavailable"));

    const chunks = await runStartVocabulary({ topic: "Present Perfect" });

    expect(chunks).toHaveLength(1);
    const vocabPart = chunks[0].parts.find((p) => p.type === "tool-generateVocabulary");
    expect(vocabPart?.output?.words).toEqual(vocabWords);
    // инструмент завершился штатно (hidden-summary на месте), а не текстом об ошибке
    expect(chunks[0].parts.some((p) => p.type === "hidden-summary")).toBe(true);
    expect(chunks[0].parts.some((p) => p.type === "text" && /ошибка/i.test(p.text ?? ""))).toBe(
      false,
    );
  });

  it("битый словарь (ярлыки вместо слов) → degraded-карточка со словами как есть, без throw", async () => {
    generateTextMock.mockResolvedValue({
      output: {
        words: [
          { word: "do not", partOfSpeech: "verb", translation: "не", example: "I do not play." },
          {
            word: "does not",
            partOfSpeech: "verb",
            translation: "не",
            example: "She does not play.",
          },
          { word: "not", partOfSpeech: "adverb", translation: "не", example: "I do not play." },
          {
            word: "negative sentence",
            partOfSpeech: "noun",
            translation: "отрицание",
            example: "A negative sentence.",
          },
        ],
      },
    });

    const chunks = await runStartVocabulary({ topic: "Present Simple" });

    // Delivery-first (run-11): ярлыки отфильтрованы гейтом, но юнит не валят —
    // карточка отдаётся (пустая список слов), диагноз в qualityNotes.
    const part = chunks[0].parts.find((p) => p.type === "tool-generateVocabulary");
    expect(part).toBeDefined();
    const output = (part?.output ?? {}) as { words: unknown[]; degraded: boolean };
    expect(output.words).toHaveLength(0);
    expect(output.degraded).toBe(true);
    expect((output.qualityNotes as string[]).length).toBeGreaterThan(0);
    // нет шаблонного сообщения о сбое инструмента — только честный текст
    expect(textOf(chunks[0])).not.toMatch(/произошла ошибка/i);
    expect(saveVocabularyWordsMock).not.toHaveBeenCalled();
  });
});

// ─── toChatMessages: legacy-сообщения без массива parts ─────────────────
// Форма сообщений из колонки chats.messages JSON не валидируется при
// восстановлении из БД: итерация по отсутствующему parts кидала
// `TypeError: msg.parts is not iterable` (documented in src/agents/AGENTS.md).

describe("toChatMessages: сообщения без массива parts", () => {
  it("user-сообщение без parts не бросает TypeError и пропускается", () => {
    const legacy = { id: "l1", role: "user" } as unknown as ChoreographerMessage;
    let result: Array<{ role: string; content: string }> = [];
    expect(() => {
      result = toChatMessages([legacy]);
    }).not.toThrow();
    expect(result).toEqual([]);
  });

  it("assistant-сообщение без parts не бросает TypeError и пропускается", () => {
    const legacy = { id: "l2", role: "assistant" } as unknown as ChoreographerMessage;
    let result: Array<{ role: string; content: string }> = [];
    expect(() => {
      result = toChatMessages([legacy]);
    }).not.toThrow();
    expect(result).toEqual([]);
  });

  it("legacy-сообщения не ломают соседние валидные реплики", () => {
    const messages: ChoreographerMessage[] = [
      { id: "l3", role: "user" } as unknown as ChoreographerMessage,
      msg("m1", "user", "Hello"),
      { id: "l4", role: "assistant", parts: null } as unknown as ChoreographerMessage,
      msg("m2", "assistant", "Hi!"),
    ];
    const result = toChatMessages(messages);
    expect(result).toHaveLength(2);
    expect(result[0].content).toBe("Hello");
    expect(result[1].content).toBe("Hi!");
  });

  it("tool-chat с _tool generateChat не даёт реплики: мёртвая ветка удалена", () => {
    const message = {
      id: "t1",
      role: "assistant",
      parts: [
        {
          type: "tool-chat",
          state: "output-available",
          output: { _tool: "generateChat", text: "legacy flat reply" },
        },
      ],
    } as unknown as ChoreographerMessage;
    expect(toChatMessages([message])).toEqual([]);
  });

  it("tool-chat с output.parts по-прежнему разбирается на реплики", () => {
    const message = {
      id: "t2",
      role: "assistant",
      parts: [
        {
          type: "tool-chat",
          state: "output-available",
          output: { parts: [{ type: "text", text: "Hello from tool" }] },
        },
      ],
    } as unknown as ChoreographerMessage;
    const result = toChatMessages([message]);
    expect(result).toHaveLength(1);
    expect(result[0].content).toBe("Hello from tool");
  });
});

// ─── chat: пустая история и ошибки инфраструктуры ───────────────────────
// `getRecentMessages` может вернуть [] или историю, из которой toChatMessages
// не собрал ни одной реплики. Раньше модель вызывалась с пустыми messages,
// llama-server кидал `Invalid prompt: messages must not be empty`, и текст
// этой ошибки записывался в транскрипт как ответ репетитора — после чего
// становился историей для следующих ответов модели.

interface ChatArgs {
  context?: string;
  language?: "english" | "russian";
}

async function runChat(
  input: ChatArgs,
  getRecentMessages: () => ChoreographerMessage[],
): Promise<{ parts: ToolPart[] }[]> {
  const chatCallbacks = { getRecentMessages };
  const tools = makeChoreographerTools("local", chatCallbacks);
  const execute = tools.chat.execute as unknown as (
    args: ChatArgs,
    options: unknown,
  ) => AsyncGenerator<{ parts: ToolPart[] }>;
  const chunks: { parts: ToolPart[] }[] = [];
  for await (const chunk of execute(input, { toolCallId: "test", messages: [] })) {
    chunks.push(chunk);
  }
  return chunks;
}

function textOf(chunk: { parts: ToolPart[] }): string {
  return chunk.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text ?? "")
    .join("\n");
}

describe("chat: пустая история не роняет инструмент", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
  });

  it("пустой getRecentMessages → валидный фолбэк-ответ, модель не вызывается", async () => {
    const chunks = await runChat({ context: "greetings" }, () => []);

    expect(chunks).toHaveLength(1);
    const text = textOf(chunks[0]);
    expect(text.trim().length).toBeGreaterThan(0);
    expect(text).not.toMatch(/произошла ошибка/i);
    expect(text).not.toContain("Invalid prompt");
    expect(generateTextMock).not.toHaveBeenCalled();
    // форма ответа совпадает с обычной: hidden-summary на месте
    expect(chunks[0].parts.some((p) => p.type === "hidden-summary")).toBe(true);
  });

  it("история целиком из legacy-сообщений без parts → фолбэк, модель не вызывается", async () => {
    const legacy: ChoreographerMessage[] = [
      { id: "l1", role: "user" } as unknown as ChoreographerMessage,
      { id: "l2", role: "assistant" } as unknown as ChoreographerMessage,
    ];
    const chunks = await runChat({}, () => legacy);

    expect(generateTextMock).not.toHaveBeenCalled();
    expect(textOf(chunks[0]).trim().length).toBeGreaterThan(0);
  });

  it("ошибка инфраструктуры логируется, но не попадает в транскрипт как реплика", async () => {
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    generateTextMock.mockRejectedValue(new Error("Invalid prompt: messages must not be empty"));

    try {
      const chunks = await runChat({}, () => [msg("m0", "user", "Hello")]);

      expect(chunks).toHaveLength(1);
      expect(errorSpy).toHaveBeenCalled();
      const text = textOf(chunks[0]);
      expect(text.trim().length).toBeGreaterThan(0);
      expect(text).not.toContain("Invalid prompt");
      expect(text).not.toContain("messages must not be empty");
      expect(text).not.toMatch(/произошла ошибка/i);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

// ─── temperature: 0.2 на всех tool-side вызовах генерации ───────────────
// Без temperature генерация шла на дефолте llama-server (~0.8): модель
// «имитирует» вызов инструмента текстом. Единая константа —
// LOCAL_LLM_TEMPERATURE в src/agents/shared/model.ts.

async function runGenerator(
  execute: unknown,
  input: Record<string, unknown>,
): Promise<{ parts: ToolPart[] }[]> {
  const run = execute as (
    args: Record<string, unknown>,
    options: unknown,
  ) => AsyncGenerator<{ parts: ToolPart[] }>;
  const chunks: { parts: ToolPart[] }[] = [];
  for await (const chunk of run(input, { toolCallId: "test", messages: [] })) {
    chunks.push(chunk);
  }
  return chunks;
}

function expectTemperature02OnEveryCall(): void {
  expect(generateTextMock.mock.calls.length).toBeGreaterThan(0);
  for (const [options] of generateTextMock.mock.calls) {
    expect((options as Record<string, unknown>).temperature).toBe(0.2);
  }
}

describe("temperature: 0.2 на всех tool-side вызовах генерации", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
    saveVocabularyWordsMock.mockResolvedValue([]);
  });

  it("startLesson: вызовы grammar, vocabulary и quiz получают temperature 0.2", async () => {
    generateTextMock
      .mockResolvedValueOnce({ output: grammarLesson, text: "ok" })
      .mockResolvedValue({ output: { words: vocabWords }, text: "ok" });
    const tools = makeChoreographerTools("local");

    await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    expect(generateTextMock).toHaveBeenCalledTimes(3);
    expectTemperature02OnEveryCall();
  });

  it("startGrammar: вызов генерации получает temperature 0.2", async () => {
    generateTextMock.mockResolvedValue({ output: {} });
    const tools = makeChoreographerTools("local");

    // Тема вне справочника (P0-C): «Past Simple» теперь берёт проверенный
    // лист без вызова модели.
    await runGenerator(tools.startGrammar.execute, { topic: "Present Perfect" });

    expectTemperature02OnEveryCall();
  });

  it("startVocabulary: вызов генерации получает temperature 0.2", async () => {
    generateTextMock.mockResolvedValue({ output: { words: vocabWords } });
    const tools = makeChoreographerTools("local");

    await runGenerator(tools.startVocabulary.execute, { topic: "Present Perfect" });

    expectTemperature02OnEveryCall();
  });

  it("startQuiz: вызов генерации получает temperature 0.2", async () => {
    generateTextMock.mockResolvedValue({ output: {} });
    const tools = makeChoreographerTools("local");

    await runGenerator(tools.startQuiz.execute, { topic: "Articles" });

    expectTemperature02OnEveryCall();
  });

  it("createRoadmap: вызов генерации получает temperature 0.2", async () => {
    generateTextMock.mockResolvedValue({ output: { units: [] } });
    const tools = makeChoreographerTools("local");
    const execute = tools.createRoadmap.execute as unknown as (
      args: { goal: string; level: string },
      options: unknown,
    ) => Promise<unknown>;

    await execute(
      { goal: "подготовиться к B2", level: "intermediate" },
      { toolCallId: "test", messages: [] },
    );

    expectTemperature02OnEveryCall();
  });

  it("chat: ответ репетитора и анализ ошибок получают temperature 0.2", async () => {
    generateTextMock.mockResolvedValue({
      text: "Hello!",
      output: { hasErrors: false, errors: [], score: 100 },
    });
    const history = [msg("m0", "user", "Hello"), msg("m1", "assistant", "Hi!")];

    const chunks = await runChat({}, () => history);

    expect(chunks).toHaveLength(1);
    expect(generateTextMock).toHaveBeenCalledTimes(2);
    expectTemperature02OnEveryCall();
  });

  it("startRoleplay: вызов генерации получает temperature 0.2", async () => {
    generateTextMock.mockResolvedValue({ output: { title: "At a cafe", subtitle: "Ordering" } });
    const tools = makeChoreographerTools("local");

    await runGenerator(tools.startRoleplay.execute, { scenario: "ordering coffee" });

    expectTemperature02OnEveryCall();
  });

  it("startRoleplay: setting (легенда студента) доходит до промпта генерации", async () => {
    generateTextMock.mockResolvedValue({ output: { title: "At a cafe", subtitle: "Ordering" } });
    const tools = makeChoreographerTools("local");

    await runGenerator(tools.startRoleplay.execute, {
      scenario: "finding the way out of the airport",
      setting:
        "just arrived in China, standing at Beijing airport, needs to find the exit to the city",
    });

    expect(generateTextMock).toHaveBeenCalledTimes(1);
    const [options] = generateTextMock.mock.calls[0] as [{ prompt: string }];
    expect(options.prompt).toContain("just arrived in China, standing at Beijing airport");
    expect(options.prompt).toContain("STUDENT'S SETTING");
  });

  it("startRoleplay: без setting промпт не выдумывает блок STUDENT'S SETTING", async () => {
    generateTextMock.mockResolvedValue({ output: { title: "At a cafe", subtitle: "Ordering" } });
    const tools = makeChoreographerTools("local");

    await runGenerator(tools.startRoleplay.execute, { scenario: "ordering coffee" });

    const [options] = generateTextMock.mock.calls[0] as [{ prompt: string }];
    expect(options.prompt).not.toContain("STUDENT'S SETTING");
  });
});

// ─── F6 + delivery-first: гейт качества грамматики не валят юнит ─────────
// Приоритет человека (run-11): урок обязан доходить до конца. Гейт
// фильтрует и логирует (qualityNotes), но брак не превращается в сбой.

describe("startLesson: гейт качества грамматики (delivery-first)", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
    saveVocabularyWordsMock.mockResolvedValue([]);
  });

  function grammarCardOf(chunks: { parts: ToolPart[] }[]): Record<string, unknown> | undefined {
    const part = chunks
      .flatMap((chunk) => chunk.parts)
      .find((part) => part.type === "tool-generateGrammarLesson");
    return part?.output as Record<string, unknown> | undefined;
  }

  function vocabCardOf(chunks: { parts: ToolPart[] }[]): Record<string, unknown> | undefined {
    const part = chunks
      .flatMap((chunk) => chunk.parts)
      .find((part) => part.type === "tool-generateVocabulary");
    return part?.output as Record<string, unknown> | undefined;
  }

  it("0 валидных правил и нет reference → каркас темы, degraded, без throw", async () => {
    generateTextMock.mockResolvedValue({
      output: { ...grammarLesson, rules: [] },
      text: "ok",
    });
    const tools = makeChoreographerTools("local");

    const chunks = await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    // grammar×2 (repair) + vocabulary×2 (repair) + quiz, урок доставлен.
    expect(generateTextMock).toHaveBeenCalledTimes(5);
    const card = grammarCardOf(chunks);
    expect(card).toBeDefined();
    // Каркас валиден по grammarSchema (заполняются все обязательные поля).
    expect(() => grammarSchema.parse(card)).not.toThrow();
    expect(card?.degraded).toBe(true);
    expect((card?.qualityNotes as string[]).length).toBeGreaterThan(0);
    expect(textOf(chunks[0]!)).not.toMatch(/произошла ошибка/i);
  });

  it("1 валидное правило → лучшая попытка отдаётся (правило 1 < 3), degraded", async () => {
    const stripTranslations = (rule: (typeof grammarLesson)["rules"][number]) => ({
      ...rule,
      examples: rule.examples.map((example) => ({ ...example, translation: example.sentence })),
    });
    const oneRuleLesson = {
      ...grammarLesson,
      rules: [
        grammarLesson.rules[0],
        stripTranslations(grammarLesson.rules[1]),
        stripTranslations(grammarLesson.rules[2]),
      ],
    };
    generateTextMock
      .mockResolvedValueOnce({ output: oneRuleLesson, text: "ok" }) // grammar
      .mockResolvedValueOnce({ output: oneRuleLesson, text: "ok" }) // grammar repair
      .mockResolvedValueOnce({ output: { words: vocabWords } }) // vocabulary
      .mockResolvedValueOnce({ output: { questions: [] } }); // quiz
    const tools = makeChoreographerTools("local");

    const chunks = await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    expect(generateTextMock).toHaveBeenCalledTimes(4);
    const card = grammarCardOf(chunks);
    expect(card?.degraded).toBe(true);
    // Деградированная попытка с 1 правилом отдаётся целиком, без брака.
    expect(((card as { rules: unknown[] }).rules as unknown[]).length).toBe(1);
    const vocab = vocabCardOf(chunks);
    expect(vocab?.degraded).toBe(false);
    expect(textOf(chunks[0]!)).not.toMatch(/произошла ошибка/i);
  });

  it("1 слово лексики → урок отдаётся, карточка содержит 1 слово", async () => {
    generateTextMock
      .mockResolvedValueOnce({ output: grammarLesson, text: "ok" })
      .mockResolvedValue({ output: { words: [vocabWords[0]] } });
    const tools = makeChoreographerTools("local");

    const chunks = await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    // grammar + vocabulary + repair + quiz: слова отдаются как есть.
    expect(generateTextMock).toHaveBeenCalledTimes(4);
    const vocab = vocabCardOf(chunks);
    expect(vocab).toBeDefined();
    expect(((vocab as { words: unknown[] }).words as unknown[]).length).toBe(1);
    expect(vocab?.degraded).toBe(true);
    expect(textOf(chunks[0]!)).not.toMatch(/произошла ошибка/i);
  });

  it("первая генерация падает исключением → ровно один повтор всей попытки, урок отдаётся", async () => {
    generateTextMock
      .mockRejectedValueOnce(new Error("stage boom"))
      .mockRejectedValueOnce(new Error("stage boom")) // per-stage retry той же попытки
      .mockResolvedValueOnce({ output: grammarLesson, text: "ok" }) // попытка 2: grammar
      .mockResolvedValueOnce({ output: { words: vocabWords } }) // vocabulary
      .mockResolvedValueOnce({ output: { questions: [] } }); // quiz
    const tools = makeChoreographerTools("local");

    const chunks = await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    // Грамматика вызвана 3 раза (попытка 1 ×2, per-stage retry, + попытка 2).
    const grammarCalls = generateTextMock.mock.calls.filter(([options]) =>
      ((options as { prompt?: string }).prompt ?? "").includes("writing a grammar lesson"),
    );
    expect(grammarCalls).toHaveLength(3);
    const card = grammarCardOf(chunks);
    expect(card).toBeDefined();
    expect(card?.degraded).toBe(false);
    const vocab = vocabCardOf(chunks);
    expect(vocab?.degraded).toBe(false);
  });
});

// ─── F7 (AC-F7-2): repair-вызов при <8 валидных слов в лексике ──────────
// После гейта релевантности/лемм/кросс-тенса осталось меньше 8 слов —
// ровно ОДИН repair-вызов generation с допиской «дай 8–10 слов по теме».

const sixVocabWords = vocabWords.slice(0, 6);

describe("F7: repair лексики в startLesson при <8 валидных слов", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
    saveVocabularyWordsMock.mockResolvedValue([]);
  });

  it("6 валидных слов → один repair-вызов, второй ответ 8 слов → урок отдаётся", async () => {
    const tools = makeChoreographerTools("local");
    generateTextMock
      .mockResolvedValueOnce({ output: grammarLesson, text: "ok" })
      .mockResolvedValueOnce({ output: { words: sixVocabWords } })
      .mockResolvedValueOnce({ output: { words: vocabWords } })
      .mockResolvedValueOnce({ output: { questions: [] } }); // quiz

    const chunks = await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    // grammar + vocabulary + repair + quiz — ровно один диагностированный repair
    expect(generateTextMock).toHaveBeenCalledTimes(4);
    const repairPrompt = (generateTextMock.mock.calls[2]?.[0] as { prompt?: string }).prompt ?? "";
    expect(repairPrompt).toContain("8–10 слов");
    const vocabPart = chunks
      .flatMap((chunk) => chunk.parts)
      .find((part) => part.type === "tool-generateVocabulary");
    expect(vocabPart).toBeDefined();
    expect((vocabPart?.output as { words: unknown[] }).words).toHaveLength(8);
  });

  it("оба батча <8 валидных слов → слова отдаются как есть (degraded)", async () => {
    const tools = makeChoreographerTools("local");
    generateTextMock
      .mockResolvedValueOnce({ output: grammarLesson, text: "ok" })
      .mockResolvedValue({ output: { words: sixVocabWords } });

    const chunks = await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    // vocabulary + repair, quiz всё равно отрабатывает (вызова 4).
    expect(generateTextMock).toHaveBeenCalledTimes(4);
    const vocabPart = chunks
      .flatMap((chunk) => chunk.parts)
      .find((part) => part.type === "tool-generateVocabulary");
    expect(vocabPart).toBeDefined();
    const output = (vocabPart?.output ?? {}) as { words: unknown[]; degraded: boolean };
    expect(output.words).toHaveLength(6);
    expect(output.degraded).toBe(true);
  });
});

// ─── P0-C + delivery-first: baseline-ошибка отфильтровывается, урок дойдёт ─
// Детектор run-7 (src/lib/lessonFactCheck.ts) встроен в sanitizeGrammarLesson.
// После run-11 брак не валит юнит: гейт фильтрует испорченные записи, а если
// валидных правил не осталось — отдаёт каркас темы с диагнозом в qualityNotes.

describe("P0-C: baseline-ошибки в сгенерированном уроке", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
    saveVocabularyWordsMock.mockResolvedValue([]);
  });

  it("startGrammar: ложный запрет в ruleSummary → каркас с диагнозом, degraded", async () => {
    generateTextMock.mockResolvedValue({
      output: {
        ...grammarLesson,
        ruleSummary: "Отрицание: не говорите does not play, скажите doesn't play.",
      },
    });
    const tools = makeChoreographerTools("local");

    const chunks = await runGenerator(tools.startGrammar.execute, { topic: "Present Perfect" });

    // Грамматика вызвана ровно 2 раза: основной + один repair.
    expect(generateTextMock).toHaveBeenCalledTimes(2);
    const card = chunks
      .flatMap((chunk) => chunk.parts)
      .find((part) => part.type === "tool-generateGrammarLesson");
    expect(card).toBeDefined();
    const output = (card?.output ?? {}) as { degraded: boolean; qualityNotes: string[] };
    expect(output.degraded).toBe(true);
    expect(output.qualityNotes.join(" ")).toContain("забраковано");
    expect(textOf(chunks[0]!)).not.toMatch(/произошла ошибка/i);
  });

  it("startLesson: брак ruleSummary → урок доставляется каркасом, vocab/quiz продолжаются", async () => {
    generateTextMock.mockResolvedValue({
      output: {
        ...grammarLesson,
        ruleSummary: "Polite request переводится как «политический запрос».",
      },
    });
    const tools = makeChoreographerTools("local");

    const chunks = await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    const card = chunks
      .flatMap((chunk) => chunk.parts)
      .find((part) => part.type === "tool-generateGrammarLesson");
    expect(card).toBeDefined();
    const output = (card?.output ?? {}) as { degraded: boolean; title: string };
    expect(output.degraded).toBe(true);
    expect(output.title).toBe("Present Perfect");
    // Дальнейшие этапы не обрываются: карточку словаря и итоговую сводку — на месте.
    expect(chunks.flatMap((c) => c.parts).some((p) => p.type === "tool-generateVocabulary")).toBe(
      true,
    );
    expect(textOf(chunks[0]!)).not.toMatch(/произошла ошибка/i);
  });
});

// ─── Grammar repair (run-9) + delivery-first (run-11): один повтор с ────
// допиской; второй провал не валит урок — отдаётся каркас с диагнозом.
// run-9: все правила грамматики отбросил sanitize, removed[] никуда не
// сохранился, тост был недиагностируемым. Теперь первый провал проверки —
// ровно один repair-вызов с перечнем отбракованных записей; notes видны в
// tool-output (qualityNotes) tester'у и learner-mock.

/** Урок с латинскими «переводами»: проверка снимает все примеры → 0 правил. */
function grammarLessonWithLatinTranslations(): typeof grammarLesson {
  return {
    ...grammarLesson,
    rules: grammarLesson.rules.map((rule) => ({
      ...rule,
      examples: rule.examples.map((example) => ({
        ...example,
        translation: example.sentence,
      })),
    })),
  };
}

const grammarRepairSetup = () => {
  const tools = makeChoreographerTools("local");
  generateTextMock.mockReset();
  saveVocabularyWordsMock.mockReset();
  saveVocabularyWordsMock.mockResolvedValue([]);
  return tools;
};

describe("Grammar repair в startGrammar и startLesson (run-9)", () => {
  it("startGrammar: первый урок бракован → один repair → урок отдаётся, 2 вызова", async () => {
    const tools = grammarRepairSetup();
    generateTextMock
      .mockResolvedValueOnce({ output: grammarLessonWithLatinTranslations() })
      .mockResolvedValueOnce({ output: grammarLesson })
      .mockResolvedValue({ output: {} });

    const chunks = await runGenerator(tools.startGrammar.execute, { topic: "Present Perfect" });

    // Грамматика вызвана ровно 2 раза: основной + один repair.
    expect(generateTextMock).toHaveBeenCalledTimes(2);
    const repairPrompt = (generateTextMock.mock.calls[1]?.[0] as { prompt?: string }).prompt ?? "";
    expect(repairPrompt).toContain("## REPAIR");
    expect(repairPrompt).toContain("перевод без кириллицы");
    expect(repairPrompt).toContain("по-русски");
    const card = chunks
      .flatMap((chunk) => chunk.parts)
      .find((part) => part.type === "tool-generateGrammarLesson");
    expect(card).toBeDefined();
  });

  it("startLesson: repair только у грамматики, дальше идут vocabulary и quiz", async () => {
    const tools = grammarRepairSetup();
    generateTextMock
      .mockResolvedValueOnce({ output: grammarLessonWithLatinTranslations() })
      .mockResolvedValueOnce({ output: grammarLesson })
      .mockResolvedValueOnce({ output: { words: vocabWords } })
      .mockResolvedValueOnce({ output: { questions: [] } });

    const chunks = await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    expect(generateTextMock).toHaveBeenCalledTimes(4);
    // Два вызова грамматики по маркеру промпта грамматики; далее vocabulary и quiz.
    const grammarCalls = generateTextMock.mock.calls.filter(([options]) =>
      ((options as { prompt?: string }).prompt ?? "").includes("writing a grammar lesson"),
    );
    expect(grammarCalls).toHaveLength(2);
    const secondCall = (generateTextMock.mock.calls[1]?.[0] as { prompt?: string }).prompt ?? "";
    expect(secondCall).toContain("## REPAIR");
    const card = chunks
      .flatMap((chunk) => chunk.parts)
      .find((part) => part.type === "tool-generateGrammarLesson");
    expect(card).toBeDefined();
  });

  it("второй провал → каркас темы с диагнозом в qualityNotes (не throw)", async () => {
    const tools = grammarRepairSetup();
    generateTextMock.mockResolvedValue({ output: grammarLessonWithLatinTranslations() });

    const chunks = await runGenerator(tools.startGrammar.execute, { topic: "Present Perfect" });

    // Repair ровно один: третий вызов не делается.
    expect(generateTextMock).toHaveBeenCalledTimes(2);
    const card = chunks
      .flatMap((chunk) => chunk.parts)
      .find((part) => part.type === "tool-generateGrammarLesson");
    expect(card).toBeDefined();
    const output = (card?.output ?? {}) as { degraded: boolean; qualityNotes: string[] };
    expect(output.degraded).toBe(true);
    expect(output.qualityNotes.join(" ")).toContain("перевод без кириллицы");
  });

  it("первый sanitize прошёл → repair не выполняется", async () => {
    const tools = grammarRepairSetup();
    generateTextMock
      .mockResolvedValueOnce({ output: grammarLesson })
      .mockResolvedValueOnce({ output: { words: vocabWords } })
      .mockResolvedValueOnce({ output: { questions: [] } });

    await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    // grammar + vocabulary + quiz, без repair-вызова.
    expect(generateTextMock).toHaveBeenCalledTimes(3);
    for (const [options] of generateTextMock.mock.calls) {
      expect((options as { prompt?: string }).prompt ?? "").not.toContain("## REPAIR");
    }
  });
});

// ─── Мёртвые облачные остатки: bedrockIgnore / structuredOutputs ────────
// @ai-sdk/openai-compatible, направленный на 127.0.0.1, их не читает.

describe("облачные providerOptions не передаются в генерацию", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
    saveVocabularyWordsMock.mockResolvedValue([]);
  });

  it("ни один вызов generateText не несёт providerOptions", async () => {
    generateTextMock
      .mockResolvedValueOnce({ output: grammarLesson, text: "ok" })
      .mockResolvedValue({
        output: { words: vocabWords, units: [], title: "Cafe", subtitle: "Ordering" },
        text: "ok",
      });
    const tools = makeChoreographerTools("local", {
      getRecentMessages: () => [msg("m0", "user", "Hello")],
    });

    await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });
    await runGenerator(tools.startRoleplay.execute, { scenario: "ordering coffee" });
    await runGenerator(tools.chat.execute, {});

    expect(generateTextMock.mock.calls.length).toBeGreaterThan(0);
    for (const [options] of generateTextMock.mock.calls) {
      expect((options as Record<string, unknown>).providerOptions).toBeUndefined();
    }
  });
});

// ─── customPrompt (промт папки) влияет на ответ ─────────────────────────
// Промт папки НЕ идёт в инструкции роутера (см. agent.test.ts) — он должен
// попадать в системный промпт инструмента chat и в генераторы урока/квиза/
// ролеплея, чтобы реально влиять на содержание ответа.

describe("customPrompt влияет на содержание ответа", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveVocabularyWordsMock.mockReset();
    saveVocabularyWordsMock.mockResolvedValue([]);
  });

  async function runChatWithPrompt(
    prompt: string | undefined,
    input: ChatArgs = {},
  ): Promise<{ parts: ToolPart[] }[]> {
    const tools = makeChoreographerTools(
      "local",
      { getRecentMessages: () => [msg("m0", "user", "Hello")] },
      undefined,
      prompt,
    );
    const execute = tools.chat.execute as unknown as (
      args: ChatArgs,
      options: unknown,
    ) => AsyncGenerator<{ parts: ToolPart[] }>;
    const chunks: { parts: ToolPart[] }[] = [];
    for await (const chunk of execute(input, { toolCallId: "test", messages: [] })) {
      chunks.push(chunk);
    }
    return chunks;
  }

  function chatSystemOf(): string {
    const call = generateTextMock.mock.calls.find(
      ([options]) => typeof (options as Record<string, unknown>).system === "string",
    );
    expect(call).toBeDefined();
    return (call![0] as Record<string, unknown>).system as string;
  }

  it("chat: системный промпт содержит промт папки", async () => {
    generateTextMock.mockResolvedValue({
      text: "Hi",
      output: { hasErrors: false, errors: [], score: 100 },
    });

    await runChatWithPrompt("Always use British English");

    expect(chatSystemOf()).toContain("Always use British English");
  });

  it("chat: без промта папки заголовок не появляется", async () => {
    generateTextMock.mockResolvedValue({
      text: "Hi",
      output: { hasErrors: false, errors: [], score: 100 },
    });

    await runChatWithPrompt(undefined);

    expect(chatSystemOf()).not.toContain("CUSTOM INSTRUCTIONS FOR THIS CHAT");
  });

  it("startLesson: промт папки доходит до генераторов урока", async () => {
    generateTextMock
      .mockResolvedValueOnce({ output: grammarLesson, text: "ok" })
      .mockResolvedValue({ output: { words: vocabWords }, text: "ok" });
    const tools = makeChoreographerTools(
      "local",
      undefined,
      undefined,
      "Focus on speaking practice",
    );

    await runGenerator(tools.startLesson.execute, { topic: "Present Perfect" });

    expect(generateTextMock.mock.calls.length).toBeGreaterThan(0);
    for (const [options] of generateTextMock.mock.calls) {
      expect((options as Record<string, unknown>).prompt).toContain("Focus on speaking practice");
    }
  });
});
