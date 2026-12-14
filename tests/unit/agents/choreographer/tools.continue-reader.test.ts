import { describe, expect, it, vi, beforeEach } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import type { ContinueReaderResult } from "@/lib/reader/continueReader";

/**
 * Инструмент continueReader: следующая глава существующей книги.
 * Выбор книги/генерация/сохранение проверяются в continueReader.test.ts;
 * здесь — контракт tool-output, карточка и событие обновления UI.
 */

const continueReaderBookMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reader/continueReader", () => ({
  continueReaderBook: continueReaderBookMock,
  ReaderContinueError: class ReaderContinueError extends Error {},
}));

interface ToolPart {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
  state?: string;
}

const RESULT: ContinueReaderResult = {
  readerId: "reader-1",
  title: "The Missing Letter",
  level: "B1",
  chapterCount: 8,
  currentChapter: 2,
  chapterNumber: 2,
  chapterTitle: "The Second Clue",
  completed: false,
  qualityWarnings: [],
};

async function runContinueReader(
  input: { readerId?: string; title?: string },
  chatId?: string | null,
) {
  const tools = makeChoreographerTools(
    "local",
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    chatId !== undefined ? () => chatId : undefined,
  );
  const execute = tools.continueReader.execute as unknown as (
    args: { readerId?: string; title?: string },
    options: unknown,
  ) => AsyncGenerator<{ parts: ToolPart[] }>;
  const chunks: { parts: ToolPart[] }[] = [];
  for await (const chunk of execute(input, { toolCallId: "test", messages: [] })) {
    chunks.push(chunk);
  }
  return chunks;
}

function innerReaderOutput(chunks: { parts: ToolPart[] }[]): Record<string, unknown> {
  const part = chunks
    .flatMap((chunk) => chunk.parts)
    .find((item) => item.type === "tool-startReader");
  return part?.output ?? {};
}

beforeEach(() => {
  continueReaderBookMock.mockReset();
  continueReaderBookMock.mockResolvedValue(RESULT);
});

describe("continueReader: контракт", () => {
  it("принимает пустой ввод, title и readerId", () => {
    const tools = makeChoreographerTools("local");
    const schema = tools.continueReader.inputSchema as unknown as {
      safeParse: (value: unknown) => { success: boolean };
    };
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ title: "Detective" }).success).toBe(true);
    expect(schema.safeParse({ readerId: "r1" }).success).toBe(true);
  });

  it("успех: текст + карточка той же книги с новой главой + hidden-summary", async () => {
    const listener = vi.fn();
    window.addEventListener("reader:updated", listener);
    try {
      const chunks = await runContinueReader({ title: "Detective" });

      expect(chunks).toHaveLength(1);
      const parts = chunks[0].parts;
      expect(parts.find((part) => part.type === "text")?.text).toContain(
        "Глава 2 «The Second Clue» готова",
      );
      expect(innerReaderOutput(chunks)).toMatchObject({
        readerId: "reader-1",
        title: "The Missing Letter",
        level: "B1",
        chapterCount: 8,
        continuedChapter: 2,
        chapterTitle: "The Second Clue",
      });
      expect(innerReaderOutput(chunks).failed).toBeUndefined();
      const summary = parts.find((part) => part.type === "hidden-summary")?.text ?? "";
      expect(summary).toContain("continued=2");
      expect(summary).toContain("readerId=reader-1");
      expect(continueReaderBookMock).toHaveBeenCalledWith({
        readerId: undefined,
        title: "Detective",
        chatId: null,
      });
      // UI-карточки и библиотека должны узнать о прогрессе.
      expect(listener).toHaveBeenCalledTimes(1);
      const event = listener.mock.calls[0][0] as CustomEvent;
      expect(event.type).toBe("reader:updated");
      expect(event.detail).toEqual({ readerId: "reader-1" });
    } finally {
      window.removeEventListener("reader:updated", listener);
    }
  });

  it("пустой ввод → helper получает пустые аргументы и продолжает последнюю книгу", async () => {
    await runContinueReader({});
    expect(continueReaderBookMock).toHaveBeenCalledWith({
      readerId: undefined,
      title: undefined,
      chatId: null,
    });
  });

  it("chatId текущего чата уходит в выбор книги", async () => {
    await runContinueReader({}, "chat-7");
    expect(continueReaderBookMock).toHaveBeenCalledWith({
      readerId: undefined,
      title: undefined,
      chatId: "chat-7",
    });
  });

  it("ошибка (нет активной книги) → failed-output и текст, без события UI", async () => {
    continueReaderBookMock.mockRejectedValue(
      new Error("Нет активной книги для продолжения. Сначала начните новую книгу."),
    );
    const listener = vi.fn();
    window.addEventListener("reader:updated", listener);
    try {
      const chunks = await runContinueReader({});
      const output = innerReaderOutput(chunks);
      expect(output.failed).toBe(true);
      expect(String(output.error)).toContain("Нет активной книги");
      expect(chunks[0].parts.find((part) => part.type === "text")?.text).toContain(
        "Не удалось продолжить книгу",
      );
      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("reader:updated", listener);
    }
  });
});
