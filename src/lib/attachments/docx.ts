/**
 * Извлечение текста из DOCX через mammoth (официальный браузерный бандл —
 * обычный `mammoth` тянет node'овые fs/path и в Vite не собирается).
 */

import mammoth from "mammoth/mammoth.browser.js";

export async function extractDocxText(file: File): Promise<string> {
  const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return result.value;
}
