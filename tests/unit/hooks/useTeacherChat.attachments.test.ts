import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";

/**
 * Вложения в чате: черновик в хуке, отправка data-частью, откат при ошибке.
 * useChat мокается на уровне конфига (см. useTeacherChat.transport.test.ts).
 */

const h = vi.hoisted(() => ({
  useChatConfig: null as {
    transport?: { sendMessages: (args: Record<string, unknown>) => Promise<unknown> };
    onError?: (error: Error) => void;
  } | null,
  chatApi: null as {
    sendMessage: ReturnType<typeof vi.fn>;
    setMessages: ReturnType<typeof vi.fn>;
    messages: unknown[];
  } | null,
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    createAgentUIStream: vi.fn(async () => {
      return new ReadableStream({
        start(controller) {
          controller.close();
        },
      });
    }),
  };
});

vi.mock("@ai-sdk/react", () => ({
  useChat: vi.fn((config: (typeof h)["useChatConfig"]) => {
    h.useChatConfig = config;
    // api стабилен между ре-рендерами (как и в настоящем useChat):
    // иначе setState внутри sendMessage подменял бы объект, и вызов
    // chat.sendMessage терялся бы на новом экземпляре мока.
    if (!h.chatApi) {
      h.chatApi = {
        messages: [] as unknown[],
        input: "",
        setInput: vi.fn(),
        sendMessage: vi.fn(),
        setMessages: vi.fn(),
        status: "ready",
        stop: vi.fn(),
      };
    }
    return h.chatApi;
  }),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function renderTeacherChat() {
  return renderHook(() => useTeacherChat({ modelId: "local" }));
}

async function addFile(
  result: { current: ReturnType<typeof useTeacherChat> },
  name: string,
  content: string,
) {
  await act(async () => {
    await result.current.addAttachments([new File([content], name)]);
  });
}

describe("useTeacherChat: черновик вложений", () => {
  beforeEach(() => {
    h.useChatConfig = null;
    h.chatApi = null;
    vi.clearAllMocks();
  });

  it("addAttachments извлекает текст md-файла", async () => {
    const { result } = renderTeacherChat();
    await addFile(result, "essay.md", "# Essay\nBody of the essay");

    expect(result.current.attachments).toHaveLength(1);
    expect(result.current.attachments[0]).toMatchObject({
      filename: "essay.md",
      kind: "md",
      text: "# Essay\nBody of the essay",
      truncated: false,
    });
    expect(result.current.attachmentError).toBeNull();
    expect(result.current.attachmentsBusy).toBe(false);
  });

  it("неподдержанный файл — ошибка без засорения черновика", async () => {
    const { result } = renderTeacherChat();
    await act(async () => {
      await result.current.addAttachments([new File(["xx"], "photo.png", { type: "image/png" })]);
    });

    expect(result.current.attachments).toHaveLength(0);
    expect(result.current.attachmentError).toMatch(/не поддерживается/);
  });

  it("removeLastAttachment убирает последнее вложение", async () => {
    const { result } = renderTeacherChat();
    await addFile(result, "a.md", "first");
    await addFile(result, "b.md", "second");
    expect(result.current.attachments).toHaveLength(2);

    act(() => result.current.removeLastAttachment());
    expect(result.current.attachments.map((a) => a.filename)).toEqual(["a.md"]);
  });
});

describe("useTeacherChat: отправка с вложениями", () => {
  beforeEach(() => {
    h.useChatConfig = null;
    h.chatApi = null;
    vi.clearAllMocks();
  });

  it("сообщение только из вложения уходит одной data-частью", async () => {
    const { result } = renderTeacherChat();
    await addFile(result, "essay.md", "Body of the essay");

    act(() => result.current.sendMessage());

    expect(h.chatApi.sendMessage).toHaveBeenCalledTimes(1);
    const arg = h.chatApi.sendMessage.mock.calls[0][0] as {
      parts: Array<{ type: string; data?: { text?: string; filename?: string } }>;
    };
    expect(arg.parts).toHaveLength(1);
    expect(arg.parts[0].type).toBe("data-attachment");
    expect(arg.parts[0].data?.filename).toBe("essay.md");
    expect(arg.parts[0].data?.text).toBe("Body of the essay");
    expect(result.current.attachments).toHaveLength(0);
    expect(result.current.input).toBe("");
  });

  it("текст и вложение уходят одним сообщением из двух частей", async () => {
    const { result } = renderTeacherChat();
    await addFile(result, "essay.md", "Body");

    // Отдельные act: состояние input применяется к следующему рендеру
    act(() => result.current.setInput("Проверь, пожалуйста"));
    act(() => result.current.sendMessage());

    const arg = h.chatApi.sendMessage.mock.calls[0][0] as {
      parts: Array<{ type: string; text?: string }>;
    };
    expect(arg.parts.map((p) => p.type)).toEqual(["text", "data-attachment"]);
    expect(arg.parts[0].text).toBe("Проверь, пожалуйста");
  });

  it("пустой ввод без вложений — отправки нет", async () => {
    const { result } = renderTeacherChat();
    act(() => result.current.sendMessage());
    expect(h.chatApi.sendMessage).not.toHaveBeenCalled();
  });

  it("ошибка отправки возвращает вложения в черновик", async () => {
    const { result } = renderTeacherChat();
    await addFile(result, "essay.md", "Body");

    act(() => result.current.sendMessage());
    expect(result.current.attachments).toHaveLength(0);

    act(() => {
      h.useChatConfig?.onError?.(new Error("network down"));
    });

    expect(result.current.attachments).toHaveLength(1);
    expect(result.current.attachments[0].filename).toBe("essay.md");
  });
});
