/**
 * Извлечение текста из прикреплённого файла.
 *
 * Поддерживаемые форматы первой версии: md, txt (напрямую), pdf (pdfjs-dist)
 * и docx (mammoth) — оба парсеры грузятся лениво, чтобы не тащить ~2 МБ
 * в основной бандл и чтобы юнит-тесты могли замокать ветки.
 */

import { MAX_ATTACHMENT_BYTES } from "./types";
import { kindOf } from "./types";

export interface ExtractedText {
  text: string;
  truncated: boolean;
}

/**
 * Обрезает текст до maxChars, сохраняя начало (80%) и конец (20%) —
 * в сочинении важны и вступление, и вывод. Между частями вставляется
 * честная пометка о том, сколько символов отброшено (символы маркера
 * в бюджет не входят — точность здесь не нужна, нужна прозрачность).
 */
export function truncateText(text: string, maxChars: number): ExtractedText {
  if (text.length <= maxChars) return { text, truncated: false };
  const head = Math.ceil(maxChars * 0.8);
  const tail = maxChars - head;
  const dropped = text.length - maxChars;
  const marker = `\n\n[... file truncated: ${dropped} of ${text.length} chars omitted ...]\n\n`;
  return {
    text: text.slice(0, head) + marker + text.slice(text.length - tail),
    truncated: true,
  };
}

const TEXT_KINDS = new Set(["md", "txt"]);

export async function extractText(file: File, maxChars: number): Promise<ExtractedText> {
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error(`Файл «${file.name}» больше 10 МБ`);
  }

  const kind = kindOf(file.name);
  let raw: string;

  switch (kind) {
    case "pdf": {
      const { extractPdfText } = await import("./pdf");
      raw = await extractPdfText(file);
      break;
    }
    case "docx": {
      const { extractDocxText } = await import("./docx");
      raw = await extractDocxText(file);
      break;
    }
    default: {
      if (TEXT_KINDS.has(kind) || file.type.startsWith("text/")) {
        raw = await file.text();
      } else {
        throw new Error(`Формат файла «${file.name}» не поддерживается (нужны md, txt, pdf, docx)`);
      }
    }
  }

  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    throw new Error(`Из файла «${file.name}» не удалось извлечь текст`);
  }
  return truncateText(normalized, maxChars);
}
