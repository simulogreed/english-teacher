/**
 * Детерминированный level gate для graded reader (F1).
 *
 * Чистая функция проверки главы/книги по уровню A1–C2: coverage по top-N NGSL,
 * бюджет новых слов, длина предложений, evidence, глоссарий, carry-over, объём. Результат
 * пригоден для одного repair-промпта (поле `ok` + `violations` с деталями).
 *
 * Это эвристики, а не семантический факт-чек: coverage — по top-N списку уровня,
 * новые слова — по off-list леммам, длина — по эвристикам (research.md §5).
 */

import { getLevelProfile, getTopNWords, type ReaderLevel } from "./level";
import { lemmatize, tokenize } from "./lemmatize";

export type ReaderViolationCode =
  | "coverage"
  | "newWords"
  | "sentenceLength"
  | "evidence"
  | "glossary"
  | "carryOver"
  | "volume";

export interface ReaderViolation {
  code: ReaderViolationCode;
  message: string;
  sentenceIndexes?: number[];
  newWords?: string[];
  missing?: string[];
  extra?: string[];
  coverage?: number;
}

export interface SentenceLengthCheck {
  ok: boolean;
  avgWords: number;
  maxWords: number;
  violations: Array<{ sentenceIndex: number; wordCount: number }>;
}

export interface EvidenceCheck {
  ok: boolean;
  found: boolean;
}

export interface CarryOverCheck {
  ok: boolean;
  /** Уникальные леммы главы, повторяющиеся из previousGlossaryLemmas. */
  repeatedLemmas: string[];
  /** Предложения главы, дублирующие previousSentences. */
  duplicates: string[];
}

export interface VolumeCheck {
  ok: boolean;
  wordCount: number;
  violations: string[];
}

export interface NewWordsCheck {
  ok: boolean;
  newWords: string[];
  newWordsCount: number;
  missing: string[];
  missingCount: number;
  extra: string[];
}

/**
 * Согласованность глоссария с текстом. Глоссарий — обещание ученику:
 * «вот новые слова этой главы». Если слово не встречается, является базовой
 * лексикой уровня или введено один раз (не повторено), обещание нарушается.
 * Это дешёвая детерминированная проверка; семантику перевода она не судит.
 */
export interface GlossaryCheck {
  ok: boolean;
  /** Слова глоссария, которых нет в тексте главы. */
  missingInText: string[];
  /** Слова глоссария из top-N известных слов уровня. */
  knownWords: string[];
  /** Off-list слова глоссария, встречающиеся в тексте реже двух раз. */
  notRepeated: string[];
  duplicates: string[];
}

export interface ReaderChapterValidationResult {
  ok: boolean;
  coverage: number;
  coverageOk: boolean;
  newWords: NewWordsCheck;
  sentenceLength: SentenceLengthCheck;
  evidence: EvidenceCheck;
  glossary: GlossaryCheck;
  carryOver: CarryOverCheck;
  volume: VolumeCheck;
  violations: ReaderViolation[];
}

export interface CarryOverInput {
  chapterLemmas: string[];
  chapterSentences?: string[];
  previousGlossaryLemmas: readonly string[];
  previousSentences?: string[];
}

const CARRY_OVER_MIN_REPEATED = 3;

