/**
 * Программный фильтр лексики урока (F7).
 *
 * Локальная 4B-модель выдаёт вместо слов грамматические ярлыки («not», «do
 * not»), служебные слова без собственного значения («am — я», «the»),
 * дубли одной леммы (walk/walks/walking), слова не из материала урока
 * (run-7: «clean», «look for» в unrelated юните) и примеры в чужом времени
 * (yesterday в Present-уроке). Промпт (`prompts/vocabulary.ts`) задаёт
 * правила, здесь — детерминированный гейт:
 *
 * - стоп-лист служебных слов (одиночные артикли/местоимения/предлоги/
 *   союзы/be-do-have/модальные);
 * - дедупликация по лемме (walk/walks/walking/walked — одна карточка,
 *   children→child, went→go — маленькая таблица + простые суффиксы);
 * - релевантность: при переданном `context` слово по возможности должно
 *   встречаться (само или его основа) в теме/описании юните или тексте
 *   урока — она задаёт приоритет, а не отброс: если проверенных слов
 *   меньше 8, вакансии добираются валидными словами вне темы (run-11):
 *   словарь отеля («towel», «pillow») не встречается в тексте просьб;
 * - кросс-тенс: Present-тема без Past — примеры с past-маркерами
 *   (yesterday, last …, ago, did/was/were) и явные V2-формы отбрасываются;
 * - порог пригодных карточек — 8 (ok:false → юнит failed по F2).
 *
 * Релевантность и кросс-тенс проверяются ТОЛЬКО при переданном контексте:
 * без контекста этот модуль — прежний гейт ярлыков/примеров.
 * Для reference-листов (`reference`) контентные проверки пропускаются:
 * слова курированы (P0-C), а «was» в примере «luggage» — не кросс-тенс.
 *
 * Это эвристика, а не семантический факт-чек: смысловая релевантность
 * («commit» к теме Perfect) остаётся на промпте и живом прогоне.
 */
import { vocabPairIssue } from "./lessonFactCheck";

/** Минимум пригодных слов в уроке (AC-F7-2: ≥8 карточек). */
export const MIN_VALID_VOCABULARY_WORDS = 8;

export interface VocabularyWordInput {
  word: string;
  translation: string;
  example?: string;
  partOfSpeech?: string;
}

/**
 * Контекст урока для проверок релевантности и кросс-тенса: тема юнита,
 * его описание и текст грамматики. `reference` — курированный лист
 * (P0-C): он проходит гейт без потерь по этим проверкам.
 */
export interface VocabularyContext {
  topic?: string;
  description?: string;
  text?: string;
  reference?: boolean;
}

export interface SanitizeVocabularyResult<T extends VocabularyWordInput> {
  words: T[];
  ok: boolean;
  reason?: string;
  /** Что и почему выброшено — для лога, не для UI. */
  removed: string[];
}

/** Кандидат вне тематики урока: валиден, но ждёт добора до порога. */
interface RelevanceCandidate<T extends VocabularyWordInput> {
  item: T;
  /** Ключ леммы — дедупликация с уже принятыми карточками на доборе. */
  key: string;
  included: boolean;
}

const CYRILLIC_RE = /[А-Яа-яЁё]/;

/**
 * Служебные слова: в одиночку не являются лексикой урока. Фразы из 2+
 * слов («check in», «a lot of») стоп-листом не отбрасываются.
 */
const FUNCTION_WORDS = new Set([
  // артикли и определители
  "a",
  "an",
  "the",
  "my",
  "your",
  "his",
  "her",
  "its",
  "our",
  "their",
  "this",
  "that",
  "these",
  "those",
  // местоимения и вопросительные слова
  "i",
  "you",
  "he",
  "she",
  "it",
  "we",
  "they",
  "me",
  "him",
  "us",
  "them",
  "who",
  "whom",
  "whose",
  "which",
  "what",
  "where",
  "when",
  "why",
  "how",
  // союзы
  "and",
  "but",
  "or",
  "nor",
  "so",
  "if",
  "because",
  "than",
  "as",
  "when",
  "while",
  "although",
  "though",
  // предлоги
  "in",
  "on",
  "at",
  "to",
  "for",
  "with",
  "by",
  "from",
  "of",
  "about",
  "into",
  "onto",
  "over",
  "under",
  "after",
  "before",
  "between",
  "behind",
  "through",
  "during",
  "without",
  "within",
  "across",
  "along",
  "against",
  "around",
  "upon",
  "beyond",
  "up",
  "down",
  "out",
  "off",
  // be / do / have и модальные — не лексика вне фразы
  "am",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "do",
  "does",
  "did",
  "have",
  "has",
  "had",
  "can",
  "could",
  "may",
  "might",
  "must",
  "shall",
  "should",
  "will",
  "would",
  // типичный мусор
  "not",
  "no",
  "yes",
]);

