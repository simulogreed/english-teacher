import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReaderView } from "@/components/reader/ReaderView";
import type { Reader, ReaderChapter, ReaderExercise } from "@/types/reader";

/**
 * F5 / AC-F5-1, AC-F5-4..AC-F5-7: ReaderView — full-screen чтение, focus
 * trap/Escape, глоссарий-дискложер, вопросы со скрытыми ответами, disabled
 * next во время генерации, error без сдвига прогресса, completed/after-reading.
 * F6 / AC-F6-1, AC-F6-4: CTA последней главы открывает after-reading внутри
 * ReaderView и завершает книгу.
 */

const hook = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));

vi.mock("@/hooks/useReaderGeneration", () => ({
  useReaderGeneration: () => hook.state,
}));

function makeReader(overrides: Partial<Reader> = {}): Reader {
  return {
    id: "r1",
    chatId: null,
    title: "The Missing Letter",
    level: "A2",
    blurb: "A short detective story.",
    people: [{ name: "Anna" }],
    plan: { chapters: [], people: [] },
    glossary: [],
    chapterCount: 8,
    currentChapter: 2,
    status: "active",
    createdAt: "2026-10-24T00:00:00.000Z",
    updatedAt: "2026-10-24T00:00:00.000Z",
    ...overrides,
  };
}

function makeChapter(number = 2, overrides: Partial<ReaderChapter> = {}): ReaderChapter {
  return {
    id: `c${number}`,
    readerId: "r1",
    number,
    title: `Chapter ${number} title`,
    text: "Anna read the letter in the kitchen. She smiled.\n\nLater she told Marta about it.",
    summary: "Anna reads the letter.",
    glossary: [
      { word: "letter", translation: "письмо" },
      { word: "kitchen", translation: "кухня" },
    ],
    questions: [
      {
        question: "What did Anna read?",
        answer: "A letter.",
        acceptIf: ["The letter."],
        evidence: "Anna read the letter",
      },
      {
        question: "Who did Anna tell?",
        answer: "Marta.",
        evidence: "she told Marta",
      },
    ],
    wordCount: 18,
    createdAt: "2026-10-24T00:00:00.000Z",
    ...overrides,
  };
}

const AFTER_READING: ReaderExercise[] = [
  {
    id: "e1",
    readerId: "r1",
    chapterId: null,
    type: "gap-fill",
    payload: { items: [{ sentence: "Anna read the ___." }] },
    answerKey: { items: [{ answer: "letter", evidence: "Anna read the letter" }] },
    createdAt: "2026-10-24T00:00:00.000Z",
  },
  {
    id: "e2",
    readerId: "r1",
    chapterId: null,
    type: "matching",
    payload: { left: ["Anna"], right: ["student"] },
    answerKey: { pairs: [{ left: "Anna", right: "student", evidence: "Anna read" }] },
    createdAt: "2026-10-24T00:00:00.000Z",
  },
  {
    id: "e3",
    readerId: "r1",
    chapterId: null,
    type: "discussion",
    payload: { prompts: [{ question: "What did Anna read?" }] },
    answerKey: { samples: [{ answer: "A letter.", evidence: "Anna read the letter" }] },
    createdAt: "2026-10-24T00:00:00.000Z",
  },
];

function setHook(overrides: Record<string, unknown> = {}) {
  hook.state = {
    loading: false,
    error: null,
    notFound: false,
    reader: makeReader(),
    chapters: [makeChapter()],
    exercises: [],
    generating: false,
    generationError: null,
    afterReadingGenerating: false,
    afterReadingError: null,
    generateNextChapter: vi.fn(),
    generateAfterReading: vi.fn(),
    completeAfterReading: vi.fn().mockResolvedValue(true),
    reload: vi.fn(),
    ...overrides,
  };
}

function renderView() {
  const onClose = vi.fn();
  render(<ReaderView readerId="r1" onClose={onClose} />);
  return { onClose };
}

