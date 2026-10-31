import { describe, it, expect } from "vitest";
import { safeValidateUIMessages, convertToModelMessages } from "ai";
import { withAttachmentHint } from "@/hooks/useTeacherChat";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import type { AttachmentData } from "@/lib/attachments/types";

/**
 * Контракт вложения и AI SDK.
 *
 * Валидация UI-истории в `createAgentUIStream` пропускает только известные
 * типы частей и `data-*`; произвольный тип (`attachment`, `hidden-summary`)
 * роняет весь запрос. Поэтому вложение — это `data-attachment`, и content
 * модели-маршрутизатора из него НЕ складывается (data-части выбрасываются):
 * содержимое файла получает только инструмент `chat` через toChatMessages.
 */

const essay: AttachmentData = {
  filename: "essay.md",
  kind: "md",
  size: 538,
  text: "# My Gap Year\nI think take a gap year is very usefulness.",
  truncated: false,
};

function attachmentOnlyMessage(): ChoreographerMessage {
  return {
    id: "u1",
    role: "user",
    parts: [{ type: "data-attachment", data: essay }],
  } as unknown as ChoreographerMessage;
}

describe("data-attachment: валидация AI SDK", () => {
  it("сообщение с вложением проходит safeValidateUIMessages", async () => {
    const result = await safeValidateUIMessages({
      messages: [attachmentOnlyMessage()],
    });
    expect(result.success).toBe(true);
  });

  it("сообщение с текстом и вложением тоже проходит", async () => {
    const message = {
      id: "u2",
      role: "user",
      parts: [
        { type: "text", text: "Проверь моё сочинение" },
        { type: "data-attachment", data: essay },
      ],
    } as unknown as ChoreographerMessage;
    const result = await safeValidateUIMessages({ messages: [message] });
    expect(result.success).toBe(true);
  });
});

describe("withAttachmentHint: заглушка для модели-маршрутизатора", () => {
  it("добавляет текстовую подсказку к сообщению только из вложений", () => {
    const hinted = withAttachmentHint([attachmentOnlyMessage()]);
    const textParts = hinted[0].parts.filter((p) => p.type === "text");
    expect(textParts).toHaveLength(1);
    expect((textParts[0] as { text: string }).text).toContain("essay.md");
    // data-часть сохранена: toChatMessages читает её, а не заглушку
    expect(hinted[0].parts.some((p) => p.type === "data-attachment")).toBe(true);
  });

  it("не трогает сообщение с настоящим текстом", () => {
    const message = {
      id: "u3",
      role: "user",
      parts: [
        { type: "text", text: "Check my essay" },
        { type: "data-attachment", data: essay },
      ],
    } as unknown as ChoreographerMessage;
    const hinted = withAttachmentHint([message]);
    expect(hinted).toEqual([message]);
  });

  it("не трогает сообщения без вложений", () => {
    const message = {
      id: "u4",
      role: "user",
      parts: [{ type: "text", text: "Hello" }],
    } as unknown as ChoreographerMessage;
    expect(withAttachmentHint([message])).toEqual([message]);
  });
});

describe("convertToModelMessages: содержимое файла не утекает маршрутизатору", () => {
  it("после заглушки у user-сообщения непустой контент только из подсказки", async () => {
    const hinted = withAttachmentHint([attachmentOnlyMessage()]);
    const modelMessages = await convertToModelMessages(hinted);
    expect(modelMessages).toHaveLength(1);
    const content = modelMessages[0].content;
    expect(Array.isArray(content)).toBe(true);
    const textParts = (content as Array<{ type: string; text: string }>).filter(
      (p) => p.type === "text",
    );
    expect(textParts).toHaveLength(1);
    expect(textParts[0].text).toContain("essay.md");
    // Тело файла маршрутизатору не нужно — он только выбирает инструмент
    expect(textParts[0].text).not.toContain("very usefulness");
  });
});
