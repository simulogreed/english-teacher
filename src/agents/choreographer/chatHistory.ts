import type { ChoreographerMessage } from "./agent";
import { formatAttachmentBlock, getAttachmentData } from "../../lib/attachments/types";

/**
 * Окно истории, которую видит инструмент `chat`, и превращение UI-истории
 * в сообщения модели. Вынесено из `tools.ts`: инструменту это не нужно
 * для своей логики, но вся история чата проходит именно через эти руки.
 */
export const MAX_CHAT_HISTORY = 10;

/**
 * UI-история → сообщения модели.
 *
 * Ловушки, которые уже были в проде (не убирать без тестов):
 * - якорь первого сообщения пользователя (иначе длинный чат «забывает» имя);
 * - `parts` может отсутствовать у legacy-строк из БД;
 * - вложения склеиваются с текстом в ОДНУ user-реплику;
 * - ответ репетитора живёт не в text-part, а в `hidden-summary` и в
 *   `output.parts` инструментных частей (см. AGENTS.md про LLM output).
 */
export function toChatMessages(
  messages: ChoreographerMessage[],
): Array<{ role: "user" | "assistant"; content: string }> {
  // Якорь диалога — первое сообщение пользователя: там обычно представление
  // (имя, работа, цель обучения). Окно последних сообщений его теряло, и к
  // концу длинного чата репетитор «забывал» ученика (e2e mixed-20: модель
  // дважды ответила «не знаю вашего имени» на 19-м сообщении).
  const firstUserIdx = messages.findIndex((m) => m.role === "user");
  const anchorOutsideWindow =
    firstUserIdx !== -1 && firstUserIdx < messages.length - MAX_CHAT_HISTORY;
  const window = anchorOutsideWindow
    ? [messages[firstUserIdx], ...messages.slice(-MAX_CHAT_HISTORY)]
    : messages.slice(-MAX_CHAT_HISTORY);
  const chatMessages: Array<{ role: "user" | "assistant"; content: string }> = [];

  for (const msg of window) {
    // Сообщения из БД не валидируются по форме при восстановлении: legacy- или
    // чужие строки могут лежать без массива parts. Итерация по `undefined`
    // кидала `TypeError: msg.parts is not iterable` — считаем такое сообщение
    // пустым, а не падающим.
    const parts = Array.isArray(msg.parts) ? msg.parts : [];

    if (msg.role === "user") {
      // Пользовательское сообщение: текст и вложения склеиваем в ОДНУ
      // реплику — иначе модель получает подряд идущие user-сообщения без
      // ответа между ними. Содержимое вложения уходит в блоке [Attached file].
      const chunks: string[] = [];
      for (const part of parts) {
        if (part.type === "text") {
          const text = (part as { text: string }).text;
          if (text.trim()) chunks.push(text);
        } else {
          const attachment = getAttachmentData(part);
          if (attachment) chunks.push(formatAttachmentBlock(attachment));
        }
      }
      if (chunks.length > 0) {
        chatMessages.push({ role: "user", content: chunks.join("\n\n") });
      }
      continue;
    }

    for (const part of parts) {
      if (part.type === "text") {
        const text = (part as { text: string }).text;
        if (text.trim()) {
          chatMessages.push({ role: msg.role as "user" | "assistant", content: text });
        }
      }
      if ((part.type as string) === "hidden-summary") {
        chatMessages.push({
          role: "assistant",
          content: (part as { text: string }).text,
        });
      }
      if ((part.type as string) === "tool-chat" && (part as { output?: unknown }).output) {
        const output = (part as { output: Record<string, unknown> }).output;
        if (output.parts && Array.isArray(output.parts)) {
          for (const sub of output.parts as Array<Record<string, unknown>>) {
            if (sub.type === "text" && typeof sub.text === "string" && sub.text.trim()) {
              chatMessages.push({ role: "assistant", content: sub.text });
            }
            if (sub.type === "hidden-summary" && typeof sub.text === "string") {
              chatMessages.push({ role: "assistant", content: sub.text });
            }
          }
        }
      }
      if ((part.type as string).startsWith("tool-start") && (part as { output?: unknown }).output) {
        const output = (part as { output: Record<string, unknown> }).output;
        if (output.parts && Array.isArray(output.parts)) {
          for (const sub of output.parts as Array<Record<string, unknown>>) {
            if (sub.type === "hidden-summary" && typeof sub.text === "string") {
              chatMessages.push({ role: "assistant", content: sub.text });
            }
          }
        }
      }
    }
  }

  return chatMessages;
}
