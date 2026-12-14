/**
 * Программная валидация квиза (F5): локальная 4B-модель выдаёт дубли
 * вариантов, вопросы не по уроку, противоречивые short answers
 * («Yes, she doesn't»), шаблонные объяснения и вопросы, где верны два
 * варианта из четырёх. Схема Zod проверяет только длину массива, поэтому
 * каждый вопрос прогоняется здесь — невалидные отбрасываются, а не
 * переписываются моделью (без retry-циклов).
 *
 * F6: programmatic shuffle, tautology detection, double-letter cleanup,
 * language enforcement.
 * F8 (roadmap quality): explanation template rewrite, ambiguity check
 * (второй вариант тоже верен), near-duplicate questions, scope-check
 * (вопрос проверяет только материал юнита).
 */
import type { QuizQuestion } from "../types/quiz";
import { quizScopeIssue } from "./quizScope";

/** Порог «квиз пригоден»: ceil(0.8 × 10) из контракта AC-F5-3. */
export const MIN_VALID_QUIZ_QUESTIONS = 8;

/**
 * Scope-контекст квиза: материал текущего юнита. Передаётся только для
 * grammar-квизов — практический урок живёт фразами, а не формулами.
 */
export interface QuizScopeContext {
  /** Учебный текст юнита: правила, формулы, примеры, ошибки (grammar-квиз). */
  material?: string;
  /**
   * Ключевые фразы практического урока. В вопросах «что сказать в ситуации»
   * дистрактор-фраза урока тоже уместна → вопрос без единственного ответа.
   */
  keyPhrases?: string[];
}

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

// ─── F6: Double-letter cleanup ─────────────────────────────────
/**
 * Модель иногда генерирует варианты с двойной буквой: "a) a) has worked".
 * Убираем ведущую "a) ", "b) " и т.п. из текста варианта.
 */
function stripLeadingLetter(option: string): string {
  return option.replace(/^\s*[a-dA-D]\)\s*/i, "").trim();
}

// ─── F8: Explanation template rewrite ──────────────────────────
/**
 * Шаблонные объяснения («Правильный ответ — X. …») появлялись в 100% вопросов
 * живых прогонов, несмотря на прямой запрет в промпте: слабая модель
 * воспроизводит его как ритуал. Отбраковывать такие вопросы нельзя — умрёт
 * весь квиз; поэтому шаблон переписывается детерминированно: префикс
 * убирается, а правильный вариант называется в начале объяснения по-разному,
 * чтобы десять объяснений не начинались одинаково.
 */
const TEMPLATE_PREFIXES: RegExp[] = [
  /^\s*(?:правильный|верный|корректный)\s+(?:ответ|выбор|вариант)\s*[—:–-]\s*/iu,
  /^\s*ответ\s*[—:–-]\s*/iu,
  /^\s*(?:correct|right)\s+answer\s*[—:–-]\s*/iu,
];

function lowerFirstCyrillic(text: string): string {
  const [first] = text;
  if (first && /[А-ЯЁ]/u.test(first)) return first.toLowerCase() + text.slice(1);
  return text;
}

function capitalizeFirst(text: string): string {
  const [first] = text;
  if (first && /[а-яёa-z]/u.test(first)) return first.toUpperCase() + text.slice(1);
  return text;
}

function stableIndex(seed: string, length: number): number {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.codePointAt(0)!) % 1_000_003;
  return hash % length;
}

export function normalizeExplanation(explanation: string, correctOption: string): string {
  const text = (explanation ?? "").trim();
  const option = (correctOption ?? "").trim();
  if (!text || !option) return text;

  const prefix = TEMPLATE_PREFIXES.map((pattern) => text.match(pattern)).find(Boolean);
  if (!prefix) return text;

  const rest = text.slice(prefix[0].length).trim();
  const restLower = rest.toLowerCase();
  const optionLower = option.toLowerCase();
  const startsWithOption = restLower.startsWith(optionLower);
  const detail = startsWithOption
    ? rest
        .slice(option.length)
        .replace(/^[\s.,:;—–-]+/u, "")
        .trim()
    : rest;

  if (!detail) {
    return `Верный вариант — «${option}». Остальные варианты не подходят по грамматике или смыслу.`;
  }

  const templates = [
    (opt: string, reason: string) => `«${opt}» — потому что ${lowerFirstCyrillic(reason)}`,
    (opt: string, reason: string) => `Верным будет «${opt}»: ${lowerFirstCyrillic(reason)}`,
    (opt: string, reason: string) => `Подходит «${opt}». ${capitalizeFirst(reason)}`,
    (opt: string, reason: string) => `Здесь нужен вариант «${opt}» — ${lowerFirstCyrillic(reason)}`,
  ];
  const template = templates[stableIndex(`${option}|${detail}`, templates.length)];
  return template(option, detail);
}

