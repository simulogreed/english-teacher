import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MessageBubble } from "@/components/MessageBubble";
import { logger } from "@/lib/logger";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import type { AttachmentData } from "@/lib/attachments/types";

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { fetchReaderDb } = vi.hoisted(() => ({ fetchReaderDb: vi.fn() }));

vi.mock("@/lib/db/queries", () => ({ fetchReaderDb }));

const noop = vi.fn();

function attachment(filename: string): AttachmentData {
  return { filename, kind: "md", size: 1024, text: "essay body", truncated: false };
}

function renderUser(parts: unknown[]) {
  return render(
    <MessageBubble
      message={{ id: "u1", role: "user", parts } as unknown as ChoreographerMessage}
      activeQuiz={null}
      completedQuizStates={[]}
      onQuizAnswer={noop}
      onQuizAdvance={noop}
      onQuizRetry={noop}
      onQuizComplete={noop}
    />,
  );
}

describe("MessageBubble: вложения в пузыре пользователя", () => {
  it("сообщение только из вложения показывает стопку с бейджом", () => {
    renderUser([{ type: "data-attachment", data: attachment("essay.md") }]);

    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.getByLabelText("Вложения: essay.md")).toBeInTheDocument();
  });

  it("текст и вложение рендерятся вместе", () => {
    renderUser([
      { type: "text", text: "Проверь моё сочинение" },
      { type: "data-attachment", data: attachment("essay.md") },
      { type: "data-attachment", data: attachment("notes.txt") },
    ]);

    expect(screen.getByText("Проверь моё сочинение")).toBeInTheDocument();
    expect(screen.getByText("+2")).toBeInTheDocument();
    expect(screen.getByLabelText("Вложения: essay.md, notes.txt")).toBeInTheDocument();
  });

  it("обычное текстовое сообщение остаётся как раньше", () => {
    renderUser([{ type: "text", text: "Hello!" }]);

    expect(screen.getByText("Hello!")).toBeInTheDocument();
    expect(screen.queryByText(/^\+\d$/)).not.toBeInTheDocument();
  });

  it("пустое сообщение без текста и вложений не рисуется", () => {
    const { container } = renderUser([]);
    expect(container.querySelector(".bg-\\[\\#f2f2f2\\]")).toBeNull();
  });
});

function renderAssistant(parts: unknown[], isStreaming = false) {
  return render(
    <MessageBubble
      message={{ id: "a1", role: "assistant", parts } as unknown as ChoreographerMessage}
      activeQuiz={null}
      completedQuizStates={[]}
      onQuizAnswer={noop}
      onQuizAdvance={noop}
      onQuizRetry={noop}
      onQuizComplete={noop}
      isStreaming={isStreaming}
    />,
  );
}

describe("MessageBubble: fallback для нерендеримого ответа", () => {
  beforeEach(() => {
    vi.mocked(logger.error).mockClear();
  });

  it("assistant-сообщение с tool-ошибкой (output-error) показывает fallback вместо пустоты", () => {
    renderAssistant([
      {
        type: "tool-chat",
        state: "output-error",
        errorText: "Invalid input for tool chat",
      },
    ]);

    const fallback = screen.getByTestId("unrenderable-reply-fallback");
    expect(fallback).toHaveTextContent(/Попробуйте отправить сообщение ещё раз/);
    expect(logger.error).toHaveBeenCalledWith(
      "[MessageBubble]",
      "assistant message has no renderable content",
      expect.objectContaining({ messageId: "a1" }),
    );
  });

  it("пустой текст tool-результата тоже даёт fallback, а не тишину", () => {
    renderAssistant([
      {
        type: "tool-chat",
        state: "output-available",
        output: { parts: [{ type: "text", text: "   " }] },
      },
    ]);

    expect(screen.getByTestId("unrenderable-reply-fallback")).toBeInTheDocument();
  });

  it("parts без рендеримого содержимого (например, только step-start) даёт fallback", () => {
    renderAssistant([{ type: "step-start" }, { type: "reasoning", text: "hmm" }]);

    expect(screen.getByTestId("unrenderable-reply-fallback")).toBeInTheDocument();
  });

  it("на стримящемся сообщении fallback не показывается", () => {
    renderAssistant([{ type: "step-start" }], true);

    expect(screen.queryByTestId("unrenderable-reply-fallback")).not.toBeInTheDocument();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("обычный текстовый ответ assistant рендерится как раньше, без fallback", () => {
    renderAssistant([{ type: "text", text: "Present Perfect describes..." }]);

    expect(screen.queryByTestId("unrenderable-reply-fallback")).not.toBeInTheDocument();
    expect(screen.getByText("Present Perfect describes...")).toBeInTheDocument();
  });
});

describe("MessageBubble: копирование ответа", () => {
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
  });

  it("кнопка копирования пишет текст пузыря в буфер обмена", () => {
    renderAssistant([{ type: "text", text: "Present Perfect describes..." }]);

    fireEvent.click(screen.getByRole("button", { name: "Скопировать" }));

    expect(writeText).toHaveBeenCalledWith("Present Perfect describes...");
  });

  it("под текстовым ответом только кнопка копирования — фиктивных стрелок нет", () => {
    renderAssistant([{ type: "text", text: "hi" }]);

    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("отказ браузера в буфере обмена логируется, рендер не падает", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    renderAssistant([{ type: "text", text: "hi" }]);

    fireEvent.click(screen.getByRole("button", { name: "Скопировать" }));

    await waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        "[MessageBubble]",
        "failed to copy message text to clipboard",
        expect.any(Error),
      ),
    );
    expect(screen.getByText("hi")).toBeInTheDocument();
  });
});

