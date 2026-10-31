import { tool, generateText, Output } from "ai";
import { z } from "zod";
import { createModel, LOCAL_LLM_TEMPERATURE } from "../shared/model";
import { logger } from "../../lib/logger";
import type { ChoreographerMessage, ProfileContextFn } from "./agent";
import {
  grammarSchema,
  introSchema,
  vocabularySchema,
  quizSchema,
  roadmapSchema,
  roleplaySceneSchema,
  correctionSchema,
  drillSchema,
  readerPlanSchema,
  readerChapterJsonSchema,
} from "./schemas";
import {
  CHAT_PERSONALITY_PROMPT,
  buildCorrectionPrompt,
  buildDrillPrompt,
  buildGrammarPrompt,
  buildIntroPrompt,
  buildQuizPrompt,
  buildReaderChapterJsonPrompt,
  buildReaderChapterTextPrompt,
  buildReaderPlanPrompt,
  buildReaderJsonRepairNote,
  buildReaderRepairNote,
  buildRoleplayScenePrompt,
  buildRoadmapPrompt,
  buildVocabularyPrompt,
  compose,
  toolDoc,
} from "./prompts";
import { toChatMessages } from "./chatHistory";
import { enforceSingleQuestion } from "./replyQuestions";
import { findTopicDescription } from "../../lib/topicDescriptions";
import { createReaderDb, saveVocabularyWords } from "../../lib/db/queries";
import { budgetForContext, fitHistoryToBudget } from "../../lib/llm/contextBudget";
import { llmGenerateObject } from "../../lib/llm/client";
import { getLevelProfile, type ReaderLevel } from "../../lib/reader/level";
import { tokenize } from "../../lib/reader/lemmatize";
import {
  checkChapterVolume,
  checkCoverage,
  checkEvidence,
  checkNewWords,
  checkSentenceLength,
} from "../../lib/reader/validate";
import { isContextOverflowError } from "../../lib/llm/failureMessage";
import { MIN_VALID_QUIZ_QUESTIONS, sanitizeQuizQuestions } from "../../lib/quizValidation";
import {
  LessonQualityError,
  sanitizeGrammarLesson,
  type GrammarLesson,
} from "../../lib/lessonQuality";
import {
  sanitizeVocabulary,
  type SanitizeVocabularyResult,
  type VocabularyContext,
} from "../../lib/vocabularyQuality";
import { toRoadmapLevel } from "../../lib/roadmapNormalize";
import {
  findGrammarReference,
  findVocabularyReference,
  type VocabWord,
} from "../../lib/grammarReference";

// Локальный llama-server: SDK-ретрай по умолчанию (2) повторяет тот же
// большой POST ещё дважды. Все generateText в этом модуле — с maxRetries: 0.

/** Бюджет одного этапа генерации: зависание хуже контролируемого сбоя (run-7). */
const STAGE_TIMEOUT_MS = 300_000;

/**
 * Бюджет проза-вызова главы, в токенах: 500–700 слов ≈ 1200. Без капа
 * Qwen3-4B при некоторых планах уходит в цикл повторов без EOS и генерит до
 * упора контекста (~13,7k токенов, >6 минут — live e2e 2026-10-26), этап
 * умирает по 120s-таймауту. Кап ограничивает худший случай ~35 с;
 * frequencyPenalty разрывает циклы повторов и даёт естественный стоп.
 */
const READER_TEXT_MAX_OUTPUT_TOKENS = 2_000;

/**
 * Одна генерация этапа с per-stage таймаутом и ровно одним повтором.
 *
 * run-7: `generateText` с `Output.object` иногда падает «No output generated»
 * (SDK ретрай выключен), а зависший llama-server держал этап 492 s и тест
 * 920 s. Здесь зависание обрывается таймаутом (AbortController), первый сбой
 * повторяется один раз. Переполнение контекста повтором не лечится — тот же
 * запрос снова упрётся в лимит: сразу наверх.
 */
async function generateStage<T>(
  label: string,
  run: (signal: AbortSignal) => Promise<T>,
  opts?: { timeoutMs?: number; retries?: number },
): Promise<T> {
  const timeoutMs = opts?.timeoutMs ?? STAGE_TIMEOUT_MS;
  const attempts = (opts?.retries ?? 1) + 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    // Транспорт может игнорировать сигнал — обрываем ожидание сами через race.
    const timeout = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => {
        reject(new Error(`${label}: generation timed out after ${timeoutMs} ms`));
      });
    });
    const started = Date.now();
    try {
      const runPromise = run(controller.signal);
      runPromise.catch(() => {}); // проигравший race не должен стать unhandled
      return await Promise.race([runPromise, timeout]);
    } catch (error) {
      if (isContextOverflowError(error)) throw error;
      if (attempt === attempts) throw error;
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      logger.warn(
        "[CHOREOGRAPHER]",
        `${label}: attempt ${attempt}/${attempts} failed after ${seconds}s — one retry; ${
          error instanceof Error ? error.message : String(error)
        }`,
        error,
      );
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`${label}: unreachable`);
}

/**
 * Нарушения level gate (F1) для главы 1 — короткие строки для repair-промпта
 * (≤6 записей отбрасывает buildReaderRepairNote). Carry-over здесь не
 * проверяется: у главы 1 ещё нет предыдущего глоссария. Строгие сравнения с
 * профилем: на выдачу gate теперь не влияет (delivery-first, F8b), допуски
 * только маскировали бы реальные проблемы.
 */
function readerChapterViolations(
  text: string,
  level: ReaderLevel,
  properNouns: readonly string[],
  questions: readonly { evidence: string }[],
): string[] {
  const profile = getLevelProfile(level);
  const violations: string[] = [];

  const coverage = checkCoverage(text, level, properNouns);
  if (!coverage.ok) {
    violations.push(`coverage ${coverage.coverage.toFixed(2)} < ${profile.coverage.toFixed(2)}`);
  }

  const newWords = checkNewWords(text, level, properNouns);
  if (!newWords.ok) {
    violations.push(
      newWords.newWordsCount > profile.newWordsMax
        ? `new words ${newWords.newWordsCount} > ${profile.newWordsMax}`
        : `new words ${newWords.newWordsCount} < ${profile.newWordsMin}`,
    );
  }

  const sentenceLength = checkSentenceLength(text, level);
  for (const item of sentenceLength.violations.slice(0, 2)) {
    violations.push(`sentence ${item.sentenceIndex + 1} has ${item.wordCount} words`);
  }
  if (sentenceLength.avgWords > profile.sentenceAvg) {
    violations.push(
      `average sentence ${sentenceLength.avgWords.toFixed(1)} > ${profile.sentenceAvg}`,
    );
  }

  const volume = checkChapterVolume(text, level);
  if (!volume.ok) {
    violations.push(
      volume.wordCount < profile.chapterMin
        ? `chapter words ${volume.wordCount} < ${profile.chapterMin}`
        : `chapter words ${volume.wordCount} > ${profile.chapterMax}`,
    );
  }

  questions.forEach((question, index) => {
    if (!checkEvidence(question.evidence, text).ok) {
      violations.push(`evidence not found for Q${index + 1}`);
    }
  });

  return violations;
}

type ReaderPlanOutput = ReturnType<typeof readerPlanSchema.parse>;
type ReaderChapterPlanOutput = ReaderPlanOutput["chapters"][number];

/** Текст главы — отдельный plain-text вызов (без JSON-обёртки). */
async function generateReaderChapterText(
  plan: ReaderPlanOutput,
  chapter: ReaderChapterPlanOutput,
  level: ReaderLevel,
  repairNote?: string,
): Promise<string> {
  const result = await generateStage(
    repairNote ? "reader chapter text (repair)" : "reader chapter text",
    (signal) =>
      generateText({
        model: createModel("local"),
        temperature: LOCAL_LLM_TEMPERATURE,
        maxRetries: 0,
        maxOutputTokens: READER_TEXT_MAX_OUTPUT_TOKENS,
        frequencyPenalty: 0.3,
        prompt: buildReaderChapterTextPrompt({ plan, chapter, level, repairNote }),
        abortSignal: signal,
      }),
    { retries: 0 },
  );
  return result.text.trim();
}

/**
 * JSON главы — отдельный вызов по готовому тексту. Один JSON-only retry с тем
 * же текстом (AC-F3-5): сбой JSON не перегенерирует уже полученную прозу.
 */