beforeEach(() => {
  setHook();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ReaderView: состояния загрузки", () => {
  it("loading — PracticeLoading и путь назад", () => {
    setHook({ loading: true, reader: null, chapters: [] });
    renderView();

    expect(screen.getByRole("status")).toHaveTextContent("Загружаем книгу…");
    expect(screen.getByRole("button", { name: "Назад" })).toBeInTheDocument();
  });

  it("error — role=alert, retry перечитывает книгу и есть путь назад", async () => {
    const reload = vi.fn();
    setHook({ error: "Не удалось загрузить книгу.", reader: null, chapters: [], reload });
    const user = userEvent.setup();
    renderView();

    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось загрузить книгу.");
    expect(screen.getByRole("button", { name: "Назад" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("not-found — понятный текст и путь назад", () => {
    setHook({ notFound: true, reader: null, chapters: [] });
    renderView();

    expect(screen.getByText("Книга не найдена.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Назад" })).toBeInTheDocument();
  });
});

describe("ReaderView: глава и глоссарий", () => {
  it("показывает заголовок, прогресс и абзацы главы в токенах чтения", () => {
    renderView();

    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent("Chapter 2 title");
    expect(heading).toHaveAttribute("lang", "en");
    expect(heading).toHaveFocus();

    expect(screen.getByText("The Missing Letter")).toHaveAttribute("lang", "en");
    expect(screen.getByText("A2")).toBeInTheDocument();
    expect(screen.getByText("Глава 2 из 8")).toBeInTheDocument();

    expect(
      screen.getByText("Anna read the letter in the kitchen. She smiled."),
    ).toBeInTheDocument();
    expect(screen.getByText("Later she told Marta about it.")).toBeInTheDocument();
    const paragraph = screen.getByText("Later she told Marta about it.");
    expect(paragraph.className).toContain("text-base");
    expect(paragraph.className).toContain("leading-relaxed");
    expect(paragraph.className).toContain("text-foreground");
    expect(paragraph.className).toContain("mb-4");
    expect(paragraph.className).toContain("break-words");
    expect(paragraph.closest("[lang='en']")).not.toBeNull();
  });

  it("глоссарий — disclosure с aria-expanded/aria-controls и EN/RU", async () => {
    const user = userEvent.setup();
    renderView();

    const button = screen.getByRole("button", { name: "Glossary (2)" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    const panelId = button.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId as string);
    expect(panel).not.toBeNull();
    expect(panel).toHaveAttribute("hidden");
    expect(panel?.className).toContain("w-80");
    expect(panel?.className).toContain("rounded-lg");
    expect(panel?.className).toContain("border-border");
    expect(panel?.className).toContain("bg-card");
    expect(panel?.className).toContain("p-3");

    await user.click(button);

    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(panel).not.toHaveAttribute("hidden");
    expect(screen.getByText("letter")).toHaveAttribute("lang", "en");
    expect(screen.getByText("письмо")).toBeInTheDocument();
  });

  it("пустой текст главы — объяснение и путь назад, а не пустой экран", () => {
    setHook({ chapters: [makeChapter(2, { text: "   " })] });
    renderView();

    expect(screen.getByText(/Текст главы пуст\./)).toBeInTheDocument();
    expect(screen.queryByText(/Вернитесь в чат/)).toBeNull();
    expect(screen.getByRole("button", { name: "Назад" })).toBeInTheDocument();
  });

  it("нет главы — empty state с кнопкой Next chapter", () => {
    setHook({ chapters: [] });
    renderView();

    expect(screen.getByText("Глава ещё не сгенерирована.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next chapter" })).toBeInTheDocument();
  });
});

describe("ReaderView: вопросы", () => {
  it("ответы скрыты до reveal, пустой ответ блокирует Send answers", () => {
    renderView();

    expect(screen.queryByText("A letter.")).toBeNull();
    const send = screen.getByRole("button", { name: "Send answers" });
    expect(send).toBeDisabled();
    const hintId = send.getAttribute("aria-describedby");
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId as string)).toHaveTextContent(
      "Напишите хотя бы один ответ.",
    );

    const textareas = screen.getAllByRole("textbox");
    expect(textareas).toHaveLength(2);
    expect(textareas[0]).toHaveAttribute("rows", "2");
    expect(textareas[0]).toHaveAttribute("maxlength", "400");
    expect(textareas[0].className).toContain("resize-none");
  });

  it("submit → checking (aria-live) → reveal с вердиктом, эталоном и evidence", () => {
    vi.useFakeTimers();
    renderView();

    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "A letter." } });
    const send = screen.getByRole("button", { name: "Send answers" });
    expect(send).toBeEnabled();

    fireEvent.click(send);

    const status = screen
      .getAllByRole("status")
      .find((element) => element.textContent?.includes("Проверяем ответы…"));
    expect(status).toBeDefined();
    expect(status).toHaveAttribute("aria-live", "polite");

    act(() => vi.advanceTimersByTime(250));

    expect(screen.getByText("Похоже на правильный ответ.")).toBeInTheDocument();
    const live = screen
      .getAllByRole("status")
      .find((element) => element.textContent?.includes("Ответы проверены"));
    expect(live).toBeDefined();
    const reference = screen
      .getAllByText("A letter.")
      .find((element) => element.tagName === "SPAN");
    expect(reference).toHaveAttribute("lang", "en");
    expect(screen.getByText("Anna read the letter")).toHaveAttribute("lang", "en");
    expect(screen.getAllByRole("textbox")[0].className).toContain("read-only:bg-muted");
    expect(screen.getAllByRole("textbox")[0]).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Send answers" })).not.toBeInTheDocument();
  });

  it("Skip показывает эталон без вердикта", () => {
    vi.useFakeTimers();
    renderView();

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    act(() => vi.advanceTimersByTime(250));

    expect(screen.getByText("A letter.")).toBeInTheDocument();
    expect(screen.queryByText("Похоже на правильный ответ.")).toBeNull();
    expect(
      screen
        .getAllByRole("status")
        .some((element) => element.textContent?.includes("Ответы показаны.")),
    ).toBe(true);
  });

  it("пустые вопросы — понятный empty state", () => {
    setHook({ chapters: [makeChapter(2, { questions: [] })] });
    renderView();

    expect(screen.getByText("Вопросов к этой главе нет.")).toBeInTheDocument();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  });

  it.each([
    ["Anna", true],
    ["Anna is a student", true],
    ["a", false],
  ] as const)("self-check «%s» → correct=%s", (value, correct) => {
    vi.useFakeTimers();
    setHook({
      chapters: [
        makeChapter(2, {
          questions: [
            {
              question: "Who read the letter?",
              answer: "Anna",
              evidence: "Anna read the letter",
            },
          ],
        }),
      ],
    });
    renderView();

    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    act(() => vi.advanceTimersByTime(250));

    expect(
      screen.getByText(correct ? "Похоже на правильный ответ." : "Сверьтесь с эталоном."),
    ).toBeInTheDocument();
  });
});

