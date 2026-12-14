import { tool, generateText, Output } from "ai";
import { z } from "zod";
import { createModel, LOCAL_LLM_TEMPERATURE } from "../shared/model";
import { logger } from "../../lib/logger";
import type { ChoreographerMessage, ProfileContextFn } from "./agent";
import {
  grammarSchema,
  grammarOutlineSchema,
  grammarRuleDetailSchema,
  grammarExtrasSchema,
  introSchema,
  practicalLessonSchema,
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
  buildGrammarOutlinePrompt,
  buildGrammarRuleDetailPrompt,
  buildGrammarExtrasPrompt,
  buildIntroPrompt,
  buildPracticalLessonPrompt,
  buildPracticalQuizPrompt,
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
import {
  getLevelProfile,
  READER_LEVEL_INPUTS,
  readerTextTokenBudget,
  resolveReaderLevel,
  type ReaderLevel,
} from "../../lib/reader/level";
import { selectReaderLearningFocus } from "../../lib/reader/learningFocus";
import { continueReaderBook } from "../../lib/reader/continueReader";
import { tokenize } from "../../lib/reader/lemmatize";
import {
  checkChapterVolume,
  checkCoverage,
  checkEvidence,
  checkGlossary,
  checkNewWords,
  checkSentenceLength,
} from "../../lib/reader/validate";
import { isContextOverflowError } from "../../lib/llm/failureMessage";
import {
  MIN_VALID_QUIZ_QUESTIONS,
  sanitizeQuizQuestions,
  type QuizScopeContext,
} from "../../lib/quizValidation";
import type { QuizQuestion } from "../../types/quiz";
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
import {
  practicalLessonScaffold,
  sanitizePracticalLesson,
  type PracticalLesson,
} from "../../lib/practicalLessonQuality";
import {
  auditRoadmapStructure,
  normalizeCefrLevel,
  normalizeRoadmapUnits,
  toRoadmapLevel,
} from "../../lib/roadmapNormalize";
import { buildGrammarPathRoadmap } from "../../lib/grammarRoadmap";
import {
  adaptReferenceLesson,
  findGrammarReference,
  findVocabularyReference,
  type VocabWord,
} from "../../lib/grammarReference";

// Локальный llama-server: SDK-ретрай по умолчанию (2) повторяет тот же
// большой POST ещё дважды. Все generateText в этом модуле — с maxRetries: 0.

/** Бюджет одного этапа генерации: зависание хуже контролируемого сбоя (run-7). */
const STAGE_TIMEOUT_MS = 300_000;

/**
 * Уровень для tool-входа. Роутер видит CEFR из roadmap ("A2"/"B1"), а ручные
 * запросы могут содержать legacy-enum ("beginner"). Оба варианта валидны;
 * конкретный prompt уже приводит их к одной полосе сложности.
 */
const LESSON_LEVEL_VALUES = [
  "beginner",
  "intermediate",
  "advanced",
  "A1",
  "A2",
  "B1",
  "B2",
  "C1",
  "C2",
] as const;
const lessonLevelSchema = z
  .enum(LESSON_LEVEL_VALUES)
  .optional()
  .describe("Уровень студента: beginner/intermediate/advanced или CEFR A1–C2");

/**
 * Жёсткие caps на выход каждого этапа. Без них слабая локальная модель может
 * уйти в повтор до заполнения всего контекста, а SDK вернёт «No output».
 */
// С запасом под «многословные» модели: Gemma 4 E4B печатает JSON с отступами
// и длинными переводами и на прежних caps (например, 1200 для лексики)
// упиралась в finish_reason=length — SDK отдавал NoOutputGeneratedError.
// Qwen останавливается по EOS раньше лимита, на него запас не влияет.
const GRAMMAR_SINGLE_MAX_OUTPUT_TOKENS = 5_500;
const GRAMMAR_OUTLINE_MAX_OUTPUT_TOKENS = 2_200;
const GRAMMAR_RULE_MAX_OUTPUT_TOKENS = 2_200;
const GRAMMAR_EXTRAS_MAX_OUTPUT_TOKENS = 2_800;
const PRACTICAL_MAX_OUTPUT_TOKENS = 4_400;
const QUIZ_MAX_OUTPUT_TOKENS = 3_600;
const VOCABULARY_MAX_OUTPUT_TOKENS = 2_200;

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
  glossary: readonly { word: string }[],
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

  const glossaryCheck = checkGlossary(glossary, text, level, properNouns);
  if (!glossaryCheck.ok) {
    const details = [
      glossaryCheck.missingInText.length > 0
        ? `not in text: ${glossaryCheck.missingInText.join(", ")}`
        : "",
      glossaryCheck.knownWords.length > 0
        ? `known words: ${glossaryCheck.knownWords.join(", ")}`
        : "",
      glossaryCheck.notRepeated.length > 0
        ? `not repeated: ${glossaryCheck.notRepeated.join(", ")}`
        : "",
      glossaryCheck.duplicates.length > 0
        ? `duplicates: ${glossaryCheck.duplicates.join(", ")}`
        : "",
    ].filter(Boolean);
    violations.push(`glossary: ${details.join("; ")}`);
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
  learning: ReturnType<typeof selectReaderLearningFocus> | undefined,
  repairNote?: string,
): Promise<string> {
  const result = await generateStage(
    repairNote ? "reader chapter text (repair)" : "reader chapter text",
    (signal) =>
      generateText({
        model: createModel("local"),
        temperature: LOCAL_LLM_TEMPERATURE,
        maxRetries: 0,
        maxOutputTokens: readerTextTokenBudget(level),
        frequencyPenalty: 0.3,
        prompt: buildReaderChapterTextPrompt({ plan, chapter, level, learning, repairNote }),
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
  properNouns: readonly string[],
  repairNote?: string,
): Promise<ReturnType<typeof readerChapterJsonSchema.parse>> {
  const newWords = checkNewWords(text, level, properNouns).newWords;
  const prompt = buildReaderChapterJsonPrompt({
    plan,
    chapter,
    text,
    level,
    newWords,
    repairNote,
  });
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
  "\n\n## REPAIR\nYour previous list was rejected: too few usable words. Дай 8–10 слов ровно по теме урока: только реальные слова с собственным значением (никаких артиклей, местоимений, предлогов и be/do/have), без дублей по лемме, каждая карточка со своим примером. НЕ перечисляй грамматические конструкции и вспомогательные формы («been working», «has finished», «is reading») — это не слова. Для грамматического урока бери содержательные слова из примеров урока: homework, keys, project, movie.";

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
    objectives: [
      `Понять основную идею темы «${topic}».`,
      "Составить 1–2 своих примера и проверить их.",
    ],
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
 * Мелкие замечания гейтов (убрали дубль примера, починили формулу) не делают
 * урок «упрощённым»: UI показывает по degraded тревожную плашку «часть
 * проверок не прошла». Плашка должна означать реальную деградацию —
 * отброшенные правила/каркас/пустые секции, а не гигиену контента.
 */
function isMinorQualityNote(note: string): boolean {
  return /уже был в уроке|исправлено на|повтор предложения|дубль|частые ошибки:/iu.test(note);
}

/** Текст грамматики урока (ruleSummary + примеры) для контекста лексики. */
function grammarLessonText(grammar: GrammarLesson): string {
  return [
    grammar.ruleSummary,
    ...grammar.rules.flatMap((rule) => rule.examples.map((example) => example.sentence)),
  ].join(" ");
}

/**
 * Весь учебный материал юнита одним текстом — сверка scope квиза: вопрос,
 * проверяющий грамматику, которой в уроке не было, отбраковывается
 * (`quizScope.ts`). Без материала проверка не применяется.
 */
function grammarScopeMaterial(
  grammar: GrammarLesson,
  topic: string,
  description?: string,
  words?: string[],
): string {
  return [
    topic,
    description,
    grammar.title,
    grammar.subtitle,
    grammar.ruleSummary,
    ...(grammar.objectives ?? []),
    ...grammar.rules.flatMap((rule) => [
      rule.label,
      rule.formula,
      rule.explanation,
      ...rule.examples.map((example) => example.sentence),
      ...(rule.exceptions ?? []).map((exception) => exception.example),
    ]),
    ...grammar.usageScenarios.flatMap((scenario) => [
      scenario.situation,
      scenario.description,
      ...scenario.examples.map((example) => example.sentence),
    ]),
    ...(grammar.commonMistakes ?? []).flatMap((mistake) => [mistake.mistake, mistake.correction]),
    grammar.memoryHook,
    ...(words ?? []),
  ]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .join(". ");
}

/**
 * Детерминированный fallback практического квиза: собирается из проверенных
 * фраз урока (перевод в обе стороны), поэтому по построению тренирует только
 * материал юнита. Нужен, когда модель дважды не выдала пригодный квиз —
 * практический урок не должен остаться без виджета отработки.
 */
/** «Когда вы…» → «когда вы…»: не дублируем союз в шаблоне объяснения. */
function stripLeadingKogda(text: string): string {
  return text.trim().replace(/^когда\s+/iu, "");
}

function buildPracticalFallbackQuiz(lesson: PracticalLesson): QuizQuestion[] {
  const phrases = lesson.keyPhrases.filter(
    (item) => item.phrase.trim().length > 0 && item.translation.trim().length > 0,
  );
  if (phrases.length < 4) return [];
  const questions: QuizQuestion[] = [];

  phrases.forEach((item, index) => {
    const distractors = phrases
      .filter((candidate) => candidate.phrase !== item.phrase)
      .slice(index % Math.max(1, phrases.length - 3), (index % Math.max(1, phrases.length - 3)) + 3)
      .map((candidate) => candidate.phrase);
    if (distractors.length < 3) return;
    const rotated = rotateOptions([item.phrase, ...distractors], index);
    questions.push({
      question: `Which phrase means «${item.translation}»?`,
      options: rotated.options,
      correctIndex: rotated.correctIndex,
      explanation: `«${item.phrase}» — «${item.translation}». Уместно, когда ${stripLeadingKogda(item.whenToUse)}`,
    });
  });

  phrases.forEach((item, index) => {
    const distractors = phrases
      .filter((candidate) => candidate.translation !== item.translation)
      .slice(index % Math.max(1, phrases.length - 3), (index % Math.max(1, phrases.length - 3)) + 3)
      .map((candidate) => candidate.translation);
    if (distractors.length < 3) return;
    const rotated = rotateOptions([item.translation, ...distractors], index);
    questions.push({
      question: `What does '${item.phrase}' mean?`,
      options: rotated.options,
      correctIndex: rotated.correctIndex,
      explanation: `Это «${item.translation}»: фраза нужна, когда ${stripLeadingKogda(item.whenToUse)}`,
    });
  });

  return questions.slice(0, 10);
}

function normalizeQuizText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function rotateOptions(
  options: string[],
  seed: number,
): { options: string[]; correctIndex: number } {
  const rotated = options.map((_, index) => options[(index + seed) % options.length]);
  return { options: rotated, correctIndex: rotated.indexOf(options[0]) };
}

/**
 * Delivery-first fallback квиза: если LLM дважды не выдала пригодные 8+
 * вопросов, собираем проверяемые вопросы из уже провалидированных примеров
 * урока. Это не «пустышка», а реальная проверка перевода/формулы, и она
 * позволяет ученику завершить юнит, не блокируя прогресс.
 */
function buildGrammarFallbackQuiz(grammar: GrammarLesson): QuizQuestion[] {
  const examples = new Map<string, { sentence: string; translation: string }>();
  for (const rule of grammar.rules) {
    for (const example of rule.examples) {
      const key = normalizeQuizText(example.sentence);
      if (key && example.translation.trim()) examples.set(key, example);
    }
  }
  for (const scenario of grammar.usageScenarios) {
    for (const example of scenario.examples) {
      const key = normalizeQuizText(example.sentence);
      if (key && example.translation.trim()) examples.set(key, example);
    }
  }
  const exampleList = [...examples.values()];
  const groups: QuizQuestion[][] = [];
  // Прямой и обратный перевод одного и того же примера — один и тот же пункт
  // проверки. Делим примеры пополам: первая половина идёт в прямой перевод,
  // вторая — в обратный, чтобы квиз не спрашивал одно и то же дважды.
  const forwardExamples = exampleList.slice(0, Math.ceil(exampleList.length / 2));
  const reverseExamples = exampleList.slice(Math.ceil(exampleList.length / 2));

  if (forwardExamples.length >= 1) {
    groups.push(
      forwardExamples.map((example, index) => {
        const distractors = exampleList
          .filter((candidate) => candidate.sentence !== example.sentence)
          .slice(0, 3)
          .map((candidate) => candidate.sentence);
        const rotated = rotateOptions([example.sentence, ...(distractors ?? [])], index);
        return {
          question: `Which English sentence means «${example.translation}»?`,
          options: rotated.options,
          correctIndex: rotated.correctIndex,
          explanation: `«${example.sentence}» — «${example.translation}».`,
        };
      }),
    );
  }

  const formulas = grammar.rules
    .map((rule) => ({ label: rule.label, formula: rule.formula }))
    .filter((item) => item.formula.trim() && item.formula.trim() !== "—");
  if (formulas.length >= 4) {
    groups.push(
      formulas.map((item, index) => {
        const distractors = formulas
          .filter((candidate) => candidate.formula !== item.formula)
          .slice(0, 3)
          .map((candidate) => candidate.formula);
        const rotated = rotateOptions([item.formula, ...(distractors ?? [])], index);
        return {
          question: `Which formula matches the rule «${item.label}»?`,
          options: rotated.options,
          correctIndex: rotated.correctIndex,
          explanation: `Правило «${item.label}» образуется так: ${item.formula}.`,
        };
      }),
    );
  }

  const corrections = (grammar.commonMistakes ?? [])
    .map((item) => item.correction.trim())
    .filter(Boolean);
  if (corrections.length >= 4) {
    groups.push(
      corrections.map((correction, index) => {
        const distractors = corrections
          .filter((candidate) => candidate !== correction)
          .slice(0, 3);
        const rotated = rotateOptions([correction, ...(distractors ?? [])], index);
        return {
          question: "Which sentence is grammatically correct?",
          options: rotated.options,
          correctIndex: rotated.correctIndex,
          explanation: `Верно: «${correction}».`,
        };
      }),
    );
  }

  if (reverseExamples.length >= 1) {
    groups.push(
      reverseExamples.map((example, index) => {
        const distractors = exampleList
          .filter((candidate) => candidate.translation !== example.translation)
          .slice(0, 3)
          .map((candidate) => candidate.translation);
        const rotated = rotateOptions([example.translation, ...(distractors ?? [])], index);
        return {
          question: `What does '${example.sentence}' mean?`,
          options: rotated.options,
          correctIndex: rotated.correctIndex,
          explanation: `Это «${example.translation}»: перевод предложения из урока.`,
        };
      }),
    );
  }

  // Типы заданий чередуются (круговой обход групп): квиз не должен состоять
  // из десяти одинаковых переводных вопросов, даже когда примеров много.
  const questions: QuizQuestion[] = [];
  const cursors = groups.map(() => 0);
  let progress = true;
  while (questions.length < 10 && progress) {
    progress = false;
    for (let group = 0; group < groups.length && questions.length < 10; group++) {
      const cursor = cursors[group];
      const candidate = groups[group][cursor];
      if (!candidate) continue;
      cursors[group] = cursor + 1;
      progress = true;
      if (candidate.options.length !== 4) continue;
      questions.push(candidate);
    }
  }

  const seen = new Set<string>();
  return questions
    .filter((question) => {
      const key = normalizeQuizText(question.question);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 10);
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
      maxOutputTokens: VOCABULARY_MAX_OUTPUT_TOKENS,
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
  /** Конкретный scope юнита/темы, а не только общий topic. */
  description?: string;
  /** Выжимка грамматики урока: примеры должны использовать именно её. */
  grammarContext?: string;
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
  const upper = level.toUpperCase();
  if (/^[ABC][12]$/.test(upper)) return upper;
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

export interface ActiveRoadmapUnitContext {
  title: string;
  description: string;
  suggestedTopics: string[];
  type: "intro" | "lesson";
  lessonKind?: "grammar" | "practical" | "review";
}

/** Текущий юнит нужен только генератору урока, а не роутеру. */
function matchesActiveUnit(topic: string, unit: ActiveRoadmapUnitContext | undefined): boolean {
  if (!unit) return false;
  const normalized = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const query = normalized(topic);
  if (!query) return false;
  const candidates = [unit.title, ...unit.suggestedTopics]
    .map(normalized)
    .filter((value) => value.length >= 3);
  return candidates.some(
    (candidate) => candidate === query || candidate.includes(query) || query.includes(candidate),
  );
}

export function makeChoreographerTools(
  modelId: string,
  chatCallbacks?: ChatCallbacks,
  profileContextFn?: ProfileContextFn,
  customPrompt?: string,
  activeRoadmapUnit?: ActiveRoadmapUnitContext,
  sourceTopicProvider?: () => string | null,
  /**
   * id открытого чата: книги startReader привязываются к нему, а
   * continueReader продолжает книгу ИМЕННО этого чата, когда она есть
   * (fallback — последняя активная книга пользователя).
   */
  chatIdProvider?: () => string | null,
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
    const referenceSheet = findGrammarReference(topic);
    const reference = referenceSheet ? adaptReferenceLesson(referenceSheet, scope) : null;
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
          maxOutputTokens: GRAMMAR_SINGLE_MAX_OUTPUT_TOKENS,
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

  /** Проверяет, что урок действительно про запрошенную тему, а не скопирован из few-shot. */
  function grammarLessonMatchesTopic(
    lesson: GrammarLesson,
    topic: string,
    scope: string | undefined,
  ): boolean {
    const intent = `${topic} ${scope ?? ""}`.toLowerCase();
    const body = JSON.stringify(lesson).toLowerCase();
    // Самый частый и опасный случай: «глагол to be» превращается в Present
    // Simple с do/does и -s. Требуем реальные формы be.
    if (/to be|глагол to be/.test(intent)) {
      const formulaText = lesson.rules
        .map((rule) => rule.formula)
        .join(" ")
        .toLowerCase();
      // Чужая грамматика в формулах — явный признак копирования другого урока.
      if (/\b(will|going to|do not|does not|don't|doesn't|have|has|had)\b/u.test(formulaText)) {
        return false;
      }
      const forms = new Set(
        (body.match(/(?:^|[^a-z])(am|is|are|was|were)(?:[^a-z]|$)/gu) ?? []).map((match) =>
          match.trim(),
        ),
      );
      return forms.size >= 2;
    }
    return true;
  }

  /**
   * Staged-генерация: план → каждое правило отдельным запросом → usage/mistakes.
   * Используется, когда компактный первый запрос дал структурно валидный, но
   * не тот урок. Дробление убирает копирование few-shot и снижает объём JSON
   * на один ответ локальной модели.
   */
  async function generateGrammarStaged(
    topic: string,
    level: string,
    scope: string | undefined,
    roadmapContext: string | undefined,
  ): Promise<{ lesson: GrammarLesson; notes: string[] }> {
    const notes: string[] = [];
    const outline = await generateStage("grammar outline", (signal) =>
      generateText({
        model: createModel(modelId),
        output: Output.object({ schema: grammarOutlineSchema }),
        temperature: LOCAL_LLM_TEMPERATURE,
        maxOutputTokens: GRAMMAR_OUTLINE_MAX_OUTPUT_TOKENS,
        maxRetries: 0,
        prompt: compose(buildGrammarOutlinePrompt({ topic, level, scope }), {
          ...ctx(),
          roadmap: roadmapContext,
        }),
        abortSignal: signal,
      }),
    ).then((result) => result.output);

    const rules: GrammarLesson["rules"] = [];
    for (let index = 0; index < outline.rulePlans.length; index++) {
      const plan = outline.rulePlans[index];
      let detail: {
        explanation: string;
        examples: Array<{ sentence: string; translation: string }>;
        exceptions?: Array<{ case: string; detail: string; example: string }>;
      } | null = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const result = await generateStage(`grammar rule ${index + 1}`, (signal) =>
            generateText({
              model: createModel(modelId),
              output: Output.object({ schema: grammarRuleDetailSchema }),
              temperature: LOCAL_LLM_TEMPERATURE,
              maxOutputTokens: GRAMMAR_RULE_MAX_OUTPUT_TOKENS,
              maxRetries: 0,
              prompt: compose(
                `${buildGrammarRuleDetailPrompt({
                  topic,
                  level,
                  scope,
                  ruleLabel: plan.label,
                  ruleFormula: plan.formula,
                  siblingRules: outline.rulePlans
                    .filter((candidate) => candidate !== plan)
                    .map((candidate) => candidate.label),
                })}${attempt > 1 ? "\n\n## REPAIR\nПредыдущий ответ не прошёл проверку схемы. Верни только explanation, examples (2-3) и optional exceptions." : ""}`,
                { ...ctx(), roadmap: roadmapContext },
              ),
              abortSignal: signal,
            }),
          );
          detail = result.output;
          break;
        } catch (error) {
          if (attempt === 2) {
            notes.push(
              `правило «${plan.label}» не сгенерировано: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      }
      if (detail) {
        rules.push({
          label: plan.label,
          formula: plan.formula,
          explanation: detail.explanation,
          examples: detail.examples,
          ...(detail.exceptions && detail.exceptions.length > 0
            ? { exceptions: detail.exceptions }
            : {}),
        });
      }
    }

    if (rules.length < 3) {
      throw new Error(`staged grammar: валидных правил ${rules.length}, нужно ≥3`);
    }

    let extras: {
      usageScenarios: GrammarLesson["usageScenarios"];
      commonMistakes?: NonNullable<GrammarLesson["commonMistakes"]>;
    };
    try {
      extras = await generateStage("grammar extras", (signal) =>
        generateText({
          model: createModel(modelId),
          output: Output.object({ schema: grammarExtrasSchema }),
          temperature: LOCAL_LLM_TEMPERATURE,
          maxOutputTokens: GRAMMAR_EXTRAS_MAX_OUTPUT_TOKENS,
          maxRetries: 0,
          prompt: compose(
            buildGrammarExtrasPrompt({
              topic,
              level,
              scope,
              ruleLabels: rules.map((rule) => rule.label),
              situationHints: outline.usageSituations.map((item) => item.situation),
            }),
            { ...ctx(), roadmap: roadmapContext },
          ),
          abortSignal: signal,
        }),
      ).then((result) => result.output);
    } catch (error) {
      notes.push(
        `usage/mistakes не сгенерированы: ${error instanceof Error ? error.message : String(error)}; использованы примеры из правил`,
      );
      const examples = rules.flatMap((rule) => rule.examples).slice(0, 4);
      extras = {
        usageScenarios: outline.usageSituations.map((situation, index) => ({
          ...situation,
          examples: [examples[index % examples.length]],
        })),
      };
    }

    return {
      lesson: {
        title: outline.title,
        subtitle: outline.subtitle,
        ruleSummary: outline.ruleSummary,
        objectives: outline.objectives,
        rules,
        usageScenarios: extras.usageScenarios,
        ...(extras.commonMistakes && extras.commonMistakes.length > 0
          ? { commonMistakes: extras.commonMistakes }
          : {}),
        memoryHook: outline.memoryHook,
      },
      notes,
    };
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
    options?: { preferStaged?: boolean },
  ): Promise<{ lesson: GrammarLesson; notes: string[] }> {
    const referenceSheet = findGrammarReference(topic);
    const reference = referenceSheet ? adaptReferenceLesson(referenceSheet, scope) : null;
    if (reference) {
      logger.info("[CHOREOGRAPHER] grammar", `→ reference "${reference.title}"`);
      return { lesson: reference, notes: [] };
    }

    const tryStaged = async (
      reason: string,
    ): Promise<{ lesson: GrammarLesson; notes: string[] } | null> => {
      logger.info("[CHOREOGRAPHER]", `staged grammar generation (topic="${topic}"): ${reason}`);
      try {
        const staged = await generateGrammarStaged(topic, level, scope, roadmapContext);
        const checked = sanitizeGrammarLesson(staged.lesson);
        if (checked.ok && grammarLessonMatchesTopic(checked.lesson, topic, scope)) {
          return {
            lesson: checked.lesson,
            notes: [`staged generation: ${reason}`, ...staged.notes, ...checked.removed],
          };
        }
        return {
          lesson: degradedGrammarScaffold(topic, scope),
          notes: [
            `staged generation failed: ${reason}`,
            ...staged.notes,
            checked.ok
              ? "staged lesson did not match topic"
              : (checked.reason ?? "staged lesson failed"),
            ...checked.removed,
            "отдаётся каркас, чтобы не показывать чужую тему",
          ],
        };
      } catch (error) {
        logger.warn(
          "[CHOREOGRAPHER]",
          `staged grammar generation failed (topic="${topic}"): ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return null;
      }
    };

    if (options?.preferStaged) {
      logger.info("[CHOREOGRAPHER]", `staged grammar first (topic="${topic}")`);
      try {
        const staged = await generateGrammarStaged(topic, level, scope, roadmapContext);
        const checked = sanitizeGrammarLesson(staged.lesson);
        if (checked.ok && grammarLessonMatchesTopic(checked.lesson, topic, scope)) {
          return {
            lesson: checked.lesson,
            notes: ["staged generation (roadmap unit)", ...staged.notes, ...checked.removed],
          };
        }
        logger.warn(
          "[CHOREOGRAPHER]",
          `staged grammar did not pass gate (topic="${topic}"): ${
            checked.ok ? "topic mismatch" : checked.reason
          } — falling back to single-pass`,
        );
      } catch (error) {
        logger.warn(
          "[CHOREOGRAPHER]",
          `staged grammar failed (topic="${topic}"): ${
            error instanceof Error ? error.message : String(error)
          } — falling back to single-pass`,
        );
      }
    }

    const first = sanitizeGrammarLesson(await generateGrammar(topic, level, scope, roadmapContext));
    if (first.ok) {
      if (grammarLessonMatchesTopic(first.lesson, topic, scope)) {
        return { lesson: first.lesson, notes: [...first.removed] };
      }
      const staged = await tryStaged("single-pass lesson was off-topic");
      if (staged) return staged;
      return {
        lesson: degradedGrammarScaffold(topic, scope),
        notes: ["single-pass lesson did not match topic; staged generation failed — scaffold used"],
      };
    }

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
    if (second.ok && grammarLessonMatchesTopic(second.lesson, topic, scope)) {
      return {
        lesson: second.lesson,
        notes: [grammarFailureMessage(first), ...second.removed],
      };
    }

    // 1-2 валидных правила — это осмысленный частичный урок по теме.
    // Staged-перегенерация нужна для нулевого/чужого результата, а не для
    // любого «меньше трёх»: иначе теряется уже полученный материал.
    const secondHasUsableRules = !second.ok && second.validRules > 0;
    if (second.ok || secondHasUsableRules) {
      const bestPartial = second.ok ? second : second;
      if (bestPartial.lesson && grammarLessonMatchesTopic(bestPartial.lesson, topic, scope)) {
        return {
          lesson: bestPartial.lesson,
          notes: [
            grammarFailureMessage(first),
            second.ok ? "repair passed" : grammarFailureMessage(second),
            ...bestPartial.removed,
          ],
        };
      }
    }

    const staged = await tryStaged(
      second.ok ? "single-pass repair was off-topic" : "single-pass repair failed validation",
    );
    if (staged) return staged;

    // Последняя линия доставки: лучшая из двух single-pass попыток, даже если
    // она ниже порога, но НЕ чужая тема. Иначе — честный scaffold.
    const best = !second.ok && second.validRules > first.validRules ? second : first;
    const bestLesson = best.lesson;
    const bestRules = bestLesson?.rules.length ?? (!best.ok ? best.validRules : 0);
    if (bestLesson && bestRules > 0 && grammarLessonMatchesTopic(bestLesson, topic, scope)) {
      logger.warn(
        "[CHOREOGRAPHER]",
        `grammar degraded (topic="${topic}"): ${bestRules} валидных правил (<3) — отдаётся лучшая попытка`,
      );
      return {
        lesson: bestLesson,
        notes: [
          grammarFailureMessage(first),
          !second.ok ? grammarFailureMessage(second) : "second lesson was off-topic",
          ...best.removed,
        ],
      };
    }

    logger.warn(
      "[CHOREOGRAPHER]",
      `grammar degraded to scaffold (topic="${topic}"): ${
        !second.ok ? second.reason : "repaired lesson was off-topic"
      }`,
    );
    return {
      lesson: degradedGrammarScaffold(topic, scope),
      notes: [
        grammarFailureMessage(first),
        !second.ok ? grammarFailureMessage(second) : "second lesson was off-topic",
        ...first.removed,
        ...second.removed,
        "single-pass и staged генерация не дали пригодный урок — отдаётся каркас по теме",
      ],
    };
  }

  /**
   * Практический урок с одним repair-вызовом. В отличие от грамматики здесь
   * не нужен справочник формул: главный контракт — реальные фразы, диалог и
   * продуктивное задание. Если обе попытки не дали пригодного материала,
   * отдаём честный scaffold с degraded=true.
   */
  async function generatePracticalWithGate(
    topic: string,
    level: string,
    scope: string | undefined,
    roadmapContext: string | undefined,
    review: boolean,
  ): Promise<{ lesson: PracticalLesson; notes: string[] }> {
    const run = async (repairNote?: string) => {
      const result = await generateStage(
        repairNote ? "practical lesson (repair)" : "practical lesson",
        (signal) =>
          generateText({
            model: createModel(modelId),
            output: Output.object({ schema: practicalLessonSchema }),
            temperature: LOCAL_LLM_TEMPERATURE,
            maxOutputTokens: PRACTICAL_MAX_OUTPUT_TOKENS,
            maxRetries: 0,
            prompt: compose(
              `${buildPracticalLessonPrompt({ topic, level, scope, review })}${repairNote ?? ""}`,
              { ...ctx(), roadmap: roadmapContext },
            ),
            abortSignal: signal,
          }),
      );
      return sanitizePracticalLesson(result.output);
    };

    const first = await run();
    if (first.ok) return { lesson: first.lesson, notes: [...first.removed] };

    const repairNote = `\n\n## REPAIR\nПредыдущий практический урок не прошёл проверку: ${first.reason ?? "unknown"}. Отбраковано:\n${first.removed
      .slice(0, 6)
      .map((item) => `- ${item}`)
      .join(
        "\n",
      )}\n\nТребования: 4-8 реальных английских фраз с русским переводом и назначением, диалог 4-10 реплик с переводом, 2-3 роли, продуктивное задание с чек-листом. Никаких грамматических ярлыков вместо фраз.`;
    const second = await run(repairNote);
    if (second.ok)
      return { lesson: second.lesson, notes: [first.reason ?? "repair", ...second.removed] };

    return {
      lesson: practicalLessonScaffold(topic, scope),
      notes: [
        first.reason ?? "first attempt failed",
        second.reason ?? "repair failed",
        ...first.removed,
        ...second.removed,
        "оба практических урока не прошли гейт — отдаётся упрощённый каркас",
      ],
    };
  }

  /**
   * Квиз с одним repair-вызовом. Локальная 3B-модель часто выдаёт 10 вопросов
   * по схеме, но с дублями вариантов/объяснений; после sanitize остаётся 6-7
   * и урок теряет квиз целиком. Repair получает точный список отбраковки.
   */
  async function generateQuizWithRepair(
    label: string,
    buildPrompt: (repairNote?: string) => string,
    scope?: QuizScopeContext,
  ): Promise<{
    questions: Array<{
      question: string;
      options: string[];
      correctIndex: number;
      explanation: string;
    }>;
    valid: boolean;
    rejected: string[];
  }> {
    let bestQuestions: Array<{
      question: string;
      options: string[];
      correctIndex: number;
      explanation: string;
    }> = [];
    let bestRejected: string[] = [];

    for (let attempt = 1; attempt <= 2; attempt++) {
      const repairNote =
        attempt === 1
          ? undefined
          : `\n\n## REPAIR\nПредыдущий квиз не прошёл проверку. Причины:\n${bestRejected
              .slice(0, 8)
              .map((reason) => `- ${reason}`)
              .join(
                "\n",
              )}\n\nИсправь именно эти проблемы: ровно 10 вопросов, по 4 РАЗНЫХ варианта, корректный correctIndex, все объяснения — по-русски и без шаблона «Правильный ответ —». У каждого вопроса ровно один верный вариант: дистрактор не может быть верным ответом с добавленным уточнением времени («for two hours», «since morning») или другой уместной фразой урока. Не повторяй один и тот же вопрос другими словами.`;
      let generated: { output: { questions: QuizQuestion[] } } | null = null;
      try {
        generated = await generateStage(attempt === 1 ? label : `${label} repair`, (signal) =>
          generateText({
            model: createModel(modelId),
            output: Output.object({ schema: quizSchema }),
            temperature: LOCAL_LLM_TEMPERATURE,
            maxOutputTokens: QUIZ_MAX_OUTPUT_TOKENS,
            maxRetries: 0,
            prompt: buildPrompt(repairNote),
            abortSignal: signal,
          }),
        );
      } catch (error) {
        // Сбой стадии квиза (пустой structured output, обрыв сервера) не
        // должен уносить весь урок: у грамматики есть детерминированный
        // fallback по примерам, у практики — по фразам. Возвращаем то, что
        // успели собрать, и причины для лога.
        const message = error instanceof Error ? error.message : String(error);
        logger.warn(`[CHOREOGRAPHER] ${label}:failed`, `attempt ${attempt}: ${message}`);
        bestRejected = [`квиз не сгенерирован: ${message}`];
        break;
      }
      if (!generated?.output?.questions) {
        bestRejected = ["квиз не сгенерирован: пустой structured output"];
        break;
      }
      const checked = sanitizeQuizQuestions(generated.output.questions, scope);
      const rejected = checked.rejected.map(
        (item) => `${item.question || "вопрос"}: ${item.reason}`,
      );
      bestRejected = rejected;
      if (rejected.length > 0) {
        logger.info(
          `[CHOREOGRAPHER] ${label}:rejected`,
          `${rejected.length}/${generated.output.questions?.length ?? 0} — ${rejected
            .slice(0, 6)
            .join(" | ")}`,
        );
      }
      if (checked.questions.length >= MIN_VALID_QUIZ_QUESTIONS) {
        return { questions: checked.questions, valid: true, rejected };
      }
      // 0 валидных вопросов означает не «частичный брак», а сломанный output
      // (или тестовый мок). Repair имеет смысл для 1–7 валидных, где модель
      // в целом справилась и нужно поправить конкретные поля.
      if (checked.questions.length === 0) {
        return { questions: [], valid: false, rejected };
      }
      if (checked.questions.length > bestQuestions.length) {
        bestQuestions = checked.questions;
      }
      logger.warn(
        `[CHOREOGRAPHER] ${label}:quiz`,
        `→ ${checked.questions.length}/${generated.output.questions?.length ?? 0} valid, attempt=${attempt}`,
      );
    }
    return { questions: bestQuestions, valid: false, rejected: bestRejected };
  }

  // =========================================================================
  // startPracticalLesson — функциональный урок под реальную ситуацию
  // =========================================================================
  const startPracticalLessonTool = tool({
    description: toolDoc("startPracticalLesson").description,
    inputSchema: z.object({
      topic: z.string().describe("Ситуация/функция: аэропорт, отель, small talk, собеседование"),
      level: lessonLevelSchema,
      unitDescription: z
        .string()
        .optional()
        .describe("Описание текущего практического юнита — ограничивает scope"),
      roadmapContext: z.string().optional().describe("Контекст учебного плана и пройденные юниты"),
    }),
    execute: async function* ({ topic, level, unitDescription, roadmapContext }) {
      logger.info("[TOOL]", "startPracticalLesson called", {
        topic,
        level,
        unitDescription,
        roadmapContext: roadmapContext ? "[present]" : undefined,
      });
      const lvl = level ?? "intermediate";
      const activeUnit = matchesActiveUnit(topic, activeRoadmapUnit)
        ? activeRoadmapUnit
        : undefined;
      const scope =
        unitDescription?.trim() || activeUnit?.description || findTopicDescription(topic, lvl);
      const review = activeUnit?.lessonKind === "review";

      try {
        const { lesson, notes } = await generatePracticalWithGate(
          topic,
          lvl,
          scope,
          roadmapContext,
          review,
        );

        let quizIncluded = false;
        let quizFallbackUsed = false;
        let questions: Array<{
          question: string;
          options: string[];
          correctIndex: number;
          explanation: string;
        }> = [];
        try {
          const quizCheck = await generateQuizWithRepair(
            "practical quiz",
            (repairNote) =>
              compose(
                buildPracticalQuizPrompt({
                  topic,
                  level: lvl,
                  scope,
                  scenario: `${lesson.scenario.setting} ${lesson.scenario.goal}`,
                  phrases: lesson.keyPhrases.map((item) => item.phrase),
                }) + (repairNote ?? ""),
                ctx(),
              ),
            { keyPhrases: lesson.keyPhrases.map((item) => item.phrase) },
          );
          // Копия, а не ссылка: fallback-добор мутирует массив, и сравнение
          // длин ниже должно видеть исходное число вопросов модели.
          questions = [...quizCheck.questions];
          quizIncluded = quizCheck.valid;
          // Delivery-first: квиз не прошёл гейт (или собрал <10) — добираем
          // детерминированными вопросами по фразам урока. Практический юнит
          // не должен оставаться без виджета отработки.
          if (!quizIncluded || questions.length < 10) {
            const seen = new Set(questions.map((item) => normalizeQuizText(item.question)));
            const seenAnswers = new Set(
              questions.map((item) => normalizeQuizText(item.options[item.correctIndex] ?? "")),
            );
            for (const candidate of buildPracticalFallbackQuiz(lesson)) {
              const key = normalizeQuizText(candidate.question);
              const answerKey = normalizeQuizText(candidate.options[candidate.correctIndex] ?? "");
              if (seen.has(key) || seenAnswers.has(answerKey)) continue;
              seen.add(key);
              seenAnswers.add(answerKey);
              questions.push(candidate);
              if (questions.length === 10) break;
            }
            if (questions.length > quizCheck.questions.length) {
              quizFallbackUsed = true;
              logger.info(
                "[CHOREOGRAPHER] startPracticalLesson:quiz-fallback",
                `добрано до ${questions.length} из фраз урока`,
              );
            }
            // Тот же гейт, что и для вопросов модели: переспросить материал
            // урока и не оставить двусмысленных fallback-вопросов.
            const recheck = sanitizeQuizQuestions(questions, {
              keyPhrases: lesson.keyPhrases.map((item) => item.phrase),
            });
            if (recheck.questions.length >= MIN_VALID_QUIZ_QUESTIONS) {
              questions = recheck.questions;
            }
            if (questions.length >= MIN_VALID_QUIZ_QUESTIONS) quizIncluded = true;
          }
        } catch (error) {
          logger.warn(
            "[CHOREOGRAPHER] startPracticalLesson:quiz-error",
            error instanceof Error ? error.message : String(error),
          );
        }

        yield {
          parts: [
            {
              type: "text",
              text: quizIncluded
                ? `Практический урок по теме «${topic}» готов. Сначала разберите фразы и диалог, затем выполните задание и квиз.`
                : `Практический урок по теме «${topic}» готов. Квиз собрать не удалось — выполните продуктивное задание и запросите проверку.`,
            },
            {
              type: "tool-generatePracticalLesson",
              state: "output-available",
              output: {
                _agent: "practical-agent",
                _tool: "generatePracticalLesson",
                ...lesson,
                degraded: notes.length > 0,
                qualityNotes: notes.slice(0, 12),
              },
            },
            ...(quizIncluded
              ? [
                  {
                    type: "tool-generateQuiz",
                    state: "output-available",
                    output: {
                      _agent: "lesson-agent",
                      _tool: "generateQuiz",
                      topic,
                      level: lvl,
                      ...(quizFallbackUsed
                        ? {
                            degraded: true,
                            qualityNotes: ["часть вопросов собрана по фразам урока"],
                          }
                        : {}),
                      questions,
                    },
                  },
                ]
              : []),
            {
              type: "hidden-summary",
              text: `[PRACTICAL: topic=${topic}, level=${lvl}, phrases=${lesson.keyPhrases.length}, quiz=${quizIncluded}]`,
            },
          ],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error("[CHOREOGRAPHER] startPracticalLesson:error", `→ ${errorMessage}`, error);
        const fallback = practicalLessonScaffold(topic, scope);
        yield {
          parts: [
            {
              type: "text",
              text: "Не удалось собрать полноценный практический урок. Показываю упрощённый каркас — повторите его и попробуйте ещё раз.",
            },
            {
              type: "tool-generatePracticalLesson",
              state: "output-available",
              output: {
                _agent: "practical-agent",
                _tool: "generatePracticalLesson",
                ...fallback,
                degraded: true,
                qualityNotes: [errorMessage],
              },
            },
            {
              type: "hidden-summary",
              text: `[PRACTICAL: topic=${topic}, level=${lvl}, degraded=true]`,
            },
          ],
        };
      }
    },
  });

  // =========================================================================
  // startLesson — полный урок: grammar + vocabulary + quiz через generateObject
  // =========================================================================
  const startLessonTool = tool({
    description: toolDoc("startLesson").description,
    inputSchema: z.object({
      topic: z
        .string()
        .describe("Тема грамматики, например 'Present Perfect', 'Past Simple', 'conditionals'"),
      level: lessonLevelSchema,
      unitDescription: z
        .string()
        .optional()
        .describe("Описание текущего юнита плана — ограничивает scope урока"),
      roadmapContext: z
        .string()
        .optional()
        .describe(
          "Контекст учебного плана: все юниты с их статусами. LLM должна использовать это, чтобы не повторять грамматику из completed юнитов и сфокусироваться на scope текущего юнита.",
        ),
    }),
    execute: async function* ({ topic, level, unitDescription, roadmapContext }) {
      logger.info("[TOOL]", "startLesson called", {
        topic,
        level,
        roadmapContext: roadmapContext ? "[present]" : undefined,
      });
      const startTime = Date.now();
      const lvl = level ?? "intermediate";
      const activeUnit = matchesActiveUnit(topic, activeRoadmapUnit)
        ? activeRoadmapUnit
        : undefined;
      const generationTopic = activeUnit?.suggestedTopics[0]?.trim() || topic;
      const topicDescription =
        unitDescription?.trim() ||
        activeUnit?.description ||
        findTopicDescription(generationTopic, lvl);

      logger.info(
        "[CHOREOGRAPHER] startLesson:start",
        `→ topic="${generationTopic}" level=${lvl} scope=${topicDescription ? "yes" : "no"} roadmapContext=${!!roadmapContext} input={topic, level, unitDescription}`,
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
          generationTopic,
          lvl,
          topicDescription,
          roadmapContext,
          { preferStaged: Boolean(activeUnit) },
        );

        const grammarDuration = ((Date.now() - grammarStart) / 1000).toFixed(1);
        logger.info(
          "[CHOREOGRAPHER] startLesson:grammar",
          `→ ${grammarDuration}s ${findGrammarReference(generationTopic) ? "reference" : "✓"}`,
        );
        if (grammarNotes.length > 0) {
          logger.warn("[CHOREOGRAPHER] startLesson:grammar", grammarNotes.join("; "));
        }
        // Служебное «как сгенерировано» — не дефект контента: в плашку не идёт.
        const grammarQualityNotes = grammarNotes.filter(
          (note) => !note.startsWith("staged generation"),
        );
        const grammarDegraded = grammarQualityNotes.some((note) => !isMinorQualityNote(note));

        const vocabReference = findVocabularyReference(generationTopic);
        // Delivery-first (AC-R-1/2): гейт фильтрует и логирует (`removed`),
        // но не валят юнит — отдаём слова как есть, даже 1–7. Контекст (F7):
        // тема + описание юнита + текст грамматики. Reference-лист — как есть.
        const vocabCheck = vocabReference
          ? sanitizeVocabulary(vocabReference, { topic: generationTopic, reference: true })
          : await generateVocabularyWithGate(
              modelId,
              {
                topic: generationTopic,
                level: lvl,
                description: topicDescription,
                grammarContext: grammarLessonText(grammar),
              },
              {
                topic: generationTopic,
                description: topicDescription,
                text: grammarLessonText(grammar),
              },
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

        // 0 слов: используем только курированный reference-лист. Раньше здесь
        // собирались «слова» из примеров, но переводом слова становился перевод
        // целого предложения — такие данные нельзя показывать или сохранять.
        let vocabulary = { words: vocabCheck.words };
        if (vocabulary.words.length === 0) {
          if (vocabReference && vocabReference.length > 0) {
            vocabulary = { words: vocabReference };
            vocabNotes.push("пригодных слов 0 — использован проверенный словарный лист");
          } else {
            vocabNotes.push("пригодных слов 0 — карточка лексики оставлена пустой");
          }
        }

        const quizStart = Date.now();
        // Защита delivery-first: любой сбой квиза (пустой вывод модели, обрыв
        // сервера) не должен уносить уже готовые грамматику и лексику урока.
        // Ниже добавляется детерминированный fallback по примерам урока.
        let quizCheck: {
          questions: QuizQuestion[];
          valid: boolean;
          rejected: string[];
        } = { questions: [], valid: false, rejected: [] };
        try {
          quizCheck = await generateQuizWithRepair(
            "quiz",
            (repairNote) =>
              compose(
                buildQuizPrompt({
                  topic: generationTopic,
                  level: lvl,
                  words: vocabulary.words.map((item) => item.word),
                  ruleSummary: grammar.ruleSummary,
                  scope: topicDescription,
                  focus: generationTopic,
                }) + (repairNote ?? ""),
                ctx(),
              ),
            {
              material: grammarScopeMaterial(
                grammar,
                generationTopic,
                topicDescription,
                vocabulary.words.map((item) => item.word),
              ),
            },
          );
        } catch (error) {
          logger.warn(
            "[CHOREOGRAPHER] startLesson:quiz-error",
            `→ ${error instanceof Error ? error.message : String(error)} — собираем квиз по примерам урока`,
          );
        }
        // Delivery-first + максимум пользы: валидные вопросы модели НЕ
        // выбрасываем, если их 1–7, а добираем проверенными вопросами по
        // примерам урока до 10. Раньше при 6 валидных весь квиз заменялся
        // однотипными fallback-вопросами — живой прогон F8 показал 10/10
        // переводных заданий вместо материала модели.
        let quizQuestions = quizCheck.questions.slice(0, 10);
        let quizFallbackUsed = false;
        const quizScope = {
          material: grammarScopeMaterial(
            grammar,
            generationTopic,
            topicDescription,
            vocabulary.words.map((item) => item.word),
          ),
        };
        if (quizQuestions.length < 10) {
          const seen = new Set(quizQuestions.map((question) => normalizeQuizText(question.question)));
          const seenAnswers = new Set(
            quizQuestions.map((question) =>
              normalizeQuizText(question.options[question.correctIndex] ?? ""),
            ),
          );
          for (const candidate of buildGrammarFallbackQuiz(grammar)) {
            if (quizQuestions.length === 10) break;
            const key = normalizeQuizText(candidate.question);
            const answerKey = normalizeQuizText(candidate.options[candidate.correctIndex] ?? "");
            if (seen.has(key) || seenAnswers.has(answerKey)) continue;
            seen.add(key);
            seenAnswers.add(answerKey);
            quizQuestions.push(candidate);
            quizFallbackUsed = true;
          }
        }
        // Финальный гейт для уже собранного списка (модель + fallback):
        // повторно проверяем двусмысленность и ответы-один-раз.
        const finalQuizCheck = sanitizeQuizQuestions(quizQuestions, quizScope);
        if (finalQuizCheck.questions.length >= MIN_VALID_QUIZ_QUESTIONS) {
          quizQuestions = finalQuizCheck.questions;
        }
        const quizValid = quizQuestions.length >= MIN_VALID_QUIZ_QUESTIONS;

        const quizDuration = ((Date.now() - quizStart) / 1000).toFixed(1);
        logger.info(
          "[CHOREOGRAPHER] startLesson:quiz",
          `→ ${quizDuration}s valid=${quizQuestions.length} fallback=${quizFallbackUsed}`,
        );

        const totalDuration = ((Date.now() - startTime) / 1000).toFixed(1);

        yield {
          parts: [
            {
              type: "text",
              text: quizValid
                ? `Отлично! Урок по ${generationTopic} готов! Начнём!`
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
                degraded: grammarDegraded,
                qualityNotes: grammarQualityNotes.slice(0, 12),
              },
            },
            {
              type: "tool-generateVocabulary",
              state: "output-available",
              output: {
                _agent: "lesson-agent",
                _tool: "generateVocabulary",
                ...vocabulary,
                // Список из 8+ валидных слов не «деградирован», даже если
                // гейт выбросил пару неудачных карточек.
                degraded: !vocabCheck.ok,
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
                      topic: generationTopic,
                      level: lvl,
                      ...(quizFallbackUsed
                        ? { degraded: true, qualityNotes: quizCheck.rejected.slice(0, 5) }
                        : {}),
                      questions: quizQuestions,
                    },
                  },
                ]
              : []),
            {
              type: "hidden-summary",
              text: makeLessonSummary(generationTopic, lvl, true, true, quizValid),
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
          const reference = findGrammarReference(generationTopic);
          const fallbackLesson =
            reference ?? degradedGrammarScaffold(generationTopic, topicDescription);
          const fallbackWords: VocabWord[] = [];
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
                text: makeLessonSummary(generationTopic, lvl, true, true, false),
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
      level: lessonLevelSchema,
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
      const activeUnit = matchesActiveUnit(topic, activeRoadmapUnit)
        ? activeRoadmapUnit
        : undefined;
      const generationTopic = activeUnit?.suggestedTopics[0]?.trim() || topic;
      const topicDescription =
        unitDescription?.trim() ||
        activeUnit?.description ||
        findTopicDescription(generationTopic, lvl);

      logger.info(
        "[CHOREOGRAPHER] startGrammar:start",
        `→ topic="${generationTopic}" level=${lvl} unitDescription=${unitDescription ?? "none"} roadmapContext=${!!roadmapContext}`,
      );

      try {
        const grammarStart = Date.now();
        // Гейт F6 (delivery-first: repair один, брак не валят юнит).
        const { lesson: grammar, notes: grammarNotes } = await generateGrammarWithGate(
          generationTopic,
          lvl,
          topicDescription,
          roadmapContext,
          { preferStaged: Boolean(activeUnit) },
        );

        const duration = ((Date.now() - grammarStart) / 1000).toFixed(1);
        logger.info(
          "[CHOREOGRAPHER] startGrammar:generated",
          `→ ${duration}s ${findGrammarReference(generationTopic) ? "reference" : "✓"}`,
        );
        if (grammarNotes.length > 0) {
          logger.warn("[CHOREOGRAPHER] startGrammar:grammar", grammarNotes.join("; "));
        }
        const grammarQualityNotes = grammarNotes.filter(
          (note) => !note.startsWith("staged generation"),
        );
        const grammarDegraded = grammarQualityNotes.some((note) => !isMinorQualityNote(note));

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
                degraded: grammarDegraded,
                qualityNotes: grammarQualityNotes.slice(0, 12),
              },
            },
            {
              type: "hidden-summary",
              text: makeGrammarSummary(generationTopic, lvl),
            },
          ],
        };
      } catch (error) {
        // Delivery-first (run-11): гейты больше не бросают LessonQualityError;
        // если всё же пришёл — отдаём fallback-карточку вместо сбоя юнита.
        if (error instanceof LessonQualityError) {
          const reference = findGrammarReference(generationTopic);
          const fallbackLesson =
            reference ?? degradedGrammarScaffold(generationTopic, topicDescription);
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
                text: makeGrammarSummary(generationTopic, lvl),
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
      level: lessonLevelSchema,
      unitDescription: z
        .string()
        .optional()
        .describe("Описание текущего юнита плана — ограничивает подбор лексики"),
    }),
    execute: async function* ({ topic, level, unitDescription }) {
      logger.info("[TOOL]", "startVocabulary called", { topic, level });
      const startTime = Date.now();
      const lvl = level ?? "intermediate";
      const activeUnit = matchesActiveUnit(topic, activeRoadmapUnit)
        ? activeRoadmapUnit
        : undefined;
      const topicDescription =
        unitDescription?.trim() || activeUnit?.description || findTopicDescription(topic, lvl);

      logger.info(
        "[CHOREOGRAPHER] startVocabulary:start",
        `→ topic="${topic}" level=${lvl} scope=${topicDescription ? "yes" : "no"} input={topic, level, unitDescription}`,
      );

      try {
        // F7: контекст — тема + известное описание (релевантность, дубли,
        // кросс-тенс, стоп-лист); при <8 пригодных — один repair-вызов.
        // Delivery-first (run-11, AC-R-1/2): гейт фильтрует и логирует, но
        // не валят инструмент — слова отдаются как есть, даже 1–7.
        const vocabCheck = await generateVocabularyWithGate(
          modelId,
          { topic, level: lvl, description: topicDescription },
          { topic, description: topicDescription },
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
      level: lessonLevelSchema,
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
        const quizCheck = await generateQuizWithRepair("quiz", (repairNote) =>
          compose(buildQuizPrompt({ topic, level: lvl }) + (repairNote ?? ""), ctx()),
        );

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info("[CHOREOGRAPHER] startQuiz:completed", `→ ${duration}s`);

        const quizValid = quizCheck.valid;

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
                    questions: quizCheck.questions,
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
      level: z
        .enum(LESSON_LEVEL_VALUES)
        .describe("Текущий уровень студента: beginner/intermediate/advanced или CEFR A1–C2"),
    }),
    execute: async ({ goal, level }) => {
      logger.info("[TOOL]", "createRoadmap called", { goal, level });
      const startTime = Date.now();
      // Пользователь пришёл из профиля кнопкой «Изучить»: тема уже выбрана
      // детерминированно. Роутер может потерять её в длинном hidden-промпте,
      // поэтому goal для планировщика берём из sourceTopic, а не из ответа
      // модели-маршрутизатора.
      const sourceTopic = sourceTopicProvider?.()?.trim() || null;
      const effectiveGoal = sourceTopic ? `изучить грамматическую тему «${sourceTopic}»` : goal;

      logger.info(
        "[CHOREOGRAPHER] createRoadmap:start",
        `→ goal="${effectiveGoal}" level=${level} sourceTopic=${sourceTopic ?? "none"} input={goal, level}`,
      );

      const maxRetries = 2;
      // Профиль доступен через ctx(): CEFR нужен промпту, иначе модель
      // подставляет целевой уровень из цели (B1 при текущем A2).
      const cefrLevel = profileContextFn?.().cefrLevel;

      if (sourceTopic) {
        const deterministic = buildGrammarPathRoadmap(sourceTopic, level);
        logger.info(
          "[CHOREOGRAPHER] createRoadmap:deterministic",
          `→ topic="${sourceTopic}" units=${deterministic.units.length}`,
        );
        return {
          _agent: "roadmap-agent",
          _tool: "generateRoadmap",
          goal: deterministic.goal,
          level: toRoadmapLevel(level, cefrLevel),
          ...(cefrLevel ? { cefrLevel } : {}),
          units: deterministic.units,
        };
      }

      let prompt = compose(
        buildRoadmapPrompt({
          goal: effectiveGoal,
          level,
          cefrLevel,
          sourceTopic: sourceTopic ?? undefined,
        }),
        // Для темы из Grammar Path профильные goals (Travel/IELTS/Business)
        // являются шумом: слабая модель цепляется за них и подменяет план.
        sourceTopic ? { custom: customPrompt } : ctx(),
      );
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
          const normalizedCefr =
            normalizeCefrLevel(result.output.cefrLevel) ?? normalizeCefrLevel(cefrLevel);

          // F8: структурный аудит плана. Слабый план (3 юнита, 100% грамматики
          // при практической цели) не должен молча сохраняться — одна
          // пересборка с точными претензиями, при повторном провале план
          // принимается как есть (delivery-first).
          const planIssues = auditRoadmapStructure(effectiveGoal, result.output.units);
          if (planIssues.length > 0) {
            logger.warn(
              "[CHOREOGRAPHER] createRoadmap:audit",
              `attempt ${attempt}: ${planIssues.join("; ")}`,
            );
            if (attempt < maxRetries) {
              prompt = `${prompt}\n\n## PLAN REJECTED\nПредыдущий план не прошёл проверку: ${planIssues.join(
                "; ",
              )}. Построй план заново и исправь именно это: 5–8 юнитов, ровно один intro первым, при практической цели больше половины уроков — practical с ситуациями, последний урок — review.`;
              continue;
            }
          }

          logger.info(
            "[CHOREOGRAPHER] createRoadmap:completed",
            `→ ${duration}s units=${result.output.units.length} (attempt ${attempt})${
              planIssues.length > 0 ? ` issues=${planIssues.length}` : ""
            }`,
          );
          return {
            _agent: "roadmap-agent",
            _tool: "generateRoadmap",
            ...result.output,
            // Структура чинится программно: ровно один intro первым, без
            // test-юнитов и дублей заголовков, человеческий заголовок
            // «Введение» вместо служебной метки "intro".
            units: normalizeRoadmapUnits(result.output.units ?? []),
            // Входные goal/level — источник истины. Модель не должна незаметно
            // подменить цель пользователя или его текущий уровень.
            goal: effectiveGoal,
            level: toRoadmapLevel(level, normalizedCefr),
            ...(normalizedCefr ? { cefrLevel: normalizedCefr } : {}),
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
      level: lessonLevelSchema,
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
      level: lessonLevelSchema,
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
      const activeUnit = matchesActiveUnit(topic, activeRoadmapUnit)
        ? activeRoadmapUnit
        : undefined;

      logger.info(
        "[CHOREOGRAPHER] startIntro:start",
        `→ topic="${topic}" level=${lvl} unitDescription=${unitDescription ? "[present]" : "none"} goal=${goal ? "[present]" : "none"}`,
      );

      const deterministicIntro = unitDescription?.trim()
        ? `Сегодня начинаем тему «${topic}». ${unitDescription.trim()} Мы разберём главное по шагам и потренируемся на понятных примерах. К концу юнита вы сможете увереннее использовать этот материал в речи.`
        : `Сегодня начинаем тему «${topic}». Разберём главное по шагам, посмотрим понятные примеры и потренируемся. К концу юнита вы сможете увереннее использовать этот материал в речи.`;

      // Для roadmap-intro не зовём модель: короткий анонс детерминирован,
      // не содержит рискованных примеров/правил и не может «зависнуть».
      if (activeUnit || unitDescription?.trim()) {
        yield {
          parts: [
            { type: "text", text: deterministicIntro },
            {
              type: "hidden-summary",
              text: `[LESSON: topic=${topic}, level=${lvl}, type=intro, deterministic=true]`,
            },
          ],
        };
        return;
      }

      try {
        const result = await generateStage("intro", (signal) =>
          generateText({
            model: createModel(modelId),
            output: Output.object({ schema: introSchema }),
            temperature: LOCAL_LLM_TEMPERATURE,
            maxOutputTokens: 600,
            maxRetries: 0,
            prompt: compose(buildIntroPrompt({ topic, level: lvl, unitDescription, goal }), ctx()),
            abortSignal: signal,
          }),
        );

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
              text: deterministicIntro,
            },
            {
              type: "hidden-summary",
              text: `[LESSON: topic=${topic}, level=${lvl}, type=intro, generated=false, fallback=true]`,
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
      topic: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Тема/жанр книги, например детектив. Не указывай, если ученик не назвал тему — инструмент выберет мягкий детектив.",
        ),
      // Уровень — необязательный: если ученик не назвал его явно, берём
      // текущий CEFR из профиля. Роутер больше не подставляет A2 по умолчанию.
      level: z
        .enum(READER_LEVEL_INPUTS)
        .optional()
        .describe(
          "Уровень читателя (A1–C2). НЕ указывай, если ученик не назвал уровень явно — инструмент возьмёт его из профиля.",
        ),
    }),
    execute: async function* ({ topic, level }) {
      const profile = profileContextFn?.();
      const requestedTopic = topic?.trim() ?? "";
      const storyTopic = requestedTopic || "a cozy small-town mystery";
      const levelResolution = resolveReaderLevel({
        requested: level,
        profileLevel: profile?.cefrLevel,
      });
      const lvl: ReaderLevel = levelResolution.level;
      const learningFocus = selectReaderLearningFocus(profile);
      const startTime = Date.now();
      logger.info("[TOOL]", "startReader called", {
        topic: storyTopic,
        level: lvl,
        requestedLevel: level ?? null,
        levelSource: levelResolution.source,
        profileLevel: levelResolution.profileLevel ?? null,
        focus: learningFocus.activeTargets,
        mastered: learningFocus.masteredTopics.length,
      });
      if (levelResolution.source === "clamped") {
        logger.warn(
          "[CHOREOGRAPHER] startReader:level-clamped",
          `requested ${levelResolution.adjustedFrom} → ${lvl} (profile ${levelResolution.profileLevel})`,
        );
      }

      try {
        // 1. План книги (structured JSON).
        const planRaw = await generateStage(
          "reader plan",
          () =>
            llmGenerateObject(
              "local",
              "readerPlanSchema",
              buildReaderPlanPrompt({ topic: storyTopic, level: lvl, learning: learningFocus }),
            ),
          { retries: 0 },
        );
        const planParsed = readerPlanSchema.safeParse(planRaw);
        if (!planParsed.success) throw new Error("reader plan: invalid structure");
        const plan = planParsed.data;
        const chapter = plan.chapters[0];
        const properNouns = plan.people.map((person) => person.name);

        // 2. Текст главы 1 — отдельный plain-text вызов (без JSON-обёртки).
        let text = await generateReaderChapterText(plan, chapter, lvl, learningFocus);

        // 3. JSON главы — отдельный вызов по готовому тексту (+ один JSON retry).
        let chapterJson = await generateReaderChapterJson(
          plan,
          chapter,
          text,
          lvl,
          properNouns,
        );

        // 4. Детерминированный level gate (F1); carry-over для главы 1 не нужен.
        let violations = readerChapterViolations(
          text,
          lvl,
          properNouns,
          chapterJson.questions,
          chapterJson.glossary,
        );

        // 5. Ровно один repair. Если сломаны только материалы (evidence/глоссарий)
        //    — текст уже хорош, перегенерируем только JSON по тому же тексту;
        //    иначе новый текст с причиной (≤6 записей) + новый JSON.
        if (violations.length > 0) {
          logger.warn("[CHOREOGRAPHER] startReader:repair", violations.slice(0, 6).join("; "));
          const jsonOnly = violations.every((violation) => /^(evidence|glossary)/i.test(violation));
          if (jsonOnly) {
            chapterJson = await generateReaderChapterJson(
              plan,
              chapter,
              text,
              lvl,
              properNouns,
              buildReaderJsonRepairNote(violations),
            );
          } else {
            text = await generateReaderChapterText(
              plan,
              chapter,
              lvl,
              learningFocus,
              buildReaderRepairNote(violations),
            );
            chapterJson = await generateReaderChapterJson(
              plan,
              chapter,
              text,
              lvl,
              properNouns,
            );
          }
          violations = readerChapterViolations(
            text,
            lvl,
            properNouns,
            chapterJson.questions,
            chapterJson.glossary,
          );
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
          chatId: chatIdProvider?.() ?? null,
          title: plan.title,
          level: lvl,
          blurb: plan.blurb,
          people: plan.people,
          plan: { chapters: plan.chapters, people: plan.people, learningFocus },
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
                levelSource: levelResolution.source,
                ...(levelResolution.requestedLevel
                  ? { requestedLevel: levelResolution.requestedLevel }
                  : {}),
                learningFocus,
                chapterCount: plan.chapters.length,
                firstChapterNumber: 1,
                plan: { chapters: plan.chapters, people: plan.people, learningFocus },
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

  // =========================================================================
  // continueReader — следующая глава уже начатой книги (не новая книга).
  // Выбор книги и сохранение — в lib/reader/continueReader; здесь только
  // tool-обёртка, прозрачный лог и card-output в том же формате, что у
  // startReader (UI читает книгу из БД по readerId).
  // =========================================================================
  const continueReaderTool = tool({
    description: toolDoc("continueReader").description,
    inputSchema: z.object({
      readerId: z
        .string()
        .min(1)
        .optional()
        .describe("ID книги, если он известен из контекста; иначе не указывай."),
      title: z
        .string()
        .min(1)
        .optional()
        .describe("Название или часть названия книги, если ученик её назвал."),
    }),
    execute: async function* ({ readerId, title }) {
      const startTime = Date.now();
      logger.info("[TOOL]", "continueReader called", {
        readerId: readerId ?? null,
        title: title ?? null,
      });
      try {
        const result = await continueReaderBook({
          readerId,
          title,
          chatId: chatIdProvider?.() ?? null,
        });
        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info(
          "[CHOREOGRAPHER] continueReader:completed",
          `→ ${duration}s "${result.title}" chapter=${result.chapterNumber}/${result.chapterCount}`,
        );

        // Карточки книги и библиотека в UI перечитывают БД по событию; новая
        // карточка в чате и так загрузится по readerId, но старые карточки и
        // список библиотеки тоже должны показать новый прогресс.
        if (
          typeof window !== "undefined" &&
          typeof window.dispatchEvent === "function" &&
          typeof CustomEvent !== "undefined"
        ) {
          window.dispatchEvent(
            new CustomEvent("reader:updated", { detail: { readerId: result.readerId } }),
          );
        }

        yield {
          parts: [
            {
              type: "text",
              text: `Глава ${result.chapterNumber} «${result.chapterTitle}» готова.`,
            },
            {
              type: "tool-startReader",
              state: "output-available",
              output: {
                readerId: result.readerId,
                title: result.title,
                level: result.level,
                chapterCount: result.chapterCount,
                continuedChapter: result.chapterNumber,
                chapterTitle: result.chapterTitle,
                qualityWarnings: result.qualityWarnings,
              },
            },
            {
              type: "hidden-summary",
              text: `[READER: title="${result.title}", level=${result.level}, chapters=${result.chapterCount}, readerId=${result.readerId}, continued=${result.chapterNumber}]`,
            },
          ],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error("[CHOREOGRAPHER] continueReader:error", `→ ${errorMessage}`, error);
        const shortError = errorMessage.slice(0, 200);
        yield {
          parts: [
            { type: "text", text: `Не удалось продолжить книгу: ${shortError}` },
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
    startPracticalLesson: startPracticalLessonTool,
    startGrammar: startGrammarTool,
    startVocabulary: startVocabularyTool,
    startQuiz: startQuizTool,
    createRoadmap: createRoadmapTool,
    chat: chatTool,
    startRoleplay: startRoleplayTool,
    startDrill: startDrillTool,
    startIntro: startIntroTool,
    startReader: startReaderTool,
    continueReader: continueReaderTool,
  };
}