/** Грамматические ярлыки модели: служебное слово или название конструкции. */
const GRAMMAR_LABEL_RE =
  /^(not|do|does|did|be|have|subject|object|verb|sentence|negative|positive|question|affirmative|form|structure|rule)\b/i;

/** Past-маркеры, недопустимые в примере Present-урока (кросс-тенс). */
const PAST_MARKERS_RE =
  /\byesterday\b|\blast\s+\p{L}|\b\p{L}+\s+ago\b|\bdid\b|\bwas\b|\bwere\b|\bwasn't\b|\bweren't\b|\bdidn't\b/iu;

/** Явные V2-формы: карточку с такой формой слова не вшивают в Present. */
const IRREGULAR_PAST_FORMS = new Set([
  "went",
  "made",
  "said",
  "saw",
  "seen",
  "took",
  "told",
  "wrote",
  "written",
  "bought",
  "brought",
  "thought",
  "found",
  "gave",
  "came",
]);

/** Неправильные леммы для дедупликации (выборочная таблица). */
const IRREGULAR_LEMMA: Record<string, string> = {
  // be / do / have
  was: "be",
  were: "be",
  been: "be",
  being: "be",
  did: "do",
  done: "do",
  doing: "do",
  had: "have",
  has: "have",
  // частые неправильные
  went: "go",
  gone: "go",
  goes: "go",
  going: "go",
  made: "make",
  said: "say",
  saw: "see",
  seen: "see",
  took: "take",
  taken: "take",
  wrote: "write",
  written: "write",
  bought: "buy",
  brought: "bring",
  thought: "think",
  found: "find",
  // неправильные множественные
  children: "child",
  men: "man",
  women: "woman",
  people: "person",
  feet: "foot",
  teeth: "tooth",
  mice: "mouse",
  geese: "goose",
};

/**
 * Основы словоформы: таблица неправильных + суффиксы -ies/-ing/-ed/-es/-s.
 * Эвристика для дедупликации карточек, не морфологический разбор.
 */
function tokenLemma(token: string): string {
  const irregular = IRREGULAR_LEMMA[token];
  if (irregular) return irregular;
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && (token.endsWith("ing") || token.endsWith("ed"))) {
    let base = token.slice(0, token.endsWith("ing") ? -3 : -2);
    // stopped→stop, running→run: удвоенная согласная
    if (
      base.length > 2 &&
      base.endsWith(base.slice(-2, -1)) &&
      !"aeiouys".includes(base.slice(-1))
    ) {
      base = base.slice(0, -1);
    }
    return base;
  }
  if (token.length > 3 && token.endsWith("es") && /(s|x|z|ch|sh)$/.test(token.slice(0, -2))) {
    return token.slice(0, -2);
  }
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

/** lowercase, без пунктуации, одиночные пробелы — для сравнения текстов. */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Ключ дедупликации: лемма каждого токена (walks→walk, children→child). */
function lemmaKey(text: string): string {
  return normalizeText(text).split(" ").map(tokenLemma).join(" ");
}

/** Совпадение словоформы: сравниваем первые 4 символа токена (play/plays). */
function formMatches(wordToken: string, exampleToken: string): boolean {
  if (wordToken.slice(0, 4) === exampleToken.slice(0, 4)) return true;
  return wordToken.length <= 3 && exampleToken.startsWith(wordToken);
}

