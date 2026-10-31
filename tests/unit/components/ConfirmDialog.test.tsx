import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ConfirmDialog } from "@/components/ConfirmDialog";

/**
 * ConfirmDialog заменяет нативный window.confirm(), который в Tauri на macOS
 * (WKWebView) не отрисовывается и молча возвращает false — из-за этого удаление
 * чата/проекта не срабатывало. Тесты фиксируют контракт: диалог появляется,
 * подтверждение и отмена вызывают правильный обработчик.
 */
describe("ConfirmDialog", () => {
  it("не рендерится, когда open=false", () => {
    render(<ConfirmDialog open={false} title="Удалить?" onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("показывает заголовок и сообщение", () => {
    render(
      <ConfirmDialog
        open
        title="Удалить чат?"
        message="«Мой чат» будет удалён."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Удалить чат?");
    expect(dialog).toHaveTextContent("«Мой чат» будет удалён.");
  });

  it("клик по «Удалить» вызывает onConfirm", () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog open title="Удалить?" onConfirm={onConfirm} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("клик по «Отмена» вызывает onCancel", () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog open title="Удалить?" onConfirm={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("нажатие Escape вызывает onCancel", () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog open title="Удалить?" onConfirm={vi.fn()} onCancel={onCancel} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
