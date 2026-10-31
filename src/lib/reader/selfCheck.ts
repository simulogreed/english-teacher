/**
 * Детерминированный self-check ответа ученика: LLM-судья вне scope v1.
 * Сравнение по целым словам, чтобы «a» не считался ответом «A letter.».
 */

import type { ReaderQuestion } from "@/types/reader";

export function matchesAnswer(
  answer: string,
  question: Pick<ReaderQuestion, "answer" | "acceptIf">,
): boolean {
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  const user = normalize(answer);
  if (user.length < 2) return false;
  return [question.answer, ...(question.acceptIf ?? [])]
    .map(normalize)
    .filter(Boolean)
    .some((candidate) => {
      if (user === candidate) return true;
      return ` ${candidate} `.includes(` ${user} `) || ` ${user} `.includes(` ${candidate} `);
    });
}
