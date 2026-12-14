/**
 * Разбор вопросов TOEFL-Reading, полученных обычным текстом.
 *
 * Формат ответа модели (см. prompts/toefl-questions-plain.ts):
 *
 *   Q1 | What is the main idea of the passage?
 *   A | first option
 *   B | second option
 *   C | third option
 *   D | fourth option
 *   CORRECT | A
 *
 * Для Q10 список правильных ответов содержит три буквы: «A, C, E».
 */

export interface ParsedQuestion {
  /** Номер вопроса (1-10). */
  questionNumber: number;
  /** Текст вопроса. */
  question: string;
  /** Тексты вариантов ответа: A, B, C, D (для Q10 — шесть). */
  options: string[];
  /** Буква правильного варианта (для Q10 — три буквы). */
  correct: string[];
}

/**
 * Разбирает текст с вопросами.
 *
 * Возвращает только те вопросы, у которых есть текст, нужное число
 * вариантов ответа и корректный ответ. Неполные вопросы пропускаются:
 * вызывающий код это заметит (вопросов окажется меньше 10) и повторит
 * генерацию.
 */
export function parseQuestionsText(raw: string): ParsedQuestion[] {
  const text = (raw ?? "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");

  const questions: ParsedQuestion[] = [];
  let current: {
    number: number;
    question: string;
    options: Map<string, string>;
    correct: string[];
  } | null = null;

  const flush = () => {
    if (!current) return;
    const options = [...current.options.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const letters = options.map(([letter]) => letter);
    const expected = letters.length;
    // Вопрос принимается, если у него есть текст, варианты и корректный
    // ответ из числа этих вариантов.
    const valid =
      current.question.length > 0 &&
      expected >= 2 &&
      current.correct.length > 0 &&
      current.correct.every((c) => letters.includes(c));
    if (valid) {
      questions.push({
        questionNumber: current.number,
        question: current.question,
        options: options.map(([, text]) => text),
        correct: current.correct,
      });
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const qMatch = /^Q\s*(\d+)\s*\|\s*(.*)$/i.exec(line);
    if (qMatch) {
      flush();
      current = {
        number: Number.parseInt(qMatch[1], 10),
        question: qMatch[2].trim(),
        options: new Map(),
        correct: [],
      };
      continue;
    }

    if (!current) continue;

    const optMatch = /^([A-F])\s*\|\s*(.*)$/i.exec(line);
    if (optMatch) {
      current.options.set(optMatch[1].toUpperCase(), optMatch[2].trim());
      continue;
    }

    const correctMatch = /^CORRECT\s*\|\s*(.*)$/i.exec(line);
    if (correctMatch) {
      current.correct = correctMatch[1]
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-F]$/.test(s));
      continue;
    }
  }
  flush();

  return questions;
}
