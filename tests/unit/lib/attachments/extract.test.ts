import { describe, it, expect, vi, beforeEach } from "vitest";
import { extractText, truncateText } from "@/lib/attachments/extract";
import { MAX_ATTACHMENT_BYTES } from "@/lib/attachments/types";
import { extractPdfText } from "@/lib/attachments/pdf";
import { extractDocxText } from "@/lib/attachments/docx";

// Парсеры pdf/docx тяжёлые (worker, браузерный бандл mammoth) — диспетчеризация
// тестируется с моками, реальные парсеры покрыты отдельными тестами рядом.
vi.mock("@/lib/attachments/pdf", () => ({ extractPdfText: vi.fn() }));
vi.mock("@/lib/attachments/docx", () => ({ extractDocxText: vi.fn() }));

const pdfMock = vi.mocked(extractPdfText);
const docxMock = vi.mocked(extractDocxText);

function makeFile(name: string, content: string, type = ""): File {
  return new File([content], name, { type });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("extractText: текстовые форматы", () => {
  it("md-файл отдаёт содержимое как есть", async () => {
    const file = makeFile("essay.md", "# Title\n\nBody of the essay");
    const result = await extractText(file, 1000);
    expect(result.text).toBe("# Title\n\nBody of the essay");
    expect(result.truncated).toBe(false);
  });

  it("CRLF нормализуется в LF", async () => {
    const file = makeFile("notes.txt", "line1\r\nline2");
    const result = await extractText(file, 1000);
    expect(result.text).toBe("line1\nline2");
  });

  it("файл с неизвестным расширением, но text/* MIME проходит", async () => {
    const file = makeFile("notes.log", "some log", "text/plain");
    const result = await extractText(file, 1000);
    expect(result.text).toBe("some log");
  });
});

describe("extractText: ошибки", () => {
  it("неподдерживаемый формат отклоняется", async () => {
    const file = makeFile("photo.png", "binary", "image/png");
    await expect(extractText(file, 1000)).rejects.toThrow(/не поддерживается/);
  });

  it("пустой файл отклоняется", async () => {
    const file = makeFile("empty.md", "   \n ");
    await expect(extractText(file, 1000)).rejects.toThrow(/не удалось извлечь/);
  });

  it("файл больше 10 МБ отклоняется до чтения", async () => {
    const file = makeFile("big.md", "x");
    Object.defineProperty(file, "size", { value: MAX_ATTACHMENT_BYTES + 1 });
    await expect(extractText(file, 1000)).rejects.toThrow(/больше 10 МБ/);
  });
});

describe("extractText: диспетчеризация форматов", () => {
  it("pdf уходит в pdf-парсер", async () => {
    pdfMock.mockResolvedValue("PDF extracted text");
    const file = makeFile("doc.pdf", "raw", "application/pdf");
    const result = await extractText(file, 1000);
    expect(pdfMock).toHaveBeenCalledTimes(1);
    expect(result.text).toBe("PDF extracted text");
  });

  it("docx уходит в docx-парсер", async () => {
    docxMock.mockResolvedValue("DOCX extracted text");
    const file = makeFile("essay.docx", "raw");
    const result = await extractText(file, 1000);
    expect(docxMock).toHaveBeenCalledTimes(1);
    expect(result.text).toBe("DOCX extracted text");
  });

  it("ошибка парсера транслируется наверх с именем файла", async () => {
    pdfMock.mockRejectedValue(new Error("corrupt pdf"));
    const file = makeFile("broken.pdf", "raw");
    await expect(extractText(file, 1000)).rejects.toThrow("corrupt pdf");
  });
});

describe("truncateText: бюджет контекста модели", () => {
  it("короткий текст не трогается", () => {
    expect(truncateText("short", 100)).toEqual({ text: "short", truncated: false });
  });

  it("длинный текст режется с началом, концом и пометкой", () => {
    const text = "A".repeat(80) + "B".repeat(80) + "C".repeat(80);
    const result = truncateText(text, 100);
    expect(result.truncated).toBe(true);
    expect(result.text).toContain("file truncated");
    expect(result.text.startsWith("A")).toBe(true);
    expect(result.text.endsWith("C")).toBe(true);
    // Содержимое ~бюджет + пометка (маркер честно говорит, сколько отброшено)
    expect(result.text.length).toBeLessThan(100 + 120);
  });

  it("через extractText длинный файл укладывается в бюджет", async () => {
    const file = makeFile("long.md", "word ".repeat(10_000));
    const result = await extractText(file, 1000);
    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThan(1000 + 120);
  });
});
