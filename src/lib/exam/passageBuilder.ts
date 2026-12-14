/**
 * Сборка TOEFL Reading-пассажа из нескольких запросов к локальной модели.
 *
 * Почему не одним запросом: локальная модель 3B–4B обрывает большой JSON
 * (пассаж + 10 вопросов) на середине — обычно после 8-го вопроса. Ответ
 * приходит «почти валидный», и `jsonrepair` в `client.ts` закрывает скобки,
 * превращая обрыв в СЕМАНТИЧЕСКИ неверный объект: вопрос с одним
 * вариантом ответа вместо четырёх. Такой материал ломал экран вопросов и
 * подсчёт баллов.
 *
 * Один запрос на «10 вопросов» тоже не вывозит: в вопросе «вставь
 * предложение» модель теряет часть позиций [A]..[D], а типы вопросов
 * путает (на месте vocabulary отдаёт basic).
 *
 * Поэтому материал собирается из пяти независимых запросов:
 *   1) текст пассажа;
 *   2) семь обычных вопросов (Q1-Q7);
 *   3) вопрос на слово (Q8);
 *   4) вопрос «вставь предложение» (Q9);
 *   5) вопрос «три главные мысли» (Q10).
 *
 * В каждой группе у всех вопросов ОДНА структура — модели не из чего
 * выбирать, поэтому структурные ошибки уходят.
 */

import { llmGenerateText } from "@/lib/llm/client";
import { logger } from "@/lib/logger";
import type { TOEFLPassage } from "@/types/toefl";
import {
  buildPassagePlainPrompt,
  buildPassagePlainSystemPrompt,
} from "@/agents/choreographer/prompts/toefl-reading-plain";
import { fillMissingPassageFields, parsePassageText } from "@/lib/exam/passageText";
import {
  buildBasicQuestionsPlainPrompt,
  buildInsertQuestionPlainPrompt,
  buildProseSummaryPlainPrompt,
  buildVocabularyQuestionPlainPrompt,
  type PassageForQuestions,
} from "@/agents/choreographer/prompts/toefl-questions-plain";
import { parseQuestionsText, type ParsedQuestion } from "@/lib/exam/questionText";

/** Абзац в ответе модели: строка или объект {"text": "..."}. */
type RawParagraph = string | { text?: unknown };

interface PassageText {
  id: number;
  title: string;
  paragraphs: RawParagraph[];
  vocabularyWord: string;
  vocabularyContext: string;
  insertSentence: string;
}

/** Ошибка генерации пассажа — с этапом, на котором сломалось. */
export class PassageGenerationError extends Error {
  constructor(
    message: string,
    readonly stage: "text" | "questions",
  ) {
    super(message);
    this.name = "PassageGenerationError";
  }
}

const OPTION_COUNT = 4;
const PROSE_OPTION_COUNT = 6;
const PROSE_CORRECT_COUNT = 3;
const PROSE_LETTERS = ["A", "B", "C", "D", "E", "F"] as const;
const INSERT_POSITIONS = ["A", "B", "C", "D"] as const;

/** Приводит абзац к строке: модель отдаёт то "text", то {"text":"..."}. */
function toParagraphString(value: RawParagraph): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof value.text === "string") return value.text;
  return "";
}

/**
 * Нормализует список абзацев.
 *
 * Модель часто режет текст на 7–15 коротких кусков вместо 3–5 абзацев
 * (по одному на «мысль»). Это не брак материала — экран умеет рисовать
 * любой список абзацев, — поэтому лишние куски склеиваем обратно.
 * Пустые абзацы отбрасываем.
 */
function normalizeParagraphs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const parts = value.map(toParagraphString).filter((p) => p.trim().length > 0);
  if (parts.length === 0) return [];
  if (parts.length <= 5) return parts;

  // Склеиваем в 4 абзаца (ближе всего к «3-5 абзацев» из ТЗ).
  const target = 4;
  const perTarget = Math.ceil(parts.length / target);
  const merged: string[] = [];
  for (let i = 0; i < parts.length; i += perTarget) {
    merged.push(parts.slice(i, i + perTarget).join(" "));
  }
  return merged.slice(0, 5);
}

/**
 * Шаг 1: текст пассажа.
 *
 * Генерируется ОБЫЧНЫМ ТЕКСТО, а не JSON: локальная модель в JSON-режиме
 * теряет структуру (незакрытые скобки, забытые поля), и «починка» такого
 * ответа даёт семантически неверный объект. В текстовом формате с
 * метками модель пишет стабильно (см. prompts/toefl-reading-plain.ts).
 */
