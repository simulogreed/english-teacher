/**
 * Генерация следующей главы graded reader (F5) — чистая async-функция без
 * React и без записи в БД. Поток: текст отдельным вызовом → JSON главы
 * отдельным вызовом (один JSON-only retry) → level gate F1 → ровно один
 * repair → готовый `ReaderChapterInput`. Delivery-first (F8b): нарушения
 * gate после repair не блокируют выдачу — идут в `qualityWarnings`;
 * `ReaderGenerationError` — только настоящие провалы (главы нет в плане,
 * JSON не разобрался).
 *
 * Сохранение и прогресс — забота вызывающего хука (`useReaderGeneration`).
 */

import { generateText } from "ai";
import { createModel, LOCAL_LLM_TEMPERATURE } from "@/agents/shared/model";
import { llmGenerateObject } from "@/lib/llm/client";
import { readerChapterJsonSchema } from "@/agents/choreographer/schemas";
import {
  buildReaderChapterJsonPrompt,
  buildReaderChapterTextPrompt,
  buildReaderJsonRepairNote,
  buildReaderRepairNote,
} from "@/agents/choreographer/prompts";
import { lemmatize, tokenize } from "@/lib/reader/lemmatize";
import { checkEvidence, validateReaderChapter } from "@/lib/reader/validate";
import { logger } from "@/lib/logger";
import type {
  Reader,
  ReaderChapter,
  ReaderChapterInput,
  ReaderChapterPlan,
  ReaderPerson,
  ReaderQuestion,
} from "@/types/reader";
import type { ReaderLevel } from "@/lib/reader/level";

export interface GenerateChapterInput {
  reader: Reader;
  /** Предыдущая (последняя сохранённая) глава: summary и carry-over. */
  previousChapter?: ReaderChapter;
  chapters: ReaderChapter[];
}

/** Настоящий провал генерации (главы нет в плане, JSON не разобрался). */
export class ReaderGenerationError extends Error {
  readonly violations: string[];

  constructor(message: string, violations: string[] = []) {
    super(message);
    this.name = "ReaderGenerationError";
    this.violations = violations;
  }
}

type ChapterJson = ReturnType<typeof readerChapterJsonSchema.parse>;
type BookPlan = {
  title: string;
  blurb: string;
  people: ReaderPerson[];
  chapters: ReaderChapterPlan[];
};
type JsonPlan = { title: string; people: ReaderPerson[] };

/**
 * Бюджет проза-вызова главы, в токенах: 500–700 слов ≈ 1200. Без капа
 * Qwen3-4B при некоторых планах зацикливается без EOS и генерит до упора
 * контекста (>6 минут, live e2e 2026-10-26); здесь таймаута нет вовсе —
 * ReaderView зависал бы навсегда. Кап + frequencyPenalty (разрыв повторов)
 * держат вызов в ~35 с (см. READER_TEXT_MAX_OUTPUT_TOKENS в tools.ts).
 */
const READER_TEXT_MAX_OUTPUT_TOKENS = 1_500;

/** Текст главы — plain prose, отдельный вызов (без JSON-обёртки). */
async function generateChapterText(
  plan: BookPlan,
  chapter: ReaderChapterPlan,
  level: ReaderLevel,
  previousGlossary: string[],
  previousSummary: string | undefined,
  repairNote?: string,
): Promise<string> {
  const result = await generateText({
    model: createModel("local"),
    temperature: LOCAL_LLM_TEMPERATURE,
    maxRetries: 0,
    maxOutputTokens: READER_TEXT_MAX_OUTPUT_TOKENS,
    frequencyPenalty: 0.3,
    prompt: buildReaderChapterTextPrompt({
      plan,
      chapter,
      level,
      previousGlossary,
      previousSummary,
      repairNote,
    }),
  });
  return result.text.trim();
}

/**
 * JSON главы по готовому тексту. Один JSON-only retry с тем же текстом:
 * сбой JSON не перегенерирует уже полученную прозу (AC-F5-3).
 */
