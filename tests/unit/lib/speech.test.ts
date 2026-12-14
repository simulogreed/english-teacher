import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { splitSpeakText, pickVoice, speakSequence, stopSpeech } from "@/lib/speech";

class MockUtterance {
  text: string;
  lang = "";
  rate = 1;
  voice: SpeechSynthesisVoice | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

function makeVoice(name: string, lang = "en-US"): SpeechSynthesisVoice {
  return { name, lang, default: false, localService: true, voiceURI: name } as SpeechSynthesisVoice;
}

interface MockSynth {
  speaking: boolean;
  paused: boolean;
  getVoices: () => SpeechSynthesisVoice[];
  speak: (u: MockUtterance) => void;
  cancel: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
}

let voices: SpeechSynthesisVoice[];
let spoken: MockUtterance[];
let synth: MockSynth;

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  voices = [makeVoice("Samantha"), makeVoice("Daniel")];
  spoken = [];
  synth = {
    speaking: false,
    paused: false,
    getVoices: () => voices,
    speak: (u) => {
      spoken.push(u);
      synth.speaking = true;
    },
    cancel: vi.fn(() => {
      synth.speaking = false;
    }),
    resume: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synth });
  vi.stubGlobal("SpeechSynthesisUtterance", MockUtterance);
});

afterEach(() => {
  stopSpeech(); // гасим активную очередь, чтобы таймеры не переехали в следующий тест
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("splitSpeakText", () => {
  it("returns the whole text as one chunk when it fits", () => {
    expect(splitSpeakText("Hello there.")).toEqual(["Hello there."]);
  });

  it("returns nothing for empty input", () => {
    expect(splitSpeakText("")).toEqual([]);
    expect(splitSpeakText("   \n ")).toEqual([]);
  });

  it("splits long text into chunks <= 240 chars along sentence borders", () => {
    const sentence = "The professor explained the process in detail. ";
    const text = sentence.repeat(30);
    const chunks = splitSpeakText(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(240);
    expect(chunks.join(" ")).toBe(text.trim());
  });

  it("splits an overlong sentence by words without losing words", () => {
    const words = Array.from({ length: 100 }, (_, i) => `word${i}`).join(" ");
    const chunks = splitSpeakText(words, 50);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(50);
    expect(chunks.join(" ")).toBe(words);
  });
});

describe("pickVoice", () => {
  it("returns null when there are no voices", () => {
    expect(pickVoice("male", [])).toBeNull();
  });

  it("returns the first voice without a hint", () => {
    expect(pickVoice(null, voices)).toBe(voices[0]);
  });

  it("matches the hint by known voice names", () => {
    expect(pickVoice("female", [makeVoice("Daniel"), makeVoice("Samantha")])?.name).toBe(
      "Samantha",
    );
    expect(pickVoice("male", [makeVoice("Samantha"), makeVoice("Daniel")])?.name).toBe("Daniel");
  });

  it("male hint never picks a voice named 'Female'", () => {
    const list = [makeVoice("Female Voice"), makeVoice("Daniel")];
    expect(pickVoice("male", list)?.name).toBe("Daniel");
  });

  it("prefers english voices for hints", () => {
    const list = [makeVoice("Zarina", "ru-RU"), makeVoice("Alex", "en-US")];
    expect(pickVoice("male", list)?.name).toBe("Alex");
  });

  it("falls back to distinct indexes when nothing matches", () => {
    const list = [makeVoice("Xena", "de-DE"), makeVoice("Yuri", "ru-RU")];
    expect(pickVoice("male", list)?.name).toBe("Xena");
    expect(pickVoice("female", list)?.name).toBe("Yuri");
  });
});

describe("speakSequence", () => {
  it("completes immediately when speech synthesis is unsupported", () => {
    Reflect.deleteProperty(window, "speechSynthesis");
    const onDone = vi.fn();
    speakSequence([{ text: "Hello" }], { onDone });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(0);
  });

  it("completes immediately for empty input", async () => {
    const onDone = vi.fn();
    speakSequence([], { onDone });
    await flush();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(0);
  });

  it("speaks chunks in order with hint voices and finishes once", async () => {
    const onDone = vi.fn();
    const onProgress = vi.fn();
    speakSequence(
      [
        { text: "First speaker line.", voiceHint: "male" },
        { text: "Second speaker line.", voiceHint: "female" },
      ],
      { onDone, onProgress },
    );
    await flush();
    expect(spoken).toHaveLength(1);
    expect(spoken[0].text).toBe("First speaker line.");
    expect(spoken[0].voice?.name).toBe("Daniel");

    spoken[0].onend?.();
    expect(spoken).toHaveLength(2);
    expect(spoken[1].text).toBe("Second speaker line.");
    expect(spoken[1].voice?.name).toBe("Samantha");

    spoken[1].onend?.();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledWith(100);

    // Повторный onend не должен перезапустить завершение.
    spoken[1].onend?.();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("без voiceHint выбирает английский голос, даже если voices[0] русский", async () => {
    voices = [makeVoice("Zarina", "ru-RU"), makeVoice("Samantha", "en-US")];
    const onDone = vi.fn();
    speakSequence([{ text: "Hello." }], { onDone });
    await flush();
    expect(spoken[0].voice?.name).toBe("Samantha");
  });

  it("advances past a chunk that errored instead of hanging", async () => {
    const onDone = vi.fn();
    speakSequence([{ text: "One." }, { text: "Two." }], { onDone });
    await flush();
    spoken[0].onerror?.();
    expect(spoken).toHaveLength(2);
    spoken[1].onend?.();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("a new sequence cancels the previous one", async () => {
    const firstDone = vi.fn();
    speakSequence([{ text: "First." }], { onDone: firstDone });
    await flush();
    speakSequence([{ text: "Second." }], {});
    expect(synth.cancel).toHaveBeenCalled();
    spoken[0].onend?.(); // событие отменённой очереди игнорируется
    expect(firstDone).not.toHaveBeenCalled();
  });

  it("handle.cancel stops the sequence without onDone", async () => {
    const onDone = vi.fn();
    const handle = speakSequence([{ text: "Line." }], { onDone });
    await flush();
    handle.cancel();
    expect(synth.cancel).toHaveBeenCalled();
    spoken[0].onend?.();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("watchdog unsticks a chunk whose onend never fires", async () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    speakSequence([{ text: "Hello world" }], { onDone });
    await vi.advanceTimersByTimeAsync(0);
    expect(spoken).toHaveLength(1);

    // Оценка: max(1200, 11 * 60 / 0.9) = 1200 мс + 10 с grace.
    await vi.advanceTimersByTimeAsync(13_000);
    expect(synth.cancel).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
