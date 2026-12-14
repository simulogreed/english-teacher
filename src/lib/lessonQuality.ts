/**
 * Программная проверка грамматического урока (F6).
 *
 * Локальная 4B-модель выдаёт фактические ошибки (противоречивые short answers,
 * `never + do/does`, «have → has» в отрицании), повторяет одну и ту же метафору
 * в объяснении и memory hook, а также пишет кальки вместо русского перевода.
 * Промпт (`prompts/grammar.ts`) задаёт правила, здесь — детерминированный гейт:
 * спорные примеры и записи отбрасываются, дубли предложений удаляются.
 *
 * Это эвристика, а не семантический факт-чек: она ловит известные классы
 * ошибок и не заменяет живой прогон/ремонт моделью.
 */
import type { z } from "zod";
import { grammarSchema } from "@/agents/choreographer/schemas";
import { hasContradictoryShortAnswer } from "./quizValidation";
import { factIssue } from "./lessonFactCheck";

export type GrammarLesson = z.infer<typeof grammarSchema>;
type GrammarRule = GrammarLesson["rules"][number];
type GrammarExample = GrammarRule["examples"][number];

export interface SanitizeGrammarSuccess {
  ok: true;
  lesson: GrammarLesson;
  /** Что и почему выброшено — для лога, не для UI. */
  removed: string[];
}

export interface SanitizeGrammarFailure {
  ok: false;
  reason: string;
  removed: string[];
  /** Сколько правил проверка сохранила (0, если проверка не дошла до правил). */
  validRules: number;
  /**
   * Частично очищенный урок — только при провале «слишком мало правил» или
   * memoryHook: delivery-first (AC-R-2) отдаёт лучшую попытку вместо брака.
   */
  lesson?: GrammarLesson;
}

export type SanitizeGrammarResult = SanitizeGrammarSuccess | SanitizeGrammarFailure;

/**
 * Урок не прошёл проверку и отдавать его ученику нельзя. Отдельный класс, чтобы
 * `catch` в инструментах пробрасывал ошибку дальше: транспортная ошибка
 * превращается в текст-заглушку, а эта — в `onError` чата, и юнит помечается
 * `failed` (F2), а не `completed` с битым материалом.
 */
export class LessonQualityError extends Error {
  constructor(reason: string) {
    super(`Не удалось собрать корректный урок: ${reason}`);
    this.name = "LessonQualityError";
  }
}

/** Минимум правил в пригодном уроке (совпадает с нижней границей схемы). */
const MIN_RULES = 3;
// Требование «≥2 валидных примера на правило» живёт в промпте
// (prompts/grammar.ts) и repair-дописке в tools.ts, не в этом гейте:
// жёсткий порог 2 выкидывал правило из-за одного битого примера и
// обнулял весь урок (run-9). Здесь отбрасываем только правило
// без единого пригодного примера — оно ничего не объясняет.

