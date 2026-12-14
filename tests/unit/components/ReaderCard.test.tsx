import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReaderCard } from "@/components/reader/ReaderCard";
import type { Reader, ReaderWithContent } from "@/types/reader";

const { fetchReaderDb } = vi.hoisted(() => ({ fetchReaderDb: vi.fn() }));

vi.mock("@/lib/db/queries", () => ({ fetchReaderDb }));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function content(overrides: Partial<Reader> = {}): ReaderWithContent {
  const reader: Reader = {
    id: "r1",
    chatId: null,
    title: "The Lost Key",
    level: "A2",
    blurb: "A short detective story for beginners.",
    people: [
      { name: "Anna", role: "student" },
      { name: "Mr. Black", role: "detective" },
    ],
    plan: { chapters: [], people: [] },
    glossary: [],
    chapterCount: 8,
    currentChapter: 1,
    status: "active",
    createdAt: "2026-10-24T00:00:00.000Z",
    updatedAt: "2026-10-24T00:00:00.000Z",
    ...overrides,
  };
  return { reader, chapters: [], exercises: [] };
}

beforeEach(() => {
  fetchReaderDb.mockReset();
});

describe("ReaderCard: generating", () => {
  it("показывает status-скелетон, aria-busy и не имеет активных кнопок", () => {
    render(<ReaderCard result={{ generating: true, topic: "A detective story", level: "A2" }} />);

    const card = screen.getByTestId("reader-card");
    expect(card).toHaveAttribute("data-state", "generating");
    expect(card).toHaveAttribute("data-phase", "0");
    expect(card).toHaveAttribute("role", "status");
    expect(card).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("План книги…")).toBeInTheDocument();
    expect(screen.getByText("A detective story")).toHaveAttribute("lang", "en");
    expect(screen.getByText("A2")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(fetchReaderDb).not.toHaveBeenCalled();
  });

  it("оценивает фазу генерации по времени: план → глава → проверка", () => {
    vi.useFakeTimers();
    try {
      render(<ReaderCard result={{ generating: true }} />);

      expect(screen.getByText("План книги…")).toBeInTheDocument();
      expect(screen.getByTestId("reader-card")).toHaveAttribute("data-phase", "0");

      act(() => vi.advanceTimersByTime(15_000));
      expect(screen.getByText("Пишем главу 1…")).toBeInTheDocument();
      expect(screen.getByTestId("reader-card")).toHaveAttribute("data-phase", "1");

      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByText("Проверяем уровень…")).toBeInTheDocument();
      expect(screen.getByTestId("reader-card")).toHaveAttribute("data-phase", "2");
    } finally {
      vi.useRealTimers();
    }
  });

  it("continueReader: фазы «пишем следующую главу → проверяем», без «План книги»", () => {
    vi.useFakeTimers();
    try {
      render(
        <ReaderCard
          result={{ generating: true, mode: "continue", topic: "The Lost Key" }}
        />,
      );
      const card = screen.getByTestId("reader-card");
      expect(card).toHaveAttribute("data-mode", "continue");
      expect(screen.getByText("Пишем следующую главу…")).toBeInTheDocument();
      expect(screen.queryByText("План книги…")).toBeNull();
      expect(screen.getByText("The Lost Key")).toHaveAttribute("lang", "en");

      act(() => vi.advanceTimersByTime(59_000));
      expect(screen.getByText("Пишем следующую главу…")).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.getByText("Проверяем и сохраняем…")).toBeInTheDocument();
      expect(card).toHaveAttribute("data-phase", "1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("skeleton уважает reduced motion", () => {
    render(<ReaderCard result={{ generating: true }} />);

    expect(screen.getByTestId("reader-card").innerHTML).toContain("motion-reduce:animate-none");
  });
});

