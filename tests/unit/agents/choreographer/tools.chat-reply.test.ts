import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import type { CorrectionEvent } from "@/agents/choreographer/tools";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import { budgetForContext, estimateHistoryTokens } from "@/lib/llm/contextBudget";

/**
 * Реплика chat на выходе инструмента (validation-1, findings 1 и 5):
 *  - пост-фильтр «ровно один вопрос» применяется к тексту ответа тьютора;
 *  - пустая реплика ученика отличается от падения разбора: prompt-вызов
 *    не делается вовсе, и onCorrections не вызывается.
 */

const generateTextMock = vi.hoisted(() => vi.fn());
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, generateText: generateTextMock };
});

const saveErrorEventsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/queries", () => ({
  saveVocabularyWords: vi.fn(),
  saveErrorEvents: saveErrorEventsMock,
}));

interface ToolPart {
  type: string;
  text?: string;
}

interface ChatArgs {
  context?: string;
  language?: "english" | "russian";
}

function msg(id: string, role: "user" | "assistant", text: string): ChoreographerMessage {
  return { id, role, parts: [{ type: "text", text }] };
}

/** chat вызывает generateText дважды: ответ (system) + разбор ошибок (prompt). */
function stubChatCalls({ reply }: { reply: string }) {
  generateTextMock.mockImplementation((options: Record<string, unknown>) => {
    if (typeof options.system === "string") return Promise.resolve({ text: reply });
    return Promise.reject(new Error("model busy"));
  });
}

async function runChat(
  input: ChatArgs,
  history: () => ChoreographerMessage[],
  onCorrections?: (events: CorrectionEvent[]) => void,
  contextTokens?: number,
): Promise<{ parts: ToolPart[] }[]> {
  const tools = makeChoreographerTools("local", {
    getRecentMessages: history,
    getContextTokens: () => contextTokens ?? null,
    onCorrections,
  });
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

describe("chat: реплика тьютора на выходе инструмента", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    saveErrorEventsMock.mockReset();
  });

  it("пост-фильтр демотирует риторику, не удаляя текст (rework-4)", async () => {
    stubChatCalls({
      reply:
        "Great topic too. And honestly, the best part? So, what's one small thing you've tried about English lately? (Like a phrase, a mistake?)",
    });

    const chunks = await runChat({}, () => [msg("m1", "user", "I like travelling a lot")]);
    const text = chunks.flatMap((c) => c.parts).find((p) => p.type === "text")?.text ?? "";

    expect(text).toBe(
      "Great topic too. And honestly, the best part. So, what's one small thing you've tried about English lately? (Like a phrase, a mistake.)",
    );
  });

  it("пустая реплика ученика: разбор не стартует, onCorrections не зовётся (finding 5)", async () => {
    // Путь ветки `lastUserMessage.trim() === ""`: без user-реплики в истории
    // (whitespace-сообщение ученика toChatMessages отфильтровывает целиком).
    stubChatCalls({ reply: "Ready when you are!" });

    const onCorrections = vi.fn();
    const chunks = await runChat({}, () => [msg("a1", "assistant", "Hello there")], onCorrections);

    // Отличие от падения разбора: prompt-вызов модели не ДЕЛАЛСЯ вовсе —
    // generateText был ровно один (ответ с system).
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(onCorrections).not.toHaveBeenCalled();
    // Ответ тьютора при этом нормальный.
    const text = chunks.flatMap((c) => c.parts).find((p) => p.type === "text")?.text ?? "";
    expect(text).toContain("Ready when you are!");
  });
});

/**
 * F1 rework: инструмент `chat` собирает свой запрос сам, поэтому транспортный
 * бюджет до него не доходил — 10 сообщений урока (~18k токенов) давали
 * `exceeds the available context size`. Здесь проверяется именно собранный
 * инструментом запрос к модели.
 */
describe("chat: бюджет истории инструмента (F1 rework)", () => {
  /** Реплика ~1900 токенов: 110 повторов фразы ~70 латинских символов / 4. */
  const BIG = "The student practises English every day and reviews the lesson notes. ".repeat(110);

  function bigHistory(): ChoreographerMessage[] {
    const messages: ChoreographerMessage[] = [
      msg("anchor", "user", "My name is Alex, I work in banking and learn English for trips."),
    ];
    for (let i = 0; i < 10; i++) {
      messages.push(
        i % 2 === 0
          ? msg(`a${i}`, "assistant", `${BIG} Lesson ${i}.`)
          : msg(`u${i}`, "user", `${BIG} Answer ${i}.`),
      );
    }
    return messages;
  }

  beforeEach(() => {
    generateTextMock.mockReset();
    saveErrorEventsMock.mockReset();
    stubChatCalls({ reply: "Nice answer!" });
  });

  it("история ~18k токенов усекается до бюджета, якорь и свежая реплика целы", async () => {
    const history = bigHistory();
    expect(estimateHistoryTokens(history)).toBeGreaterThan(18_000);
    const contextTokens = 16_384;
    const budget = budgetForContext(contextTokens);

    await runChat({}, () => history, undefined, contextTokens);

    const call = generateTextMock.mock.calls.find(
      ([options]) => typeof (options as { system?: unknown }).system === "string",
    );
    expect(call).toBeDefined();
    const sent = (call?.[0] as { messages: Array<{ role: string; content: string }> }).messages;

    // В модель уходит не больше бюджета — иначе llama-server снова отдаст 400.
    expect(estimateHistoryTokens(sent)).toBeLessThanOrEqual(budget);
    // Середина выброшена, а не отправлена целиком.
    expect(sent.length).toBeLessThan(history.length);
    // Якорь диалога (кто ученик) сохранён.
    expect(sent[0].content).toContain("My name is Alex");
    // Текущая реплика ученика не потеряна.
    expect(sent[sent.length - 1]?.content).toContain("Answer 9");
  });
});
