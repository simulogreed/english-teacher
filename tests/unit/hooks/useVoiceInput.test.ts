import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { transcribeBlob } from "@/lib/stt";
import { logger } from "@/lib/logger";

vi.mock("@/lib/stt", () => ({ transcribeBlob: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const getUserMedia = vi.fn();

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported = vi.fn(() => true);
  mimeType = "audio/webm";
  state: RecordingState = "inactive";
  ondataavailable: ((e: BlobEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {
    FakeMediaRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["chunk"]) } as BlobEvent);
    this.onstop?.();
  }
}

function fakeStream(trackStop: () => void): MediaStream {
  return { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
}

let trackStop: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  FakeMediaRecorder.instances = [];
  trackStop = vi.fn();
  getUserMedia.mockResolvedValue(fakeStream(trackStop));
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia },
    configurable: true,
    writable: true,
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function noSpeechError(): Error {
  const err = new Error("stt: речь не распознана");
  err.name = "NoSpeech";
  return err;
}

describe("useVoiceInput", () => {
  it("start запрашивает микрофон (моно 16 кГц) и переходит в recording", async () => {
    const { result } = renderHook(() => useVoiceInput());

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.status).toBe("recording");
    expect(result.current.isRecording).toBe(true);
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { channelCount: 1, sampleRate: 16000, echoCancellation: true, noiseSuppression: true },
    });
    expect(FakeMediaRecorder.instances[0].state).toBe("recording");
  });

  it("повторный start во время записи — no-op", async () => {
    const { result } = renderHook(() => useVoiceInput());

    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      await result.current.start();
    });

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("recording");
  });

  it("start не дублируется, пока getUserMedia ещё не разрешился", async () => {
    let resolveGum!: (stream: MediaStream) => void;
    getUserMedia.mockImplementation(() => new Promise<MediaStream>((res) => (resolveGum = res)));
    const { result } = renderHook(() => useVoiceInput());

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.start();
      second = result.current.start();
    });
    await act(async () => {
      resolveGum(fakeStream(trackStop));
      await Promise.all([first, second]);
    });

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(result.current.isRecording).toBe(true);
  });

  it("stop распознаёт blob, отдаёт текст и освобождает треки", async () => {
    const onTranscribed = vi.fn();
    vi.mocked(transcribeBlob).mockResolvedValue("hello there");
    const { result } = renderHook(() => useVoiceInput({ onTranscribed }));

    await act(async () => {
      await result.current.start();
    });
    act(() => {
      result.current.stop();
    });

    expect(result.current.isTranscribing).toBe(true);
    await waitFor(() => expect(result.current.status).toBe("idle"));

    expect(transcribeBlob).toHaveBeenCalledTimes(1);
    const blob = vi.mocked(transcribeBlob).mock.calls[0][0] as Blob;
    expect(blob).toBeInstanceOf(Blob);
    expect(onTranscribed).toHaveBeenCalledWith("hello there");
    expect(result.current.error).toBeNull();
    expect(trackStop).toHaveBeenCalled();
  });

  it("toggle начинает запись из idle и останавливает из recording", async () => {
    vi.mocked(transcribeBlob).mockResolvedValue("ok");
    const onTranscribed = vi.fn();
    const { result } = renderHook(() => useVoiceInput({ onTranscribed }));

    act(() => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.isRecording).toBe(true));

    act(() => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.status).toBe("idle"));
    expect(onTranscribed).toHaveBeenCalledWith("ok");
  });

  it("stop в idle — no-op, распознавание не запускается", () => {
    const { result } = renderHook(() => useVoiceInput());

    act(() => {
      result.current.stop();
    });

    expect(transcribeBlob).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
  });

  it("пустая расшифровка — no-op: колбэк не вызывается", async () => {
    const onTranscribed = vi.fn();
    vi.mocked(transcribeBlob).mockResolvedValue("");
    const { result } = renderHook(() => useVoiceInput({ onTranscribed }));

    await act(async () => {
      await result.current.start();
    });
    act(() => {
      result.current.stop();
    });
    await waitFor(() => expect(result.current.status).toBe("idle"));

    expect(onTranscribed).not.toHaveBeenCalled();
  });

  it("NoSpeech: короткий hint, warn в лог, колбэк не вызывается", async () => {
    const onTranscribed = vi.fn();
    vi.mocked(transcribeBlob).mockRejectedValue(noSpeechError());
    const { result } = renderHook(() => useVoiceInput({ onTranscribed }));

    await act(async () => {
      await result.current.start();
    });
    act(() => {
      result.current.stop();
    });
    await waitFor(() => expect(result.current.status).toBe("idle"));

    expect(result.current.error).toBe("No speech recognized");
    expect(logger.warn).toHaveBeenCalledWith("voice-input", "речь не распознана");
    expect(logger.error).not.toHaveBeenCalled();
    expect(onTranscribed).not.toHaveBeenCalled();
  });

  it("прочая ошибка распознавания: hint и error в лог", async () => {
    vi.mocked(transcribeBlob).mockRejectedValue(new Error("IPC fail"));
    const { result } = renderHook(() => useVoiceInput({ onTranscribed: vi.fn() }));

    await act(async () => {
      await result.current.start();
    });
    act(() => {
      result.current.stop();
    });
    await waitFor(() => expect(result.current.status).toBe("idle"));

    expect(result.current.error).toBe("Voice transcription failed");
    expect(logger.error).toHaveBeenCalledWith(
      "voice-input",
      "не удалось распознать запись",
      expect.any(Error),
    );
  });

  it("отказ в доступе к микрофону: hint про доступ, error в лог, статус idle", async () => {
    getUserMedia.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const { result } = renderHook(() => useVoiceInput());

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.error).toBe("Microphone access denied");
    expect(result.current.status).toBe("idle");
    // DOMException в Node не наследует Error, поэтому expect.anything().
    expect(logger.error).toHaveBeenCalledWith(
      "voice-input",
      "не удалось начать запись с микрофона",
      expect.anything(),
    );
  });

  it("иная ошибка микрофона: hint «недоступен», статус idle", async () => {
    getUserMedia.mockRejectedValue(new Error("no hardware"));
    const { result } = renderHook(() => useVoiceInput());

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.error).toBe("Microphone unavailable");
    expect(result.current.status).toBe("idle");
  });

  it("clearError сбрасывает подсказку", async () => {
    getUserMedia.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const { result } = renderHook(() => useVoiceInput());

    await act(async () => {
      await result.current.start();
    });
    expect(result.current.error).not.toBeNull();

    act(() => {
      result.current.clearError();
    });
    expect(result.current.error).toBeNull();
  });

  it("размонтирование во время записи: треки и recorder остановлены, распознавания нет", async () => {
    const onTranscribed = vi.fn();
    const { result, unmount } = renderHook(() => useVoiceInput({ onTranscribed }));

    await act(async () => {
      await result.current.start();
    });

    unmount();

    expect(trackStop).toHaveBeenCalled();
    expect(FakeMediaRecorder.instances[0].state).toBe("inactive");
    expect(transcribeBlob).not.toHaveBeenCalled();
    expect(onTranscribed).not.toHaveBeenCalled();
  });
});
