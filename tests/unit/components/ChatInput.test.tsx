import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ChatInput } from "@/components/ChatInput";
import { transcribeBlob } from "@/lib/stt";

vi.mock("@/lib/stt", () => ({ transcribeBlob: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const getUserMedia = vi.fn();

class FakeMediaRecorder {
  static isTypeSupported = vi.fn(() => true);
  mimeType = "audio/webm";
  state: RecordingState = "inactive";
  ondataavailable: ((e: BlobEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {}
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["chunk"]) } as BlobEvent);
    this.onstop?.();
  }
}

function fakeStream(): MediaStream {
  return { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
}

function renderInput(props: Partial<Parameters<typeof ChatInput>[0]> = {}) {
  return render(
    <ChatInput
      value=""
      onChange={vi.fn()}
      onSend={vi.fn()}
      isLoading={false}
      onStop={vi.fn()}
      {...props}
    />,
  );
}

/** Клик «записать» → клик «остановить»: полный цикл до вставки текста. */
async function recordOnce() {
  fireEvent.click(screen.getByRole("button", { name: "Voice input" }));
  const stopBtn = await screen.findByRole("button", { name: "Stop voice input" });
  fireEvent.click(stopBtn);
}

beforeEach(() => {
  vi.clearAllMocks();
  getUserMedia.mockResolvedValue(fakeStream());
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

describe("ChatInput: кнопка микрофона", () => {
  it("настоящая кнопка с aria-label, по умолчанию активна", () => {
    renderInput();

    const mic = screen.getByRole("button", { name: "Voice input" });
    expect(mic).toBeEnabled();
    expect(mic.tagName).toBe("BUTTON");
  });

  it("заблокирована при isLoading и при disabled", () => {
    const { rerender } = renderInput({ isLoading: true });
    expect(screen.getByRole("button", { name: "Voice input" })).toBeDisabled();

    rerender(
      <ChatInput
        value=""
        onChange={vi.fn()}
        onSend={vi.fn()}
        isLoading={false}
        onStop={vi.fn()}
        disabled
      />,
    );
    expect(screen.getByRole("button", { name: "Voice input" })).toBeDisabled();
  });

  it("во время записи меняет состояние (aria-label + пульсация)", async () => {
    renderInput();

    fireEvent.click(screen.getByRole("button", { name: "Voice input" }));
    const stopBtn = await screen.findByRole("button", { name: "Stop voice input" });

    expect(stopBtn.className).toContain("animate-pulse");
    expect(stopBtn.className).toContain("text-red-500");

    // Останавливаем, чтобы не оставить «висящую» запись.
    fireEvent.click(stopBtn);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Voice input" })).toBeInTheDocument(),
    );
  });

  it("дописывает расшифровку к текущему значению через пробел", async () => {
    const onChange = vi.fn();
    vi.mocked(transcribeBlob).mockResolvedValue("world");
    renderInput({ value: "Hello", onChange });

    await recordOnce();

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("Hello world"));
  });

  it("с пустым значением вставляет текст без ведущего пробела", async () => {
    const onChange = vi.fn();
    vi.mocked(transcribeBlob).mockResolvedValue("world");
    renderInput({ onChange });

    await recordOnce();

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("world"));
  });

  it("пустая расшифровка — no-op: onChange не вызывается", async () => {
    const onChange = vi.fn();
    vi.mocked(transcribeBlob).mockResolvedValue("");
    renderInput({ onChange });

    await recordOnce();

    await waitFor(() => expect(screen.getByRole("button", { name: "Voice input" })).toBeEnabled());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("NoSpeech показывает короткий hint и не трогает значение", async () => {
    const onChange = vi.fn();
    const err = new Error("stt: речь не распознана");
    err.name = "NoSpeech";
    vi.mocked(transcribeBlob).mockRejectedValue(err);
    renderInput({ onChange });

    await recordOnce();

    expect(await screen.findByText("No speech recognized")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("отказ в доступе к микрофону показывает hint, краха нет", async () => {
    getUserMedia.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    renderInput();

    fireEvent.click(screen.getByRole("button", { name: "Voice input" }));

    expect(await screen.findByText("Microphone access denied")).toBeInTheDocument();
  });
});

describe("ChatInput: остальное поведение не сломано", () => {
  it("фейковые чипсы Data/Tone убраны — нечего кликать без обработчика", () => {
    renderInput();

    expect(screen.queryByText("Data")).not.toBeInTheDocument();
    expect(screen.queryByText("Tone")).not.toBeInTheDocument();
  });

  it("Cmd+Enter отправляет, когда не загружено", () => {
    const onSend = vi.fn();
    renderInput({ value: "hi", onSend });

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", metaKey: true });

    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("Cmd+Enter во время загрузки вызывает onStop", () => {
    const onStop = vi.fn();
    renderInput({ value: "hi", isLoading: true, onStop });

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", metaKey: true });

    expect(onStop).toHaveBeenCalledTimes(1);
  });
});

// ─── Вложения файлов ───────────────────────────────────────────────────

function attachment(filename: string) {
  return { filename, kind: "md" as const, size: 1024, text: "body", truncated: false };
}

describe("ChatInput: вложения", () => {
  it("скрытый input принимает md, txt, pdf, docx и несколько файлов", () => {
    const { container } = renderInput();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    expect(input).toBeTruthy();
    expect(input.accept).toBe(".md,.txt,.pdf,.docx");
    expect(input.multiple).toBe(true);
    expect(input.className).toContain("hidden");
  });

  it("кнопка «+» имеет aria-label и открывает выбор файла", () => {
    const { container } = renderInput();
    const input = container.querySelector('input[type="file"]')!;
    const clickSpy = vi.spyOn(input, "click");

    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));

    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("выбранные файлы уходят наверх, input сбрасывается", () => {
    const onAddFiles = vi.fn();
    const { container } = renderInput({ onAddFiles });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["# hi"], "essay.md", { type: "text/markdown" });

    fireEvent.change(input, { target: { files: [file] } });

    expect(onAddFiles).toHaveBeenCalledTimes(1);
    expect(onAddFiles.mock.calls[0][0][0].name).toBe("essay.md");
    expect(input.value).toBe("");
  });

  it("стопка с бейджом «+N» рендерится и удаляет последнее вложение", () => {
    const onRemoveLastAttachment = vi.fn();
    renderInput({
      attachments: [attachment("essay.md"), attachment("notes.md")],
      onRemoveLastAttachment,
    });

    expect(screen.getByText("+2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Убрать последнее вложение/ }));
    expect(onRemoveLastAttachment).toHaveBeenCalledTimes(1);
  });

  it("с вложениями без текста кнопка Send активна", () => {
    renderInput({ attachments: [attachment("essay.md")] });
    expect(screen.getByRole("button", { name: /Send/ })).toBeEnabled();
  });

  it("без текста и вложений Send неактивна", () => {
    renderInput();
    expect(screen.getByRole("button", { name: /Send/ })).toBeDisabled();
  });

  it("ошибка вложений показывается в alert-строке", () => {
    renderInput({ attachmentError: "Формат файла «a.png» не поддерживается" });
    expect(screen.getByRole("alert")).toHaveTextContent("не поддерживается");
  });

  it("во время извлечения текста кнопка «+» занята", () => {
    renderInput({ attachmentsBusy: true });
    expect(screen.getByRole("button", { name: "Reading file" })).toBeDisabled();
  });
});
