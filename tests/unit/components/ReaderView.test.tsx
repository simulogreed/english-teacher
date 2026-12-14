import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReaderView } from "@/components/reader/ReaderView";
import {
  loadReaderQuestionProgress,
  loadReaderScrollPosition,
  loadReaderSelectedChapter,
  saveReaderQuestionProgress,
  saveReaderScrollPosition,
  saveReaderSelectedChapter,
} from "@/lib/reader/readingProgress";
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
  window.localStorage.clear();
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

    // Глоссарные слова («letter», «kitchen») теперь кнопки, поэтому полный
    // текст абзаца проверяем по textContent, а не по одному текстовому узлу.
    expect(screen.getAllByTestId("chapter-paragraph")[0].textContent).toBe(
      "Anna read the letter in the kitchen. She smiled.",
    );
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

    const button = screen.getByRole("button", { name: "Глоссарий (2)" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    const panelId = button.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId as string);
    expect(panel).not.toBeNull();
    expect(panel).toHaveAttribute("hidden");
    expect(panel?.className).toContain("max-w-md");
    expect(panel?.className).toContain("rounded-lg");
    expect(panel?.className).toContain("border-border");
    expect(panel?.className).toContain("bg-card");
    expect(panel?.className).toContain("p-3");

    await user.click(button);

    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(panel).not.toHaveAttribute("hidden");
    expect(within(panel as HTMLElement).getByText("letter")).toHaveAttribute("lang", "en");
    expect(screen.getByText("письмо")).toBeInTheDocument();
  });

  it("пустой текст главы — объяснение и путь назад, а не пустой экран", () => {
    setHook({ chapters: [makeChapter(2, { text: "   " })] });
    renderView();

    expect(screen.getByText(/Текст главы пуст\./)).toBeInTheDocument();
    expect(screen.queryByText(/Вернитесь в чат/)).toBeNull();
    expect(screen.getByRole("button", { name: "Назад" })).toBeInTheDocument();
  });

  it("нет главы — empty state с кнопкой Следующая глава", () => {
    setHook({ chapters: [] });
    renderView();

    expect(screen.getByText("Глава ещё не сгенерирована.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Следующая глава" })).toBeInTheDocument();
  });
});

