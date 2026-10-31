import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { DialoguePanel } from "@/components/lesson/practice/DialoguePanel";

vi.mock("@/lib/llm/client", () => ({
  llmGenerateObject: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { llmGenerateObject } from "@/lib/llm/client";
const generateMock = vi.mocked(llmGenerateObject);

const DIALOGUE = {
  title: "Знакомство на конференции",
  lines: [
    { speaker: "tutor" as const, text: "Hi! What do you usually do?", translation: "Привет!" },
    { speaker: "student" as const, text: "I usually work.", translation: "Я обычно работаю." },
    { speaker: "tutor" as const, text: "Do you like it?", translation: "Тебе нравится?" },
    { speaker: "student" as const, text: "Yes, a lot.", translation: "Да, очень." },
  ],
};

const FEEDBACK = {
  isCorrect: true,
  corrected: "Yes, I really like it.",
  comment: "Хороший ответ, грамматика верная.",
};

const noop = vi.fn();

function renderPanel() {
  return render(
    <DialoguePanel
      modelId="local"
      topic="Present Simple"
      level="beginner"
      ruleSummary="V + s для he/she/it"
      words={[{ word: "usually", translation: "обычно" }]}
      onClose={noop}
    />,
  );
}

describe("DialoguePanel: ответ ученика на реплику Эммы", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    generateMock.mockImplementation((async (_modelId: string, schemaName: string) =>
      schemaName === "dialogueSchema" ? DIALOGUE : FEEDBACK) as never);
  });

  it("рендерит диалог и блок «Ваш ход» с последней репликой тьютора", async () => {
    renderPanel();

    expect(await screen.findByText("Знакомство на конференции")).toBeInTheDocument();
    expect(screen.getByText("Ваш ход")).toBeInTheDocument();
    // Диалог кончился репликой ученика — берём последнюю реплику Эммы
    // (она есть и в самом диалоге, и в блоке «Ваш ход»).
    expect(screen.getAllByText(/Do you like it\?/)).toHaveLength(2);
    expect(screen.getByLabelText("Ваш ответ Эмме на английском")).toBeInTheDocument();
  });

  it("«Проверить ответ» шлёт ответ в LLM со схемой dialogueReplySchema", async () => {
    renderPanel();
    await screen.findByText("Знакомство на конференции");

    fireEvent.change(screen.getByLabelText("Ваш ответ Эмме на английском"), {
      target: { value: "Yes, I really like it." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Проверить ответ" }));

    await waitFor(() => expect(generateMock).toHaveBeenCalledTimes(2));
    const [modelId, schemaName, prompt] = generateMock.mock.calls[1];
    expect(modelId).toBe("local");
    expect(schemaName).toBe("dialogueReplySchema");
    expect(prompt).toContain("Yes, I really like it.");
    expect(prompt).toContain("Do you like it?");
    expect(prompt).toContain("V + s для he/she/it");
  });

  it("показывает фидбэк и «Ещё раз» очищает ответ", async () => {
    renderPanel();
    await screen.findByText("Знакомство на конференции");

    fireEvent.change(screen.getByLabelText("Ваш ответ Эмме на английском"), {
      target: { value: "Yes, I really like it." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Проверить ответ" }));

    const feedback = await screen.findByTestId("practice-dialogue-feedback");
    expect(feedback).toHaveTextContent("Верно");
    expect(feedback).toHaveTextContent(FEEDBACK.corrected);
    expect(feedback).toHaveTextContent(FEEDBACK.comment);

    fireEvent.click(screen.getByRole("button", { name: "Ещё раз" }));
    expect(screen.getByLabelText("Ваш ответ Эмме на английском")).toHaveValue("");
    expect(screen.queryByTestId("practice-dialogue-feedback")).not.toBeInTheDocument();
  });

  it("пустой ответ не отправляется на проверку", async () => {
    renderPanel();
    await screen.findByText("Знакомство на конференции");

    expect(screen.getByRole("button", { name: "Проверить ответ" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Проверить ответ" }));
    expect(generateMock).toHaveBeenCalledTimes(1);
  });
});
