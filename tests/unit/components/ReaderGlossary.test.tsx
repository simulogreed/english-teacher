import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReaderGlossary } from "@/components/reader/ReaderGlossary";
import type { ReaderGlossary as ReaderGlossaryData } from "@/types/reader";

/**
 * Глоссарий переработки: определение/пример из текста и сохранение слова в
 * общий SRS-словарь. Словарь подключается через props — компонент не знает БД.
 */

const GLOSSARY: ReaderGlossaryData = [
  {
    word: "letter",
    translation: "письмо",
    definition: "a written message",
    example: "Anna read the letter.",
  },
  {
    word: "kitchen",
    translation: "кухня",
  },
];

describe("ReaderGlossary", () => {
  it("показывает определение и пример из текста, а не только перевод", async () => {
    const user = userEvent.setup();
    render(<ReaderGlossary glossary={GLOSSARY} level="B1" />);

    const button = screen.getByRole("button", { name: "Глоссарий (2)" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("a written message")).toBeInTheDocument();
    expect(screen.getByText("“Anna read the letter.”")).toBeInTheDocument();
    expect(screen.getByText("письмо")).toBeInTheDocument();
  });

  it("проверяет уже сохранённые слова и сохраняет новое через onSaveWord", async () => {
    const user = userEvent.setup();
    const loadSavedWords = vi.fn(async () => new Set(["kitchen"]));
    const onSaveWord = vi.fn(async () => {});
    render(
      <ReaderGlossary
        glossary={GLOSSARY}
        level="B1"
        loadSavedWords={loadSavedWords}
        onSaveWord={onSaveWord}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Глоссарий (2)" }));
    await waitFor(() =>
      expect(loadSavedWords).toHaveBeenCalledWith(["letter", "kitchen"]),
    );
    expect(screen.getByRole("button", { name: "Слово «kitchen» уже в словаре" })).toBeDisabled();

    const saveLetter = screen.getByRole("button", {
      name: "Сохранить слово «letter» в словарь",
    });
    await user.click(saveLetter);

    expect(onSaveWord).toHaveBeenCalledWith(GLOSSARY[0], "B1");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Слово «letter» уже в словаре" })).toBeDisabled(),
    );
  });

  it("ошибка сохранения видна пользователю и не ломает глоссарий", async () => {
    const user = userEvent.setup();
    render(
      <ReaderGlossary
        glossary={GLOSSARY}
        level="A2"
        onSaveWord={vi.fn(async () => {
          throw new Error("db down");
        })}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Глоссарий (2)" }));
    await user.click(
      screen.getByRole("button", { name: "Сохранить слово «letter» в словарь" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось сохранить слово. Попробуйте ещё раз.",
    );
    // Кнопка снова доступна для повтора.
    expect(
      screen.getByRole("button", { name: "Сохранить слово «letter» в словарь" }),
    ).toBeEnabled();
  });

  it("пустой глоссарий не рендерит секцию", () => {
    const { container } = render(<ReaderGlossary glossary={[]} level="A2" />);
    expect(container).toBeEmptyDOMElement();
  });
});