/** lowercase, без пунктуации, одиночные пробелы — для сравнения текстов. */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Вхождение именно фразы, а не случайной подстроки: «she go» не в «she goes». */
function containsWholePhrase(text: string, phrase: string): boolean {
  if (!text || !phrase) return false;
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(phrase)}(?:$|[^\\p{L}\\p{N}])`, "u").test(
    text,
  );
}

const LATIN_RE = /[A-Za-z]/;
const CYRILLIC_RE = /[А-Яа-яЁё]/;

/** Делит поле на предложения по .!?… и переводам строк. */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+|\n+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Убирает из поля предложения, которые уже встречались в уроке (первое
 * вхождение остаётся). Возвращает исходную строку, если ничего не удалено.
 */
function dedupeField(text: string, field: string, seen: Set<string>, removed: string[]): string {
  const sentences = splitSentences(text);
  const kept: string[] = [];
  let changed = false;

  for (const sentence of sentences) {
    const key = normalizeText(sentence);
    if (key && seen.has(key)) {
      removed.push(`${field}: повтор предложения «${sentence}»`);
      changed = true;
      continue;
    }
    if (key) seen.add(key);
    kept.push(sentence);
  }

  return changed ? kept.join(" ") : text;
}

/**
 * Чистит lesson-level поле (subtitle/ruleSummary/memoryHook, F6 run-8):
 * предложение с фактической ошибкой удаляется из поля, а не бракует урок
 * целиком — легитимная разметка единое обучение («Не говорите …» в реальном
 * правиле) сама прогон-8 обнулила весь урок. Урок бракуется, только если
 * после чистки поле пустое, опустело ниже minLength, или ошибка охватывает
 * несколько предложений (её sentence-level распил не видит).
 */
function sanitizeLessonField(
  field: string,
  value: string,
  seen: Set<string>,
  removed: string[],
  minLength = 0,
): { text: string; fail: string | null } {
  const wholeIssue = factIssue(value);
  let sentenceMatched = false;
  let changed = false;
  const kept: string[] = [];

  for (const sentence of splitSentences(value)) {
    const issue = factIssue(sentence);
    if (issue) {
      removed.push(`${field}: предложение «${sentence}» удалено — ${issue}`);
      sentenceMatched = true;
      changed = true;
      continue;
    }
    const key = normalizeText(sentence);
    if (key && seen.has(key)) {
      removed.push(`${field}: повтор предложения «${sentence}»`);
      changed = true;
      continue;
    }
    if (key) seen.add(key);
    kept.push(sentence);
  }

  if (wholeIssue && !sentenceMatched) {
    return { text: value, fail: `${field}: ${wholeIssue}` };
  }

  const cleaned = changed ? kept.join(" ") : value;
  const trimmed = cleaned.trim();
  if (!trimmed) {
    return { text: "", fail: `${field}: после чистки поле пустое` };
  }
  if (minLength > 0 && changed && trimmed.length < minLength) {
    return {
      text: cleaned,
      fail: `${field}: после чистки осталось ${trimmed.length} символов (нужно ≥${minLength})`,
    };
  }
  return { text: cleaned, fail: null };
}

/** Причина, по которой пример не годится для ученика, или null. */
function exampleIssue(example: GrammarExample): string | null {
  const sentence = example.sentence?.trim() ?? "";
  const translation = example.translation?.trim() ?? "";

  if (!LATIN_RE.test(sentence)) return "в предложении нет английского текста";
  // Обрезанный пример («...on this proj») учит неверной фразе: финальная
  // пунктуация обязательна (точка, вопрос, восклицание, многоточие).
  if (!/[.!?…]["'»)]?$/u.test(sentence)) return "предложение обрезано (нет финальной точки)";
  if (!CYRILLIC_RE.test(translation)) return "перевод без кириллицы";
  if (normalizeText(sentence) === normalizeText(translation)) {
    return "перевод совпадает с предложением";
  }
  if (hasContradictoryShortAnswer(sentence) || hasContradictoryShortAnswer(translation)) {
    return "противоречивый короткий ответ";
  }
  return null;
}

function sanitizeExamples(
  examples: GrammarExample[] | undefined,
  label: string,
  removed: string[],
  seenExamples?: Set<string>,
): GrammarExample[] {
  const valid: GrammarExample[] = [];
  for (const example of examples ?? []) {
    const issue = exampleIssue(example);
    if (issue) {
      removed.push(`${label}: пример «${example.sentence ?? ""}» — ${issue}`);
      continue;
    }
    // F8: одно и то же предложение не иллюстрирует разные правила —
    // повтор «She has been studying for three hours» в 3 правилах из 6 не
    // добавляет материала, а маскирует нехватку примеров.
    if (seenExamples) {
      const key = normalizeText(example.sentence);
      if (seenExamples.has(key)) {
        removed.push(`${label}: пример «${example.sentence}» уже был в уроке`);
        continue;
      }
      seenExamples.add(key);
    }
    valid.push(example);
  }
  return valid;
}

/**
 * Детерминированное исправление частой ошибки «I/He/She/We/They are …»:
 * список подлежащих и «are» заменяются на нотацию "Subject + am/is/are +".
 * Возвращает null, если паттерн не распознан — тогда правило отбраковывается.
 */
export function repairFormulaAgreement(formula: string): string | null {
  const value = (formula ?? "").trim();
  if (!formulaAgreementIssue(value)) return value;
  const pattern =
    /^((?:I|He|She|It|We|You|They)(?:\s*[/,-]\s*(?:I|He|She|It|We|You|They))*)\s+are\b\s*(.*)$/iu;
  const match = value.match(pattern);
  if (!match) return null;
  const rest = match[2].trim();
  if (!rest) return "Subject + am/is/are";
  return `Subject + am/is/are + ${rest}`;
}

/**
 * Формула-проза: модель вместо нотации пишет описание употребления
 * («Present Perfect Simple — без указания времени (например, '...') vs ...»).
 * Курированные листы используют русские метапеременные («начальная форма»),
 * поэтому кириллица сама по себе не приговор — нужен признак прозы.
 */
export function formulaLooksLikeProse(formula: string): boolean {
  const value = (formula ?? "").trim();
  if (!value) return false;
  const hasCyrillic = /[А-Яа-яЁё]/u.test(value);
  if (!hasCyrillic) return false;
  const hasNotation = value.includes("+");
  const hasExampleMarker = /например|for example|e\.g\./iu.test(value);
  const hasQuotedSentence = /['"«“][^'"»”]{4,}\s+[^'"»”]{2,}['"»”]/u.test(value);
  return !hasNotation || hasExampleMarker || hasQuotedSentence;
}

/**
 * Формула с перечислением подлежащих обязана быть верной для КАЖДОГО из них.
 * Живой прогон: «I/He/She/We/They are going to + verb» — «I are» неверно, а
 * ученик учит формулу наизусть. Ловим только явное противоречие be-формы:
 * singular-местоимение + are без is/am.
 */
export function formulaAgreementIssue(formula: string): string | null {
  const value = (formula ?? "").toLowerCase();
  if (!value.trim()) return null;
  const hasSingular = /(?:^|[^a-z])(?:i|he|she|it)(?:[^a-z]|$)/u.test(value);
  const hasAre = /(?:^|[^a-z])are(?:[^a-z]|$)/u.test(value);
  const hasIs = /(?:^|[^a-z])is(?:[^a-z]|$)/u.test(value);
  const hasAm = /(?:^|[^a-z])am(?:[^a-z]|$)/u.test(value);
  if (hasSingular && hasAre && !hasIs && !hasAm) {
    return "формула ставит are после I/he/she/it — не согласуется с подлежащими";
  }
  return null;
}

/**
 * Фактическая ошибка (F6/P0-C) в текстах правила или null. Английский текст
 * примеров не сканируем: это контент, а не инструкция — «Never say never» —
 * законный пример, а не запрет.
 */
function ruleFactIssue(rule: GrammarRule): string | null {
  const fragments = [
    rule.formula,
    rule.explanation,
    ...(rule.examples ?? []).map((example) => example.translation),
    ...(rule.exceptions ?? []).flatMap((exception) => [exception.case, exception.detail]),
  ];
  for (const fragment of fragments) {
    const issue = factIssue(fragment ?? "");
    if (issue) return issue;
  }
  return null;
}

export function sanitizeGrammarLesson(lesson: GrammarLesson): SanitizeGrammarResult {
  const removed: string[] = [];
  const seenSentences = new Set<string>();

  // F6 (P0-C): текст с фактической ошибкой из baseline выбрасывается. Для
  // полей, которые убираем по предложениям (subtitle/ruleSummary/memoryHook) —
  // только испорченное предложение (sanitizeLessonField); заголовок обязателен
  // и не расщепляется — урок с ошибкой в нём бракуем целиком.
  const titleIssue = factIssue(lesson.title ?? "");
  if (titleIssue) {
    return { ok: false, reason: `title: ${titleIssue}`, removed, validRules: 0 };
  }

  const { text: subtitle, fail: subtitleFail } = sanitizeLessonField(
    "subtitle",
    lesson.subtitle,
    seenSentences,
    removed,
  );
  if (subtitleFail) return { ok: false, reason: subtitleFail, removed, validRules: 0 };
  const { text: ruleSummary, fail: ruleSummaryFail } = sanitizeLessonField(
    "ruleSummary",
    lesson.ruleSummary,
    seenSentences,
    removed,
    40,
  );
  if (ruleSummaryFail) return { ok: false, reason: ruleSummaryFail, removed, validRules: 0 };

  const objectives = (lesson.objectives ?? [])
    .map((objective) => objective.trim())
    .filter((objective) => objective.length > 0 && !factIssue(objective))
    .slice(0, 4);

  const seenExamples = new Set<string>();
  const rules: GrammarRule[] = [];
  for (const rule of lesson.rules) {
    const label = rule.label?.trim() || "правило без названия";
    const factOfRule = ruleFactIssue(rule);
    if (factOfRule) {
      removed.push(`${label}: ${factOfRule}`);
      continue;
    }
    if (!rule.formula?.trim() || !rule.explanation?.trim()) {
      removed.push(`${label}: нет формулы или объяснения`);
      continue;
    }
    // Формула — это нотация, а не описание употребления. Кириллица сама по
    // себе легальна в курированных листах («Subject + V2 — начальная форма»),
    // поэтому ловим именно подмену формулы прозой: нет грамматической
    // нотации с «+» или внутрь формулы просочились примеры/«например».
    if (formulaLooksLikeProse(rule.formula)) {
      removed.push(`${label}: формула на русском вместо грамматической нотации`);
      continue;
    }
    const formulaIssue = formulaAgreementIssue(rule.formula);
    let formula = rule.formula;
    if (formulaIssue) {
      // Не теряем главное правило темы: правую нотацию восстанавливаем
      // детерминированно, если паттерн распознан.
      const repaired = repairFormulaAgreement(rule.formula);
      if (!repaired) {
        removed.push(`${label}: ${formulaIssue}`);
        continue;
      }
      formula = repaired;
      removed.push(`${label}: ${formulaIssue} → исправлено на "${repaired}"`);
    }
    const dedupedExplanation = dedupeField(rule.explanation, label, seenSentences, removed);
    // Дубликат не должен уничтожать единственное объяснение правила: лучше
    // оставить повтор, чем отдать правило без текста.
    const explanation = dedupedExplanation.trim() ? dedupedExplanation : rule.explanation;
    const examples = sanitizeExamples(rule.examples, label, removed, seenExamples);
    if (examples.length === 0) {
      removed.push(`${label}: нет валидных примеров`);
      continue;
    }
    rules.push(
      explanation === rule.explanation &&
        examples.length === rule.examples.length &&
        formula === rule.formula
        ? rule
        : { ...rule, formula, explanation, examples },
    );
  }

  if (rules.length < MIN_RULES) {
    // Delivery-first (AC-R-2): попытка с 1–2 правилами не бракуется в
    // LessonQualityError — частично очищенный урок отдаётся вызовителю
    // (лучшая попытка), сильно порченный каркасом.
    return {
      ok: false,
      reason: `после проверки осталось ${rules.length} правил (нужно ≥${MIN_RULES})`,
      removed,
      validRules: rules.length,
      lesson: { ...lesson, subtitle, ruleSummary, rules },
    };
  }

  const { text: memoryHook, fail: memoryHookFail } = sanitizeLessonField(
    "memoryHook",
    lesson.memoryHook,
    seenSentences,
    removed,
    0,
  );
  if (memoryHookFail) {
    return { ok: false, reason: memoryHookFail, removed, validRules: rules.length };
  }

  const usageScenarios: GrammarLesson["usageScenarios"] = [];
  for (const scenario of lesson.usageScenarios) {
    const situation = scenario.situation?.trim() || "сценарий без названия";
    // F6/P0-C: сценарий с ошибкой-калькой выбрасываем целиком — частично
    // отремонтированный сценарий вводит ученика в заблуждение.
    const factOfScenario =
      factIssue(scenario.description ?? "") ??
      (scenario.examples ?? [])
        .map((example) => factIssue(example.translation ?? ""))
        .find(Boolean) ??
      null;
    if (factOfScenario) {
      removed.push(`${situation}: ${factOfScenario}`);
      continue;
    }
    const dedupedDescription = dedupeField(scenario.description, situation, seenSentences, removed);
    // Как и с объяснением правила: дедупликация не должна оставить сценарий
    // без описания и завалить этим финальную схему.
    const description = dedupedDescription.trim() ? dedupedDescription : scenario.description;
    const examples = sanitizeExamples(scenario.examples, situation, removed);
    if (examples.length === 0) {
      removed.push(`${situation}: нет валидных примеров`);
      continue;
    }
    usageScenarios.push(
      description === scenario.description && examples.length === scenario.examples.length
        ? scenario
        : { ...scenario, description, examples },
    );
  }

  const commonMistakes: NonNullable<GrammarLesson["commonMistakes"]> = [];
  for (const entry of lesson.commonMistakes ?? []) {
    const mistake = normalizeText(entry.mistake ?? "");
    const correction = normalizeText(entry.correction ?? "");
    // F6/P0-C: mistake-поле не сканируем — по схеме это пример «неправильной»
    // формы, там законно встречаются и запреты, и кальки (лист вежливых
    // просьб). Сканируем то, что модель сообщает ученику как истину.
    const factOfEntry = factIssue(entry.correction ?? "") ?? factIssue(entry.why ?? "");
    if (factOfEntry) {
      removed.push(`частые ошибки: «${entry.mistake}» — ${factOfEntry}`);
      continue;
    }
    if (!mistake || !correction) {
      removed.push("частые ошибки: пустая запись");
      continue;
    }
    if (mistake === correction) {
      removed.push(`частые ошибки: «${entry.mistake}» — исправление совпадает с ошибкой`);
      continue;
    }
    if (containsWholePhrase(correction, mistake)) {
      removed.push(`частые ошибки: «${entry.mistake}» — исправление содержит ошибку`);
      continue;
    }
    if (!CYRILLIC_RE.test(entry.why ?? "")) {
      removed.push(`частые ошибки: «${entry.mistake}» — объяснение без русского текста`);
      continue;
    }
    commonMistakes.push(entry);
  }

  const { commonMistakes: _originalMistakes, ...lessonWithoutMistakes } = lesson;
  const candidate: GrammarLesson = {
    ...lessonWithoutMistakes,
    ...(objectives.length > 0 ? { objectives } : { objectives: undefined }),
    subtitle,
    ruleSummary,
    rules,
    usageScenarios,
    ...(commonMistakes.length > 0 ? { commonMistakes } : {}),
    memoryHook,
  };

  // Delivery-first не должен означать «отдать объект, который не проходит
  // собственную схему». После всех удалений проверяем итоговый контракт ещё раз.
  const parsed = grammarSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      reason: `schema: ${issue?.path.join(".") || "lesson"} — ${issue?.message || "invalid lesson"}`,
      removed,
      validRules: rules.length,
      lesson: candidate,
    };
  }

  return { ok: true, lesson: parsed.data, removed };
}