/** Содержит ли пример слово (фразу) — с учётом словоформ. */
function exampleHasWord(example: string, word: string): boolean {
  const exampleText = normalizeText(example);
  const wordText = normalizeText(word);
  if (!exampleText || !wordText) return false;
  if (` ${exampleText} `.includes(` ${wordText} `)) return true;

  const exampleTokens = exampleText.split(" ");
  const wordTokens = wordText.split(" ");

  // «be ready», «be from», «be at home»: в живом примере be превращается в
  // am/is/are. Требуем форму be + совпадение значимых слов фразы.
  if (wordTokens[0] === "be" && wordTokens.length > 1) {
    const beForm = /\b(am|is|are|was|were|be|been|being)\b/u.test(exampleText);
    if (!beForm) return false;
    const rest = wordTokens
      .slice(1)
      .filter((token) => token.length > 2 && !FUNCTION_WORDS.has(token));
    return rest.every((token) =>
      exampleTokens.some((exampleToken) => formMatches(token, exampleToken)),
    );
  }
  // Значимые токены фразы; для короткого слова («in», «up») значимых нет.
  const significant = wordTokens.filter((token) => token.length > 2 && !FUNCTION_WORDS.has(token));
  const required = significant.length > 0 ? significant : wordTokens;
  return required.every((token) =>
    exampleTokens.some((exampleToken) => formMatches(token, exampleToken)),
  );
}

interface RelevanceIndex {
  stems: Set<string>;
  text: string;
}

/**
 * Индекс релевантности: леммы и исходные токены темы/описания/текста
 * урока. null — проверка не применима (нет контекста или reference-лист).
 */
function relevanceIndex(context: VocabularyContext | undefined): RelevanceIndex | null {
  if (!context || context.reference) return null;
  const text = [context.topic, context.description, context.text]
    .filter((part): part is string => typeof part === "string")
    .join(" ");
  const normalized = normalizeText(text);
  if (!normalized) return null;
  const stems = new Set<string>([normalized]);
  for (const token of normalized.split(" ")) {
    if (token.length > 2) {
      stems.add(token);
      stems.add(tokenLemma(token));
    }
  }
  return { stems, text: normalized };
}

/**
 * Релевантна ли карточка: слово само, фраза целиком или значимый токен
 * (основа словоформы) встречается в материале урока.
 */
function isRelevant(word: string, index: RelevanceIndex): boolean {
  const wordText = normalizeText(word);
  if (!wordText) return false;
  if (` ${index.text} `.includes(` ${wordText} `)) return true;

  const tokens = wordText.split(" ");
  // Значимые тематические токены (не служебные, не слишком короткие).
  const significant = tokens.filter((token) => token.length > 2 && !FUNCTION_WORDS.has(token));
  return (
    significant.length > 0 &&
    significant.some((token) => index.stems.has(token) || index.stems.has(tokenLemma(token)))
  );
}

/**
 * Время урока по теме: Present-уроки (Simple/Continuous/Perfect) без Past
 * в названии — "present"; Past-темы — "past"; смешанные и прочие — null
 * (гейт кросс-тенса не применяется). Обратный гейт (Past vs present) не
 * нужен: с past-маркерами в Past-уроке всё в порядке.
 */
function lessonTense(
  context: VocabularyContext | undefined,
): "present" | "present_perfect" | null {
  const topic = (context?.topic ?? "").toLowerCase();
  if (!topic) return null;
  const present = /\bpresent\b/.test(topic);
  const perfect = /perfect/.test(topic);
  const past = /\bpast\b/.test(topic);
  if (present && !past) return perfect ? "present_perfect" : "present";
  return null;
}