async function generateReaderChapterJson(
  plan: ReaderPlanOutput,
  chapter: ReaderChapterPlanOutput,
  text: string,
  level: ReaderLevel,
  repairNote?: string,
): Promise<ReturnType<typeof readerChapterJsonSchema.parse>> {
  const prompt = buildReaderChapterJsonPrompt({ plan, chapter, text, level, repairNote });
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await generateStage(
        "reader chapter json",
        () => llmGenerateObject("local", "readerChapterJsonSchema", prompt),
        { retries: 0 },
      );
      const parsed = readerChapterJsonSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
      logger.warn(
        "[CHOREOGRAPHER] startReader:json",
        `attempt ${attempt}/2 invalid: ${parsed.error.message}`,
      );
    } catch (error) {
      logger.warn(
        "[CHOREOGRAPHER] startReader:json",
        `attempt ${attempt}/2 failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  throw new Error("reader chapter JSON failed after one retry");
}

function makeGrammarSummary(topic: string, level: string): string {
  return `[LESSON: topic=${topic}, level=${level}, type=grammar, covered=rules_and_examples]`;
}
function makeVocabularySummary(topic: string, level: string, wordCount: number): string {
  return `[LESSON: topic=${topic}, level=${level}, type=vocabulary, words=${wordCount}]`;
}

/**
 * Дописка к промпту лексики при repair-вызове (AC-F7-2): после фильтра
 * осталось меньше 8 пригодных слов — повторяем генерацию с ужесточением.
 */
const VOCAB_REPAIR_NOTE =
  "\n\n## REPAIR\nYour previous list was rejected: too few usable words. Дай 8–10 слов ровно по теме урока: только реальные слова с собственным значением (никаких артиклей, местоимений, предлогов и be/do/have), без дублей по лемме, каждая карточка со своим примером.";

/**
 * Дописка к промпту грамматики при repair-вызове (run-9): перечисляем, ЧТО
 * именно отброшено проверкой, и повторяем требования промпта, которые чаще
 * всего нарушаются. До 6 записей — длинный список хуже сфокусирован.
 */
function grammarRepairNote(reason: string, removed: string[]): string {
  const entries = (
    removed.length > 0 ? removed.slice(0, 6) : ["детали отбраковки не зафиксированы"]
  )
    .map((entry) => `- ${entry}`)
    .join("\n");
  return `\n\n## REPAIR\nYour previous grammar lesson was rejected by the checker. Причина: ${reason}. Отбракованные записи:\n${entries}\n\nТребования: переводы примеров — по-русски (кириллица), предложения — по-английски; в объяснениях нет запрещающих фраз вида «не говорите / не пишите <форма>»; у каждого правила — своя формула и минимум два примера с переводами.`;
}

/** Человекочитаемая причина провала: диагноз + первые 3 отбраковки (≤300 зн.). */
function grammarFailureMessage(check: { reason: string; removed: string[] }): string {
  const removed = check.removed.slice(0, 3).join("; ").slice(0, 300);
  return removed ? `${check.reason}; забраковано: ${removed}` : check.reason;
}

/**
 * Delivery-first (AC-R-2): детерминированный каркас урока, когда ни одна
 * попытка генерации не дала ни одного пригодного правила. Заполняет ВСЕ
 * обязательные поля grammarSchema (≥3 правила, ≥2 примера на правило,
 * ≥2 сценария), чтобы карточка урока рендерилась штатно; качество
 * фиксируется в qualityNotes, а не падением юнита.
 */
function degradedGrammarScaffold(topic: string, description?: string): GrammarLesson {
  const theme = `«${topic}»`;
  const intro = description?.trim() || `Практика по теме ${theme}.`;
  // Примеры из описания юнита — данные из плана урока, а не выдумка ( spec
  // run-11: examples из описания, если есть английский пример).
  const fromDescription: GrammarLesson["rules"][number]["examples"] = (description ?? "")
    .split(/(?<=[.!?…])\s+|\n+/u)
    .filter((sentence) => /[A-Za-z]/.test(sentence))
    .slice(0, 2)
    .map((sentence) => ({
      sentence: sentence.trim(),
      translation: "Повторите пример вслух и составьте свой по образцу.",
    }));
  const practice = [
    {
      sentence: "Let's practice this topic with short tasks.",
      translation: "Давайте отработаем эту тему короткими заданиями.",
    },
    {
      sentence: "Ask me a question on this topic and I will answer it.",
      translation: "Задайте мне вопрос по этой теме, и я отвечу.",
    },
  ];
  const examples = [...fromDescription, ...practice].slice(0, 4);

  return {
    title: topic,
    subtitle: intro,
    ruleSummary: intro,
    rules: [
      {
        label: topic,
        formula: "—",
        explanation: intro,
        examples,
      },
      {
        label: "Практика",
        formula: "—",
        explanation: `Составьте свои предложения по теме ${theme} и проверьте их с репетитором.`,
        examples: practice,
      },
      {
        label: "Примеры",
        formula: "—",
        explanation: `Повторите примеры по теме ${theme} — остальные правила репетитор разберёт по ходу урока.`,
        examples: [practice[1], examples[0]],
      },
    ],
    usageScenarios: [
      {
        situation: "Практика",
        description: `Короткое задание по теме ${theme}.`,
        examples: [practice[0]],
      },
      {
        situation: "Проверка",
        description: `Ответьте на вопрос репетитора по теме ${theme}.`,
        examples: [practice[1]],
      },
    ],
    memoryHook: `Практика по теме ${theme} — от правила к вашей реплике.`,
  };
}

/**
 * Delivery-first (AC-R-2): при 0 пригодных слов и отсутствии reference-листа —
 * детерминированный минимум из примеров грамматики: самое длинное английское
 * слово примера + его перевод из этого же примера.
 */
function extractVocabularyFromGrammar(lesson: GrammarLesson): VocabWord[] {
  const words: VocabWord[] = [];
  const seen = new Set<string>();
  for (const rule of lesson.rules) {
    for (const example of rule.examples) {
      const translation = example.translation.trim();
      const tokens = example.sentence
        .toLowerCase()
        .replace(/[^a-z\s]/g, " ")
        .split(/\s+/)
        .filter((token) => token.length > 3)
        .sort((a, b) => b.length - a.length);
      const word = tokens[0];
      if (!word || !translation || seen.has(word)) continue;
      seen.add(word);
      words.push({ word, translation, example: example.sentence, partOfSpeech: "word" });
      if (words.length >= 3) return words;
    }
  }
  return words;
}

/** Текст грамматики урока (ruleSummary + примеры) для контекста лексики. */
function grammarLessonText(grammar: GrammarLesson): string {
  return [
    grammar.ruleSummary,
    ...grammar.rules.flatMap((rule) => rule.examples.map((example) => example.sentence)),
  ].join(" ");
}

/** Батч лексики: обычная генерация или repair-вызов с допиской к промпту. */
async function runVocabularyBatch(
  label: string,
  modelId: string,
  vars: GenerateVocabularyVars,
  promptFor: (base: string) => string,
): Promise<VocabWord[]> {
  const result = await generateStage(label, (signal) =>
    generateText({
      model: createModel(modelId),
      output: Output.object({ schema: vocabularySchema }),
      temperature: LOCAL_LLM_TEMPERATURE,
      maxRetries: 0,
      prompt: promptFor(compose(buildVocabularyPrompt(vars))),
      abortSignal: signal,
    }),
  );
  return result.output.words;
}

/**
 * Лексика с гейтом F7 (AC-F7-2): бракуем после фильтра <8 пригодных
 * слов — ровно ОДИН repair-вызов с ужесточённым промптом; снова <8 —
 * ok:false (юнит → failed по F2, в startLesson это LessonQualityError).
 */
export interface GenerateVocabularyVars {
  topic: string;
  level: string;
}

async function generateVocabularyWithGate(
  modelId: string,
  vars: GenerateVocabularyVars,
  context: VocabularyContext,
  promptFor: (base: string) => string,
): Promise<SanitizeVocabularyResult<VocabWord>> {
  const first = sanitizeVocabulary(
    await runVocabularyBatch("vocabulary lesson", modelId, vars, promptFor),
    context,
  );
  if (first.ok) return first;
  logger.info(
    "[CHOREOGRAPHER]",
    `vocabulary repair attempt (topic="${vars.topic}"): ${first.reason ?? ""}`,
  );
  return sanitizeVocabulary(
    await runVocabularyBatch("vocabulary lesson (repair)", modelId, vars, (base) =>
      promptFor(`${base}${VOCAB_REPAIR_NOTE}`),
    ),
    context,
  );
}

/**
 * CEFR-уровень для автосохранённых слов чата: vocabulary_entries
 * уникальна по (word, cefrLevel), поэтому маппинг должен быть детерминированным.
 */
function chatLevelToCefr(level: string): string {
  if (level === "beginner") return "A2";
  if (level === "advanced") return "C1";
  return "B1";
}

function makeLessonSummary(
  topic: string,
  level: string,
  grammarIncluded: boolean,
  vocabIncluded: boolean,
  quizIncluded: boolean,
): string {
  const parts: string[] = [];
  if (grammarIncluded) parts.push("grammar");
  if (vocabIncluded) parts.push("vocabulary");
  if (quizIncluded) parts.push("quiz");
  return `[LESSON: topic=${topic}, level=${level}, types=[${parts.join(",")}]]`;
}

function generateId(): string {
  return Math.random().toString(36).substring(2, 15);
}

/**
 * Ошибка реплики ученика из параллельного разбора (correctionSchema):
 * категория — свободная строка, фиксированный enum не вводим.
 */
export interface CorrectionEvent {
  category: string;
  wrong: string;
  correct: string;
}

export interface ChatCallbacks {
  getRecentMessages: () => ChoreographerMessage[];
  /**
   * Контекст llama-server в токенах для бюджета истории (F1). Инструмент
   * `chat` собирает свой запрос из полной истории, поэтому ему нужен тот же
   * лимит, что и транспорту. Нет значения — безопасный fallback.
   */
  getContextTokens?: () => number | null;
  /** Ошибки найдены в реплике ученика (файл ошибки — пустая реплика не вызывает). */
  onCorrections?: (events: CorrectionEvent[]) => void;
}

/**
 * Резервные ответы чата — на случай, когда модель вызывать нельзя
 * (история пуста после фильтрации) или её вызов упал.
 *
 * В текст НИКОГДА не подставляется сообщение инфраструктурной ошибки:
 * такой строке не место в транскрипте — она оседает в истории как реплика
 * репетитора и затем становится контекстом для следующих ответов модели.
 */
function chatFallbackReply(lang: "english" | "russian"): string {
  return lang === "russian"
    ? "Кажется, я не вижу нашей переписки. Напишите ваше сообщение ещё раз, пожалуйста — я отвечу на него."
    : "It looks like I can't see our conversation right now. Please send your message again and I will reply to it.";
}

function chatFailureReply(lang: "english" | "russian"): string {
  return lang === "russian"
    ? "Извините, я не смог подготовить ответ. Попробуйте, пожалуйста, написать ещё раз."
    : "Sorry, I couldn't prepare a reply just now. Please try sending your message again.";
}

/** Фолбэк startDrill: задание не сгенерилось — ученик не должен видеть ошибку. */
function drillFailureReply(): string {
  return "Извините, я не смог подготовить задание. Напишите, какую конструкцию потренировать, и я вернусь к нему.";
}

export function makeChoreographerTools(
  modelId: string,
  chatCallbacks?: ChatCallbacks,
  profileContextFn?: ProfileContextFn,
  customPrompt?: string,
) {
  /**
   * Контекст, который подмешивается к промптам генерации: профиль студента и
   * промт папки. Склейку делает `compose()` (prompts/context.ts) — здесь
   * только собираются данные.
   */
  const ctx = () => ({
    profile: profileContextFn?.() ?? null,
    custom: customPrompt,
  });

  /**
   * Грамматика урока: проверенный rule-sheet (P0-C) при совпадении темы, иначе
   * генерация моделью. Битый материал дальше бракует sanitizeGrammarLesson,
   * независимо от источника.
   */
  async function generateGrammar(
    topic: string,
    level: string,
    scope: string | undefined,
    roadmapContext: string | undefined,
    repairNote?: string,
  ): Promise<GrammarLesson> {
    const reference = findGrammarReference(topic);
    if (reference) {
      logger.info("[CHOREOGRAPHER] grammar", `→ reference "${reference.title}"`);
      return reference;
    }
    const result = await generateStage(
      repairNote ? "grammar lesson (repair)" : "grammar lesson",
      (signal) =>
        generateText({
          model: createModel(modelId),
          output: Output.object({ schema: grammarSchema }),
          temperature: LOCAL_LLM_TEMPERATURE,
          maxRetries: 0,
          prompt: compose(`${buildGrammarPrompt({ topic, level, scope })}${repairNote ?? ""}`, {
            ...ctx(),
            roadmap: roadmapContext,
          }),
          abortSignal: signal,
        }),
    );
    return result.output;
  }

  /**
   * Грамматика с гейтом F6 + один repair-вызов (run-9 → delivery-first
   * run-11): первый провал проверки — один repair-вызов; после него отдаётся
   * лучшая попытка (больше валидных правил), даже 1–2 (<MIN_RULES), а при 0
   * правил — каркас по теме. Гейт фильтрует и логирует (notes), юнит не валят
   * (AC-R-1/2, приоритет человека). Reference-лист отдаётся как есть.
   */
  async function generateGrammarWithGate(
    topic: string,
    level: string,
    scope: string | undefined,
    roadmapContext: string | undefined,
  ): Promise<{ lesson: GrammarLesson; notes: string[] }> {
    const reference = findGrammarReference(topic);
    if (reference) {
      logger.info("[CHOREOGRAPHER] grammar", `→ reference "${reference.title}"`);
      return { lesson: reference, notes: [] };
    }
    const first = sanitizeGrammarLesson(await generateGrammar(topic, level, scope, roadmapContext));
    if (first.ok) return { lesson: first.lesson, notes: [...first.removed] };
    logger.info("[CHOREOGRAPHER]", `grammar repair attempt (topic="${topic}"): ${first.reason}`);
    const second = sanitizeGrammarLesson(
      await generateGrammar(
        topic,
        level,
        scope,
        roadmapContext,
        grammarRepairNote(first.reason, first.removed),
      ),
    );
    if (second.ok) {
      return {
        lesson: second.lesson,
        notes: [grammarFailureMessage(first), ...second.removed],
      };
    }
    // Обе попытки ниже порога: лучшая — с большим числом валидных правил.
    const best = second.validRules > first.validRules ? second : first;
    if (best.lesson && best.validRules > 0) {
      logger.warn(
        "[CHOREOGRAPHER]",
        `grammar degraded (topic="${topic}"): ${best.validRules} валидных правил (<3) — отдаётся лучшая попытка`,
      );
      return {
        lesson: best.lesson,
        notes: [grammarFailureMessage(first), grammarFailureMessage(second), ...best.removed],
      };
    }
    logger.warn(
      "[CHOREOGRAPHER]",
      `grammar degraded to scaffold (topic="${topic}"): ${second.reason}`,
    );
    return {
      lesson: degradedGrammarScaffold(topic, scope),
      notes: [
        grammarFailureMessage(first),
        grammarFailureMessage(second),
        ...first.removed,
        ...second.removed,
        "гейт дал 0 пригодных правил — отдаётся каркас по теме урока",
      ],
    };
  }

  // =========================================================================
  // startLesson — полный урок: grammar + vocabulary + quiz через generateObject
  // =========================================================================
  const startLessonTool = tool({
    description: toolDoc("startLesson").description,
    inputSchema: z.object({
      topic: z
        .string()
        .describe("Тема грамматики, например 'Present Perfect', 'Past Simple', 'conditionals'"),
      level: z
        .enum(["beginner", "intermediate", "advanced"])
        .optional()
        .describe("Уровень студента"),
      roadmapContext: z
        .string()
        .optional()
        .describe(
          "Контекст учебного плана: все юниты с их статусами. LLM должна использовать это, чтобы не повторять грамматику из completed юнитов и сфокусироваться на scope текущего юнита.",
        ),
    }),
    execute: async function* ({ topic, level, roadmapContext }) {
      logger.info("[TOOL]", "startLesson called", {
        topic,
        level,
        roadmapContext: roadmapContext ? "[present]" : undefined,
      });
      const startTime = Date.now();
      const lvl = level ?? "intermediate";
      const topicDescription = findTopicDescription(topic);

      logger.info(
        "[CHOREOGRAPHER] startLesson:start",
        `→ topic="${topic}" level=${lvl} roadmapContext=${!!roadmapContext} input={topic, level}`,
      );

      /** Количество попыток генерации всего урока до текста-заглушки. */
      const LESSON_ATTEMPTS = 2;

      /**
       * Одна полная попытка урока: грамматика → лексика → квиз. Инфраструктурная
       * ошибка любого этапа внутри `generateStage` уже повторена один раз;
       * здесь это последняя инстанс перед повтором всей попытки.
       */
      async function* runLessonAttempt(): AsyncGenerator<{ parts: unknown[] }> {
        const grammarStart = Date.now();
        // Гейт F6 (delivery-first: repair один, брак не валят юнит).
        const { lesson: grammar, notes: grammarNotes } = await generateGrammarWithGate(
          topic,
          lvl,
          topicDescription,
          roadmapContext,
        );

        const grammarDuration = ((Date.now() - grammarStart) / 1000).toFixed(1);
        logger.info(
          "[CHOREOGRAPHER] startLesson:grammar",
          `→ ${grammarDuration}s ${findGrammarReference(topic) ? "reference" : "✓"}`,
        );
        if (grammarNotes.length > 0) {
          logger.warn("[CHOREOGRAPHER] startLesson:grammar", grammarNotes.join("; "));
        }

        const vocabReference = findVocabularyReference(topic);
        // Delivery-first (AC-R-1/2): гейт фильтрует и логирует (`removed`),
        // но не валят юнит — отдаём слова как есть, даже 1–7. Контекст (F7):
        // тема + описание юнита + текст грамматики. Reference-лист — как есть.
        const vocabCheck = vocabReference
          ? sanitizeVocabulary(vocabReference, { topic, reference: true })
          : await generateVocabularyWithGate(
              modelId,
              { topic, level: lvl },
              { topic, description: topicDescription, text: grammarLessonText(grammar) },
              (base) => compose(base, ctx()),
            );
        if (vocabReference) {
          logger.info("[CHOREOGRAPHER] startLesson:vocabulary", "→ reference");
        }
        const vocabNotes = [...vocabCheck.removed];
        if (!vocabCheck.ok && vocabCheck.reason) vocabNotes.push(vocabCheck.reason);
        if (vocabNotes.length > 0) {
          logger.warn("[CHOREOGRAPHER] startLesson:vocabulary", vocabNotes.join("; "));
        }

        // 0 слов: reference-лист, затем детерминированный минимум из примеров
        // грамматики, иначе — пустой список (карточка рендерится, не throw).
        let vocabulary = { words: vocabCheck.words };
        if (vocabulary.words.length === 0) {
          if (vocabReference && vocabReference.length > 0) {
            vocabulary = { words: vocabReference };
            vocabNotes.push("пригодных слов 0 — использован проверенный словарный лист");
          } else {
            const recovered = extractVocabularyFromGrammar(grammar);
            vocabulary = { words: recovered };
            vocabNotes.push(
              recovered.length > 0
                ? `пригодных слов 0 — собрано ${recovered.length} слов из примеров грамматики`
                : "пригодных слов 0 — карточка урока пуста",
            );
          }
        }

        const quizStart = Date.now();
        const quizResult = await generateStage("quiz", (signal) =>
          generateText({
            model: createModel(modelId),
            output: Output.object({ schema: quizSchema }),
            temperature: LOCAL_LLM_TEMPERATURE,
            maxRetries: 0,
            prompt: compose(
              buildQuizPrompt({
                topic,
                level: lvl,
                words: vocabulary.words.map((item) => item.word),
                ruleSummary: grammar.ruleSummary,
              }),
              ctx(),
            ),
            abortSignal: signal,
          }),
        );
        const quizDuration = ((Date.now() - quizStart) / 1000).toFixed(1);
        logger.info("[CHOREOGRAPHER] startLesson:quiz", `→ ${quizDuration}s ✓`);

        // Битый квиз не отдаём ученику: валидных меньше порога — предлагаем
        // пройти тест вручную (никаких авто-повторов, контракт F5).
        const quiz = sanitizeQuizQuestions(quizResult.output.questions);
        const quizValid = quiz.questions.length >= MIN_VALID_QUIZ_QUESTIONS;
        if (!quizValid) {
          logger.warn(
            "[CHOREOGRAPHER] startLesson:quiz",
            `→ ${quiz.questions.length}/${quizResult.output.questions?.length ?? 0} valid, quiz withheld`,
          );
        }

        const totalDuration = ((Date.now() - startTime) / 1000).toFixed(1);

        yield {
          parts: [
            {
              type: "text",
              text: quizValid
                ? `Отлично! Урок по ${topic} готов! Начнём!`
                : "Не удалось собрать корректный квиз по уроку — нажмите «Пройти тест», чтобы попробовать ещё раз.",
            },
            {
              type: "tool-generateGrammarLesson",
              state: "output-available",
              output: {
                _agent: "lesson-agent",
                _tool: "generateGrammarLesson",
                ...grammar,
                // Delivery-first run-11: маркер деградации для tester/learner-mock.
                degraded: grammarNotes.length > 0,
                qualityNotes: grammarNotes.slice(0, 12),
              },
            },
            {
              type: "tool-generateVocabulary",
              state: "output-available",
              output: {
                _agent: "lesson-agent",
                _tool: "generateVocabulary",
                ...vocabulary,
                degraded: vocabNotes.length > 0,
                qualityNotes: vocabNotes.slice(0, 12),
              },
            },
            ...(quizValid
              ? [
                  {
                    type: "tool-generateQuiz",
                    state: "output-available",
                    output: {
                      _agent: "lesson-agent",
                      _tool: "generateQuiz",
                      // Тема/уровень нужны карточкам практики (PracticeHub): чтение,
                      // письмо, перевод и диалог генерируются по теме урока.
                      topic,
                      level: lvl,
                      ...quizResult.output,
                      questions: quiz.questions,
                    },
                  },
                ]
              : []),
            {
              type: "hidden-summary",
              text: makeLessonSummary(topic, lvl, true, true, quizValid),
            },
          ],
        };

        logger.info(
          "[CHOREOGRAPHER] startLesson:completed",
          `→ ${totalDuration}s (grammar→vocabulary→quiz)`,
        );
        return;
      }

      // Delivery-first (run-11 приоритет человека): LessonQualityError от гейтов
      // больше не валит урок. Защита остаётся: если всё же пришёл — отдаём
      // fallback-урок (лучший материал или каркас), а не throw.
      try {
        for (let attempt = 1; attempt <= LESSON_ATTEMPTS; attempt++) {
          try {
            yield* runLessonAttempt();
            return;
          } catch (error) {
            if (isContextOverflowError(error)) throw error;
            if (attempt === LESSON_ATTEMPTS) throw error;
            logger.warn(
              "[CHOREOGRAPHER] startLesson:retry",
              `attempt ${attempt}/${LESSON_ATTEMPTS} failed — один повтор всей генерации урока: ${
                error instanceof Error ? error.message : String(error)
              }`,
              error,
            );
          }
        }
      } catch (error) {
        if (error instanceof LessonQualityError) {
          const reference = findGrammarReference(topic);
          const fallbackLesson = reference ?? degradedGrammarScaffold(topic, topicDescription);
          const fallbackWords = reference ? [] : extractVocabularyFromGrammar(fallbackLesson);
          logger.warn("[CHOREOGRAPHER] startLesson:fallback", `→ ${error.message}`);
          yield {
            parts: [
              {
                type: "tool-generateGrammarLesson",
                state: "output-available",
                output: {
                  _agent: "lesson-agent",
                  _tool: "generateGrammarLesson",
                  ...fallbackLesson,
                  degraded: true,
                  qualityNotes: [error.message].slice(0, 12),
                },
              },
              {
                type: "tool-generateVocabulary",
                state: "output-available",
                output: {
                  _agent: "lesson-agent",
                  _tool: "generateVocabulary",
                  words: fallbackWords,
                  degraded: true,
                  qualityNotes: [error.message].slice(0, 12),
                },
              },
              {
                type: "hidden-summary",
                text: makeLessonSummary(topic, lvl, true, true, false),
              },
            ],
          };
          return;
        }
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error("[CHOREOGRAPHER] startLesson:error", `→ ${errorMessage}`, error);
        yield {
          parts: [
            {
              type: "text",
              text: `Извините, произошла ошибка при генерации урока: ${errorMessage ?? "Неизвестная ошибка"}`,
            },
          ],
        };
      }
    },
  });

  // =========================================================================
  // startGrammar — только грамматика через generateObject
  // =========================================================================
  const startGrammarTool = tool({
    description: toolDoc("startGrammar").description,
    inputSchema: z.object({
      topic: z
        .string()
        .describe("Тема грамматики, например 'Present Perfect', 'Past Simple', 'conditionals'"),
      level: z
        .enum(["beginner", "intermediate", "advanced"])
        .optional()
        .describe("Уровень студента"),
      unitDescription: z
        .string()
        .optional()
        .describe("Описание конкретного юнита из учебного плана — ограничивает scope урока"),
      roadmapContext: z
        .string()
        .optional()
        .describe(
          "Контекст учебного плана: все юниты с их статусами. LLM должна использовать это, чтобы не повторять грамматику из completed юнитов и сфокусироваться на scope текущего юнита.",
        ),
    }),
    execute: async function* ({ topic, level, unitDescription, roadmapContext }) {
      logger.info("[TOOL]", "startGrammar called", {
        topic,
        level,
        unitDescription,
        roadmapContext: roadmapContext ? "[present]" : undefined,
      });
      const lvl = level ?? "intermediate";
      const topicDescription = unitDescription || findTopicDescription(topic);

      logger.info(
        "[CHOREOGRAPHER] startGrammar:start",
        `→ topic="${topic}" level=${lvl} unitDescription=${unitDescription ?? "none"} roadmapContext=${!!roadmapContext}`,
      );

      try {
        const grammarStart = Date.now();
        // Гейт F6 (delivery-first: repair один, брак не валят юнит).
        const { lesson: grammar, notes: grammarNotes } = await generateGrammarWithGate(
          topic,
          lvl,
          topicDescription,
          roadmapContext,
        );

        const duration = ((Date.now() - grammarStart) / 1000).toFixed(1);
        logger.info(
          "[CHOREOGRAPHER] startGrammar:generated",
          `→ ${duration}s ${findGrammarReference(topic) ? "reference" : "✓"}`,
        );
        if (grammarNotes.length > 0) {
          logger.warn("[CHOREOGRAPHER] startGrammar:grammar", grammarNotes.join("; "));
        }

        yield {
          parts: [
            {
              type: "tool-generateGrammarLesson",
              state: "output-available",
              output: {
                _agent: "lesson-agent",
                _tool: "generateGrammarLesson",
                ...grammar,
                // Delivery-first run-11: маркер деградации для tester/learner-mock.
                degraded: grammarNotes.length > 0,
                qualityNotes: grammarNotes.slice(0, 12),
              },
            },
            {
              type: "hidden-summary",
              text: makeGrammarSummary(topic, lvl),
            },
          ],
        };
      } catch (error) {
        // Delivery-first (run-11): гейты больше не бросают LessonQualityError;
        // если всё же пришёл — отдаём fallback-карточку вместо сбоя юнита.
        if (error instanceof LessonQualityError) {
          const reference = findGrammarReference(topic);
          const fallbackLesson = reference ?? degradedGrammarScaffold(topic, topicDescription);
          logger.warn("[CHOREOGRAPHER] startGrammar:fallback", `→ ${error.message}`);
          yield {
            parts: [
              {
                type: "tool-generateGrammarLesson",
                state: "output-available",
                output: {
                  _agent: "lesson-agent",
                  _tool: "generateGrammarLesson",
                  ...fallbackLesson,
                  degraded: true,
                  qualityNotes: [error.message].slice(0, 12),
                },
              },
              {
                type: "hidden-summary",
                text: makeGrammarSummary(topic, lvl),
              },
            ],
          };
          return;
        }
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error("[CHOREOGRAPHER] startGrammar:error", `→ ${errorMessage}`, error);
        yield {
          parts: [
            {
              type: "text",
              text: `Извините, произошла ошибка при генерации грамматики: ${errorMessage ?? "Неизвестная ошибка"}`,
            },
          ],
        };
      }
    },
  });

  // =========================================================================
  // startVocabulary — только лексика через generateObject
  // =========================================================================
  const startVocabularyTool = tool({
    description: toolDoc("startVocabulary").description,
    inputSchema: z.object({
      topic: z.string().describe("Тема для подбора лексики"),
      level: z
        .enum(["beginner", "intermediate", "advanced"])
        .optional()
        .describe("Уровень студента"),
    }),
    execute: async function* ({ topic, level }) {
      logger.info("[TOOL]", "startVocabulary called", { topic, level });
      const startTime = Date.now();
      const lvl = level ?? "intermediate";

      logger.info(
        "[CHOREOGRAPHER] startVocabulary:start",
        `→ topic="${topic}" level=${lvl} input={topic, level}`,
      );

      try {
        // F7: контекст — тема + известное описание (релевантность, дубли,
        // кросс-тенс, стоп-лист); при <8 пригодных — один repair-вызов.
        // Delivery-first (run-11, AC-R-1/2): гейт фильтрует и логирует, но
        // не валят инструмент — слова отдаются как есть, даже 1–7.
        const vocabCheck = await generateVocabularyWithGate(
          modelId,
          { topic, level: lvl },
          { topic, description: findTopicDescription(topic) },
          (base) => compose(base, ctx()),
        );

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info("[CHOREOGRAPHER] startVocabulary:completed", `→ ${duration}s`);

        const notes = [...vocabCheck.removed];
        if (!vocabCheck.ok && vocabCheck.reason) notes.push(vocabCheck.reason);
        if (notes.length > 0) {
          logger.warn("[CHOREOGRAPHER] startVocabulary:vocabulary", notes.join("; "));
        }

        // 0 слов: reference-лист, иначе — пустой список (не throw) — дефект
        // виден в qualityNotes, юнит не валят.
        let words = vocabCheck.words;
        if (words.length === 0) {
          const reference = findVocabularyReference(topic);
          if (reference && reference.length > 0) {
            words = reference;
            notes.push("пригодных слов 0 — использован проверенный словарный лист");
          }
        }

        // Автосейв в словарь пользователя: слова урока попадают в
        // vocabulary_entries + user_vocabulary_progress (mastery 0) и сразу
        // видны в статистике словаря. Ошибка БД не должна ломать урок —
        // карточка всё равно рендерится, несохранённое слово можно добавить
        // кнопкой в VocabularyCard.
        const cefrLevel = chatLevelToCefr(lvl);
        if (words.length > 0) {
          try {
            const savedEntries = await saveVocabularyWords(
              words.map((w) => ({
                word: w.word,
                cefrLevel,
                pos: w.partOfSpeech,
                translation: w.translation,
                example: w.example,
              })),
            );
            logger.info(
              "[CHOREOGRAPHER] startVocabulary:saved",
              `→ ${savedEntries.length}/${words.length} слов в словаре`,
            );
          } catch (saveError) {
            const saveErrorMessage =
              saveError instanceof Error ? saveError.message : String(saveError);
            logger.error(
              "[CHOREOGRAPHER] startVocabulary:save-error",
              `→ ${saveErrorMessage}`,
              saveError,
            );
          }
        }

        yield {
          parts: [
            // 0 слов: честный текст вместо пустой карточки-загадки.
            ...(words.length === 0
              ? [
                  {
                    type: "text",
                    text: "Проверка не нашла ни одного пригодного слова — карточка пустая. Попробуйте ещё раз.",
                  },
                ]
              : []),
            {
              type: "tool-generateVocabulary",
              state: "output-available",
              output: {
                _agent: "lesson-agent",
                _tool: "generateVocabulary",
                cefrLevel,
                words,
                degraded: notes.length > 0,
                qualityNotes: notes.slice(0, 12),
              },
            },
            {
              type: "hidden-summary",
              text: makeVocabularySummary(topic, lvl, words.length),
            },
          ],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error("[CHOREOGRAPHER] startVocabulary:error", `→ ${errorMessage}`, error);
        yield {
          parts: [
            {
              type: "text",
              text: `Извините, произошла ошибка при генерации лексики: ${errorMessage ?? "Неизвестная ошибка"}`,
            },
          ],
        };
      }
    },
  });

  // =========================================================================
  // startQuiz — только квиз через generateObject
  // =========================================================================
  const startQuizTool = tool({
    description: toolDoc("startQuiz").description,
    inputSchema: z.object({
      topic: z.string().describe("Тема грамматики для квиза"),
      level: z
        .enum(["beginner", "intermediate", "advanced"])
        .optional()
        .describe("Уровень студента"),
    }),
    execute: async function* ({ topic, level }) {
      logger.info("[TOOL]", "startQuiz called", { topic, level });
      const startTime = Date.now();
      const lvl = level ?? "intermediate";

      logger.info(
        "[CHOREOGRAPHER] startQuiz:start",
        `→ topic="${topic}" level=${lvl} input={topic, level}`,
      );

      try {
        const result = await generateStage("quiz", (signal) =>
          generateText({
            model: createModel(modelId),
            output: Output.object({ schema: quizSchema }),
            temperature: LOCAL_LLM_TEMPERATURE,
            maxRetries: 0,
            prompt: compose(buildQuizPrompt({ topic, level: lvl }), ctx()),
            abortSignal: signal,
          }),
        );

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info("[CHOREOGRAPHER] startQuiz:completed", `→ ${duration}s`);

        const quiz = sanitizeQuizQuestions(result.output.questions);
        const quizValid = quiz.questions.length >= MIN_VALID_QUIZ_QUESTIONS;

        yield {
          parts: quizValid
            ? [
                {
                  type: "tool-generateQuiz",
                  state: "output-available",
                  output: {
                    _agent: "lesson-agent",
                    _tool: "generateQuiz",
                    // Тема/уровень для карточек практики (см. startLesson).
                    topic,
                    level: lvl,
                    ...result.output,
                    questions: quiz.questions,
                  },
                },
                {
                  type: "hidden-summary",
                  text: `[LESSON: topic=${topic}, level=${lvl}, type=quiz, generated=true]`,
                },
              ]
            : [
                {
                  type: "text",
                  text: "Не удалось собрать корректный квиз по теме. Нажмите «Пройти тест» ещё раз, чтобы повторить.",
                },
                {
                  type: "hidden-summary",
                  text: `[LESSON: topic=${topic}, level=${lvl}, type=quiz, generated=false]`,
                },
              ],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error("[CHOREOGRAPHER] startQuiz:error", `→ ${errorMessage}`, error);
        yield {
          parts: [
            {
              type: "text",
              text: `Извините, произошла ошибка при генерации квиза: ${errorMessage ?? "Неизвестная ошибка"}`,
            },
          ],
        };
      }
    },
  });

  // =========================================================================
  // createRoadmap — учебный план через generateObject
  // =========================================================================
  const createRoadmapTool = tool({
    description: toolDoc("createRoadmap").description,
    inputSchema: z.object({
      goal: z
        .string()
        .describe(
          "Цель студента, например 'подготовиться к B2 экзамену', 'улучшить грамматику для работы'",
        ),
      level: z.enum(["beginner", "intermediate", "advanced"]).describe("Текущий уровень студента"),
    }),
    execute: async ({ goal, level }) => {
      logger.info("[TOOL]", "createRoadmap called", { goal, level });
      const startTime = Date.now();

      logger.info(
        "[CHOREOGRAPHER] createRoadmap:start",
        `→ goal="${goal}" level=${level} input={goal, level}`,
      );

      const maxRetries = 2;
      // Профиль доступен через ctx(): CEFR нужен промпту, иначе модель
      // подставляет целевой уровень из цели (B1 при текущем A2).
      const cefrLevel = profileContextFn?.().cefrLevel;
      const prompt = compose(buildRoadmapPrompt({ goal, level, cefrLevel }), ctx());
      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        // Per-stage таймаут как у generateStage: зависание не должно держать
        // диалог бесконечно (run-7: этап висел 920 s). SDK сам реагирует на
        // abortSignal; собственный цикл 2 попыток не меняется.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), STAGE_TIMEOUT_MS);
        try {
          const result = await generateText({
            model: createModel(modelId),
            output: Output.object({ schema: roadmapSchema }),
            temperature: LOCAL_LLM_TEMPERATURE,
            maxRetries: 0,
            prompt,
            abortSignal: controller.signal,
          });

          const duration = ((Date.now() - startTime) / 1000).toFixed(1);
          logger.info(
            "[CHOREOGRAPHER] createRoadmap:completed",
            `→ ${duration}s units=${result.output.units.length} (attempt ${attempt})`,
          );
          return {
            _agent: "roadmap-agent",
            _tool: "generateRoadmap",
            ...result.output,
            level: toRoadmapLevel(result.output.level, result.output.cefrLevel),
          };
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          logger.error(
            "[CHOREOGRAPHER] createRoadmap:error",
            `→ attempt ${attempt}/${maxRetries}: ${errorMessage}`,
          );
          // Переполнение контекста повтором не лечится: тот же запрос снова
          // упрётся в лимит (наблюдались серии из 2–3 задач за секунды).
          // Одна попытка, понятный текст вместо сырых деталей сервера.
          if (isContextOverflowError(error)) {
            logger.error(
              "[CHOREOGRAPHER] createRoadmap:overflow",
              "→ retry skipped: request exceeds context",
            );
            return {
              parts: [
                {
                  type: "text",
                  text: "Извините, не удалось создать учебный план: запрос превышает контекст модели. Начните новый урок и попробуйте снова.",
                },
              ],
            };
          }
          if (attempt === maxRetries) {
            return {
              parts: [
                {
                  type: "text",
                  text: `Извините, не удалось создать учебный план после ${maxRetries} попыток: ${errorMessage ?? "Неизвестная ошибка"}`,
                },
              ],
            };
          }
        } finally {
          clearTimeout(timer);
        }
      }
      throw new Error("createRoadmap: unreachable");
    },
  });

  // =========================================================================
  // chat — свободная беседа с личностью + анализ ошибок
  // =========================================================================
  const chatTool = tool({
    description: toolDoc("chat").description,
    inputSchema: z.object({
      context: z.string().optional().describe("Контекст разговора или тема, если есть"),
      language: z
        .enum(["english", "russian"])
        .optional()
        .describe("Язык ответа (по умолчанию english)"),
    }),
    execute: async function* ({ context, language }) {
      logger.info("[TOOL]", "chat called", { context, language });
      const startTime = Date.now();
      const lang = language ?? "english";
      // Контекст собирается в начале execute (как раньше profileNote): профиль
      // нужен и для пустой истории — тест контракта завязан на этот порядок.
      const chatCtx = ctx();

      logger.info(
        "[CHOREOGRAPHER] chat:start",
        `→ context=${context ?? "none"} lang=${lang} input={context, language}`,
      );

      try {
        const recentMessages = chatCallbacks?.getRecentMessages() ?? [];
        // Бюджет контекста (F1 rework): транспорт усекает историю перед
        // createAgentUIStream, но инструмент `chat` собирает СВОЙ запрос из
        // полной истории. Без лимита 10 последних сообщений урока давали
        // ~18k токенов и llama-server отвечал 400. Якорь (первое сообщение
        // ученика) и самая свежая реплика сохраняются внутри бюджета.
        const converted = toChatMessages(recentMessages);
        const lastAssistant = converted.map((message) => message.role).lastIndexOf("assistant");
        const chatMessages = fitHistoryToBudget(converted, {
          budgetTokens: budgetForContext(chatCallbacks?.getContextTokens?.() ?? null),
          protect: lastAssistant >= 0 ? [lastAssistant] : [],
        });

        // Пустая история после фильтрации: вызов модели с пустыми messages
        // llama-server превращает в `Invalid prompt: messages must not be
        // empty`. Раньше эта ошибка ловилась ниже и записывалась в транскрипт
        // как ответ репетитора. Отдаём валидный резервный ответ без вызова LLM.
        if (chatMessages.length === 0) {
          logger.warn(
            "[CHOREOGRAPHER] chat:empty-history",
            "→ history produced no messages, replying with fallback",
          );
          yield {
            parts: [
              { type: "text", text: chatFallbackReply(lang) },
              { type: "hidden-summary", text: "[CHAT: corrections=0, score=N/A]" },
            ],
          };
          return;
        }

        const lastUserMessage = chatMessages.filter((m) => m.role === "user").pop()?.content ?? "";

        // Правила «фокуса на последнем сообщении» больше НЕ дублируются здесь:
        // они живут в CHAT_PERSONALITY_PROMPT (prompts/chat.ts).
        const contextNote = context ? `\n\nTopic context: ${context}` : "";
        const langNote =
          lang === "russian"
            ? "\n\nRespond primarily in Russian, using English for examples."
            : "\n\nRespond primarily in English.";

        const [chatResult, correctionResult] = await Promise.all([
          generateText({
            model: createModel(modelId),
            system: compose(CHAT_PERSONALITY_PROMPT + langNote + contextNote, chatCtx),
            messages: chatMessages,
            temperature: LOCAL_LLM_TEMPERATURE,
            // SDK-ретраи здесь не нужны: на переполнении контекста повтор
            // отправляет тот же большой запрос (наблюдались 3 задачи за 7 с).
            // Историю уже усекает бюджет выше; сбой — наверх без повторов.
            maxRetries: 0,
          }),
          lastUserMessage.trim()
            ? generateText({
                model: createModel(modelId),
                output: Output.object({ schema: correctionSchema }),
                temperature: LOCAL_LLM_TEMPERATURE,
                maxRetries: 0,
                prompt: compose(buildCorrectionPrompt({ userMessage: lastUserMessage }), {
                  profile: chatCtx.profile,
                }),
              }).catch(() => null)
            : Promise.resolve(null),
        ]);

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        const textPreview = chatResult.text.slice(0, 50).replace(/\n/g, " ");
        logger.info(
          "[CHOREOGRAPHER] chat:completed",
          `→ ${duration}s "${textPreview}..." corrections=${correctionResult?.output.errors?.length ?? 0}`,
        );

        // Ошибки реплики уходят в трек (error_events) через колбэк: сам агент
        // в БД не ходит (архитектура агент → колбэк → хук → queries).
        // Без непустой категории запись не создаётся — мусор не копим.
        // Фокус learner-трека (F2) считает «успешные употребления» по чистым
        // репликам, поэтому колбэк вызывается КАЖДЫЙ ход: пустой список — тоже
        // сигнал (реплика анализировалась, ошибок фокуса в ней нет). Пишет в
        // БД по-прежнему только непустой список — пустой no-op.
        const trackEvents = (correctionResult?.output.errors ?? []).filter(
          (e) => e.category.trim().length > 0,
        );
        // Колбэк вызывается на КАЖДЫЙ УСПЕШНО РАЗОБРАННЫЙ ход: пустой список —
        // тоже сигнал для фокуса learner-трека (реплика чистая, AC-3). Когда
        // разбор не состоялся (упал / пустое сообщение) он не вызывается:
        // такой ход не считается успешным употреблением.
        if (correctionResult) {
          chatCallbacks?.onCorrections?.(
            trackEvents.map(({ category, wrong, correct }) => ({
              category,
              wrong,
              correct,
            })),
          );
        }

        const parts: Array<Record<string, unknown>> = [
          {
            type: "text",
            // Пост-фильтр «ровно один вопрос» (AC-9/AC-13): промпт 4B-модель
            // нарушает, лишние «?» снимает детерминированный код.
            text: enforceSingleQuestion(chatResult.text),
          },
        ];

        if (
          correctionResult &&
          correctionResult.output.hasErrors &&
          correctionResult.output.errors.length > 0
        ) {
          parts.push({
            type: "tool-generateCorrections",
            state: "output-available",
            output: {
              _agent: "correction-agent",
              _tool: "generateCorrections",
              ...correctionResult.output,
            },
          });
        }

        parts.push({
          type: "hidden-summary",
          text: `[CHAT: corrections=${correctionResult?.output.errors?.length ?? 0}, score=${correctionResult?.output.score ?? "N/A"}]`,
        });

        yield { parts };
      } catch (error) {
        // Сырой текст ошибки инфраструктуры не должен попадать в чат:
        // пользователю — дружелюбный фолбэк, детали — только в лог.
        logger.error("[CHOREOGRAPHER] chat:error", "→ model call failed", error);
        yield {
          parts: [
            { type: "text", text: chatFailureReply(lang) },
            { type: "hidden-summary", text: "[CHAT: corrections=0, score=N/A]" },
          ],
        };
      }
    },
  });

  // =========================================================================
  // startRoleplay — generate roleplay scene
  // =========================================================================
  const startRoleplayTool = tool({
    description: toolDoc("startRoleplay").description,
    inputSchema: z.object({
      scenario: z
        .string()
        .describe("Type of scenario, e.g. 'job interview', 'ordering coffee at a cafe'"),
      level: z
        .enum(["beginner", "intermediate", "advanced"])
        .optional()
        .describe("Student's level"),
      focus: z
        .string()
        .optional()
        .describe("Specific focus, e.g. 'Professional English', 'Travel English'"),
      setting: z
        .string()
        .optional()
        .describe(
          "Place and situation in the student's own words when they named one, e.g. 'just arrived in China, standing at Beijing airport, needs to find the exit to the city'. The scene MUST happen exactly there.",
        ),
    }),
    execute: async function* ({ scenario, level, focus, setting }) {
      logger.info("[TOOL]", "startRoleplay called", { scenario, level, focus, setting });
      const startTime = Date.now();
      const lvl = level ?? "intermediate";

      logger.info(
        "[CHOREOGRAPHER] startRoleplay:start",
        `→ scenario="${scenario}" level=${lvl} input={scenario, level, focus, setting}`,
      );

      try {
        const result = await generateText({
          model: createModel(modelId),
          output: Output.object({ schema: roleplaySceneSchema }),
          temperature: LOCAL_LLM_TEMPERATURE,
          maxRetries: 0,
          prompt: compose(
            buildRoleplayScenePrompt({ scenario, level: lvl, focus, setting }),
            ctx(),
          ),
        });

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info(
          "[CHOREOGRAPHER] startRoleplay:completed",
          `→ ${duration}s scene="${result.output.title}"`,
        );

        yield {
          parts: [
            {
              type: "text",
              text: `Отличный выбор! Я создал для тебя сцену: ${result.output.title}. ${result.output.subtitle}`,
            },
            {
              type: "tool-generateRoleplayScene",
              state: "output-available",
              output: {
                _agent: "roleplay-agent",
                _tool: "generateRoleplayScene",
                id: generateId(),
                ...result.output,
              },
            },
            {
              type: "hidden-summary",
              text: `[ROLEPLAY: scenario="${scenario}", level=${lvl}, scene="${result.output.title}"]`,
            },
          ],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error("[CHOREOGRAPHER] startRoleplay:error", `→ ${errorMessage}`, error);
        yield {
          parts: [
            {
              type: "text",
              text: `Извините, произошла ошибка при генерации сцены ролевой игры: ${errorMessage ?? "Неизвестная ошибка"}`,
            },
          ],
        };
      }
    },
  });

  // =========================================================================
  // startDrill — микро-задание на одну конструкцию через generateObject
  // =========================================================================
  const startDrillTool = tool({
    description: toolDoc("startDrill").description,
    inputSchema: z.object({
      construct: z
        .string()
        .describe(
          "Одна грамматическая конструкция, например 'Present Perfect' или 'stative verbs'",
        ),
    }),
    execute: async function* ({ construct }) {
      logger.info("[TOOL]", "startDrill called", { construct });
      const startTime = Date.now();

      try {
        const result = await generateText({
          model: createModel(modelId),
          output: Output.object({ schema: drillSchema }),
          temperature: LOCAL_LLM_TEMPERATURE,
          maxRetries: 0,
          prompt: compose(buildDrillPrompt({ construct }), ctx()),
        });

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info(
          "[CHOREOGRAPHER] startDrill:completed",
          `→ ${duration}s construct="${construct}"`,
        );

        yield {
          parts: [
            {
              type: "text",
              // Эталонный ответ в текст не идёт — он в hidden-summary, чтобы
              // задание не подсказывало решение, но Emma могла его проверить.
              text: `${result.output.question}\n\n💡 Подсказка: ${result.output.hint}`,
            },
            {
              type: "hidden-summary",
              text: `[DRILL: construct="${construct}", answer="${result.output.modelAnswer}"]`,
            },
          ],
        };
      } catch (error) {
        // Тот же контракт, что у chat: ошибка модели не пробрасывается наружу —
        // ученик получает дружелюбный текст, детали только в лог.
        logger.error("[CHOREOGRAPHER] startDrill:error", "→ model call failed", error);
        yield {
          parts: [
            { type: "text", text: drillFailureReply() },
            { type: "hidden-summary", text: `[DRILL: construct="${construct}", answer=N/A]` },
          ],
        };
      }
    },
  });

  // =========================================================================
  // startIntro — короткое введение в тему/план (roadmap-юнит типа intro).
  // Раньше эта просьба шла в chat, и Emma отвечала НА ПРОСЬБУ (пересказывала
  // её, отказывалась), а не выполняла. Здесь введение — свой инструмент.
  // =========================================================================
  const startIntroTool = tool({
    description: toolDoc("startIntro").description,
    inputSchema: z.object({
      topic: z
        .string()
        .describe("Тема введения, например 'Present Perfect' или название юнита плана"),
      level: z
        .enum(["beginner", "intermediate", "advanced"])
        .optional()
        .describe("Уровень студента"),
      unitDescription: z
        .string()
        .optional()
        .describe("Описание юнита из учебного плана — вход в scope введения"),
      goal: z.string().optional().describe("Цель учебного плана студента — вводит ученика в план"),
    }),
    execute: async function* ({ topic, level, unitDescription, goal }) {
      logger.info("[TOOL]", "startIntro called", { topic, level, unitDescription, goal });
      const startTime = Date.now();
      const lvl = level ?? "intermediate";

      logger.info(
        "[CHOREOGRAPHER] startIntro:start",
        `→ topic="${topic}" level=${lvl} unitDescription=${unitDescription ? "[present]" : "none"} goal=${goal ? "[present]" : "none"}`,
      );

      try {
        const result = await generateText({
          model: createModel(modelId),
          output: Output.object({ schema: introSchema }),
          temperature: LOCAL_LLM_TEMPERATURE,
          maxRetries: 0,
          prompt: compose(buildIntroPrompt({ topic, level: lvl, unitDescription, goal }), ctx()),
        });

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info("[CHOREOGRAPHER] startIntro:completed", `→ ${duration}s`);

        yield {
          parts: [
            {
              type: "text",
              text: result.output.text,
            },
            {
              type: "hidden-summary",
              text: `[LESSON: topic=${topic}, level=${lvl}, type=intro]`,
            },
          ],
        };
      } catch (error) {
        // Контракт как у chat/startDrill: ошибка модели не пробрасывается —
        // ученик получает дружелюбный текст, детали только в лог.
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error("[CHOREOGRAPHER] startIntro:error", `→ ${errorMessage}`, error);
        yield {
          parts: [
            {
              type: "text",
              text: "Извините, я не смог подготовить введение. Напишите тему ещё раз, и я всё расскажу.",
            },
            {
              type: "hidden-summary",
              text: `[LESSON: topic=${topic}, level=${lvl}, type=intro, generated=false]`,
            },
          ],
        };
      }
    },
  });

  // =========================================================================
  // startReader — graded reader: план книги → текст главы 1 → JSON главы.
  // Три LLM-вызова разделены намеренно: 600 слов внутри JSON дают риск
  // обрезки (research.md §4). Repair ровно один; delivery-first (F8b):
  // нарушения после repair не блокируют выдачу — глава сохраняется,
  // нарушения уходят в warn + qualityWarnings (AC-F3-4).
  // =========================================================================
  const startReaderTool = tool({
    description: toolDoc("startReader").description,
    inputSchema: z.object({
      topic: z.string().min(1).describe("Тема/жанр книги, например детектив"),
      level: z.enum(["A2", "B1"]).optional().describe("Уровень читателя; по умолчанию A2"),
    }),
    execute: async function* ({ topic, level }) {
      const lvl: ReaderLevel = level ?? "A2";
      const startTime = Date.now();
      logger.info("[TOOL]", "startReader called", { topic, level: lvl });

      try {
        // 1. План книги (structured JSON).
        const planRaw = await generateStage(
          "reader plan",
          () =>
            llmGenerateObject(
              "local",
              "readerPlanSchema",
              buildReaderPlanPrompt({ topic, level: lvl }),
            ),
          { retries: 0 },
        );
        const planParsed = readerPlanSchema.safeParse(planRaw);
        if (!planParsed.success) throw new Error("reader plan: invalid structure");
        const plan = planParsed.data;
        const chapter = plan.chapters[0];
        const properNouns = plan.people.map((person) => person.name);

        // 2. Текст главы 1 — отдельный plain-text вызов (без JSON-обёртки).
        let text = await generateReaderChapterText(plan, chapter, lvl);

        // 3. JSON главы — отдельный вызов по готовому тексту (+ один JSON retry).
        let chapterJson = await generateReaderChapterJson(plan, chapter, text, lvl);

        // 4. Детерминированный level gate (F1); carry-over для главы 1 не нужен.
        let violations = readerChapterViolations(text, lvl, properNouns, chapterJson.questions);

        // 5. Ровно один repair. Если сломаны только evidence — текст уже хорош,
        //    перегенерируем только JSON вопросов по тому же тексту; иначе новый
        //    текст с причиной (≤6 записей) + новый JSON.
        if (violations.length > 0) {
          logger.warn("[CHOREOGRAPHER] startReader:repair", violations.slice(0, 6).join("; "));
          const evidenceOnly = violations.every((violation) => /^evidence/i.test(violation));
          if (evidenceOnly) {
            chapterJson = await generateReaderChapterJson(
              plan,
              chapter,
              text,
              lvl,
              buildReaderJsonRepairNote(violations),
            );
          } else {
            text = await generateReaderChapterText(
              plan,
              chapter,
              lvl,
              buildReaderRepairNote(violations),
            );
            chapterJson = await generateReaderChapterJson(plan, chapter, text, lvl);
          }
          violations = readerChapterViolations(text, lvl, properNouns, chapterJson.questions);
        }

        // 6. Нарушения после repair — delivery-first (F8b): выдачу не
        //     блокируем, нарушение — качество, а не сбой (AC-F3-4).
        if (violations.length > 0) {
          const reason = violations.slice(0, 3).join("; ");
          logger.warn("[CHOREOGRAPHER] startReader:quality", reason);
        }

        // 7. Атомарное сохранение книги и главы 1.
        const wordCount = tokenize(text).length;
        const readerId = await createReaderDb({
          title: plan.title,
          level: lvl,
          blurb: plan.blurb,
          people: plan.people,
          plan: { chapters: plan.chapters, people: plan.people },
          glossary: chapterJson.glossary,
          chapterCount: plan.chapters.length,
          chapters: [
            {
              number: 1,
              title: chapterJson.title,
              text,
              summary: chapterJson.summary,
              glossary: chapterJson.glossary,
              questions: chapterJson.questions,
              wordCount,
            },
          ],
          exercises: [],
        });

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info(
          "[CHOREOGRAPHER] startReader:completed",
          `→ ${duration}s "${plan.title}" chapters=${plan.chapters.length}`,
        );

        // 8. Один yield: карточка книги + компактная сводка для истории.
        yield {
          parts: [
            {
              type: "tool-startReader",
              state: "output-available",
              output: {
                readerId,
                title: plan.title,
                level: lvl,
                chapterCount: plan.chapters.length,
                firstChapterNumber: 1,
                plan: { chapters: plan.chapters, people: plan.people },
                glossary: chapterJson.glossary,
                questions: chapterJson.questions,
                // Delivery-first (F8b): нарушения gate после repair не
                // блокируют выдачу — фиксируем качество в output, книгу
                // отдаём читателю.
                qualityWarnings: violations,
              },
            },
            {
              type: "hidden-summary",
              text: `[READER: title="${plan.title}", level=${lvl}, chapters=${plan.chapters.length}, readerId=${readerId}]`,
            },
          ],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error("[CHOREOGRAPHER] startReader:error", `→ ${errorMessage}`, error);
        const shortError = errorMessage.slice(0, 200);
        yield {
          parts: [
            { type: "text", text: `Не удалось создать книгу: ${shortError}` },
            {
              type: "tool-startReader",
              state: "output-available",
              output: { failed: true, error: shortError },
            },
          ],
        };
      }
    },
  });

  return {
    startLesson: startLessonTool,
    startGrammar: startGrammarTool,
    startVocabulary: startVocabularyTool,
    startQuiz: startQuizTool,
    createRoadmap: createRoadmapTool,
    chat: chatTool,
    startRoleplay: startRoleplayTool,
    startDrill: startDrillTool,
    startIntro: startIntroTool,
    startReader: startReaderTool,
  };
}