// ─── F8: Explanation language ──────────────────────────────────
/**
 * Объяснения в продукте — по-русски (переводы и разбор для русскоязычного
 * ученика). Живой прогон практического урока показал 10/10 объяснений на
 * английском: промпт это запрещал, программной проверки не было.
 */
export function isExplanationInRussian(text: string): boolean {
  const ru = (text.match(/[А-Яа-яЁё]/gu) ?? []).length;
  const en = (text.match(/[A-Za-z]/gu) ?? []).length;
  // Порог мягкий: разбор может насыщаться английскими терминами
  // («Present Perfect Continuous») и цитатами, но не может быть целиком
  // английским (11/11 объяснений живого практического прогона).
  return ru >= 6 && ru >= en * 0.35;
}

// ─── F6: Tautology detection ───────────────────────────────────
/**
 * Тавтология: правильный ответ буквально повторяет вопрос.
 * Пример: Q="What does 'I stayed' mean?" A="I stayed at the hotel"
 *
 * F6.1: два ложноположительных класса исключены из проверки:
 * - correction-задания («Correct the sentence: 'I has...'»): правильный
 *   ответ обязан почти дословно содержать условие — высокий overlap легален;
 * - situation-matching (условие-ситуация и paraphrase-ответ): сравниваем
 *   ответ только с ЦИТАТАМИ внутри условия, а не со всем текстом.
 */
function isTautology(question: string, correctOption: string): boolean {
  const oNorm = normalizeText(correctOption);
  if (!question || !oNorm || oNorm.length < 5) return false;

  // Correction / translation tasks: overlap between stem and answer is by design.
  // Ловим именно задание, а не слово «correct»: «Which tense is correct because…»
  // — обычный вопрос, и дословный ответ в нём всё равно тавтология.
  if (
    /\b(?:correct|fix)\s+the\s+(?:sentence|error|mistake)\b|\bfind\s+the\s+mistake\b|\bisolate\s+the\s+(?:error|mistake)\b|\btranslate\s+(?:the|this|into)\b|перевед|исправь|найди\s+ошибк/iu.test(
      question,
    )
  ) {
    return false;
  }

  // Дословный повтор: правильный ответ целиком стоит в условии (типичный
  // артефакт «Complete the dialogue: … 'Could you …?'» — ученику уже показали
  // ответ). Порог длины отсекает короткие формы, которые легально цитируются
  // в условии («has finished»).
  const qNorm = normalizeText(question);
  if (oNorm.length >= 10 && qNorm.includes(oNorm)) return true;

  // Compare the answer against quoted spans in the question verbatim:
  // "What does 'X' mean?" + option "X" is a true tautology.
  const quotes = [...question.matchAll(/['"««“‘]([^'"»”’]{4,})['"»”’]/g)].map((m) =>
    normalizeText(m[1]),
  );
  if (quotes.some((q) => q === oNorm || q.includes(oNorm) || oNorm.includes(q))) {
    return true;
  }

  // No quotes and not a meaning-question → overlap heuristic is unreliable
  // (situation-matching stems repeat vocabulary). Require an explicit
  // meaning-question before applying the loose word-overlap rule.
  const isMeaningQuestion =
    /\b(what does|what is the meaning|choose the meaning|что означает|что значит)/i.test(question);
  if (!isMeaningQuestion) return false;

  if (qNorm.includes(oNorm)) return true;

  const qWords = new Set(qNorm.split(/\s+/).filter((w) => w.length > 2));
  const oWords = oNorm.split(/\s+/).filter((w) => w.length > 2);
  if (oWords.length === 0) return false;
  const overlap = oWords.filter((w) => qWords.has(w)).length;
  return overlap / oWords.length > 0.9;
}