describe("ReaderView: вопросы", () => {
  it("ответы скрыты до reveal, пустой ответ блокирует Проверить ответы", () => {
    renderView();

    expect(screen.queryByText("A letter.")).toBeNull();
    const send = screen.getByRole("button", { name: "Проверить ответы" });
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
    const send = screen.getByRole("button", { name: "Проверить ответы" });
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
    expect(screen.queryByRole("button", { name: "Проверить ответы" })).not.toBeInTheDocument();
  });

  it("Пропустить показывает эталон без вердикта", () => {
    vi.useFakeTimers();
    renderView();

    fireEvent.click(screen.getByRole("button", { name: "Пропустить" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Проверить ответы" }));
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

    const next = screen.getByRole("button", { name: "Следующая глава" });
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
  it("completed — Книга прочитана, after-reading CTA и Назад в чат", async () => {
    const generateAfterReading = vi.fn();
    setHook({
      reader: makeReader({ currentChapter: 8, chapterCount: 8, status: "completed" }),
      chapters: [makeChapter(8)],
      generateAfterReading,
    });
    const { onClose } = renderView();
    const user = userEvent.setup();

    expect(screen.getByText("Все главы прочитаны")).toBeInTheDocument();
    expect(screen.queryByText("Книга прочитана")).toBeNull();
    const after = screen.getByRole("button", { name: "Задания по книге" });
    expect(after).toBeEnabled();
    expect(after).not.toHaveAttribute("aria-disabled", "true");

    await user.click(after);
    expect(screen.getByRole("heading", { name: "Задания по книге" })).toBeInTheDocument();
    expect(generateAfterReading).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Назад в чат" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("завершение after-reading: один «Книга прочитана», фокус на success-блоке", async () => {
    const completeAfterReading = vi.fn().mockResolvedValue(true);
    setHook({
      reader: makeReader({ currentChapter: 8, chapterCount: 8 }),
      chapters: [makeChapter(8)],
      exercises: AFTER_READING,
      completeAfterReading,
    });
    renderView();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Задания по книге" }));
    await user.click(screen.getByRole("button", { name: "Показать ответы: заполните пропуски" }));
    await user.click(screen.getByRole("button", { name: "Показать ответы: соответствия" }));
    await user.click(screen.getByRole("button", { name: "Показать ответы: обсуждение" }));

    expect(screen.queryByText("Книга прочитана")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Завершить книгу" }));

    expect(completeAfterReading).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("Книга прочитана")).toHaveLength(1);
    const successBlock = screen.getByText("Книга прочитана").closest('[role="status"]');
    expect(successBlock).not.toBeNull();
    expect(successBlock).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("битый payload после закрытия: alert и Назад в чат вместо кнопки генерации", async () => {
    const onGenerate = vi.fn();
    setHook({
      reader: makeReader({ currentChapter: 8, chapterCount: 8 }),
      chapters: [makeChapter(8)],
      exercises: [{ ...AFTER_READING[0], payload: null, answerKey: null }],
      generateAfterReading: onGenerate,
    });
    const { onClose } = renderView();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Задания по книге" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось прочитать упражнения.");
    expect(screen.queryByRole("button", { name: "Сгенерировать упражнения" })).toBeNull();
    const brokenPanel = screen.getByRole("alert").parentElement as HTMLElement;
    await user.click(within(brokenPanel).getByRole("button", { name: "Назад в чат" }));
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

    const after = screen.getByRole("button", { name: "Задания по книге" });
    expect(after).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Следующая глава" })).toBeNull();

    await user.click(after);
    expect(screen.getByRole("heading", { name: "Задания по книге" })).toBeInTheDocument();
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

    const button = screen.getByRole("button", { name: "Глоссарий (2)" });
    button.focus();
    await user.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-expanded", "true");
  });

  it("focus trap на document: Tab из body возвращает фокус внутрь view", () => {
    renderView();

    const back = screen.getByRole("button", { name: "Назад" });
    const next = screen.getByRole("button", { name: "Следующая глава" });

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

    const next = screen.getByRole("button", { name: "Следующая глава" });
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

describe("ReaderView: переработка чтения", () => {
  it("оглавление: открывает прочитанную главу, не предлагает писать новую, возвращает к текущей", async () => {
    const user = userEvent.setup();
    setHook({
      chapters: [
        makeChapter(1, { text: "First chapter text. Anna smiled." }),
        makeChapter(2),
      ],
    });
    renderView();

    await user.click(screen.getByRole("button", { name: "Оглавление" }));
    expect(screen.getByRole("navigation", { name: "Оглавление книги" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Chapter 1 title/ }));
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Chapter 1 title");
    expect(screen.getByText("Глава 1 из 8")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Следующая глава" })).toBeNull();
    expect(screen.getByRole("button", { name: "К текущей главе" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "К текущей главе" }));
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Chapter 2 title");
    expect(screen.getByRole("button", { name: "Следующая глава" })).toBeInTheDocument();
  });

  it("Escape при открытом оглавлении закрывает его, а не всю книгу", async () => {
    const user = userEvent.setup();
    const { onClose } = renderView();
    await user.click(screen.getByRole("button", { name: "Оглавление" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("navigation", { name: "Оглавление книги" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    // Второй Escape уже закрывает книгу.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("размер шрифта меняет абзац и сохраняется в localStorage", async () => {
    const user = userEvent.setup();
    renderView();
    const paragraph = () => screen.getAllByTestId("chapter-paragraph")[0];
    expect(paragraph().className).toContain("text-base");

    await user.click(screen.getByRole("button", { name: "Увеличить шрифт" }));
    expect(paragraph().className).toContain("text-lg");
    expect(window.localStorage.getItem("reader-font-size")).toBe("lg");
    expect(screen.getByRole("button", { name: "Увеличить шрифт" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Уменьшить шрифт" }));
    await user.click(screen.getByRole("button", { name: "Уменьшить шрифт" }));
    expect(paragraph().className).toContain("text-sm");
    expect(window.localStorage.getItem("reader-font-size")).toBe("sm");
  });

  it("клик по слову из глоссария в тексте показывает перевод и пример", async () => {
    const user = userEvent.setup();
    renderView();
    const word = screen.getByRole("button", { name: /letter — письмо/ });
    await user.click(word);
    const note = screen.getByRole("note", { name: "Перевод слова letter" });
    expect(note).toHaveTextContent("письмо");
  });

  it("глоссарий сохраняет слово в словарь через onSaveWord и знает уже сохранённые", async () => {
    const user = userEvent.setup();
    const loadSavedWords = vi.fn(async () => new Set(["kitchen"]));
    const onSaveWord = vi.fn(async () => {});
    render(
      <ReaderView
        readerId="r1"
        onClose={vi.fn()}
        loadSavedWords={loadSavedWords}
        onSaveWord={onSaveWord}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Глоссарий (2)" }));
    await waitFor(() =>
      expect(loadSavedWords).toHaveBeenCalledWith(["letter", "kitchen"]),
    );
    expect(screen.getByRole("button", { name: "Слово «kitchen» уже в словаре" })).toBeDisabled();
    await user.click(
      screen.getByRole("button", { name: "Сохранить слово «letter» в словарь" }),
    );
    expect(onSaveWord).toHaveBeenCalledWith(
      expect.objectContaining({ word: "letter", translation: "письмо" }),
      "A2",
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Слово «letter» уже в словаре" })).toBeDisabled(),
    );
  });

  it("сохраняет введённый ответ и восстанавливает reveal после повторного открытия", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <ReaderView readerId="r1" onClose={vi.fn()} />,
    );
    await user.type(screen.getAllByRole("textbox")[0], "A letter.");
    expect(loadReaderQuestionProgress("r1", 2)?.answers[0]).toBe("A letter.");

    saveReaderQuestionProgress("r1", 2, {
      answers: { 0: "A letter." },
      revealed: true,
      skipped: false,
    });
    unmount();

    renderView();
    expect(screen.getAllByRole("textbox")[0]).toHaveValue("A letter.");
    expect(screen.getByText("Похоже на правильный ответ.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Проверить ответы" })).not.toBeInTheDocument();
  });

  it("восстанавливает позицию скролла главы и сохраняет её при прокрутке", () => {
    const scrollTo = vi.spyOn(Element.prototype, "scrollTo");
    try {
      saveReaderScrollPosition("r1", 2, 320);
      renderView();
      expect(scrollTo).toHaveBeenCalledWith({ top: 320 });

      const scroller = screen.getByTestId("reader-scroll");
      Object.defineProperty(scroller, "scrollTop", { configurable: true, value: 480 });
      fireEvent.scroll(scroller);
      expect(loadReaderScrollPosition("r1", 2)).toBe(480);
    } finally {
      scrollTo.mockRestore();
    }
  });

  it("восстанавливает вручную выбранную главу при повторном открытии", () => {
    saveReaderSelectedChapter("r1", 1);
    setHook({
      chapters: [makeChapter(1, { text: "First chapter." }), makeChapter(2)],
    });
    renderView();

    // Книга на главе 2, но ученик останавливался на главе 1.
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Chapter 1 title");
    expect(screen.getByText("Глава 1 из 8")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "К текущей главе" })).toBeInTheDocument();
  });

  it("битая/несуществующая выбранная глава → текущая глава", () => {
    saveReaderSelectedChapter("r1", 99);
    setHook({ chapters: [makeChapter(2)] });
    renderView();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Chapter 2 title");
    expect(screen.queryByRole("button", { name: "К текущей главе" })).toBeNull();
  });

  it("выбор главы в оглавлении запоминается; «К текущей главе» сбрасывает сохранение", async () => {
    const user = userEvent.setup();
    setHook({
      chapters: [makeChapter(1, { text: "First chapter." }), makeChapter(2)],
    });
    renderView();

    await user.click(screen.getByRole("button", { name: "Оглавление" }));
    await user.click(screen.getByRole("button", { name: /Chapter 1 title/ }));
    expect(loadReaderSelectedChapter("r1")).toBe(1);

    await user.click(screen.getByRole("button", { name: "К текущей главе" }));
    expect(loadReaderSelectedChapter("r1")).toBe(2);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Chapter 2 title");
  });

  it("дизайн-иерархия главы: eyebrow «ГЛАВА N», крупный заголовок, пилюли меты", () => {
    setHook({
      reader: makeReader({
        plan: {
          chapters: [],
          people: [],
          learningFocus: {
            currentTopics: ["Past Perfect"],
            masteredTopics: [],
            weakAreas: [],
            goals: [],
            activeTargets: ["Past Perfect"],
            omittedCurrentTopics: 0,
            omittedMasteredTopics: 0,
            hasProfile: true,
          },
        },
      }),
    });
    renderView();

    // Eyebrow отдельным элементом, не внутри h2 — заголовок остаётся чистым.
    // В DOM текст «Глава 2», прописная форма — от CSS uppercase.
    const eyebrow = screen.getByText(/^Глава 2$/i);
    expect(eyebrow.className).toContain("uppercase");
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent("Chapter 2 title");
    expect(heading.className).toContain("text-xl");
    expect(eyebrow.parentElement).not.toBe(heading);

    // Мета и фокус — пилюли; фокус выделен акцентным фоном.
    const stats = screen.getByText(/412 слов|слов · ≈/);
    expect(stats.className).toContain("rounded-full");
    expect(stats.className).toContain("bg-secondary");
    const focus = screen.getByText(/Фокус:/);
    expect(focus.className).toContain("rounded-full");
    expect(focus.className).toContain("bg-accent/10");
  });

  it("управление шрифтом — группированная пилюля с рамкой", () => {
    renderView();
    const smaller = screen.getByRole("button", { name: "Уменьшить шрифт" });
    const larger = screen.getByRole("button", { name: "Увеличить шрифт" });
    // Обе кнопки и подпись размера живут в одном контейнере с рамкой.
    expect(smaller.parentElement).toBe(larger.parentElement);
    expect(smaller.parentElement?.className).toContain("border-border");
    expect(smaller.parentElement?.className).toContain("rounded-lg");
    expect(smaller.parentElement?.textContent).toContain("обычный");
  });

  it("вопросы — нумерованные карточки с рамкой", () => {
    renderView();
    // Сквозные бейджи рядом с текстом каждого вопроса.
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    const question = screen.getByText("What did Anna read?");
    const card = question.closest("li");
    expect(card?.className).toContain("border");
    expect(card?.className).toContain("bg-card");
    // Бейдж — сосед текста, а не часть строки вопроса (иначе сломается точный поиск).
    expect(question.textContent).toBe("What did Anna read?");
  });

  it("оглавление: заголовок панели, акцент на текущей главе, чип «скоро»", async () => {
    const user = userEvent.setup();
    setHook({
      reader: makeReader({
        plan: {
          chapters: [1, 2, 3, 4].map((number) => ({
            number,
            title: `Chapter ${number} title`,
            summary: `Summary ${number}.`,
          })),
          people: [],
        },
      }),
      chapters: [makeChapter(1, { text: "First chapter." }), makeChapter(2)],
    });
    renderView();

    await user.click(screen.getByRole("button", { name: "Оглавление" }));
    const nav = screen.getByRole("navigation", { name: "Оглавление книги" });
    expect(nav).toHaveTextContent("Оглавление");

    const current = screen.getByRole("button", { name: /Chapter 2 title/ });
    expect(current.className).toContain("bg-accent/10");
    expect(current.getAttribute("aria-current")).toBe("true");
    // Ненаписанные главы — чип «скоро», а не разбросанный текст.
    expect(screen.getAllByText("скоро").length).toBeGreaterThan(0);
    expect(screen.getAllByText("скоро")[0].className).toContain("rounded-full");
  });

  it("показывает явный прогресс книги и статус написанных глав", () => {
    renderView();
    const progress = screen.getByRole("progressbar", { name: "Прогресс книги" });
    expect(progress).toHaveAttribute("aria-valuemax", "8");
    expect(progress).toHaveAttribute("aria-valuenow", "2");
    expect(progress).toHaveAttribute("aria-valuetext", "Написано 2 из 8 глав");
  });

  it("показывает фокус книги из плана и время чтения", () => {
    setHook({
      reader: makeReader({
        plan: {
          chapters: [],
          people: [],
          learningFocus: {
            currentTopics: ["Present Perfect"],
            masteredTopics: [],
            weakAreas: [],
            goals: [],
            activeTargets: ["Present Perfect"],
            omittedCurrentTopics: 0,
            omittedMasteredTopics: 0,
            hasProfile: true,
          },
        },
      }),
      chapters: [makeChapter(2, { wordCount: 360 })],
    });
    renderView();
    expect(screen.getByText(/Фокус:/)).toHaveTextContent("Present Perfect");
    expect(screen.getByText(/≈ 2 мин чтения/)).toBeInTheDocument();
  });
});
