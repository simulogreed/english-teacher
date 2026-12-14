import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { llmGenerateObject, generateRoleplayResponse } from "@/lib/llm/client";
import { generateObject, generateText } from "ai";
import { LLM_REQUEST_TIMEOUT_MS, LlmRequestTimeoutError } from "@/lib/llm/requestTimeout";
import { classifyLlmFailure, describeLlmFailure } from "@/lib/llm/failureMessage";

// Реальный модуль нужен заодно для LOCAL_LLM_TEMPERATURE: клиент берёт
// температуру из общей константы, а createModel остаётся моком.
vi.mock("@/agents/shared/model", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/agents/shared/model")>();
  return {
    ...actual,
    createModel: vi.fn((modelId: string) => ({ modelId })),
  };
});

vi.mock("ai", async () => {
  const actual = await vi.importActual("ai");
  return {
    ...(actual as object),
    generateObject: vi.fn(),
    generateText: vi.fn(),
  };
});

const mockedGenerateObject = vi.mocked(generateObject);
const mockedGenerateText = vi.mocked(generateText);

// Валидный listening-блок для текстового пути fallback.
const validListeningBlock = {
  block_type: "lecture",
  audio: {
    title: "Photosynthesis",
    duration_sec: 180,
    speakers: [
      { id: "s1", name: "Professor Hale", voice_hint: "male" },
      { id: "s2", name: "Student", voice_hint: "female" },
    ],
    transcript: Array.from({ length: 8 }, (_, i) => ({
      speaker_id: i % 2 === 0 ? "s1" : "s2",
      text: `Utterance number ${i + 1} about photosynthesis and cell energy.`,
      timestamp_s: i * 12,
    })),
  },
  // Вопросы — по схеме toeflListeningQuestionSchema: ровно 4 варианта
  // ответа, correct_ids и select_count. Раньше фикстура была «на
  // глаз» (2 варианта, поле correct вместо correct_ids) — и проходила
  // только потому, что текстовый путь проверял лишь наличие транскрипта.
  questions: Array.from({ length: 6 }, (_, i) => ({
    question_id: `q${i + 1}`,
    question_type: "detail",
    stem: `Question ${i + 1}?`,
    replay_snippet: null,
    options: [
      { id: "A", text: "Option A" },
      { id: "B", text: "Option B" },
      { id: "C", text: "Option C" },
      { id: "D", text: "Option D" },
    ],
    correct_ids: ["A"],
    select_count: 1,
    table: null,
    explanation: "Because.",
  })),
};