/** lowercase, без пунктуации, одиночные пробелы — для сравнений/evidence. */
function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** lowercase + collapse whitespace + trim — для evidence (пунктуация значима). */
function normalizeEvidence(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Делит текст на предложения по `.!?…` и переводам строк. */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+|\n+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Proper nouns из самого текста: слово с заглавной вне начала предложения
 * (или аббревиатура из заглавных) — имя/топоним/кличка, а не новая лексика.
 * Начало предложения и позиция после кавычки/тире пропускаются: там заглавная
 * ничего не значит. Имена из плана сюжета («Whiskers saw Mr Black») не должны
 * сжигать бюджет новых слов — live e2e 2026-10-27: 36 > 12 почти целиком
 * за счёт топонимов и кличек.
 */
const PROPER_WORD_RE = /^(?:[A-Z][a-z'’-]+|[A-Z]{2,})$/;

function detectProperNouns(text: string): string[] {
  const found = new Set<string>();
  const segments = text.split(/(?<=[.!?…["”—:])\s+/u);
  for (const segment of segments) {
    const words = segment.match(/[A-Za-z][A-Za-z'’-]*/g) ?? [];
    for (const word of words.slice(1)) {
      if (PROPER_WORD_RE.test(word)) found.add(word.toLowerCase());
    }
  }
  return [...found];
}

/**
 * Эксплицитные proper nouns → множество лемм. Записи режутся на слова:
 * «Mr Black» обязан исключить и «mr», и «black» (одиночная запись-фраза
 * никогда не совпадала бы с одиночной леммой).
 */
function isProperNouns(properNouns: readonly string[], text?: string): Set<string> {
  const set = new Set<string>();
  const addWords = (phrase: string) => {
    for (const word of phrase.toLowerCase().match(/[a-z]+(?:['-][a-z]+)*/g) ?? []) {
      const lemma = lemmatize(word);
      if (lemma) set.add(lemma);
    }
  };
  for (const noun of properNouns) addWords(noun);
  if (text) for (const noun of detectProperNouns(text)) addWords(noun);
  return set;
}

// ─── Coverage (AC-F1-1) ────────────────────────────────────────────────

export function checkCoverage(
  text: string,
  level: ReaderLevel,
  properNouns: readonly string[],
): { coverage: number; ok: boolean; knownLemmas: number; totalLemmas: number } {
  const profile = getLevelProfile(level);
  const allowed = new Set<string>(getTopNWords(level));
  const proper = isProperNouns(properNouns, text);
  const lemmas = tokenize(text).map(lemmatize);
  let total = 0;
  let known = 0;
  for (const lemma of lemmas) {
    if (proper.has(lemma)) continue;
    total++;
    if (allowed.has(lemma)) known++;
  }
  const coverage = total > 0 ? known / total : 0;
  return { coverage, ok: coverage >= profile.coverage, knownLemmas: known, totalLemmas: total };
}

// ─── New words budget (AC-F1-3) ─────────────────────────────────────────

/**
 * Новые слова главы — off-list леммы с частотой ≥2 (калибровка live
 * 2026-10-27): введённое слово модель повторяет 2–3 раза (так просит промпт),
 * одноразовые сюжетные слова (tail, three, обрезанные хвосты) — фон, а не
 * словарь юнита. Живая глава даёт ровно 10–11 таких слов — в бюджете 8–12.
 */
export function checkNewWords(
  text: string,
  level: ReaderLevel,
  properNouns: readonly string[],
): NewWordsCheck {
  const profile = getLevelProfile(level);
  const proper = isProperNouns(properNouns, text);
  const allLemmas = tokenize(text)
    .map(lemmatize)
    .filter((lemma) => !proper.has(lemma));
  const lemmas = [...new Set(allLemmas)];
  const frequency = new Map<string, number>();
  for (const lemma of allLemmas) frequency.set(lemma, (frequency.get(lemma) ?? 0) + 1);
  const allowed = new Set<string>(getTopNWords(level));
  const found = lemmas.filter((lemma) => !allowed.has(lemma) && frequency.get(lemma)! >= 2);

  let ok = found.length >= profile.newWordsMin && found.length <= profile.newWordsMax;
  const missing: string[] = [];
  let extra: string[] = [];
  const missingCount = Math.max(0, profile.newWordsMin - found.length);

  if (found.length > profile.newWordsMax) {
    ok = false;
    extra = found.slice(profile.newWordsMax);
  }
  return {
    ok,
    newWords: found,
    newWordsCount: found.length,
    missing,
    missingCount,
    extra,
  };
}

// ─── Glossary consistency ───────────────────────────────────────────────

/**
 * Проверяет, что глоссарий действительно описывает новые слова этой главы.
 * Для многословных единиц (look after) проверяем последовательность лемм и
 * не применяем бюджет повторов — он считается для одиночных лемм.
 */
export function checkGlossary(
  glossary: readonly { word: string }[],
  text: string,
  level: ReaderLevel,
  properNouns: readonly string[] = [],
): GlossaryCheck {
  const allowed = new Set<string>(getTopNWords(level));
  const proper = isProperNouns(properNouns, text);
  const allLemmas = tokenize(text).map(lemmatize);
  const lemmaSet = new Set(allLemmas);
  const frequency = new Map<string, number>();
  for (const lemma of allLemmas) frequency.set(lemma, (frequency.get(lemma) ?? 0) + 1);
  const lemmaSequence = ` ${allLemmas.join(" ")} `;

  const missingInText: string[] = [];
  const knownWords: string[] = [];
  const notRepeated: string[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();

  for (const entry of glossary) {
    const word = entry.word.trim();
    if (!word) continue;
    const parts = tokenize(word).map(lemmatize).filter(Boolean);
    if (parts.length === 0) continue;
    const key = parts.join(" ");
    if (seen.has(key)) {
      duplicates.push(word);
      continue;
    }
    seen.add(key);

    const isPresent =
      parts.length === 1
        ? lemmaSet.has(parts[0])
        : lemmaSequence.includes(` ${parts.join(" ")} `);
    if (!isPresent) {
      missingInText.push(word);
      continue;
    }
    if (parts.length !== 1 || proper.has(parts[0])) continue;
    const lemma = parts[0];
    if (allowed.has(lemma)) {
      knownWords.push(word);
    } else if ((frequency.get(lemma) ?? 0) < 2) {
      notRepeated.push(word);
    }
  }

  return {
    ok:
      missingInText.length === 0 &&
      knownWords.length === 0 &&
      notRepeated.length === 0 &&
      duplicates.length === 0,
    missingInText,
    knownWords,
    notRepeated,
    duplicates,
  };
}

// ─── Sentence length (AC-F1-4) ──────────────────────────────────────────

export function checkSentenceLength(text: string, level: ReaderLevel): SentenceLengthCheck {
  const profile = getLevelProfile(level);
  const sentences = splitSentences(text);
  const counts = sentences.map((sentence) => tokenize(sentence).length);
  const violations = counts
    .map((wordCount, sentenceIndex) => ({ sentenceIndex, wordCount }))
    .filter((violation) => violation.wordCount > profile.sentenceMax);

  const totalWords = counts.reduce((sum, count) => sum + count, 0);
  const avgWords = sentences.length > 0 ? totalWords / sentences.length : 0;
  const maxWords = counts.length > 0 ? Math.max(...counts) : 0;

  const ok = avgWords <= profile.sentenceAvg && violations.length === 0;
  return { ok, avgWords, maxWords, violations };
}

// ─── Evidence (AC-F1-5) ──────────────────────────────────────────────────

export function checkEvidence(evidence: string, text: string): EvidenceCheck {
  const normalizedEvidence = normalizeEvidence(evidence);
  const normalizedText = normalizeEvidence(text);
  const found = normalizedEvidence.length > 0 && normalizedText.includes(normalizedEvidence);
  return { ok: found, found };
}

// ─── Carry-over (AC-F1-6) ────────────────────────────────────────────────

export function checkCarryOver(input: CarryOverInput): CarryOverCheck {
  const previous = new Set(input.previousGlossaryLemmas);
  const repeatedSet = new Set<string>();
  for (const lemma of input.chapterLemmas) {
    if (previous.has(lemma)) repeatedSet.add(lemma);
  }
  const repeatedLemmas = [...repeatedSet];
  const ok = repeatedLemmas.length >= CARRY_OVER_MIN_REPEATED;

  const duplicates: string[] = [];
  if (input.chapterSentences && input.previousSentences) {
    const previous = new Set(
      input.previousSentences.map((sentence) => normalizeForMatch(sentence)),
    );
    for (const sentence of input.chapterSentences) {
      const key = normalizeForMatch(sentence);
      if (key && previous.has(key)) duplicates.push(sentence);
    }
  }

  return { ok, repeatedLemmas, duplicates };
}

// ─── Volume (AC-F1-7) ────────────────────────────────────────────────────

export function checkChapterVolume(text: string, level: ReaderLevel): VolumeCheck {
  const profile = getLevelProfile(level);
  const wordCount = tokenize(text).length;
  const ok = wordCount >= profile.chapterMin && wordCount <= profile.chapterMax;
  const violations: string[] = [];
  if (wordCount < profile.chapterMin) {
    violations.push(`глава ${wordCount} слов (нужно ≥${profile.chapterMin})`);
  }
  if (wordCount > profile.chapterMax) {
    violations.push(`глава ${wordCount} слов (нужно ≤${profile.chapterMax})`);
  }
  return { ok, wordCount, violations };
}

export function checkBookVolume(
  wordCounts: readonly number[],
  level: ReaderLevel,
): { ok: boolean; chapterCount: number; totalWords: number; violations: string[] } {
  const profile = getLevelProfile(level);
  const chapterCount = wordCounts.length;
  const totalWords = wordCounts.reduce((sum, count) => sum + count, 0);
  const ok =
    chapterCount >= profile.bookMinChapters &&
    chapterCount <= profile.bookMaxChapters &&
    totalWords >= profile.bookMinWords &&
    totalWords <= profile.bookMaxWords;
  const violations: string[] = [];
  if (chapterCount < profile.bookMinChapters) {
    violations.push(`книга ${chapterCount} глав (нужно ≥${profile.bookMinChapters})`);
  }
  if (chapterCount > profile.bookMaxChapters) {
    violations.push(`книга ${chapterCount} глав (нужно ≤${profile.bookMaxChapters})`);
  }
  if (totalWords < profile.bookMinWords) {
    violations.push(`книга ${totalWords} слов (нужно ≥${profile.bookMinWords})`);
  }
  if (totalWords > profile.bookMaxWords) {
    violations.push(`книга ${totalWords} слов (нужно ≤${profile.bookMaxWords})`);
  }
  return { ok, chapterCount, totalWords, violations };
}

// ─── Orchestrators ───────────────────────────────────────────────────────

export interface ReaderChapterInput {
  level: ReaderLevel;
  text: string;
  properNouns?: readonly string[];
  previousGlossaryLemmas?: readonly string[];
  previousSentences?: string[];
  evidence?: string;
  /** Глоссарий главы: проверяется согласованность с текстом. */
  glossary?: readonly { word: string }[];
}

export function validateReaderChapter(input: ReaderChapterInput): ReaderChapterValidationResult {
  const profile = getLevelProfile(input.level);
  const coverage = checkCoverage(input.text, input.level, input.properNouns ?? []);
  const newWords = checkNewWords(input.text, input.level, input.properNouns ?? []);
  const sentenceLength = checkSentenceLength(input.text, input.level);
  const evidence =
    input.evidence === undefined
      ? { ok: true, found: true }
      : checkEvidence(input.evidence, input.text);
  const glossary = checkGlossary(
    input.glossary ?? [],
    input.text,
    input.level,
    input.properNouns ?? [],
  );
  const carryOver = checkCarryOver({
    chapterLemmas: tokenize(input.text).map(lemmatize),
    chapterSentences: splitSentences(input.text),
    previousGlossaryLemmas: input.previousGlossaryLemmas ?? [],
    previousSentences: input.previousSentences,
  });
  const volume = checkChapterVolume(input.text, input.level);

  const violations: ReaderViolation[] = [];
  if (!coverage.ok) {
    violations.push({
      code: "coverage",
      message: `coverage ${coverage.coverage} ниже порога ${profile.coverage}`,
      coverage: coverage.coverage,
    });
  }
  if (!newWords.ok) {
    violations.push({
      code: "newWords",
      message: `новых слов ${newWords.newWordsCount} (бюджет ${profile.newWordsMin}-${profile.newWordsMax})`,
      newWords: newWords.newWords,
      missing: newWords.missing,
      extra: newWords.extra,
    });
  }
  if (!sentenceLength.ok) {
    violations.push({
      code: "sentenceLength",
      message: `средняя длина предложения ${sentenceLength.avgWords} / максимум ${sentenceLength.maxWords}`,
      sentenceIndexes: sentenceLength.violations.map((violation) => violation.sentenceIndex),
    });
  }
  if (input.evidence !== undefined && !evidence.ok) {
    violations.push({
      code: "evidence",
      message: "evidence не найден в тексте главы",
    });
  }
  if ((input.glossary ?? []).length > 0 && !glossary.ok) {
    const reasons = [
      glossary.missingInText.length > 0 ? `нет в тексте: ${glossary.missingInText.join(", ")}` : "",
      glossary.knownWords.length > 0 ? `известные слова: ${glossary.knownWords.join(", ")}` : "",
      glossary.notRepeated.length > 0
        ? `не повторены: ${glossary.notRepeated.join(", ")}`
        : "",
      glossary.duplicates.length > 0 ? `дубли: ${glossary.duplicates.join(", ")}` : "",
    ].filter(Boolean);
    violations.push({
      code: "glossary",
      message: `глоссарий не согласован с текстом (${reasons.join("; ")})`,
    });
  }
  if (!carryOver.ok) {
    violations.push({
      code: "carryOver",
      message: `повторов из предыдущего глоссария ${carryOver.repeatedLemmas.length} (нужно ≥${CARRY_OVER_MIN_REPEATED})`,
    });
  }
  if (carryOver.duplicates.length > 0) {
    violations.push({
      code: "carryOver",
      message: `предложения повторяют предыдущую главу: ${carryOver.duplicates.length}`,
    });
  }
  if (!volume.ok) {
    violations.push({
      code: "volume",
      message: volume.violations.join("; "),
    });
  }

  return {
    ok: violations.length === 0,
    coverage: coverage.coverage,
    coverageOk: coverage.ok,
    newWords,
    sentenceLength,
    evidence,
    glossary,
    carryOver,
    volume,
    violations,
  };
}

export interface ReaderBookInput {
  chapters: Array<{ text: string }>;
}

export interface ReaderBookValidationResult {
  ok: boolean;
  chapterCount: number;
  totalWords: number;
  violations: string[];
}

export function validateReaderBook(
  input: ReaderBookInput,
  level: ReaderLevel,
): ReaderBookValidationResult {
  const wordCounts = input.chapters.map((chapter) => tokenize(chapter.text).length);
  const result = checkBookVolume(wordCounts, level);
  return {
    ok: result.ok,
    chapterCount: result.chapterCount,
    totalWords: result.totalWords,
    violations: result.violations,
  };
}
