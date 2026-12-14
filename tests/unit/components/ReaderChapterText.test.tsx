import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReaderChapterText } from "@/components/reader/ReaderChapterText";
import type { ReaderGlossary } from "@/types/reader";

/**
 * «Живые» слова: клик по словоформе из глоссария показывает перевод/пример
 * под абзацем. Лемматизация позволяет кликать и «letters», и «letter».
 */

const GLOSSARY: ReaderGlossary = [
  {
    word: "letter",
    translation: "письмо",
    definition: "a written message",
    example: "Anna read the letter.",
  },
];

describe("ReaderChapterText", () => {
  it("подсвечивает словоформы глоссария как кнопки и показывает подсказку по клику", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ReaderChapterText
        paragraphs={["Anna read the letters in the kitchen. She smiled."]}
        glossary={GLOSSARY}
        fontSize="md"
      />,
    );

    const paragraph = screen.getByTestId("chapter-paragraph");
    expect(paragraph.textContent).toBe("Anna read the letters in the kitchen. She smiled.");
    const word = within(paragraph).getByRole("button", { name: /letters — письмо/ });
    expect(word).toHaveAttribute("aria-expanded", "false");

    await user.click(word);
    expect(word).toHaveAttribute("aria-expanded", "true");
    const note = screen.getByRole("note", { name: "Перевод слова letter" });
    expect(note).toHaveTextContent("письмо");
    expect(note).toHaveTextContent("a written message");
    expect(note).toHaveTextContent("Anna read the letter.");

    await user.click(within(note).getByRole("button", { name: "Закрыть подсказку" }));
    expect(screen.queryByRole("note")).toBeNull();
    expect(container.querySelector("[lang='en']")).not.toBeNull();
  });

  it("обычные слова остаются текстом, а не кнопками", () => {
    render(
      <ReaderChapterText
        paragraphs={["Anna smiled."]}
        glossary={GLOSSARY}
        fontSize="md"
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByTestId("chapter-paragraph")).toHaveTextContent("Anna smiled.");
  });

  it("служебные токены и HTML не исполняются: текст выводится как текст", () => {
    render(
      <ReaderChapterText
        paragraphs={["<script>alert(1)</script> Anna read the letter."]}
        glossary={GLOSSARY}
        fontSize="sm"
      />,
    );
    expect(screen.getByTestId("chapter-paragraph")).toHaveTextContent(
      "<script>alert(1)</script> Anna read the letter.",
    );
    expect(document.querySelector("script")).toBeNull();
  });

  it("размер шрифта меняет классы абзаца", () => {
    const { rerender } = render(
      <ReaderChapterText paragraphs={["Anna read the letter."]} glossary={[]} fontSize="sm" />,
    );
    expect(screen.getByTestId("chapter-paragraph").className).toContain("text-sm");
    rerender(
      <ReaderChapterText paragraphs={["Anna read the letter."]} glossary={[]} fontSize="md" />,
    );
    expect(screen.getByTestId("chapter-paragraph").className).toContain("text-base");
    rerender(
      <ReaderChapterText paragraphs={["Anna read the letter."]} glossary={[]} fontSize="lg" />,
    );
    expect(screen.getByTestId("chapter-paragraph").className).toContain("text-lg");
  });
});
