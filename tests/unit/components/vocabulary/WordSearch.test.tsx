import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * Глобальный поиск слова на странице вокабуляра: debounce-поиск по всем
 * уровням, выбор слов в тренировку, генерация карточки локальным LLM,
 * когда слова нет ни в одном словаре. Слой БД и LLM замоканы.
 */

vi.mock("@/lib/db", () => ({
  LOCAL_USER_ID: "local",
  searchVocabWords: vi.fn(),
  saveVocabularyWord: vi.fn(),
}));

vi.mock("@/lib/llm/generateWordCard", () => ({
  generateWordCard: vi.fn(),
}));

import { WordSearch } from "@/components/vocabulary/WordSearch";
import { LOCAL_USER_ID, saveVocabularyWord, searchVocabWords } from "@/lib/db";
import { generateWordCard } from "@/lib/llm/generateWordCard";
import type { VocabEntryWithProgress } from "@/types/vocabulary";

const searchMock = vi.mocked(searchVocabWords);
const generateMock = vi.mocked(generateWordCard);
const saveMock = vi.mocked(saveVocabularyWord);

function entry(overrides: Partial<VocabEntryWithProgress> = {}): VocabEntryWithProgress {
  return {
    id: "entry-run",
    word: "run",
    pos: "verb",
    translation: "бежать",
    phonetic: "/rʌn/",
    definition: "to move fast on foot",
    examples: [{ en: "I run every morning.", ru: "Я бегаю каждое утро." }],
    synonyms: ["sprint"],
    cefrLevel: "A1",
    groupName: "People & Family",
    createdAt: "2026-01-01T00:00:00.000Z",
    mastery: 0,
    isFavorite: false,
    lastReviewedAt: null,
    ...overrides,
  };
}

function typeQuery(value: string) {
  fireEvent.change(screen.getByLabelText("Поиск слова по всем уровням"), {
    target: { value },
  });
}

beforeEach(() => {
  searchMock.mockReset().mockResolvedValue([]);
  generateMock.mockReset();
  saveMock.mockReset();
});

describe("WordSearch: поиск по всем уровням", () => {
  it("запрос короче 2 символов не уходит в поиск", async () => {
    render(<WordSearch onOpenWord={() => {}} onPractice={() => {}} />);

    typeQuery("r");
    // ждём больше debounce-окна (300 мс) на реальных таймерах
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(searchMock).not.toHaveBeenCalled();
  });

  it("ищет с debounce и показывает результаты с уровнем", async () => {
    searchMock.mockResolvedValue([entry(), entry({ id: "e2", word: "runner", cefrLevel: "B2" })]);
    render(<WordSearch onOpenWord={() => {}} onPractice={() => {}} />);

    typeQuery("run");

    await waitFor(() => expect(searchMock).toHaveBeenCalledWith(LOCAL_USER_ID, "run"));
    expect(await screen.findByText("run")).toBeTruthy();
    expect(screen.getByText("runner")).toBeTruthy();
    expect(screen.getAllByText("бежать").length).toBeGreaterThan(0);
    expect(screen.getByText("A1")).toBeTruthy();
    expect(screen.getByText("B2")).toBeTruthy();
  });

  it("клик по слову открывает его в уровне", async () => {
    const onOpenWord = vi.fn();
    searchMock.mockResolvedValue([entry()]);
    render(<WordSearch onOpenWord={onOpenWord} onPractice={() => {}} />);

    typeQuery("run");

    const word = await screen.findByText("run");

    fireEvent.click(word);

    expect(onOpenWord).toHaveBeenCalledWith(expect.objectContaining({ word: "run" }));
  });

  it("выбранные слова уходят в тренировку", async () => {
    const onPractice = vi.fn();
    searchMock.mockResolvedValue([entry(), entry({ id: "e2", word: "runner" })]);
    render(<WordSearch onOpenWord={() => {}} onPractice={onPractice} />);

    typeQuery("run");

    await screen.findByText("run");

    fireEvent.click(screen.getByLabelText("Добавить «run» в тренировку"));
    fireEvent.click(await screen.findByRole("button", { name: /Тренировать \(1\)/ }));

    expect(onPractice).toHaveBeenCalledTimes(1);
    expect(onPractice.mock.calls[0][0]).toEqual([expect.objectContaining({ word: "run" })]);
  });

  it("без выбора кнопка тренировки недоступна", async () => {
    searchMock.mockResolvedValue([entry()]);
    render(<WordSearch onOpenWord={() => {}} onPractice={() => {}} />);

    typeQuery("run");

    await screen.findByText("run");

    const practiceButton = screen.getByRole("button", { name: /Тренировать/ });
    expect((practiceButton as HTMLButtonElement).disabled).toBe(true);
  });

  it("при вводе символа в активную выдачу список не заменяется спиннером", async () => {
    let resolveSecond!: (v: VocabEntryWithProgress[]) => void;
    searchMock
      .mockResolvedValueOnce([entry()])
      .mockImplementationOnce(
        () => new Promise((res) => (resolveSecond = res)) as Promise<VocabEntryWithProgress[]>,
      );
    render(<WordSearch onOpenWord={() => {}} onPractice={() => {}} />);

    typeQuery("run");
    await screen.findByText("run");

    // второй запрос ещё висит — старая выдача остаётся на месте, без «Поиск…»
    typeQuery("runn");
    await waitFor(() => expect(searchMock).toHaveBeenCalledTimes(2));
    expect(screen.getByText("run")).toBeTruthy();
    expect(screen.queryByText("Поиск…")).toBeNull();

    resolveSecond([entry({ id: "e2", word: "runner" })]);
    expect(await screen.findByText("runner")).toBeTruthy();
  });

  it("выдача — абсолютный оверлей под строкой поиска, не сдвигает контент", async () => {
    searchMock.mockResolvedValue([entry()]);
    const { container } = render(<WordSearch onOpenWord={() => {}} onPractice={() => {}} />);

    typeQuery("run");

    const inputRow = screen.getByLabelText("Поиск слова по всем уровням").closest("div")!;
    await screen.findByText("run");

    const dropdown = container.querySelector("div.absolute.inset-x-0.top-full");
    expect(dropdown).toBeTruthy();
    // оверлей — сосед строки поиска, а не её ребёнок: строка не меняет высоту
    expect(dropdown!.contains(inputRow)).toBe(false);
    expect(inputRow.contains(dropdown!)).toBe(false);
  });
});

