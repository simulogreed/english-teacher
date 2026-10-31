/**
 * Вложения чата: ученик прикрепляет файл (например, сочинение в .md),
 * приложение извлекает текст и кладёт его в контекст локальной LLM.
 *
 * Вложения живут в UI-сообщении как data-часть (`data-attachment`): произвольные
 * типы part'ов не проходят валидацию AI SDK (`uiMessagesSchema`), а `data-*`
 * проходят и при этом НЕ попадают в модель-маршрутизатор — содержимое файла
 * видит только инструмент `chat` через `toChatMessages` (см. tools.ts).
 */

/** Что показывает диалог выбора файлов. */
export const ATTACH_ACCEPT = ".md,.txt,.pdf,.docx";

/** Максимум файлов в одном сообщении. */
export const MAX_ATTACHMENT_FILES = 3;

/** Лимит «сырого» файла до извлечения текста. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/**
 * Сколько символов текста одного файла уходит в модель (~3k токенов).
 * Контекст llama-server — 8192–16384 токенов (src-tauri/src/llm.rs),
 * поэтому бюджет по всем вложениям сообщения ограничен ниже.
 */
export const MAX_ATTACHMENT_TEXT = 12_000;

/** Общий бюджет текста всех вложений одного сообщения. */
export const MAX_TOTAL_TEXT = 24_000;

export type AttachmentKind = "md" | "txt" | "pdf" | "docx" | "other";

export interface AttachmentData {
  filename: string;
  kind: AttachmentKind;
  /** Размер исходного файла в байтах. */
  size: number;
  /** Извлечённый (возможно, обрезанный) текст. */
  text: string;
  truncated: boolean;
}

export function kindOf(filename: string): AttachmentKind {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ext === "md" || ext === "markdown") return "md";
  if (ext === "txt" || ext === "text") return "txt";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  return "other";
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Достаёт данные вложения из части UI-сообщения; null для всех остальных типов.
 * Поля проверяются: данные из БД/стрима недоверенные.
 */
export function getAttachmentData(part: unknown): AttachmentData | null {
  const p = part as { type?: unknown; data?: unknown } | null;
  if (!p || p.type !== "data-attachment") return null;
  const d = p.data as Partial<AttachmentData> | undefined;
  if (!d || typeof d.filename !== "string" || typeof d.text !== "string") return null;
  return {
    filename: d.filename,
    kind: typeof d.kind === "string" ? (d.kind as AttachmentKind) : "other",
    size: typeof d.size === "number" ? d.size : 0,
    text: d.text,
    truncated: Boolean(d.truncated),
  };
}

/** Блок содержимого файла для промпта модели (toChatMessages). */
export function formatAttachmentBlock(data: AttachmentData): string {
  return `[Attached file: ${data.filename}]\n${data.text}\n[/Attached file]`;
}