async function generateChapterJson(
  plan: JsonPlan,
  chapter: ReaderChapterPlan,
  text: string,
  level: ReaderLevel,
  repairNote?: string,
): Promise<ChapterJson> {
  const prompt = buildReaderChapterJsonPrompt({ plan, chapter, text, level, repairNote });
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await llmGenerateObject("local", "readerChapterJsonSchema", prompt);
      const parsed = readerChapterJsonSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
      logger.warn("[reader]", "chapter json invalid", parsed.error.message);
    } catch (error) {
      logger.warn("[reader]", "chapter json failed", error);
    }
  }
  throw new ReaderGenerationError("Не удалось разобрать материалы главы.");
}

/** Причины отказа level gate строками — вход одного repair-промпта (≤6 внутри). */
function collectViolations(
  level: ReaderLevel,
  text: string,
  properNouns: string[],
  previousGlossaryLemmas: string[],
  previousSentences: string[],
  questions: ReaderQuestion[],
): string[] {
  const result = validateReaderChapter({
    level,
    text,
    properNouns,
    previousGlossaryLemmas,
    previousSentences,
    evidence: questions[0]?.evidence,
  });
  const violations = result.violations.map((violation) => violation.message);
  questions.slice(1).forEach((question, index) => {
    if (question.evidence && !checkEvidence(question.evidence, text).ok) {
      violations.push(`evidence not found for Q${index + 2}`);
    }
  });
  return violations;
}

export async function generateChapter({
  reader,
  previousChapter,
  chapters,
}: GenerateChapterInput): Promise<ReaderChapterInput> {
  const nextNumber = reader.currentChapter + 1;
  const chapterPlan = reader.plan.chapters.find((chapter) => chapter.number === nextNumber);
  if (!chapterPlan) {
    throw new ReaderGenerationError(`В плане книги нет главы ${nextNumber}.`);
  }

  const previous =
    previousChapter ?? chapters.find((chapter) => chapter.number === reader.currentChapter);
  const previousGlossary = reader.glossary.map((entry) => entry.word);
  const previousGlossaryLemmas = previousGlossary.map(lemmatize);
  const previousSentences =
    previous?.text
      .split(/(?<=[.!?…])\s+|\n+/u)
      .map((sentence) => sentence.trim())
      .filter(Boolean) ?? [];
  const properNouns = reader.people.map((person) => person.name);
  const plan: BookPlan = {
    title: reader.title,
    blurb: reader.blurb,
    people: reader.people,
    chapters: reader.plan.chapters,
  };
  const jsonPlan: JsonPlan = { title: reader.title, people: reader.people };

  const generate = async (repairNote?: string) => {
    const text = await generateChapterText(
      plan,
      chapterPlan,
      reader.level,
      previousGlossary,
      previous?.summary,
      repairNote,
    );
    const json = await generateChapterJson(jsonPlan, chapterPlan, text, reader.level);
    const violations = collectViolations(
      reader.level,
      text,
      properNouns,
      previousGlossaryLemmas,
      previousSentences,
      json.questions,
    );
    return { text, json, violations };
  };

  let attempt = await generate();
  if (attempt.violations.length > 0) {
    logger.warn("[reader]", "chapter repair", attempt.violations.slice(0, 6).join("; "));
    // Сломаны только evidence — текст уже прошёл gate: repair только JSON
    // вопросов по тому же тексту (полная перегенерация губила хорошую прозу).
    if (attempt.violations.every((violation) => /^evidence/i.test(violation))) {
      const json = await generateChapterJson(
        jsonPlan,
        chapterPlan,
        attempt.text,
        reader.level,
        buildReaderJsonRepairNote(attempt.violations),
      );
      attempt = {
        ...attempt,
        json,
        violations: collectViolations(
          reader.level,
          attempt.text,
          properNouns,
          previousGlossaryLemmas,
          previousSentences,
          json.questions,
        ),
      };
    } else {
      attempt = await generate(buildReaderRepairNote(attempt.violations));
    }
  }
  // Delivery-first (F8b): после repair gate — только сигнал качества, глава
  // сохраняется и попадает к читателю.
  if (attempt.violations.length > 0) {
    logger.warn("[reader]", "chapter quality", attempt.violations.slice(0, 6).join("; "));
  }

  return {
    number: nextNumber,
    title: attempt.json.title,
    text: attempt.text,
    summary: attempt.json.summary,
    glossary: attempt.json.glossary,
    questions: attempt.json.questions,
    wordCount: tokenize(attempt.text).length,
    qualityWarnings: attempt.violations,
  };
}
