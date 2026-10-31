import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ChatInput } from "@/components/ChatInput";

/**
 * F9 (run-7): пока показан незавершённый квиз, composer заблокирован и
 * приглашает пройти квиз. e2e читает это как `textarea.disabled` + placeholder
 * «Пройдите квиз, чтобы продолжить...» (e2e/lib/ui.ts).
 */

vi.mock("@/lib/stt", () => ({ transcribeBlob: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function renderInput(props: Partial<Parameters<typeof ChatInput>[0]> = {}) {
  return render(
    <ChatInput
      value=""
      onChange={vi.fn()}
      onSend={vi.fn()}
      isLoading={false}
      onStop={vi.fn()}
      {...props}
    />,
  );
}

describe("ChatInput: блокировка активным квизом (F9)", () => {
  it("placeholder и disabled textarea при quizActive", () => {
    renderInput({ quizActive: true, value: "Hello" });

    const textarea = screen.getByPlaceholderText("Пройдите квиз, чтобы продолжить...");
    expect(textarea).toBeDisabled();
  });

  it("без квиза placeholder обычный и ввод доступен", () => {
    renderInput({ value: "Hello" });

    const textarea = screen.getByPlaceholderText("Ask anything...");
    expect(textarea).toBeEnabled();
  });

  it("активный квиз важнее недоступной модели в placeholder", () => {
    renderInput({ quizActive: true, disabled: true });

    expect(screen.getByPlaceholderText("Пройдите квиз, чтобы продолжить...")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Локальная модель недоступна…")).toBeNull();
  });

  it("отправка, вложения и микрофон заблокированы при quizActive", () => {
    const onSend = vi.fn();
    renderInput({ quizActive: true, value: "Hello", onSend });

    const send = screen.getByRole("button", { name: /Send/ });
    fireEvent.click(send);
    expect(onSend).not.toHaveBeenCalled();
    expect(send).toBeDisabled();
    expect(screen.getByRole("button", { name: "Attach files" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Voice input" })).toBeDisabled();
  });

  it("при генерации квиза (activeQuiz ещё null) composer не блокируется", () => {
    renderInput({ value: "Hello", isLoading: false });

    expect(screen.getByRole("button", { name: /Send/ })).toBeEnabled();
    expect(screen.getByPlaceholderText("Ask anything...")).toBeEnabled();
  });
});
