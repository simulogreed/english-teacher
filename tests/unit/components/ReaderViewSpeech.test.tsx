import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Reader, ReaderChapter } from "@/types/reader";

/**
 * Озвучка главы: кнопка появляется только при поддержке speechSynthesis,
 * запускает speakSequence по абзацам и останавливает речь при уходе/смене главы.
 */

const speech = vi.hoisted(() => ({
  supported: true,
  speakSequence: vi.fn(() => ({ cancel: vi.fn() })),
  stopSpeech: vi.fn(),
}));

vi.mock("@/lib/speech", () => ({
  isSpeechSupported: () => speech.supported,
  speakSequence: speech.speakSequence,
  stopSpeech: speech.stopSpeech,
}));

const hook = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("@/hooks/useReaderGeneration", () => ({
  useReaderGeneration: () => hook.state,
}));

import { ReaderView } from "@/components/reader/ReaderView";

const READER: Reader = {
  id: "r1",
  chatId: null,
  title: "The Missing Letter",
  level: "A2",
  blurb: "A short detective story.",
  people: [],
  plan: { chapters: [], people: [] },
  glossary: [],
  chapterCount: 8,
  currentChapter: 1,
  status: "active",
  createdAt: "2026-10-24T00:00:00.000Z",
  updatedAt: "2026-10-24T00:00:00.000Z",
};

const CHAPTER: ReaderChapter = {
  id: "c1",
  readerId: "r1",
  number: 1,
  title: "Chapter 1",
  text: "Anna read the letter.\n\nShe smiled.",
  summary: "Anna finds a letter.",
  glossary: [{ word: "letter", translation: "письмо" }],
  questions: [],
  wordCount: 7,
  createdAt: "2026-10-24T00:00:00.000Z",
};

function setHook() {
  hook.state = {
    loading: false,
    error: null,
    notFound: false,
    reader: READER,
    chapters: [CHAPTER],
    exercises: [],
    generating: false,
    generationError: null,
    afterReadingGenerating: false,
    afterReadingError: null,
    generateNextChapter: vi.fn(),
    generateAfterReading: vi.fn(),
    completeAfterReading: vi.fn().mockResolvedValue(true),
    reload: vi.fn(),
  };
}

beforeEach(() => {
  speech.supported = true;
  speech.speakSequence.mockClear();
  speech.stopSpeech.mockClear();
  setHook();
});

describe("ReaderView: озвучка главы", () => {
  it("запускает speakSequence по абзацам и переключает кнопку", async () => {
    const user = userEvent.setup();
    render(<ReaderView readerId="r1" onClose={vi.fn()} />);

    const listen = screen.getByRole("button", { name: "Слушать главу" });
    await user.click(listen);
    expect(speech.speakSequence).toHaveBeenCalledTimes(1);
    expect(speech.speakSequence).toHaveBeenCalledWith(
      [{ text: "Anna read the letter." }, { text: "She smiled." }],
      expect.objectContaining({ rate: 0.9, onDone: expect.any(Function) }),
    );
    const stop = screen.getByRole("button", { name: "Остановить чтение" });
    expect(stop).toHaveAttribute("aria-pressed", "true");

    await user.click(stop);
    expect(speech.stopSpeech).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Слушать главу" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("при недоступном speechSynthesis кнопки озвучки нет", () => {
    speech.supported = false;
    render(<ReaderView readerId="r1" onClose={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Слушать главу" })).toBeNull();
  });
});