describe("WordSearch: слова нет в словарях", () => {
  it("предлагает сгенерировать карточку, сохраняет её и добавляет слово в тренировку", async () => {
    const card = {
      word: "serendipity",
      pos: "noun",
      translation: "счастливая случайность",
      phonetic: "/ˌserənˈdɪpəti/",
      definition: "a happy accident",
      examples: [
        { en: "Meeting her was serendipity.", ru: "Встреча с ней была счастливой случайностью." },
        { en: "It was pure serendipity.", ru: "Это была чистая случайность." },
        { en: "Science favors serendipity.", ru: "Наука благоволит случайным открытиям." },
      ],
      synonyms: ["fluke"],
      cefrLevel: "C2" as const,
    };
    generateMock.mockResolvedValue(card);
    saveMock.mockResolvedValue(entry({ id: "e-ser", word: "serendipity", cefrLevel: "C2" }));
    // до генерации — пусто, после — слово появляется в выдаче
    searchMock
      .mockResolvedValueOnce([])
      .mockResolvedValue([entry({ id: "e-ser", word: "serendipity", cefrLevel: "C2" })]);
    const onPractice = vi.fn();
    render(<WordSearch onOpenWord={() => {}} onPractice={onPractice} />);

    typeQuery("serendipity");

    fireEvent.click(await screen.findByText(/Сгенерировать карточку/));

    await waitFor(() => expect(generateMock).toHaveBeenCalledWith("serendipity"));
    await waitFor(() =>
      expect(saveMock).toHaveBeenCalledWith(
        expect.objectContaining({ word: "serendipity", phonetic: card.phonetic }),
      ),
    );
    // слово перечитано из словаря и сразу выбрано в тренировку
    await waitFor(() => expect(searchMock).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole("button", { name: /Тренировать \(1\)/ }));

    expect(onPractice).toHaveBeenCalledTimes(1);
    expect(onPractice.mock.calls[0][0][0]).toMatchObject({ word: "serendipity" });
  });

  it("ошибка LLM показывает повтор, а не молчание", async () => {
    generateMock.mockRejectedValue(new Error("llm down"));
    searchMock.mockResolvedValue([]);
    render(<WordSearch onOpenWord={() => {}} onPractice={() => {}} />);

    typeQuery("qwerty");

    fireEvent.click(await screen.findByText(/Сгенерировать карточку/));

    expect(await screen.findByText("Не удалось сгенерировать карточку.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Повторить" })).toBeTruthy();
  });

  it("ошибка БД поиска показывается сообщением", async () => {
    searchMock.mockRejectedValue(new Error("db lock"));
    render(<WordSearch onOpenWord={() => {}} onPractice={() => {}} />);

    typeQuery("word");

    expect(await screen.findByText(/Не удалось выполнить поиск/)).toBeTruthy();
  });
});
