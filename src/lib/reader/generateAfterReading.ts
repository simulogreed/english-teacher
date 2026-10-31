/**
 * After-reading graded reader (F6) — чистая async-функция без React и без
 * записи в БД. Поток: один вызов JSON-упражнений → Zod → evidence каждого
 * задания по полному тексту книги → ровно один repair → либо три
 * `ReaderExerciseInput` (`chapterNumber: null`), либо
 * `AfterReadingGenerationError` без сохранения.
 *
 * Payload не содержит ответов и evidence: они уходят в answerKey, чтобы UI не
 * мог показать их до явного reveal.
 */

import { llmGenerateObject } from "@/lib/llm/client";
import { readerAfterReadingSchema } from "@/agents/choreographer/schemas";
import {
  buildReaderAfterReadingPrompt,
  buildReaderAfterReadingRepairNote,
} from "@/agents/choreographer/prompts";
import { checkEvidence } from "@/lib/reader/validate";
import { logger } from "@/lib/logger";
import type {
  Reader,
  ReaderChapter,
  ReaderDiscussionAnswerKey,
  ReaderDiscussionPayload,
  ReaderExerciseInput,
  ReaderGapFillAnswerKey,
  ReaderGapFillPayload,
  ReaderMatchingAnswerKey,
  ReaderMatchingPayload,
} from "@/types/reader";

export interface GenerateAfterReadingInput {
  reader: Reader;
  chapters: ReaderChapter[];
}

/** Провал evidence после единственного repair: упражнения не сохраняются. */
export class AfterReadingGenerationError extends Error {
  readonly violations: string[];

  constructor(message: string, violations: string[] = []) {
    super(message);
    this.name = "AfterReadingGenerationError";
    this.violations = violations;
  }
}

type AfterReadingJson = ReturnType<typeof readerAfterReadingSchema.parse>;

function bookText(chapters: readonly ReaderChapter[]): string {
  return chapters.map((chapter) => `## ${chapter.title}\n\n${chapter.text}`).join("\n\n");
}

/** Evidence всех заданий — точные подстроки текста книги. */
function collectViolations(data: AfterReadingJson, text: string): string[] {
  const violations: string[] = [];
  const check = (label: string, evidence: string) => {
    if (!checkEvidence(evidence, text).ok) violations.push(`${label}: evidence not found`);
  };

  data.gapFill.forEach((item, index) => check(`gapFill ${index + 1}`, item.evidence));
  data.matching.forEach((item, index) => check(`matching ${index + 1}`, item.evidence));
  data.discussion.forEach((item, index) => check(`discussion ${index + 1}`, item.evidence));
  return violations;
}

async function generate(
  prompt: string,
  text: string,
  repairNote = "",
): Promise<{ data: AfterReadingJson; violations: string[] }> {
  const raw = await llmGenerateObject(
    "local",
    "readerAfterReadingSchema",
    `${prompt}${repairNote}`,
  );
  const parsed = readerAfterReadingSchema.safeParse(raw);
  if (!parsed.success) {
    logger.warn("[reader]", "after-reading json invalid", parsed.error.message);
    throw new AfterReadingGenerationError("Не удалось разобрать упражнения after-reading.");
  }
  return { data: parsed.data, violations: collectViolations(parsed.data, text) };
}

function toExercises(data: AfterReadingJson): ReaderExerciseInput[] {
  const gapFillPayload: ReaderGapFillPayload = {
    items: data.gapFill.map(({ sentence }) => ({ sentence })),
  };
  const gapFillAnswerKey: ReaderGapFillAnswerKey = {
    items: data.gapFill.map(({ answer, acceptIf, evidence }) => ({ answer, acceptIf, evidence })),
  };

  const matchingPayload: ReaderMatchingPayload = {
    left: data.matching.map((pair) => pair.left),
    // Обратный порядок: правые варианты не совпадают по позиции с левыми.
    right: [...data.matching.map((pair) => pair.right)].reverse(),
  };
  const matchingAnswerKey: ReaderMatchingAnswerKey = { pairs: data.matching };

  const discussionPayload: ReaderDiscussionPayload = {
    prompts: data.discussion.map(({ question }) => ({ question })),
  };
  const discussionAnswerKey: ReaderDiscussionAnswerKey = {
    samples: data.discussion.map(({ answer, evidence }) => ({ answer, evidence })),
  };

  return [
    {
      chapterNumber: null,
      type: "gap-fill",
      payload: gapFillPayload,
      answerKey: gapFillAnswerKey,
    },
    {
      chapterNumber: null,
      type: "matching",
      payload: matchingPayload,
      answerKey: matchingAnswerKey,
    },
    {
      chapterNumber: null,
      type: "discussion",
      payload: discussionPayload,
      answerKey: discussionAnswerKey,
    },
  ];
}

export async function generateAfterReading({
  reader,
  chapters,
}: GenerateAfterReadingInput): Promise<ReaderExerciseInput[]> {
  const text = bookText(chapters);
  const prompt = buildReaderAfterReadingPrompt({ reader, chapters });

  let attempt = await generate(prompt, text);
  if (attempt.violations.length > 0) {
    logger.warn("[reader]", "after-reading repair", attempt.violations.slice(0, 6).join("; "));
    attempt = await generate(prompt, text, buildReaderAfterReadingRepairNote(attempt.violations));
  }
  if (attempt.violations.length > 0) {
    throw new AfterReadingGenerationError(
      "Упражнения after-reading не прошли проверку evidence.",
      attempt.violations,
    );
  }

  return toExercises(attempt.data);
}