// ─── F6: Language enforcement ──────────────────────────────────
/**
 * Для grammar-квизов вопросы должны быть на английском.
 * Если русских букв больше чем английских — вопрос не по назначению.
 * F6.1: контент в кавычках не считаем: «Translate into English: 'Я ждал'» —
 * корректное англоязычное задание с русским исходником.
 */
function isQuestionInRussian(text: string): boolean {
  const stripped = text
    .replace(/['"«“‘][^'"»”’]*['"»”’]/g, " ")
    .replace(/"[^"]*"/g, " ");
  const ruChars = (stripped.match(/[А-Яа-яЁё]/g) || []).length;
  const enChars = (stripped.match(/[A-Za-z]/g) || []).length;
  return ruChars > enChars && ruChars > 5;
}

// ─── F8: Ambiguity (второй вариант тоже верен) ────────────────
/**
 * Уточнения, которые не меняют грамматической правильности предложения:
 * «I have been reading» и «I have been reading for a long time» — оба верны.
 * Вопрос, где дистрактор равен правильному ответу плюс такое уточнение,
 * не имеет единственного правильного ответа (живой прогон: 3 из 10 вопросов).
 *
 * НЕсовместимые маркеры (yesterday с Present Perfect) сюда не входят: там
 * длинный вариант как раз неверен, и вопрос законный.
 */
const COMPATIBLE_ADJUNCTS = new Set([
  "for",
  "since",
  "all",
  "day",
  "morning",
  "afternoon",
  "evening",
  "night",
  "week",
  "month",
  "year",
  "hours",
  "hour",
  "minutes",
  "minute",
  "long",
  "time",
  "recently",
  "lately",
  "already",
  "just",
  "ever",
  "never",
  "before",
  "today",
  "this",
  "now",
  "still",
  "so",
  "far",
  "and",
  "resting",
  "continue",
  "continues",
]);

/** Ядро варианта: текст без хвостовых совместимых уточнений и артиклей. */
function optionCore(option: string): string {
  const tokens = normalizeText(option).split(" ").filter(Boolean);
  while (tokens.length > 0) {
    const last = tokens[tokens.length - 1];
    if (COMPATIBLE_ADJUNCTS.has(last) || last === "a" || last === "an" || last === "the") {
      tokens.pop();
      continue;
    }
    break;
  }
  return tokens.join(" ");
}

/**
 * Второй вариант тоже верен: его ядро совпадает с ядром правильного ответа.
 * Возвращает текст такого дистрактора.
 */
export function findAmbiguousOption(
  options: string[],
  correctIndex: number,
): string | undefined {
  const correct = options[correctIndex];
  if (typeof correct !== "string") return undefined;
  const correctCore = optionCore(correct);
  if (!correctCore) return undefined;
  for (let index = 0; index < options.length; index++) {
    if (index === correctIndex) continue;
    const option = options[index];
    if (typeof option !== "string") continue;
    const core = optionCore(option);
    if (!core || core !== correctCore) continue;
    if (normalizeText(option) === normalizeText(correct)) continue;
    return option;
  }
  return undefined;
}

// ─── F8: Near-duplicate questions ──────────────────────────────
/**
 * 10 вопросов, из которых три — один и тот же вопрос про Present Perfect
 * Continuous разными словами, не тренируют материал, а имитируют объём.
 * Живой прогон: 3/10 таких вопроса; практический урок — 2 пары.
 */
const DUPLICATE_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "these",
  "those",
  "with",
  "what",
  "which",
  "when",
  "where",
  "why",
  "how",
  "who",
  "whom",
  "whose",
  "have",
  "has",
  "had",
  "was",
  "were",
  "are",
  "is",
  "am",
  "be",
  "been",
  "being",
  "do",
  "does",
  "did",
  "will",
  "would",
  "can",
  "could",
  "may",
  "might",
  "must",
  "should",
  "not",
  "you",
  "your",
  "the",
  "they",
  "them",
  "their",
  "she",
  "her",
  "him",
  "his",
  "its",
  "our",
  "from",
  "into",
  "about",
  "than",
  "then",
  "there",
  "here",
  "also",
  "too",
  "very",
  "just",
  "only",
  "some",
  "any",
  "all",
  "more",
  "most",
  "other",
  "another",
  "such",
  "each",
  "every",
  "own",
  "same",
  "so",
  "if",
  "or",
  "but",
  "as",
  "at",
  "by",
  "in",
  "on",
  "of",
  "to",
  "up",
  "out",
  "no",
  "yes",
]);

