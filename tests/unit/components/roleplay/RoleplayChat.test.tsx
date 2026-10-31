import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RoleplayChat } from "@/components/roleplay/RoleplayChat";

/**
 * Поведение RoleplayChat при сбое запроса (регрессия «текст пропал, ошибки
 * нет»): sendMessage теперь отклоняется, catch возвращает текст во ввод,
 * а error из хука рендерится предупреждением над полем ввода.
 */

const hook = vi.hoisted(() => ({
  sendMessage: vi.fn(),
}));

vi.mock("@/hooks/useRoleplayChat", () => ({
  useRoleplayChat: () => ({
    scene: {
      id: "scene-1",
      title: "At the Café",
      subtitle: "Ordering coffee",
      location: "Café",
      goal: "Order a drink",
      level: "A2",
      character: { name: "Barista", role: "barista", initials: "B", personality: "friendly" },
      openingMessage: "Hi!",
    },
    messages: [
      { id: "m1", role: "character", text: "Hi! What can I get you?", timestamp: new Date() },
    ],
    isLoading: false,
    error:
      "Не удалось связаться с локальной моделью. Убедитесь, что llama-server запущен, и повторите попытку.",
    isCompleted: false,
    completionData: undefined,
    sendMessage: hook.sendMessage,
  }),
}));

vi.mock("@/contexts/RoleplayContext", () => ({
  useRoleplay: () => ({ exitScene: vi.fn() }),
}));

vi.mock("@/contexts/ModelContext", () => ({
  useModelContext: () => ({ selectedModelId: "local" }),
}));

if (typeof Element.prototype.scrollTo !== "function") {
  Element.prototype.scrollTo = () => {};
}

describe("RoleplayChat: сбой запроса не теряет ввод и показывает ошибку", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ошибка из хука рендерится предупреждением", () => {
    render(<RoleplayChat />);

    expect(screen.getByRole("alert")).toHaveTextContent(/Не удалось связаться с локальной моделью/);
  });

  it("при отклонённом sendMessage текст возвращается во ввод", async () => {
    hook.sendMessage.mockRejectedValue(new Error("fetch failed"));
    const user = userEvent.setup();
    render(<RoleplayChat />);

    const textarea = screen.getByPlaceholderText("Type your response in English...");
    await user.type(textarea, "A latte please");
    await user.click(screen.getByRole("button", { name: /Reply/ }));

    await waitFor(() => {
      expect(textarea).toHaveValue("A latte please");
    });
    expect(hook.sendMessage).toHaveBeenCalledWith("A latte please");
  });

  it("успешная отправка очищает ввод", async () => {
    hook.sendMessage.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<RoleplayChat />);

    const textarea = screen.getByPlaceholderText("Type your response in English...");
    await user.type(textarea, "A latte please");
    await user.click(screen.getByRole("button", { name: /Reply/ }));

    await waitFor(() => {
      expect(textarea).toHaveValue("");
    });
  });
});
