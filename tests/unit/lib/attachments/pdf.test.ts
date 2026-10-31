import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { extractPdfText } from "@/lib/attachments/pdf";

/**
 * Реальный pdfjs-dist (без worker: в jsdom глобального Worker нет,
 * pdf.js уходит на in-process fake worker — как в Node).
 */

const FIXTURE = join(process.cwd(), "tests/fixtures/attachment.pdf");

function fixtureFile(): File {
  const bytes = readFileSync(FIXTURE);
  return new File([new Uint8Array(bytes)], "attachment.pdf", {
    type: "application/pdf",
  });
}

describe("extractPdfText: реальный PDF", () => {
  it("извлекает текст из страницы", async () => {
    const text = await extractPdfText(fixtureFile());
    expect(text).toContain("Hello from the PDF attachment fixture");
  });
});
