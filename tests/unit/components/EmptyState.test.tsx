import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { EmptyState } from "@/components/EmptyState";
import { ChatInput } from "@/components/ChatInput";

vi.mock("@/lib/stt", () => ({ transcribeBlob: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe("EmptyState: подсказки — не фейковые кнопки", () => {
  it("пять подсказок, клик передаёт текст подсказки наверх", () => {
    const onSuggestionSelect = vi.fn();
    render(<EmptyState onSuggestionSelect={onSuggestionSelect} />);

    expect(screen.getAllByRole("button")).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "Explain Present Perfect tense" }));
    expect(onSuggestionSelect).toHaveBeenCalledWith("Explain Present Perfect tense");

    fireEvent.click(screen.getByRole("button", { name: "Составь план обучения" }));
    expect(onSuggestionSelect).toHaveBeenCalledWith("Составь план обучения");
  });

  it("подсказка заполняет поле ввода чата", () => {
    function Harness() {
      const [input, setInput] = useState("");
      return (
        <>
          <EmptyState onSuggestionSelect={setInput} />
          <ChatInput
            value={input}
            onChange={setInput}
            onSend={vi.fn()}
            isLoading={false}
            onStop={vi.fn()}
          />
        </>
      );
    }
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Explain Present Perfect tense" }));

    expect(screen.getByRole("textbox")).toHaveValue("Explain Present Perfect tense");
  });
});
