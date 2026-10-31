/**
 * Извлечение текста из PDF через pdfjs-dist.
 *
 * Работает прямо в вебвью Tauri (pdf — веб-формат, Rust-плагины не нужны).
 * В браузере pdf.js требует worker; в jsdom (юнит-тесты) глобального Worker
 * нет — pdf.js сам уходит на in-process «fake worker», как и в Node.
 */

export async function extractPdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const data = new Uint8Array(await file.arrayBuffer());

  // На каждое извлечение — свежий worker: loadingTask.destroy() завершает
  // переданный port, переиспользовать его нельзя.
  if (typeof Worker !== "undefined") {
    const { default: PdfWorker } = await import("pdfjs-dist/build/pdf.worker.min.mjs?worker");
    pdfjs.GlobalWorkerOptions.workerPort = new PdfWorker();
  }

  const task = pdfjs.getDocument({ data });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(
        content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .replace(/\s+/g, " "),
      );
    }
    return pages.join("\n\n");
  } finally {
    await task.destroy().catch(() => {});
  }
}
