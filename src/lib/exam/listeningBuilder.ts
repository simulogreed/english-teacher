/**
 * Сборка TOEFL Listening-блока из двух запросов к локальной модели.
 *
 * Аналогично Reading: блок «транскрипт + вопросы» одним запросом
 * локальная модель обрывает, и вопросы приходят без части вариантов
 * ответа — экран Listening потом не показывает, что нажать.
 *
 *   1) транскрипт — плоский JSON;
 *   2) вопросы — плоский JSON, где варианты ответа — массив строк
 *      ("option_texts"), а не массив объектов: вложенные объекты
 *      локальная модель теряет по дороге.
 */

import { llmGenerateText } from "@/lib/llm/client";
import { logger } from "@/lib/logger";
import type { TOEFLListeningBlock } from "@/types/toefl";
import { buildListeningQuestionsPlainPrompt } from "@/agents/choreographer/prompts/toefl-listening-questions-plain";
import { parseQuestionsText, type ParsedQuestion } from "@/lib/exam/questionText";
import {
  buildListeningPlainPrompt,
  buildListeningPlainSystemPrompt,
} from "@/agents/choreographer/prompts/toefl-listening-plain";
import { fillMissingListeningFields, parseListeningText } from "@/lib/exam/listeningText";

interface AudioData {
  title: string;
  topic: string;
  subject_area: string;
  duration_sec: number;
  speakers: { id: string; name: string; voice_hint: "male" | "female" }[];
  transcript: { speaker_id: string; text: string; timestamp_s: number }[];
}

const OPTION_COUNT = 4;

/** Типы вопросов Listening по порядку (для разброса). */
const LISTENING_QUESTION_TYPES = [
  "gist_content",
  "detail",
  "function",
  "attitude",
  "detail",
  "gist_purpose",
] as const;
/** Ошибка генерации блока — с этапом, на котором сломалось. */
export class ListeningGenerationError extends Error {
  constructor(
    message: string,
    readonly stage: "audio" | "questions",
  ) {
    super(message);
    this.name = "ListeningGenerationError";
  }
}

/** Шаг 1: транскрипт. */
async function generateAudio(
  modelId: string,
  level: string,
  blockType: "lecture" | "conversation",
  topic: string,
): Promise<AudioData> {
  // Транскрипт генерируется ОБЫЧНЫМ ТЕКСТО: в JSON локальная модель
  // теряет вложенные массивы реплик (см. passageBuilder.ts — та же
  // причина и то же решение).
  const raw = await llmGenerateText(
    modelId,
    buildListeningPlainPrompt(level, blockType, topic),
    buildListeningPlainSystemPrompt(level, blockType),
    2600,
  );

  const audio = fillMissingListeningFields(parseListeningText(raw));

  if (!audio.title || audio.title.trim().length === 0) {
    throw new Error("listening audio has no title");
  }
  if (audio.speakers.length < 1) {
    throw new Error("listening audio has no speakers");
  }
  if (audio.transcript.length < 4) {
    throw new Error(
      `listening transcript must have at least 4 utterances (got ${audio.transcript.length})`,
    );
  }
  return audio;
}

/**
 * Шаг 2: вопросы к готовому транскрипту.
 *
 * Формат ответа — обычный текст с метками (Q1 |, A |, CORRECT |), а не
 * JSON: в JSON локальная модель не закрывает массивы `options`, и
 * `jsonrepair` склеивает их в один массив из 6-9 элементов. Такой
 * вопрос ломал экран Listening.
 */
async function generateQuestions(
  modelId: string,
  level: string,
  blockType: "lecture" | "conversation",
  audio: AudioData,
): Promise<TOEFLListeningBlock["questions"][0][]> {
  const qCount = blockType === "lecture" ? 6 : 5;
  const prompt = buildListeningQuestionsPlainPrompt(level, blockType, qCount, audio.transcript);

  // Модель иногда забывает строку CORRECT — тогда вопрос не принимается.
  // Повторяем САМУ генерацию вопросов (не весь блок): это дешевле.
  const ATTEMPTS = 3;
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const raw = await llmGenerateText(modelId, prompt, undefined, 2600);
      const parsed = parseQuestionsText(raw);
      if (parsed.length !== qCount) {
        throw new Error(`expected ${qCount} listening questions, got ${parsed.length}`);
      }
      return buildListeningQuestions(parsed);
    } catch (err) {
      lastError = err;
      logger.warn("exam", `listening questions failed (attempt ${attempt}/${ATTEMPTS})`, err);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`listening questions failed: ${String(lastError)}`);
}

/** Собирает вопросы Listening из разобранного текста. */
function buildListeningQuestions(parsed: ParsedQuestion[]): TOEFLListeningBlock["questions"][0][] {
  return parsed.map((q, i) => {
    const id = `q${i + 1}`;
    if (q.options.length !== OPTION_COUNT) {
      throw new Error(
        `question ${id} must have exactly ${OPTION_COUNT} options (got ${q.options.length})`,
      );
    }
    if (q.correct.length !== 1) {
      throw new Error(
        `question ${id} must have exactly 1 correct option (got ${q.correct.length})`,
      );
    }
    const correctId = q.correct[0] as "A" | "B" | "C" | "D";
    if (!["A", "B", "C", "D"].includes(correctId)) {
      throw new Error(`question ${id} has invalid correct option`);
    }
    return {
      question_id: id,
      question_type: LISTENING_QUESTION_TYPES[i % LISTENING_QUESTION_TYPES.length],
      stem: q.question,
      replay_snippet: null,
      options: (["A", "B", "C", "D"] as const).map((oid, oi) => ({
        id: oid,
        text: q.options[oi],
      })),
      correct_ids: [correctId],
      select_count: 1 as const,
      table: null,
      explanation: "",
    };
  });
}

/** Полный блок Listening: транскрипт + вопросы. */
export async function buildListeningBlock(
  modelId: string,
  level: string,
  blockType: "lecture" | "conversation",
  topic: string,
): Promise<TOEFLListeningBlock> {
  let audio: AudioData;
  try {
    audio = await generateAudio(modelId, level, blockType, topic);
  } catch (err) {
    throw new ListeningGenerationError(
      `транскрипт: ${err instanceof Error ? err.message : String(err)}`,
      "audio",
    );
  }

  let questions: TOEFLListeningBlock["questions"][0][];
  try {
    questions = await generateQuestions(modelId, level, blockType, audio);
  } catch (err) {
    throw new ListeningGenerationError(
      `вопросы: ${err instanceof Error ? err.message : String(err)}`,
      "questions",
    );
  }

  logger.info(
    "exam",
    `listening ${blockType} built: ${audio.transcript.length} utterances, ${questions.length} questions`,
  );

  return {
    block_id: `${blockType}-${Date.now()}`,
    block_type: blockType,
    level,
    topic: audio.topic,
    subject_area: audio.subject_area,
    audio: {
      title: audio.title,
      duration_sec: audio.duration_sec,
      speakers: audio.speakers,
      transcript: audio.transcript,
    },
    questions,
  };
}
