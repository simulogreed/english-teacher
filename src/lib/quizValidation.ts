/**
 * Программная валидация квиза (F5): локальная 4B-модель выдаёт дубли
 * вариантов, вопросы не по уроку и противоречивые short answers
 * («Yes, she doesn't»). Схема Zod проверяет только длину массива, поэтому
 * каждый вопрос прогоняется здесь — невалидные отбрасываются, а не
 * переписываются моделью (без retry-циклов).
 */
import type { QuizQuestion } from "../types/quiz";

/** Порог «квиз пригоден»: ceil(0.8 × 10) из контракта AC-F5-3. */
export const MIN_VALID_QUIZ_QUESTIONS = 8;

export interface RejectedQuizQuestion {
  question: string;
  reason: string;
}

export interface SanitizeQuizResult {
  questions: QuizQuestion[];
  rejected: RejectedQuizQuestion[];
}

/** lowercase, без пунктуации, одиночные пробелы — для сравнения текстов. */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const BANNED_OPTIONS = new Set([
  "all of the above",
  "none of the above",
  "все вышеперечисленное",
  "все перечисленное",
  "ничего из вышеперечисленного",
]);

/**
 * Short answer противоречив, если «Yes, …» содержит отрицание или «No, …»
 * обходится без него. Наблюдалось: «Yes, she doesn't», «No, I aren't».
 */
export function hasContradictoryShortAnswer(text: string): boolean {
  for (const match of text.matchAll(/\b(yes|no)\s*,([^.!?\n]*)/gi)) {
    const negated = /n['’]t\b|\bnot\b/i.test(match[2]);
    if (match[1].toLowerCase() === "yes" ? negated : !negated) return true;
  }
  return false;
}

function validateQuestion(question: QuizQuestion, seenQuestions: Set<string>): string | null {
  const text = typeof question.question === "string" ? question.question.trim() : "";
  if (!text) return "пустой вопрос";

  const explanation = typeof question.explanation === "string" ? question.explanation.trim() : "";
  if (explanation.length < 10) return "слишком короткое объяснение";
  if (normalizeText(explanation).includes(normalizeText(text))) {
    return "объяснение повторяет вопрос";
  }

  const options = Array.isArray(question.options) ? question.options : [];
  if (options.length !== 4) return "не 4 варианта";

  const normalizedOptions = options.map((option) =>
    typeof option === "string" ? normalizeText(option) : "",
  );
  if (normalizedOptions.some((option) => !option)) return "пустой вариант";
  if (new Set(normalizedOptions).size !== 4) return "дубль варианта";
  if (normalizedOptions.some((option) => BANNED_OPTIONS.has(option))) {
    return "вариант all/none of the above";
  }

  if (
    !Number.isInteger(question.correctIndex) ||
    question.correctIndex < 0 ||
    question.correctIndex > 3
  ) {
    return "некорректный correctIndex";
  }

  if (hasContradictoryShortAnswer(text) || hasContradictoryShortAnswer(explanation)) {
    return "противоречивый короткий ответ";
  }

  const normalizedQuestion = normalizeText(text);
  if (seenQuestions.has(normalizedQuestion)) return "дубль вопроса";
  seenQuestions.add(normalizedQuestion);

  return null;
}

export function sanitizeQuizQuestions(questions: QuizQuestion[]): SanitizeQuizResult {
  const accepted: QuizQuestion[] = [];
  const rejected: RejectedQuizQuestion[] = [];
  const seenQuestions = new Set<string>();

  for (const question of questions ?? []) {
    const reason = validateQuestion(question, seenQuestions);
    if (reason) {
      rejected.push({ question: question?.question ?? "", reason });
    } else {
      accepted.push({ ...question, question: question.question.trim() });
    }
  }

  return { questions: accepted, rejected };
}