async function generatePassageText(
  modelId: string,
  level: string,
  passageNum: number,
  topicsList: string,
): Promise<PassageText> {
  const raw = await llmGenerateText(
    modelId,
    buildPassagePlainPrompt(level, passageNum),
    buildPassagePlainSystemPrompt(level, topicsList),
    2200,
  );

  const parsed = fillMissingPassageFields(parsePassageText(raw));

  if (!parsed.title || parsed.title.trim().length === 0) {
    throw new Error("passage text has no title");
  }
  const paragraphs = normalizeParagraphs(parsed.paragraphs);
  if (paragraphs.length < 3) {
    throw new Error(
      `passage text must have at least 3 paragraphs (got ${parsed.paragraphs.length})`,
    );
  }
  if (!parsed.vocabularyWord || parsed.vocabularyWord.trim().length === 0) {
    throw new Error("passage text has no vocabularyWord");
  }
  if (!parsed.insertSentence || parsed.insertSentence.trim().length === 0) {
    throw new Error("passage text has no insertSentence");
  }
  return {
    id: passageNum,
    title: parsed.title,
    paragraphs,
    vocabularyWord: parsed.vocabularyWord,
    vocabularyContext: parsed.vocabularyContext,
    insertSentence: parsed.insertSentence,
  };
}

/** Готовит пассаж для промптов с вопросами. */
function asPassageText(text: PassageText): PassageForQuestions {
  return {
    title: text.title,
    paragraphs: normalizeParagraphs(text.paragraphs),
    vocabularyWord: text.vocabularyWord,
    insertSentence: text.insertSentence,
  };
}

/**
 * Шаг 2: вопросы к готовому тексту.
 *
 * Вопросы генерируются ЧЕТЫРЬМЯ запросами — по одному на группу. В группе
 * у всех вопросов ОДНА структура, поэтому модели не из чего выбирать.
 *
 * Формат ответа — обычный текст с метками (Q1 |, A |, CORRECT |), а не
 * JSON: в JSON локальная модель забывает закрыть массивы `options`
 * (7 массивов и один `]`), и `jsonrepair` склеивает их в один массив из
 * 6-9 элементов. Такой вопрос ломал экран вопросов ученика.
 */
interface QuestionGroup {
  /** Ожидаемое число вопросов в группе. */
  count: number;
  /** Промпт. */
  prompt: string;
  /** Максимальный бюджет токенов. */
  maxTokens: number;
  /** Проверка и сборка вопросов группы. */
  build: (parsed: ParsedQuestion[]) => TOEFLPassage["questions"][0][];
}

/** Разбирает ответ и проверяет, что вопросов ровно столько, сколько ждали. */
function expectQuestions(
  parsed: ParsedQuestion[],
  expected: number,
  what: string,
): ParsedQuestion[] {
  if (parsed.length !== expected) {
    throw new Error(`${what}: expected ${expected} questions, got ${parsed.length}`);
  }
  return parsed;
}

/** Четыре варианта ответа + 0-based correctIndex. */
function buildSimpleQuestion(
  q: ParsedQuestion,
  type: "basic" | "vocabulary",
  word?: string,
): TOEFLPassage["questions"][0] {
  if (q.options.length !== OPTION_COUNT) {
    throw new Error(
      `question ${q.questionNumber} (${type}) must have exactly ${OPTION_COUNT} options (got ${q.options.length})`,
    );
  }
  if (q.correct.length !== 1) {
    throw new Error(
      `question ${q.questionNumber} (${type}) must have exactly 1 correct option (got ${q.correct.length})`,
    );
  }
  const correctIndex = "ABCD".indexOf(q.correct[0]);
  if (correctIndex < 0) {
    throw new Error(`question ${q.questionNumber} has invalid correct option`);
  }
  if (type === "vocabulary") {
    return {
      type: "vocabulary",
      questionNumber: q.questionNumber,
      word: word ?? "",
      question: q.question,
      options: q.options,
      correctIndex,
    };
  }
  return {
    type: "basic",
    questionNumber: q.questionNumber,
    question: q.question,
    options: q.options,
    correctIndex,
  };
}

/** Вопрос «вставь предложение» (Q9). */
function buildInsertQuestion(q: ParsedQuestion): TOEFLPassage["questions"][0] {
  if (q.options.length !== OPTION_COUNT) {
    throw new Error(
      `question ${q.questionNumber} (insert) must have exactly ${OPTION_COUNT} positions (got ${q.options.length})`,
    );
  }
  if (q.correct.length !== 1) {
    throw new Error(`question ${q.questionNumber} (insert) must have exactly 1 correct position`);
  }
  const correctPosition = q.correct[0] as "A" | "B" | "C" | "D";
  if (!INSERT_POSITIONS.includes(correctPosition)) {
    throw new Error(`question ${q.questionNumber} has invalid correct position`);
  }
  return {
    type: "insert",
    questionNumber: 9,
    sentenceToInsert: "",
    options: INSERT_POSITIONS.map((position, i) => ({
      position,
      description: q.options[i],
    })),
    correctPosition,
  };
}

