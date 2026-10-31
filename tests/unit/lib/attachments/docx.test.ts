import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { extractDocxText } from "@/lib/attachments/docx";

/** Реальный mammoth (официальный браузерный бандл) на реальном docx. */

const FIXTURE = join(process.cwd(), "tests/fixtures/essay.docx");

function fixtureFile(): File {
  const bytes = readFileSync(FIXTURE);
  return new File([new Uint8Array(bytes)], "essay.docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

describe("extractDocxText: реальный DOCX", () => {
  it("извлекает текст абзацев", async () => {
    const text = await extractDocxText(fixtureFile());
    expect(text).toContain("My Essay: A Gap Year");
    expect(text).toContain("another cultures");
    // Абзацы разделены пустой строкой, разметка XML не просачивается
    expect(text).not.toContain("<w:p>");
    expect(text).toContain("\n\n");
  });
});
