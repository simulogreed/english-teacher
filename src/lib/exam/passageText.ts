/**
 * Разбор текста TOEFL-пассажа, полученного в ОБЫЧНОМ ТЕКСТЕ.
 *
 * Формат ответа модели (см. prompts/toefl-reading-plain.ts):
 *
 *   TITLE: The Impact of Climate Change
 *
 *   P1: <абзац>
 *   P2: <абзац>
 *   P3: <абзац>
 *   P4: <абзац>
 *
 *   WORD: biodiversity
 *   CONTEXT: The loss of biodiversity ...
 *   INSERT: Furthermore, ...
 *
 * Модель пишет значение либо в той же строке, что и метка, либо на
 * следующей — поэтому разбор терпим к обоим вариантам.
 */

export interface ParsedPassageText {
  title: string;
  paragraphs: string[];
  vocabularyWord: string;
  vocabularyContext: string;
  insertSentence: string;
}

/** Метки абзацев. */
const PARAGRAPH_LABEL = /^P\s*([1-9])\s*:\s*(.*)$/;

/**
 * Достаёт блок «метка: значение», где значение может быть на следующих
 * строках (до следующей известной метки или конца текста).
 */
function extractLabeled(text: string, labels: string[]): string {
  const labelRe = new RegExp(`^(?:${labels.join("|")})\\s*:\\s*`, "im");
  const m = labelRe.exec(text);
  if (!m) return "";
  const rest = text.slice(m.index + m[0].length);
  // Значение может начаться на следующей строке.
  const lines = rest.split(/\r?\n/);
  const first = (lines[0] ?? "").trim();
  if (first) {
    // Если это начало следующей метки — значения нет.
    if (/^(P\s*\d|TITLE|WORD|CONTEXT|INSERT)\s*:/i.test(first)) return "";
    // Значение в первой строке — заканчиваем на пустой строке или новой метке.
    const nextIdx = lines.findIndex(
      (l, i) => i > 0 && /^(P\s*\d\s*:|TITLE\s*:|WORD\s*:|CONTEXT\s*:|INSERT\s*:)/i.test(l.trim()),
    );
    const valueLines = nextIdx === -1 ? lines : lines.slice(0, nextIdx);
    return valueLines.join(" ").trim();
  }
  // Значение начинается со следующей непустой строки.
  const start = lines.findIndex((l) => l.trim().length > 0);
  if (start === -1) return "";
  const valueLines: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^(P\s*\d\s*:|TITLE\s*:|WORD\s*:|CONTEXT\s*:|INSERT\s*:)/i.test(line)) break;
    valueLines.push(line);
  }
  return valueLines.join(" ").trim();
}

/** Разбирает текст ответа модели в структуру пассажа. */
export function parsePassageText(raw: string): ParsedPassageText {
  const text = (raw ?? "").replace(/\r\n/g, "\n");

  const title = extractLabeled(text, ["TITLE"]).trim();

  // Абзацы: строки вида «P1: ...». Значение может продолжаться на
  // следующих строках — пока не встретилась следующая метка абзаца.
  const paragraphs: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = PARAGRAPH_LABEL.exec(lines[i].trim());
    if (!m) continue;
    const parts: string[] = [];
    const inline = m[2].trim();
    if (inline) parts.push(inline);
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j].trim();
      if (PARAGRAPH_LABEL.test(line)) break;
      if (/^(TITLE|WORD|CONTEXT|INSERT)\s*:/i.test(line)) break;
      if (line.length === 0) {
        // Пустая строка конец абзаца, если дальше не текст.
        const next = lines.slice(j + 1).find((l) => l.trim().length > 0);
        if (
          !next ||
          PARAGRAPH_LABEL.test(next.trim()) ||
          /^(TITLE|WORD|CONTEXT|INSERT)\s*:/i.test(next.trim())
        ) {
          break;
        }
        continue;
      }
      parts.push(line);
    }
    const value = parts.join(" ").replace(/\s+/g, " ").trim();
    if (value) paragraphs.push(value);
  }

  const vocabularyWord = extractLabeled(text, ["WORD"]).trim();
  const vocabularyContext = extractLabeled(text, ["CONTEXT"]).trim();
  const insertSentence = extractLabeled(text, ["INSERT"]).trim();

  return { title, paragraphs, vocabularyWord, vocabularyContext, insertSentence };
}

/**
 * Дописывает недостающие поля пассажа.
 *
 * Модель иногда опускает WORD/CONTEXT/INSERT (это не критично для
 * материала). Тогда:
 *  - WORD берётся как самое длинное слово из пассажа;
 *  - CONTEXT — предложение пассажа с этим словом;
 *  - INSERT — последнее предложение последнего абзаца.
 */
export function fillMissingPassageFields(parsed: ParsedPassageText): ParsedPassageText {
  const result = { ...parsed };

  if (!result.title) {
    result.title = "Reading Passage";
  }

  if (!result.vocabularyWord) {
    const words = result.paragraphs
      .join(" ")
      .split(/\s+/)
      .map((w) => w.replace(/[^A-Za-zÀ-ÿ'-]/g, ""))
      .filter((w) => w.length >= 9);
    // Самое длинное слово — обычно редкое; при нескольких берём последнее
    // (модель обычно «выбирает» слово ближе к концу текста).
    result.vocabularyWord = words.length > 0 ? words[words.length - 1] : "environment";
  }

  if (!result.vocabularyContext) {
    const sentences = result.paragraphs
      .join(" ")
      .split(/(?<=[.!?])\s+/)
      .filter((s) => s.toLowerCase().includes(result.vocabularyWord.toLowerCase()));
    result.vocabularyContext = sentences[0] ?? result.paragraphs[0]?.slice(0, 200) ?? "";
  }

  if (!result.insertSentence) {
    const lastParagraph = result.paragraphs[result.paragraphs.length - 1] ?? "";
    const sentences = lastParagraph.split(/(?<=[.!?])\s+/).filter(Boolean);
    result.insertSentence = sentences[sentences.length - 1] ?? lastParagraph.slice(0, 150) ?? "";
  }

  return result;
}