describe("ReaderView: next chapter", () => {
  it("во время генерации кнопка disabled, aria-busy и статус объявлен", () => {
    const generateNextChapter = vi.fn();
    setHook({ generating: true, generateNextChapter });
    renderView();

    const next = screen.getByRole("button", { name: "Next chapter" });
    expect(next).toBeDisabled();
    expect(next).toHaveAttribute("aria-busy", "true");
    expect(
      screen
        .getAllByRole("status")
        .some((element) => element.textContent?.includes("Пишем главу 3…")),
    ).toBe(true);

    fireEvent.click(next);
    expect(generateNextChapter).not.toHaveBeenCalled();
  });

  it("ошибка next: alert + «Повторить», прогресс не меняется", async () => {
    const generateNextChapter = vi.fn();
    setHook({ generationError: "Не удалось сгенерировать главу.", generateNextChapter });
    const user = userEvent.setup();
    renderView();

    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось сгенерировать главу.");
    expect(screen.getByText("Глава 2 из 8")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(generateNextChapter).toHaveBeenCalledTimes(1);
  });
});

describe("ReaderView: завершение и навигация", () => {
  it("completed — Reader complete, after-reading CTA и Back to chat", async () => {
    const generateAfterReading = vi.fn();
    setHook({
      reader: makeReader({ currentChapter: 8, chapterCount: 8, status: "completed" }),
      chapters: [makeChapter(8)],
      generateAfterReading,
    });
    const { onClose } = renderView();
    const user = userEvent.setup();

    expect(screen.getByText("Все главы прочитаны")).toBeInTheDocument();
    expect(screen.queryByText("Reader complete")).toBeNull();
    const after = screen.getByRole("button", { name: "Start after-reading" });
    expect(after).toBeEnabled();
    expect(after).not.toHaveAttribute("aria-disabled", "true");

    await user.click(after);
    expect(screen.getByRole("heading", { name: "After-reading" })).toBeInTheDocument();
    expect(generateAfterReading).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Back to chat" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("завершение after-reading: один «Reader complete», фокус на success-блоке", async () => {
    const completeAfterReading = vi.fn().mockResolvedValue(true);
    setHook({
      reader: makeReader({ currentChapter: 8, chapterCount: 8 }),
      chapters: [makeChapter(8)],
      exercises: AFTER_READING,
      completeAfterReading,
    });
    renderView();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Start after-reading" }));
    await user.click(screen.getByRole("button", { name: "Показать ответы: заполните пропуски" }));
    await user.click(screen.getByRole("button", { name: "Показать ответы: соответствия" }));
    await user.click(screen.getByRole("button", { name: "Показать ответы: обсуждение" }));

    expect(screen.queryByText("Reader complete")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Завершить книгу" }));

    expect(completeAfterReading).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("Reader complete")).toHaveLength(1);
    const successBlock = screen.getByText("Reader complete").closest('[role="status"]');
    expect(successBlock).not.toBeNull();
    expect(successBlock).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("битый payload после закрытия: alert и Back to chat вместо кнопки генерации", async () => {
    const onGenerate = vi.fn();
    setHook({
      reader: makeReader({ currentChapter: 8, chapterCount: 8 }),
      chapters: [makeChapter(8)],
      exercises: [{ ...AFTER_READING[0], payload: null, answerKey: null }],
      generateAfterReading: onGenerate,
    });
    const { onClose } = renderView();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Start after-reading" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось прочитать упражнения.");
    expect(screen.queryByRole("button", { name: "Сгенерировать упражнения" })).toBeNull();
    const brokenPanel = screen.getByRole("alert").parentElement as HTMLElement;
    await user.click(within(brokenPanel).getByRole("button", { name: "Back to chat" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("последняя глава — after-reading CTA открывает секцию внутри ReaderView", async () => {
    const generateAfterReading = vi.fn();
    setHook({
      reader: makeReader({ currentChapter: 8, chapterCount: 8 }),
      chapters: [makeChapter(8)],
      generateAfterReading,
    });
    renderView();
    const user = userEvent.setup();

    const after = screen.getByRole("button", { name: "Start after-reading" });
    expect(after).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Next chapter" })).toBeNull();

    await user.click(after);
    expect(screen.getByRole("heading", { name: "After-reading" })).toBeInTheDocument();
    expect(generateAfterReading).toHaveBeenCalledTimes(1);
  });

  it("Escape и back закрывают view", async () => {
    const { onClose } = renderView();
    const user = userEvent.setup();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Назад" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("клик по абзацу → Tab остаётся внутри view → Escape закрывает", async () => {
    const { onClose } = renderView();
    const user = userEvent.setup();

    (document.activeElement as HTMLElement | null)?.blur();
    await user.click(screen.getByText("Later she told Marta about it."));
    expect(document.activeElement).toBe(document.body);

    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Назад" })).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("глоссарий раскрывается с клавиатуры", async () => {
    const user = userEvent.setup();
    renderView();

    const button = screen.getByRole("button", { name: "Glossary (2)" });
    button.focus();
    await user.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-expanded", "true");
  });

  it("focus trap на document: Tab из body возвращает фокус внутрь view", () => {
    renderView();

    const back = screen.getByRole("button", { name: "Назад" });
    const next = screen.getByRole("button", { name: "Next chapter" });

    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(back).toHaveFocus();

    next.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(back).toHaveFocus();

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(next).toHaveFocus();
  });

  it("focus trap на document: Shift+Tab из body уводит на последний элемент", () => {
    renderView();

    const next = screen.getByRole("button", { name: "Next chapter" });
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(next).toHaveFocus();
  });

  it("использует токены, reduced motion и lang=en на английском", () => {
    const { container } = render(<ReaderView readerId="r1" onClose={vi.fn()} />);

    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(container.innerHTML).toContain("motion-reduce:animate-none");
    expect(container.innerHTML).toContain("motion-reduce:transition-none");
    expect(container.querySelector(".max-w-prose")).not.toBeNull();
    expect(screen.getAllByRole("textbox")[0].closest("[lang='en']")).toBeNull();
    expect(screen.getByText("What did Anna read?")).toHaveAttribute("lang", "en");
  });
});