function contentTokens(text: string): string[] {
  return normalizeText(text)
    .split(" ")
    .filter((token) => token.length > 2 && !DUPLICATE_STOPWORDS.has(token));
}

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

function quotedSpans(text: string): string[] {
  return [...text.matchAll(/['"«“]([^'"»”]{2,})['"»”]/gu)].map((match) =>
    normalizeText(match[1]),
  );
}

interface AcceptedQuestionLike {
  question: string;
  answer: string;
}

/**
 * Дубль формулировки: тот же вопрос другими словами. Сравниваем содержательные
 * токены; разные цитаты внутри вопросов (переводы разных предложений) —
 * легальное различие, а одинаковый правильный ответ при похожем стеме — дубль.
 */
function isNearDuplicateQuestion(
  question: string,
  answer: string,
  accepted: AcceptedQuestionLike[],
): boolean {
  const tokens = contentTokens(question);
  if (tokens.length < 4) return false;
  const quotes = quotedSpans(question);
  const normalizedAnswer = normalizeText(answer);
  const sameAnswerCount = accepted.filter(
    (previous) => normalizeText(previous.answer) === normalizedAnswer,
  ).length;
  // Один и тот же правильный ответ третий раз — квиз повторяет один пункт,
  // даже если стемы разные (живой практический прогон: 3 вопроса подряд с
  // ответом «Could you please confirm…»).
  if (sameAnswerCount >= 2) return true;

  for (const previous of accepted) {
    const answerMatch = normalizedAnswer === normalizeText(previous.answer);
    const similarity = jaccard(tokens, contentTokens(previous.question));
    // Совпавший ответ + похожая ситуация — дубль независимо от цитат:
    // разные цитаты у двух «что сказать» вопросов не делают их разными.
    if (answerMatch && similarity >= 0.3) return true;
    const previousQuotes = quotedSpans(previous.question);
    if (quotes.length > 0 && previousQuotes.length > 0) {
      if (quotes.join(" | ") !== previousQuotes.join(" | ")) {
        // Разный цитируемый материал (переводы разных предложений) — вопросы
        // про разные фразы; сравнивать формулировку без цитат нельзя.
        continue;
      }
    }
    if (similarity >= 0.48) return true;
  }
  return false;
}

// ─── F6: Programmatic shuffle ──────────────────────────────────
/**
 * Перемешивает варианты ответа и корректирует correctIndex.
 * Устраняет position bias (модель ставит правильный ответ на A/B в 70%+ случаев).
 * Fisher-Yates shuffle.
 */
export function shuffleQuizOptions(questions: QuizQuestion[]): QuizQuestion[] {
  return questions.map((q) => {
    const indices = [0, 1, 2, 3];
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    return {
      ...q,
      options: indices.map((i) => q.options[i]),
      correctIndex: indices.indexOf(q.correctIndex),
    };
  });
}

/**
 * Вопрос «что сказать/как ответить в ситуации» с дистрактором — другой
 * ключевой фразой урока: обе фразы уместны, единственного ответа нет.
 * Наблюдалось: 4/10 вопросов практического квиза.
 */
const SITUATION_RESPONSE_RE =
  /what (?:should|do|would|can) you (?:say|reply|respond|answer)|best (?:way|phrase|response|reply)|what to say|how (?:do|should) you (?:reply|respond)|what would you say/iu;

/**
 * Функция фразы: две фразы одной функции с тем же объектом взаимозаменяемы.
 * Проверяем только функции, где подмена реально ломает вопрос; вопросы про
 * удобства («есть ли балкон?») легально имеют дистрактором другую фразу
 * урока про другой объект — это нормальный дистрактор, а не второй ответ.
 */