/** Вопрос «три главные мысли» (Q10). */
function buildProseSummaryQuestion(q: ParsedQuestion): TOEFLPassage["questions"][0] {
  if (q.options.length !== PROSE_OPTION_COUNT) {
    throw new Error(
      `question ${q.questionNumber} (proseSummary) must have exactly ${PROSE_OPTION_COUNT} options (got ${q.options.length})`,
    );
  }
  if (q.correct.length !== PROSE_CORRECT_COUNT) {
    throw new Error(
      `question ${q.questionNumber} (proseSummary) must have exactly ${PROSE_CORRECT_COUNT} correct options (got ${q.correct.length})`,
    );
  }
  const unknown = q.correct.filter(
    (c) => !PROSE_LETTERS.includes(c as (typeof PROSE_LETTERS)[number]),
  );
  if (unknown.length > 0) {
    throw new Error(
      `question ${q.questionNumber} has unknown correct options: ${unknown.join(",")}`,
    );
  }
  return {
    type: "proseSummary",
    questionNumber: 10,
    introSentence: "Select three main ideas from the passage.",
    options: PROSE_LETTERS.map((id, i) => ({ id, text: q.options[i] })),
    correctAnswers: q.correct,
  };
}

/**
 * Полный пассаж: текст + 10 вопросов.
 *
 * Бросает PassageGenerationError с этапом, на котором сломалось, —
 * вызывающий код повторяет всю сборку.
 */
export async function buildPassage(
  modelId: string,
  level: string,
  passageNum: number,
  topicsList: string,
): Promise<TOEFLPassage> {
  let text: PassageText;
  try {
    text = await generatePassageText(modelId, level, passageNum, topicsList);
  } catch (err) {
    throw new PassageGenerationError(
      `текст пассажа: ${err instanceof Error ? err.message : String(err)}`,
      "text",
    );
  }

  let questions: TOEFLPassage["questions"][0][];
  try {
    const groups: QuestionGroup[] = [
      {
        count: 7,
        prompt: buildBasicQuestionsPlainPrompt(level, asPassageText(text)),
        maxTokens: 2600,
        build: (parsed) =>
          expectQuestions(parsed, 7, "basic questions").map((q) => buildSimpleQuestion(q, "basic")),
      },
      {
        count: 1,
        prompt: buildVocabularyQuestionPlainPrompt(level, asPassageText(text)),
        maxTokens: 700,
        build: (parsed) => {
          const [q] = expectQuestions(parsed, 1, "vocabulary question");
          return [buildSimpleQuestion(q, "vocabulary", text.vocabularyWord)];
        },
      },
      {
        count: 1,
        prompt: buildInsertQuestionPlainPrompt(level, asPassageText(text)),
        maxTokens: 900,
        build: (parsed) => {
          const [q] = expectQuestions(parsed, 1, "insert question");
          return [
            {
              ...buildInsertQuestion(q),
              sentenceToInsert: text.insertSentence,
            },
          ];
        },
      },
      {
        count: 1,
        prompt: buildProseSummaryPlainPrompt(level, asPassageText(text)),
        maxTokens: 1400,
        build: (parsed) => {
          const [q] = expectQuestions(parsed, 1, "proseSummary question");
          return [buildProseSummaryQuestion(q)];
        },
      },
    ];

    // Каждая группа запрашивается отдельно и при неудаче повторяется
    // САМА (а не весь пассаж): группа из одного вопроса ошибается чаще
    // (модель иногда забывает строку CORRECT), и повтор всей сборки
    // заново стоил бы минут.
    const collected: TOEFLPassage["questions"][0][] = [];
    for (const group of groups) {
      const GROUP_ATTEMPTS = 3;
      let lastError: unknown = null;
      for (let attempt = 1; attempt <= GROUP_ATTEMPTS; attempt++) {
        try {
          const raw = await llmGenerateText(modelId, group.prompt, undefined, group.maxTokens);
          const parsed = parseQuestionsText(raw);
          collected.push(...group.build(parsed));
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          logger.warn("exam", `question group failed (attempt ${attempt}/${GROUP_ATTEMPTS})`, err);
        }
      }
      if (lastError) {
        throw new Error(
          `вопросы пассажа: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
        );
      }
    }
    questions = collected;
  } catch (err) {
    throw new PassageGenerationError(
      `вопросы пассажа: ${err instanceof Error ? err.message : String(err)}`,
      "questions",
    );
  }

  logger.info(
    "exam",
    `passage ${passageNum} built: ${normalizeParagraphs(text.paragraphs).length} paragraphs, ${questions.length} questions`,
  );

  return {
    id: passageNum,
    title: text.title,
    paragraphs: normalizeParagraphs(text.paragraphs),
    vocabularyWord: text.vocabularyWord,
    vocabularyContext: text.vocabularyContext ?? normalizeParagraphs(text.paragraphs)[0] ?? "",
    insertSentence: text.insertSentence,
    questions,
  };
}
