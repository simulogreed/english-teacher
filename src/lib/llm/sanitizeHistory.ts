/**
 * Чистка истории чата перед отправкой модели.
 *
 * Модель (Qwen3-4B) иногда печатает имитацию вызова инструмента текстом
 * («chat({ language: "english" })»). Раньше такой текст попадал в чат,
 * оседал в истории — и модель начинала копировать псевдо-вызов на каждом
 * следующем сообщении: nudge-повтор переставал помогать, чат отвечал
 * кодом вместо ответа. Гарантия, что мусор не отравляет диалог, живёт
 * здесь: вызывается из транспорта (useTeacherChat) на каждый исходящий
 * список сообщений, независимо от того, откуда история пришла
 * (новый чат, восстановление из БД, старые закэшированные сообщения).
 */

/** Строка, целиком похожая на вызов функции: `chat({ language: "english" })`. */
const PSEUDO_CALL_LINE = /^[A-Za-z_$][\w$]*(?:\.[\w$]+)*\s*\(\s*\{[\s\S]*\}\s*\)\s*;?$/;

function isPseudoToolCallText(text: string): boolean {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 && lines.every((line) => PSEUDO_CALL_LINE.test(line));
}

/**
 * Убирает из сообщений ассистента текстовые части-имитации tool call;
 * опустевшие сообщения выбрасывает целиком. Пользовательские сообщения,
 * части инструментов и обычный текст не трогаются.
 */
export function stripPseudoToolCalls<T>(messages: T[]): T[] {
  const cleaned: T[] = [];
  let changed = false;

  for (const message of messages) {
    const role = (message as { role?: string }).role;
    const parts = (message as { parts?: unknown }).parts;

    if (role !== "assistant" || !Array.isArray(parts)) {
      cleaned.push(message);
      continue;
    }

    const kept = parts.filter((part) => {
      const p = part as { type?: string; text?: unknown };
      return !(p.type === "text" && typeof p.text === "string" && isPseudoToolCallText(p.text));
    });

    if (kept.length === parts.length) {
      cleaned.push(message);
    } else if (kept.length > 0) {
      changed = true;
      cleaned.push({ ...(message as object), parts: kept } as T);
    }
    // Пустое сообщение ассистента не сохраняем: в истории оно только мешает.
    else {
      changed = true;
    }
  }

  // Ничего не вычистили — отдаём исходный массив: вызывающая сторона может
  // сравнить ссылки и понять, что история не менялась (без этого загрузка
  // сохранённого чата всегда порождала копию и лишнюю запись в хранилище).
  return changed ? cleaned : messages;
}