describe("MessageBubble: служебные команды приложения (metadata.source === app)", () => {
  it("скрытая команда не рендерится пузырём пользователя", () => {
    const { container } = render(
      <MessageBubble
        message={
          {
            id: "cmd-1",
            role: "user",
            parts: [{ type: "text", text: "Напиши краткое введение по теме…" }],
            metadata: { source: "app" },
          } as unknown as ChoreographerMessage
        }
        activeQuiz={null}
        completedQuizStates={[]}
        onQuizAnswer={noop}
        onQuizAdvance={noop}
        onQuizRetry={noop}
        onQuizComplete={noop}
      />,
    );

    expect(screen.queryByText(/Напиши краткое введение/)).not.toBeInTheDocument();
    expect(container.textContent).not.toContain("Me");
  });

  it("обычное сообщение пользователя без метки рендерится как раньше", () => {
    renderUser([{ type: "text", text: "Мой собственный вопрос" }]);

    expect(screen.getByText("Мой собственный вопрос")).toBeInTheDocument();
  });
});

describe("MessageBubble: карточка книги", () => {
  beforeEach(() => {
    fetchReaderDb.mockReset();
  });

  it("tool-startReader рендерит ReaderCard с данными из БД, а не сырой JSON", async () => {
    fetchReaderDb.mockResolvedValue({
      reader: {
        id: "r1",
        chatId: null,
        title: "The Lost Key",
        level: "A2",
        blurb: "A short detective story.",
        people: [{ name: "Anna", role: "student" }],
        plan: { chapters: [], people: [] },
        glossary: [],
        chapterCount: 8,
        currentChapter: 1,
        status: "active",
        createdAt: "2026-10-24T00:00:00.000Z",
        updatedAt: "2026-10-24T00:00:00.000Z",
      },
      chapters: [],
      exercises: [],
    });

    renderAssistant([
      {
        type: "tool-startReader",
        state: "output-available",
        output: {
          parts: [
            {
              type: "tool-startReader",
              state: "output-available",
              output: { readerId: "r1", title: "The Lost Key", level: "A2" },
            },
          ],
        },
      },
    ]);

    expect(await screen.findByTestId("reader-card")).toBeInTheDocument();
    expect(await screen.findByText("The Lost Key")).toBeInTheDocument();
    expect(screen.getByText("8 глав")).toBeInTheDocument();
    expect(screen.queryByTestId("unrenderable-reply-fallback")).not.toBeInTheDocument();
    expect(fetchReaderDb).toHaveBeenCalledWith("r1");
    // AC-F4-1: сырой JSON tool-output в пузырь не попадает.
    expect(document.body.textContent).not.toContain("readerId");
    expect(document.body.textContent).not.toContain("firstChapterNumber");
  });

  it("failed tool-startReader: клик по «Попробовать снова» вызывает onRetryReader", async () => {
    const onRetryReader = vi.fn();
    const user = userEvent.setup();
    render(
      <MessageBubble
        message={
          {
            id: "a-reader-failed",
            role: "assistant",
            parts: [
              {
                type: "tool-startReader",
                state: "output-available",
                output: {
                  parts: [
                    {
                      type: "tool-startReader",
                      state: "output-available",
                      output: { failed: true, error: "Таймаут" },
                    },
                  ],
                },
              },
            ],
          } as unknown as ChoreographerMessage
        }
        activeQuiz={null}
        completedQuizStates={[]}
        onQuizAnswer={noop}
        onQuizAdvance={noop}
        onQuizRetry={noop}
        onQuizComplete={noop}
        onRetryReader={onRetryReader}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Таймаут");
    await user.click(screen.getByRole("button", { name: "Попробовать снова" }));
    expect(onRetryReader).toHaveBeenCalledTimes(1);
  });
});