const PHRASE_INTENTS: RegExp[] = [
  /repeat|say (?:it|that) again|didn'?t (?:catch|understand)|pardon|come again/iu,
  /where (?:is|are|can)|how (?:do|can) i (?:get|find)|location|directions?|way to/iu,
  /confirm|make sure|check (?:if|whether|that)/iu,
  /not working|doesn'?t work|broken|no (?:water|heat|hot water)|problem with|leak|dirty/iu,
  /fee|cost|charge|how much|pay|included/iu,
];

const INTENT_WORDS = new Set([
  "repeat",
  "again",
  "catch",
  "understand",
  "pardon",
  "where",
  "location",
  "directions",
  "way",
  "confirm",
  "check",
  "sure",
  "working",
  "work",
  "broken",
  "problem",
  "water",
  "heat",
  "hot",
  "leak",
  "dirty",
  "fee",
  "cost",
  "charge",
  "much",
  "pay",
  "included",
  "please",
  "could",
  "would",
  "tell",
  "say",
  "ask",
  "like",
  "need",
  "want",
  "that",
  "this",
  "these",
  "those",
  "there",
  "here",
  "with",
  "what",
  "when",
  "where",
  "which",
  "your",
  "their",
  "have",
  "has",
  "been",
  "does",
  "did",
  "didn",
  "doesn",
  "isn",
  "aren",
  "wasn",
  "weren",
  "can",
  "will",
  "just",
  "very",
  "really",
]);

function phraseIntent(phrase: string): number {
  const value = normalizeText(phrase);
  return PHRASE_INTENTS.findIndex((pattern) => pattern.test(value));
}

function intentObjects(phrase: string): Set<string> {
  return new Set(
    normalizeText(phrase)
      .split(" ")
      .filter((token) => token.length > 3 && !INTENT_WORDS.has(token)),
  );
}

/** Взаимозаменяемы ли две фразы в контексте вопроса. */
function phrasesInterchangeable(a: string, b: string): boolean {
  const intent = phraseIntent(a);
  if (intent < 0 || phraseIntent(b) !== intent) return false;
  const objectsA = intentObjects(a);
  const objectsB = intentObjects(b);
  // Одна из фраз — «функциональная» без объекта («повторите, пожалуйста»):
  // та же функция делает её взаимозаменяемой.
  if (objectsA.size === 0 || objectsB.size === 0) return true;
  let overlap = 0;
  for (const token of objectsA) if (objectsB.has(token)) overlap += 1;
  return overlap / Math.max(1, Math.min(objectsA.size, objectsB.size)) >= 0.5;
}

function practicalPhraseIssue(
  question: string,
  options: string[],
  correctIndex: number,
  keyPhrases: string[] | undefined,
): string | null {
  if (!keyPhrases || keyPhrases.length === 0) return null;
  if (!SITUATION_RESPONSE_RE.test(question)) return null;
  const phraseSet = new Set(keyPhrases.map((phrase) => normalizeText(phrase)).filter(Boolean));
  const correct = options[correctIndex] ?? "";
  if (!phraseSet.has(normalizeText(correct))) return null;
  for (let index = 0; index < options.length; index++) {
    if (index === correctIndex) continue;
    const option = options[index] ?? "";
    if (phraseSet.has(normalizeText(option)) && phrasesInterchangeable(correct, option)) {
      return `дистрактор «${option}» — тоже уместная фраза урока`;
    }
  }
  return null;
}