export function sanitizeVocabulary<T extends VocabularyWordInput>(
  words: readonly T[],
  context?: VocabularyContext,
): SanitizeVocabularyResult<T> {
  const removed: string[] = [];
  const valid: T[] = [];
  /** Валидные, но вне тематики урока — добираются только при нехватке. */
  const candidates: RelevanceCandidate<T>[] = [];
  const seen = new Set<string>();
  const input = words ?? [];
  const relevance = relevanceIndex(context);
  const tense = lessonTense(context);

  for (const item of input) {
    const word = typeof item.word === "string" ? item.word.trim() : "";
    const translation = item.translation?.trim() ?? "";
    const example = item.example?.trim() ?? "";

    if (!word || !translation) {
      removed.push(`«${word || "?"}»: пустое слово или перевод`);
      continue;
    }
    if (!CYRILLIC_RE.test(translation)) {
      removed.push(`«${word}»: перевод без русского текста`);
      continue;
    }
    // F6 (P0-C): известные baseline-пары «слово — неверный перевод»
    // («chicken — говядина») отбрасываем — прочие смысловые ошибки остаются
    // на промпте и живом прогоне.
    const pairIssue = vocabPairIssue(word, translation);
    if (pairIssue) {
      removed.push(`«${word}»: ${pairIssue}`);
      continue;
    }
    const wordText = normalizeText(word);
    const isSingle = word.trim().split(/\s+/u).length === 1;
    // «be ready» — валидная фраза, хотя начинается с be. Грамматическим
    // ярлыком считаем только одиночное служебное слово или мета-описание
    // вида "negative sentence", "subject + verb".
    const wordTokens = wordText.split(" ").filter(Boolean);
    const significantTokens = wordTokens.filter(
      (token) => token.length > 2 && !FUNCTION_WORDS.has(token),
    );
    const firstToken = wordTokens[0] ?? "";
    const isBePhrase = firstToken === "be" && wordTokens.length >= 2;
    const isGrammarLabel =
      !isBePhrase &&
      ((isSingle && GRAMMAR_LABEL_RE.test(word)) ||
        (!isSingle && significantTokens.length === 0) ||
        /^(not|do|does|did|subject|object|verb|sentence|negative|positive|affirmative|form|structure|rule)$/i.test(
          firstToken,
        ) ||
        /\b(subject|object|sentence|negative|positive|affirmative|structure|rule)\b/i.test(word) ||
        // «been working», «has finished»: вспомогательный + причастие — это
        // грамматическая конструкция, а не словарная единица.
        /^(?:been|being|has|had|is|are|was|were|will|would|do|does|did)\b/i.test(word));
    if ((isSingle && FUNCTION_WORDS.has(wordText)) || isGrammarLabel || word.includes(" + ")) {
      removed.push(`«${word}»: служебное слово или грамматический ярлык`);
      continue;
    }
    if (!example || CYRILLIC_RE.test(example)) {
      removed.push(`«${word}»: пример пустой или содержит русский текст`);
      continue;
    }
    if (!exampleHasWord(example, word)) {
      removed.push(`«${word}»: пример не содержит это слово`);
      continue;
    }
    // Кросс-тенс (F7-AC-1): past-маркеры недопустимы в Present-уроке.
    if (tense === "present" || tense === "present_perfect") {
      const examplePast = PAST_MARKERS_RE.test(normalizeText(example));
      // В Present Perfect причастия (found, seen, written, lost) — целевой
      // материал урока: «have found» — это не Past Simple. Отбрасываем V2-слова
      // только там, где тема их не содержит (Present Simple/Continuous).
      const wordPast =
        tense === "present" &&
        wordText.split(" ").some((token) => IRREGULAR_PAST_FORMS.has(token));
      if (examplePast || wordPast) {
        removed.push(`«${word}»: past-форма или маркер в Present-уроке`);
        continue;
      }
    }

    const key = lemmaKey(word);

    // Релевантность (F7-AC-1, run-11): мягкая. Слово вне тематики не
    // бракуем — оно кандидат на добор, если проверенных слов < 8.
    if (relevance && !isRelevant(word, relevance)) {
      candidates.push({ item: { ...item, word, translation, example }, key, included: false });
      continue;
    }

    if (seen.has(key)) {
      removed.push(`«${word}»: дубль`);
      continue;
    }
    seen.add(key);
    valid.push({ ...item, word, translation, example });
  }

  // Reference-лист (P0-C): порог падает до размера курированного списка —
  // потерять оттуда слова можно только багом данных, но список из 10
  // не должен провалиться из-за порога 8, а список из 6 — пройдёт.
  const minWords = context?.reference
    ? Math.min(MIN_VALID_VOCABULARY_WORDS, input.length)
    : MIN_VALID_VOCABULARY_WORDS;

  // Добор (run-11): релевантность — приоритет, не отброс. Когда проверенных
  // слов меньше порога, вакансии заполняются валидными словами вне тематики.
  if (valid.length < minWords) {
    const need = minWords - valid.length;
    const filledBy: string[] = [];
    for (const candidate of candidates) {
      if (filledBy.length === need) break;
      if (seen.has(candidate.key)) continue;
      seen.add(candidate.key);
      candidate.included = true;
      valid.push(candidate.item);
      filledBy.push(candidate.item.word);
    }
    if (filledBy.length > 0) {
      removed.push(`добор до порога, релевантность не подтверждена: ${filledBy.join(", ")}`);
    }
  }

  for (const candidate of candidates) {
    if (candidate.included) continue;
    removed.push(`«${candidate.item.word}»: не встречается в материале урока`);
  }

  if (valid.length < minWords) {
    return {
      words: valid,
      ok: false,
      reason: `после проверки осталось ${valid.length} слов (нужно ≥${minWords})`,
      removed,
    };
  }

  return { words: valid, ok: true, removed };
}