describe("llmGenerateObject", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("toeflListeningBlockSchema goes through native generateObject, not the text path", async () => {
    mockedGenerateObject.mockResolvedValue({ object: validListeningBlock } as never);

    const result = await llmGenerateObject(
      "local",
      "toeflListeningBlockSchema",
      "prompt",
      "system",
    );

    expect(mockedGenerateObject).toHaveBeenCalledTimes(1);
    expect(mockedGenerateText).not.toHaveBeenCalled();
    expect(result).toEqual(validListeningBlock);
  });

  it("native path passes temperature 0.2", async () => {
    mockedGenerateObject.mockResolvedValue({ object: validListeningBlock } as never);

    await llmGenerateObject("local", "toeflListeningBlockSchema", "prompt", "system");

    const call = mockedGenerateObject.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(call.temperature).toBe(0.2);
  });

  it("text path injects the Zod schema JSON skeleton into the system prompt", async () => {
    mockedGenerateObject.mockRejectedValue(new Error("grammar failure"));
    mockedGenerateText.mockResolvedValue({ text: JSON.stringify(validListeningBlock) } as never);

    await llmGenerateObject("local", "toeflListeningBlockSchema", "prompt", "system");

    expect(mockedGenerateText).toHaveBeenCalledTimes(1);
    const call = mockedGenerateText.mock.calls[0]?.[0] as Record<string, unknown>;
    const system = call.system as string;
    // Скелет называет точные поля схемы, которых раньше не было в промпте.
    expect(system).toContain('"audio"');
    expect(system).toContain('"transcript"');
    expect(system).toContain('"block_type"');
    expect(system).toContain('"questions"');
    expect(call.temperature).toBe(0.2);
  });

  it("text path without a Zod schema keeps the generic format rule", async () => {
    mockedGenerateText.mockResolvedValue({
      text: JSON.stringify({ speaking_question: "Describe a person" }),
    } as never);

    await llmGenerateObject("local", "speakingBlockSchema", "prompt", "system");

    expect(mockedGenerateText).toHaveBeenCalledTimes(1);
    const call = mockedGenerateText.mock.calls[0]?.[0] as Record<string, unknown>;
    const system = call.system as string;
    expect(system).toContain("EXACT field names shown above");
    expect(system).not.toContain('"audio"');
  });

  it("flat response without audio.transcript still throws the validation error", async () => {
    mockedGenerateObject.mockRejectedValue(new Error("grammar failure"));
    mockedGenerateText.mockResolvedValue({
      text: JSON.stringify({
        block_type: "lecture",
        transcript: ["a", "b"],
        questions: [],
      }),
    } as never);

    await expect(
      llmGenerateObject("local", "toeflListeningBlockSchema", "prompt", "system"),
    ).rejects.toThrow("LLM response missing audio.transcript array");
  });

  it("markdown code fences are stripped before parsing", async () => {
    mockedGenerateText.mockResolvedValue({
      text: "```json\n" + JSON.stringify({ speaking_question: "Q?" }) + "\n```",
    } as never);

    const result = await llmGenerateObject("local", "speakingBlockSchema", "p", "s");
    expect(result).toEqual({ speaking_question: "Q?" });
  });

  it("P1-3: translation JSON без paragraphs не отклоняется на текстовом пути", async () => {
    const pack = {
      sentences: [
        { ru: "Она работает тут.", en: "She works here." },
        { ru: "Мы говорим по-русски.", en: "We speak Russian." },
        { ru: "Он читает книгу.", en: "He reads a book." },
        { ru: "Дети любят чай.", en: "The children love tea." },
      ],
    };
    mockedGenerateObject.mockRejectedValue(new Error("grammar failure"));
    mockedGenerateText.mockResolvedValue({ text: JSON.stringify(pack) } as never);

    const result = await llmGenerateObject("local", "translationSentencesSchema", "p", "s");
    expect(result).toEqual(pack); // раньше здесь падало «missing paragraphs array»
  });

  it("P1-3: translationCheck JSON без paragraphs не отклоняется на текстовом пути", async () => {
    const check = {
      results: [{ isCorrect: true, corrected: "She works here.", comment: "Верно" }],
    };
    mockedGenerateObject.mockRejectedValue(new Error("grammar failure"));
    mockedGenerateText.mockResolvedValue({ text: JSON.stringify(check) } as never);

    const result = await llmGenerateObject("local", "translationCheckSchema", "p", "s");
    expect(result).toEqual(check);
  });

  // AC-F3-8: reader-схемы идут нативным structured output, не текстовым путём.
  const validReaderPlan = {
    title: "The Missing Letter",
    blurb: "A quiet town and one lost letter.",
    people: [
      { name: "Anna", role: "teacher" },
      { name: "Marta", role: "librarian" },
    ],
    chapters: Array.from({ length: 8 }, (_, i) => ({
      number: i + 1,
      title: `Chapter ${i + 1}`,
      summary: `Anna follows clue ${i + 1}.`,
    })),
  };
  const validReaderChapter = {
    title: "The Letter",
    summary: "Anna finds a letter.",
    glossary: Array.from({ length: 8 }, (_, i) => ({
      word: `word${i}`,
      translation: `перевод ${i}`,
    })),
    questions: [
      { question: "Who found it?", answer: "Anna.", evidence: "Anna finds a letter." },
      { question: "What is it?", answer: "A letter.", evidence: "Anna finds a letter." },
    ],
  };
  const validReaderAfterReading = {
    gapFill: Array.from({ length: 4 }, (_, i) => ({
      sentence: `Sentence ___ ${i}.`,
      answer: "word",
      evidence: "Sentence word.",
    })),
    matching: Array.from({ length: 4 }, (_, i) => ({
      left: `Left ${i}`,
      right: `Right ${i}`,
      evidence: "Sentence word.",
    })),
    discussion: [
      { question: "Why?", answer: "Because.", evidence: "Sentence word." },
      { question: "How?", answer: "Like that.", evidence: "Sentence word." },
    ],
  };
  const readerSchemas: [string, object][] = [
    ["readerPlanSchema", validReaderPlan],
    ["readerChapterJsonSchema", validReaderChapter],
    ["readerAfterReadingSchema", validReaderAfterReading],
  ];

  it.each(readerSchemas)(
    "%s идёт нативным generateObject (AC-F3-8)",
    async (schemaName, payload) => {
      mockedGenerateObject.mockResolvedValue({ object: payload } as never);

      const result = await llmGenerateObject("local", schemaName, "p", "s");

      expect(result).toEqual(payload);
      expect(mockedGenerateObject).toHaveBeenCalledTimes(1);
      expect(mockedGenerateText).not.toHaveBeenCalled();
    },
  );

  // AC-F3-5: JSON главы не требует `paragraphs[]` — текст главы приходит
  // отдельным вызовом.
  it("AC-F3-5: readerChapterJsonSchema без paragraphs проходит нативный путь", async () => {
    mockedGenerateObject.mockResolvedValue({ object: validReaderChapter } as never);

    const result = await llmGenerateObject("local", "readerChapterJsonSchema", "p", "s");

    expect(result).toEqual(validReaderChapter);
    expect(result).not.toHaveProperty("paragraphs");
    expect(mockedGenerateText).not.toHaveBeenCalled();
  });

  // AC-F3-8: 4B иногда отдаёт незакавыченные значения (`"title": The Book’s Cover`).
  // Нативный путь упал → текстовый fallback чинит JSON и проходит validateParsed.
  it("AC-F3-8: текстовый fallback чинит незакавыченное значение", async () => {
    const chapters = Array.from(
      { length: 8 },
      (_, i) =>
        `    {"number": ${i + 1}, "title": ${i === 0 ? "The Book’s Cover" : `"Chapter ${i + 1}"`}, "summary": "Anna follows clue ${i + 1}."}`,
    ).join(",\n");
    const broken = `{
  "title": "The Missing Book",
  "blurb": "A quiet town.",
  "people": [{"name": "Anna", "role": "teacher"}, {"name": "Marta", "role": "librarian"}],
  "chapters": [
${chapters}
  ]
}`;
    mockedGenerateObject.mockRejectedValue(new Error("grammar failure"));
    mockedGenerateText.mockResolvedValue({ text: broken } as never);

    const result = await llmGenerateObject<{
      title: string;
      people: unknown[];
      chapters: { title: string }[];
    }>("local", "readerPlanSchema", "p", "s");

    expect(mockedGenerateObject).toHaveBeenCalledTimes(1);
    expect(mockedGenerateText).toHaveBeenCalledTimes(1);
    expect(result.title).toBe("The Missing Book");
    expect(result.people).toHaveLength(2);
    expect(result.chapters).toHaveLength(8);
    expect(result.chapters[0].title).toBe("The Book’s Cover");
  });

  it("непочиняемый JSON бросает внятную ошибку", async () => {
    mockedGenerateText.mockResolvedValue({ text: "}{" } as never);

    await expect(llmGenerateObject("local", "speakingBlockSchema", "p", "s")).rejects.toThrow(
      "LLM response is not valid JSON",
    );
  });

  it("вопрос с ОДНИМ вариантом ответа отбрасывается даже после ремонта", async () => {
    // Реальный случай с локальной моделью: ответ обрывается, jsonrepair
    // «закрывает» его в объект с вопросом, у которого ОДИН вариант ответа
    // вместо четырёх. Такой материал ломал экран вопросов ученика.
    mockedGenerateText.mockResolvedValue({
      text: '{"questions":[{"type":"basic","options":["A","B","C"],',
    } as never);

    await expect(llmGenerateObject("local", "toeflPassageSchema", "p", "s")).rejects.toThrow(
      "must have exactly 4 options",
    );
  });

  it("незакрытый массив options чинится и проходит смысловую проверку", async () => {
    // Реальный случай с локальной моделью: 7 массивов options и один "]".
    // jsonrepair закрывает их корректно — ответ пригоден, и ремонт
    // проходит смысловую валидацию (10 вопросов, по 4 варианта).
    const questions = Array.from({ length: 10 }, (_, i) => ({
      type: i === 7 ? "vocabulary" : i === 8 ? "insert" : i === 9 ? "proseSummary" : "basic",
      questionNumber: i + 1,
      question: `Question ${i + 1}?`,
      options: ["A1", "B2", "C3", "D4"],
      correctIndex: 0,
      ...(i === 7 ? { word: "w" } : {}),
      ...(i === 8
        ? {
            sentenceToInsert: "s",
            options: [{ position: "A", description: "a" }],
            correctPosition: "A",
          }
        : {}),
      ...(i === 9
        ? {
            introSentence: "i",
            options: [{ id: "A", text: "a" }],
            correctAnswers: ["A"],
          }
        : {}),
    }));
    // Рвём JSON на середине — как это делает локальная модель.
    const broken = JSON.stringify({ questions }).replace(
      /"options":\["A1","B2","C3","D4"\],/g,
      '"options":["A1","B2","C3","D4",',
    );
    mockedGenerateText.mockResolvedValue({ text: broken } as never);

    // Ремонт jsonrepair может склеить массивы — и тогда вариантов
    // окажется 6 вместо 4. Именно смысловая проверка отсекает такой
    // ответ: материал с 6 вариантами ломал бы экран вопросов.
    await expect(llmGenerateObject("local", "toeflPassageSchema", "p", "s")).rejects.toThrow(
      "must have exactly 4 options",
    );
  });

  it("обрезанный по лимиту токенов ответ отбрасывается", async () => {
    mockedGenerateText.mockResolvedValue({
      text: '{"title":"ok"}',
      finishReason: "length",
    } as never);

    await expect(llmGenerateObject("local", "toeflPassageSchema", "p", "s")).rejects.toThrow(
      "truncated by the",
    );
  });

  it("readerChapterJsonSchema отклоняет глоссарий вне 8-12 (validateParsed работает)", async () => {
    const chapter = {
      ...validReaderChapter,
      glossary: validReaderChapter.glossary.slice(0, 7),
    };
    mockedGenerateObject.mockRejectedValue(new Error("grammar failure"));
    mockedGenerateText.mockResolvedValue({ text: JSON.stringify(chapter) } as never);

    await expect(llmGenerateObject("local", "readerChapterJsonSchema", "p", "s")).rejects.toThrow(
      "invalid glossary array (expected 8-12)",
    );
  });
});

