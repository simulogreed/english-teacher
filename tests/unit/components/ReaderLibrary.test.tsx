import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReaderLibrary } from "@/components/reader/ReaderLibrary";
import type { ReaderLibraryItem } from "@/types/reader";

/**
 * F7 / AC-F7-1..AC-F7-3, AC-F7-6 (компонентная часть): библиотека — список
 * книг с прогрессом, состояния empty / loading / error / ready / completed,
 * Escape назад, фокус внутрь при открытии и на строку после чтения,
 * `aria-live` загрузки, `lang="en"` на названиях.
 */

const { fetchReaderLibraryDb } = vi.hoisted(() => ({ fetchReaderLibraryDb: vi.fn() }));

vi.mock("@/lib/db/queries", () => ({ fetchReaderLibraryDb }));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function item(overrides: Partial<ReaderLibraryItem> = {}): ReaderLibraryItem {
  return {
    id: "r1",
    title: "The Missing Letter",
    level: "A2",
    currentChapter: 2,
    chapterCount: 8,
    status: "active",
    updatedAt: "2026-10-24T00:00:00.000Z",
    ...overrides,
  };
}

function renderLibrary(props: Partial<Parameters<typeof ReaderLibrary>[0]> = {}) {
  const onClose = vi.fn();
  const onOpen = vi.fn();
  const view = render(
    <ReaderLibrary onClose={onClose} onOpen={onOpen} focusReaderId={null} {...props} />,
  );
  return { onClose, onOpen, view };
}

beforeEach(() => {
  fetchReaderLibraryDb.mockReset();
});

describe("ReaderLibrary: AC-F7-2 готовая книга в списке", () => {
  it("показывает title (lang=en), level, прогресс x/y и Continue → onOpen", async () => {
    fetchReaderLibraryDb.mockResolvedValue([item()]);
    const { onOpen } = renderLibrary();

    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "ready"),
    );
    const title = screen.getByText("The Missing Letter");
    expect(title).toHaveAttribute("lang", "en");
    expect(screen.getByText("A2")).toBeInTheDocument();
    expect(screen.getByText("Глава 2 из 8")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Прогресс чтения: The Missing Letter" }),
    ).toHaveAttribute("aria-valuenow", "2");

    await userEvent.click(screen.getByRole("button", { name: "Продолжить: The Missing Letter" }));
    expect(onOpen).toHaveBeenCalledWith("r1");
  });

  it("completed-книга: «Прочитано», «Перечитать» и success-акцент", async () => {
    fetchReaderLibraryDb.mockResolvedValue([item({ status: "completed", currentChapter: 8 })]);
    renderLibrary();

    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "ready"),
    );
    expect(screen.getByText("Прочитано")).toBeInTheDocument();
    expect(screen.queryByText(/Глава \d+ из \d+/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Перечитать: The Missing Letter" }));
  });

  it("список приходит от запроса в порядке updatedAt desc (без своей сортировки)", async () => {
    fetchReaderLibraryDb.mockResolvedValue([
      item({ id: "r-new", title: "Newer Book" }),
      item({ id: "r-old", title: "Older Book" }),
    ]);
    renderLibrary();

    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "ready"),
    );
    const rows = screen.getAllByRole("button", { name: /^Продолжить:/ });
    expect(rows.map((row) => row.getAttribute("data-reader-trigger"))).toEqual(["r-new", "r-old"]);
  });
});

describe("ReaderLibrary: AC-F7-3 состояния", () => {
  it("loading — role=status, aria-busy, aria-live, без списка", async () => {
    fetchReaderLibraryDb.mockReturnValue(new Promise(() => {}));
    renderLibrary();

    const root = screen.getByTestId("reader-library");
    expect(root).toHaveAttribute("data-state", "loading");
    const loading = root.querySelector('[role="status"]');
    expect(loading).not.toBeNull();
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(loading).toHaveAttribute("aria-live", "polite");
    expect(screen.getByText("Загружаем библиотеку…")).toBeInTheDocument();
  });

  it("error — role=alert и «Повторить» перезагружает список", async () => {
    fetchReaderLibraryDb.mockRejectedValueOnce(new Error("db down"));
    renderLibrary();

    const alert = await screen.findByRole("alert");
    expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "error");
    expect(alert).toBeInTheDocument();
    expect(screen.getByText("Не удалось загрузить библиотеку.")).toBeInTheDocument();

    fetchReaderLibraryDb.mockResolvedValue([item()]);
    await userEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "ready"),
    );
  });

  it("empty — объяснение и «Начать читать» ведут назад в чат", async () => {
    fetchReaderLibraryDb.mockResolvedValue([]);
    const { onClose } = renderLibrary();

    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "empty"),
    );
    expect(screen.getByText("Здесь пока нет книг")).toBeInTheDocument();
    expect(screen.getByText(/Попросите тьютора в чате: «Прочитай книгу про…»/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Начать читать" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("ReaderLibrary: AC-F7-1 открытие, закрытие, фокус", () => {
  it("фокус при открытии уходит внутрь — на кнопку «Назад»", async () => {
    fetchReaderLibraryDb.mockResolvedValue([item()]);
    renderLibrary();

    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "ready"),
    );
    expect(screen.getByRole("button", { name: "Назад" })).toHaveFocus();
  });

  it("Escape и «Назад» закрывают библиотеку (возврат в чат)", async () => {
    fetchReaderLibraryDb.mockResolvedValue([item()]);
    const { onClose } = renderLibrary();
    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "ready"),
    );

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Назад" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("после возврата из ReaderView фокус на строке прочитанной книги (focusReaderId)", async () => {
    fetchReaderLibraryDb.mockResolvedValue([
      item({ id: "r1" }),
      item({ id: "r2", title: "Second" }),
    ]);
    const onFocusApplied = vi.fn();
    renderLibrary({ focusReaderId: "r2", onFocusApplied });

    await waitFor(() => {
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "ready");
      expect(screen.getByRole("button", { name: "Продолжить: Second" })).toHaveFocus();
    });
    expect(onFocusApplied).toHaveBeenCalledTimes(1);
  });
});

describe("ReaderLibrary: обновление списка", () => {
  it("reader:updated перечитывает библиотеку — прогресс подтягивается из чтения", async () => {
    fetchReaderLibraryDb.mockResolvedValue([item({ currentChapter: 2 })]);
    renderLibrary();
    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "ready"),
    );
    expect(screen.getByText("Глава 2 из 8")).toBeInTheDocument();

    fetchReaderLibraryDb.mockResolvedValue([item({ currentChapter: 3 })]);
    window.dispatchEvent(new CustomEvent("reader:updated", { detail: { readerId: "r1" } }));

    await waitFor(() => expect(screen.getByText("Глава 3 из 8")).toBeInTheDocument());
  });
});