function validateQuestion(
  question: QuizQuestion,
  seenQuestions: Set<string>,
  accepted: AcceptedQuestionLike[],
  scope?: QuizScopeContext,
): string | null {
  const text = typeof question.question === "string" ? question.question.trim() : "";
  if (!text) return "пустой вопрос";

  const explanation = typeof question.explanation === "string" ? question.explanation.trim() : "";
  if (explanation.length < 10) return "слишком короткое объяснение";
  if (normalizeText(explanation).includes(normalizeText(text))) {
    return "объяснение повторяет вопрос";
  }
  if (!isExplanationInRussian(explanation)) return "объяснение не на русском";

  const options = Array.isArray(question.options) ? question.options : [];
  if (options.length !== 4) return "не 4 варианта";

  // F6: strip double-letter prefixes before comparison
  const cleanedOptions = options.map((o) =>
    typeof o === "string" ? stripLeadingLetter(o) : "",
  );

  const normalizedOptions = cleanedOptions.map((option) => normalizeText(option));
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

  // F8: «Which sentence…» требует предложений в вариантах, а не форм
  // («has finished» вместо предложения — вопрос и ответ не согласованы).
  if (/\bwhich sentence\b/iu.test(text)) {
    const notSentence = cleanedOptions.find(
      (option) => option.trim().split(/\s+/u).filter(Boolean).length < 3,
    );
    if (notSentence) {
      return `вариант «${notSentence}» не предложение, хотя вопрос просит предложение`;
    }
  }

  // F6: Tautology check
  const correctOption = cleanedOptions[question.correctIndex] ?? "";

  // F8: семантическое противоречие «спонтанное решение + запланированное
  // время». Живой прогон: вопрос «Which sentence shows a spontaneous decision?»
  // с верным вариантом «I will study for the exam tomorrow» — tomorrow делает
  // это планом, а не решением в момент речи.
  const spontaneous =
    /spontaneous|on the spot|right now|в момент речи|спонтан|at the moment of speaking|decision made now/iu.test(
      text,
    );
  const scheduledTime =
    /\b(tomorrow|tonight|next (?:week|month|year|morning|weekend)|this evening)\b/iu.test(
      correctOption,
    );
  if (spontaneous && scheduledTime && !/\bnow\b/iu.test(correctOption)) {
    return "противоречие: спонтанное решение с запланированным временем";
  }

  if (isTautology(text, correctOption)) {
    return "тавтология: ответ повторяет вопрос";
  }

  // F8: Ambiguity — второй вариант тоже верен.
  const ambiguous = findAmbiguousOption(cleanedOptions, question.correctIndex);
  if (ambiguous) {
    return `второй вариант тоже верен: «${ambiguous}»`;
  }

  // F6: Language enforcement — quiz questions must be in English.
  if (isQuestionInRussian(text)) {
    return "вопрос на русском вместо английского";
  }

  // F8: Scope — вопрос проверяет только материал юнита.
  const scopeIssue = quizScopeIssue(text, correctOption, scope?.material);
  if (scopeIssue) return scopeIssue;

  const phraseIssue = practicalPhraseIssue(text, cleanedOptions, question.correctIndex, scope?.keyPhrases);
  if (phraseIssue) return phraseIssue;

  const normalizedQuestion = normalizeText(text);
  if (seenQuestions.has(normalizedQuestion)) return "дубль вопроса";

  // F8: near-duplicate formulation (same question in other words).
  if (isNearDuplicateQuestion(text, correctOption, accepted)) {
    return "похожий вопрос: та же формулировка другими словами";
  }

  seenQuestions.add(normalizedQuestion);
  return null;
}

export function sanitizeQuizQuestions(
  questions: QuizQuestion[],
  scope?: QuizScopeContext,
): SanitizeQuizResult {
  const accepted: QuizQuestion[] = [];
  const rejected: RejectedQuizQuestion[] = [];
  const seenQuestions = new Set<string>();
  const acceptedLikes: AcceptedQuestionLike[] = [];

  for (const question of questions ?? []) {
    const options = Array.isArray(question?.options) ? question.options : [];
    const correctIndex = Number.isInteger(question?.correctIndex) ? question.correctIndex : 0;
    const correctOption =
      typeof options[correctIndex] === "string" ? stripLeadingLetter(options[correctIndex]) : "";
    // Шаблон объяснения переписываем ДО проверок: длина и язык считаются по
    // тому тексту, который увидит ученик.
    const explanation =
      typeof question?.explanation === "string"
        ? normalizeExplanation(question.explanation, correctOption)
        : "";
    const candidate: QuizQuestion = {
      ...question,
      question: typeof question?.question === "string" ? question.question.trim() : "",
      options: options.map((o) => (typeof o === "string" ? stripLeadingLetter(o) : o)),
      explanation,
    };
    const reason = validateQuestion(candidate, seenQuestions, acceptedLikes, scope);
    if (reason) {
      rejected.push({ question: candidate.question ?? "", reason });
    } else {
      accepted.push(candidate);
      acceptedLikes.push({ question: candidate.question, answer: correctOption });
    }
  }

  // F6: Shuffle options to eliminate position bias
  const shuffled = shuffleQuizOptions(accepted);

  return { questions: shuffled, rejected };
}