describe("generateRoleplayResponse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("передаёт temperature 0.2 в generateText (не дефолт llama-server)", async () => {
    mockedGenerateText.mockResolvedValue({ text: "{}", output: null } as never);

    await generateRoleplayResponse("local", [{ role: "user", content: "Hi!" }], "Ты — бариста.");

    expect(mockedGenerateText).toHaveBeenCalledTimes(1);
    const call = mockedGenerateText.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(call.temperature).toBe(0.2);
    expect(call.providerOptions).toBeUndefined();
  });
});

/**
 * Дедлайн ответа персонажа (LLM_REQUEST_TIMEOUT_MS): зависший llama-server
 * раньше оставлял рольплей в состоянии «печатает…» навсегда. Stop пользователя
 * при этом обязан оставаться AbortError — таймаут его не подменяет.
 */
describe("generateRoleplayResponse: дедлайн запроса", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("зависший generateText обрывается дедлайном, а не висит вечно", async () => {
    mockedGenerateText.mockImplementation(() => new Promise<never>(() => {}));
    // Обработчик вешается ДО продвижения таймера — иначе rejection станет unhandled.
    const pending = generateRoleplayResponse(
      "local",
      [{ role: "user", content: "Hi!" }],
      "Ты — бариста.",
    ).then(
      () => null,
      (error: unknown) => error,
    );

    await vi.advanceTimersByTimeAsync(LLM_REQUEST_TIMEOUT_MS + 1000);

    const error = await pending;
    expect(error).toBeInstanceOf(LlmRequestTimeoutError);
    expect(classifyLlmFailure(error)).toBe("timeout");
    expect(describeLlmFailure(error)).toMatch(/не ответила/i);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("Stop пользователя — не таймаут: остаётся AbortError", async () => {
    const ctrl = new AbortController();
    // generateText реагирует на abortSignal — здесь слушаем сигнал пользователя
    // напрямую, мок не знает про compose внутри клиента.
    mockedGenerateText.mockImplementation(
      () =>
        new Promise<never>((_, reject) => {
          ctrl.signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    const pending = generateRoleplayResponse(
      "local",
      [{ role: "user", content: "Hi!" }],
      "Ты — бариста.",
      ctrl.signal,
    ).then(
      () => null,
      (error: unknown) => error,
    );

    ctrl.abort();

    const error = await pending;
    expect(error).not.toBeInstanceOf(LlmRequestTimeoutError);
    expect((error as Error).name).toBe("AbortError");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("успешный ответ снимает дедлайн — поздний таймер не стреляет", async () => {
    mockedGenerateText.mockResolvedValue({ text: "{}", output: null } as never);

    const result = await generateRoleplayResponse(
      "local",
      [{ role: "user", content: "Hi!" }],
      "Ты — бариста.",
    );

    expect(result.text).toBe("{}");
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(LLM_REQUEST_TIMEOUT_MS * 2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