describe("ReaderCard: ready", () => {
  it("показывает title, level, blurb, People, число глав и прогресс из БД", async () => {
    fetchReaderDb.mockResolvedValue(content());
    render(<ReaderCard result={{ readerId: "r1" }} />);

    expect(await screen.findByText("The Lost Key")).toHaveAttribute("lang", "en");
    expect(fetchReaderDb).toHaveBeenCalledWith("r1");
    expect(screen.getByTestId("reader-card")).toHaveAttribute("data-state", "ready");
    expect(screen.getByText("A2")).toBeInTheDocument();
    expect(screen.getByText("A short detective story for beginners.")).toHaveAttribute(
      "lang",
      "en",
    );
    expect(screen.getByText("8 глав")).toBeInTheDocument();
    const peopleButton = screen.getByRole("button", { name: "Персонажи (2)" });
    expect(peopleButton).toBeInTheDocument();
    expect(peopleButton.className).toContain("focus-visible:ring-2");
    expect(peopleButton.className).toContain("motion-reduce:transition-none");
    expect(screen.getByText("Глава 1 из 8")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Открыть книгу" })).toBeInTheDocument();

    const progress = screen.getByRole("progressbar", { name: "Прогресс чтения" });
    expect(progress).toHaveAttribute("aria-valuemin", "0");
    expect(progress).toHaveAttribute("aria-valuemax", "8");
    expect(progress).toHaveAttribute("aria-valuenow", "1");

    // Сегментированный прогресс: по сегменту на главу, без inline style.
    const segments = Array.from(progress.querySelectorAll("span"));
    expect(segments).toHaveLength(8);
    const filled = segments.filter((segment) => segment.className.includes("bg-accent"));
    expect(filled).toHaveLength(1);
    expect(filled[0]).not.toHaveAttribute("style");
  });

  it("показывает учебный фокус книги из плана", async () => {
    fetchReaderDb.mockResolvedValue(
      content({
        plan: {
          chapters: [],
          people: [],
          learningFocus: {
            currentTopics: ["Present Perfect"],
            masteredTopics: ["Past Simple"],
            weakAreas: [],
            goals: [],
            activeTargets: ["Present Perfect"],
            omittedCurrentTopics: 0,
            omittedMasteredTopics: 0,
            hasProfile: true,
          },
        },
      }),
    );
    render(<ReaderCard result={{ readerId: "r1" }} />);
    expect(await screen.findByText(/Фокус:/)).toHaveTextContent("Present Perfect");
  });

  it("loading-скелетон помечен data-state=loading и aria-busy", () => {
    fetchReaderDb.mockReturnValue(new Promise(() => {}));
    render(<ReaderCard result={{ readerId: "r1" }} />);

    const card = screen.getByTestId("reader-card");
    expect(card).toHaveAttribute("data-state", "loading");
    expect(card).toHaveAttribute("role", "status");
    expect(card).toHaveAttribute("aria-busy", "true");
  });

  it("CTA «Открыть книгу» на первой главе, «Продолжить · гл. N» — дальше", async () => {
    fetchReaderDb.mockResolvedValue(content({ currentChapter: 3 }));
    render(<ReaderCard result={{ readerId: "r1" }} />);

    expect(await screen.findByRole("button", { name: "Продолжить · гл. 3" })).toBeInTheDocument();
  });

  it("CTA вызывается кликом и с клавиатуры (Enter/Space)", async () => {
    const onOpen = vi.fn();
    fetchReaderDb.mockResolvedValue(content());
    const user = userEvent.setup();
    render(<ReaderCard result={{ readerId: "r1" }} onOpen={onOpen} />);

    const cta = await screen.findByRole("button", { name: "Открыть книгу" });
    expect(cta).toHaveAttribute("data-reader-trigger", "r1");
    expect(cta.className).toContain("focus-visible:ring-2");
    expect(cta.className).toContain("motion-reduce:transition-none");
    await user.click(cta);
    expect(onOpen).toHaveBeenLastCalledWith("r1");

    cta.focus();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledTimes(2);

    await user.keyboard(" ");
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it("People — disclosure с aria-expanded/aria-controls и именами lang=en", async () => {
    fetchReaderDb.mockResolvedValue(content());
    const user = userEvent.setup();
    render(<ReaderCard result={{ readerId: "r1" }} />);

    const button = await screen.findByRole("button", { name: "Персонажи (2)" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    const panelId = button.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId as string);
    expect(panel).not.toBeNull();
    expect(panel).toHaveAttribute("hidden");

    await user.click(button);

    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(panel).not.toHaveAttribute("hidden");
    expect(screen.getByText("Anna — student")).toHaveAttribute("lang", "en");
    expect(screen.getByText("Mr. Black — detective")).toHaveAttribute("lang", "en");
  });

  it("перечитывает книгу из БД по событию reader:updated (контракт F5/F7)", async () => {
    fetchReaderDb
      .mockResolvedValueOnce(content({ currentChapter: 1 }))
      .mockResolvedValue(content({ currentChapter: 2 }));
    render(<ReaderCard result={{ readerId: "r1" }} />);

    expect(await screen.findByText("Глава 1 из 8")).toBeInTheDocument();

    window.dispatchEvent(new CustomEvent("reader:updated", { detail: { readerId: "r1" } }));

    expect(await screen.findByText("Глава 2 из 8")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
  });

  it("событие для другой книги карточку не перечитывает", async () => {
    fetchReaderDb.mockResolvedValue(content());
    render(<ReaderCard result={{ readerId: "r1" }} />);
    await screen.findByText("The Lost Key");
    fetchReaderDb.mockClear();

    window.dispatchEvent(new CustomEvent("reader:updated", { detail: { readerId: "other" } }));

    expect(fetchReaderDb).not.toHaveBeenCalled();
  });
});

describe("ReaderCard: completed", () => {
  it("показывает «Перечитать» и success-акцент", async () => {
    fetchReaderDb.mockResolvedValue(content({ status: "completed", currentChapter: 8 }));
    render(<ReaderCard result={{ readerId: "r1" }} />);

    expect(await screen.findByRole("button", { name: "Перечитать" })).toBeInTheDocument();
    const card = screen.getByTestId("reader-card");
    expect(card).toHaveAttribute("data-state", "completed");
    expect(card.querySelector(".bg-success")).not.toBeNull();
    expect(screen.getByText("Глава 8 из 8").className).toContain("text-success");
  });
});

describe("ReaderCard: error", () => {
  it("failed-результат — role=alert с кнопкой retry (не disabled)", async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();
    render(<ReaderCard result={{ failed: true, error: "Модель недоступна" }} onRetry={onRetry} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Модель недоступна");
    const retry = screen.getByRole("button", { name: "Попробовать снова" });
    expect(retry).not.toBeDisabled();
    expect(retry.className).toContain("focus-visible:ring-2");

    await user.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("кнопка retry есть даже без onRetry (навигацию подключит F5)", () => {
    render(<ReaderCard result={{ failed: true, error: "Таймаут" }} />);

    expect(screen.getByRole("button", { name: "Попробовать снова" })).not.toBeDisabled();
  });

  it("книга не найдена — role=alert и «Обновить»", async () => {
    fetchReaderDb.mockResolvedValue(null);
    render(<ReaderCard result={{ readerId: "missing" }} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Книга не найдена");
    expect(screen.getByRole("button", { name: "Обновить" })).toBeInTheDocument();
  });

  it("ошибка загрузки — role=alert и retry перезагружает книгу", async () => {
    fetchReaderDb.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(content());
    const user = userEvent.setup();
    render(<ReaderCard result={{ readerId: "r1" }} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось загрузить книгу");
    await user.click(screen.getByRole("button", { name: "Повторить" }));

    await waitFor(() => expect(screen.getByText("The Lost Key")).toBeInTheDocument());
  });
});
