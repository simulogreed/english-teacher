/**
 * Scope-проверка квиза (критерий «виджет тренирует ТОЛЬКО материал юнита»).
 *
 * Проблема: промпт просит «проверяй только правило урока», но локальная модель
 * систематически уходит в соседнюю грамматику (в юните про Present Perfect
 * спрашивает про to be, в юните про going to — про am/is/are). Программной
 * проверки не было: `sanitizeQuizQuestions` смотрел только на форму вопроса.
 *
 * Здесь — детектор грамматических признаков по тексту. Материал юнита (правила,
 * формулы, примеры, ошибки) даёт множество «разрешённых» признаков; вопрос
 * отбраковывается, только если он проверяет СИЛЬНЫЙ признак, которого в
 * материале нет ни в каком виде. Слабые признаки (bare be, модальные) в
 * отбраковке не участвуют: «is» встречается в примерах любой темы, и запрет
 * по нему давал бы ложные срабатывания.
 */

export type GrammarFeature =
  | "present_perfect"
  | "present_perfect_continuous"
  | "present_continuous"
  | "past_continuous"
  | "past_simple"
  | "going_to"
  | "future_will"
  | "passive"
  | "be_present"
  | "be_past"
  | "modal"
  | "conditional";

/** Признаки, по которым можно уверенно сказать «это другая тема». */
const STRONG_FEATURES: ReadonlySet<GrammarFeature> = new Set([
  "present_perfect",
  "present_perfect_continuous",
  "present_continuous",
  "past_continuous",
  "past_simple",
  "going_to",
  "future_will",
  "passive",
  "conditional",
  // bare be: в юните про Present Perfect вопрос «___ you ready?» — чужая тема.
  "be_present",
  "be_past",
]);

/**
 * Meaning/paraphrase-вопросы проверяют понимание смысла, а не конструкцию:
 * правильный ответ — пересказ («She started reading and is still reading now»)
 * и может содержать любую грамматику. Scope-сверку к ним не применяем.
 */
const SCOPE_EXEMPT_RE =
  /\bwhat does\b|\bwhat is the meaning\b|\bmeaning of\b|\bmeans\b|\bindicate\b|\bimply\b|\bwhich (?:option|sentence|statement) (?:correctly )?describes?\b|\btranslate\b|\bперевед/u;

/**
 * Неправильные причастия: без них `has gone`/`has seen` не отличить от
 * Present Simple. Список намеренно ограничен частотными формами.
 */
const IRREGULAR_PARTICIPLES = [
  "been",
  "become",
  "begun",
  "bitten",
  "blown",
  "born",
  "bought",
  "broken",
  "brought",
  "built",
  "caught",
  "chosen",
  "come",
  "cut",
  "done",
  "drawn",
  "driven",
  "drunk",
  "eaten",
  "fallen",
  "fed",
  "felt",
  "fought",
  "found",
  "forgotten",
  "forgiven",
  "frozen",
  "given",
  "gone",
  "grown",
  "heard",
  "held",
  "hidden",
  "hit",
  "hurt",
  "kept",
  "known",
  "laid",
  "led",
  "left",
  "lent",
  "let",
  "lit",
  "lost",
  "made",
  "meant",
  "met",
  "paid",
  "put",
  "read",
  "ridden",
  "risen",
  "run",
  "said",
  "seen",
  "sent",
  "set",
  "shaken",
  "shown",
  "shut",
  "slept",
  "spoken",
  "spent",
  "split",
  "spread",
  "stolen",
  "stood",
  "struck",
  "stuck",
  "sung",
  "sunk",
  "swum",
  "sworn",
  "taken",
  "taught",
  "thought",
  "thrown",
  "told",
  "torn",
  "understood",
  "undertaken",
  "upset",
  "woken",
  "won",
  "worn",
  "written",
];

const PARTICIPLE_RE = IRREGULAR_PARTICIPLES.join("|");

/** Регулярное причастие: finished, worked, played, studied, stopped. */
const REGULAR_PARTICIPLE_RE = String.raw`[a-z]+(?:ed|ied)`;

/**
 * Грамматические признаки текста. Вход — вопрос и правильный вариант вместе:
 * тестируемая конструкция обычно рассыпана между пропуском в вопросе и
 * ответом («She ___ for two hours» + «has been waiting»).
 */
export function detectGrammarFeatures(text: string): Set<GrammarFeature> {
  const value = text.toLowerCase().replace(/[’]/g, "'");
  const found = new Set<GrammarFeature>();

  if (/\b(?:have|has|'ve)\s+been\s+(?:not\s+)?[a-z]+ing\b/u.test(value)) {
    found.add("present_perfect_continuous");
  }
  if (
    new RegExp(
      String.raw`\b(?:have|has|'ve)\s+(?:not\s+|n't\s+)?(?:already\s+|just\s+|never\s+|ever\s+|recently\s+)?(?:${REGULAR_PARTICIPLE_RE}|(?:${PARTICIPLE_RE}))\b`,
      "u",
    ).test(value)
  ) {
    found.add("present_perfect");
  }
  if (/\b(?:am|is|are|'m|'s|'re)\s+(?:not\s+)?[a-z]+ing\b/u.test(value)) {
    found.add("present_continuous");
  }
  if (/\b(?:was|were)\s+(?:not\s+)?[a-z]+ing\b/u.test(value)) {
    found.add("past_continuous");
  }
  if (/\b(?:did|didn't)\b/u.test(value) || /\b(?:yesterday|ago)\b/u.test(value)) {
    found.add("past_simple");
  }
  if (/\b(?:was|were)\b/u.test(value)) found.add("be_past");
  if (/\b(?:am|is|are)\b/u.test(value)) found.add("be_present");
  if (/\b(?:am|is|are|was|were)\s+going\s+to\b/u.test(value)) found.add("going_to");
  if (/\bwill\s+(?:not\s+)?[a-z]+\b/u.test(value)) found.add("future_will");
  if (
    /\b(?:is|are|was|were|been|be|being)\s+(?:not\s+)?[a-z]+(?:ed|en|wn|ne)\b\s+(?:by|with|in)\b/u.test(
      value,
    )
  ) {
    found.add("passive");
  }
  if (/\b(?:can|could|may|might|must|should|shall|ought)\b/u.test(value)) found.add("modal");
  if (/\b(?:would\s+have|if\s+[^.!?]{0,80}\b(?:would|will|could|were|had)\b)\b/u.test(value)) {
    found.add("conditional");
  }

  return found;
}

function strongOnly(features: Set<GrammarFeature>): GrammarFeature[] {
  return [...features].filter((feature) => STRONG_FEATURES.has(feature));
}

/**
 * Возвращает причину отбраковки, если вопрос проверяет конструкцию вне
 * материала юнита. `material` — весь учебный текст юнита (правила, формулы,
 * примеры, типичные ошибки, описание scope); пустой материал → проверка не
 * применяется (нечего сверять).
 */
export function quizScopeIssue(
  question: string,
  correctOption: string,
  material: string | undefined,
): string | null {
  const materialText = material?.trim();
  if (!materialText) return null;

  const allowed = detectGrammarFeatures(materialText);
  const allowedStrong = strongOnly(allowed);
  // Материал без сильных признаков (лексика, фразы, статьи) — сверять не с чем.
  if (allowedStrong.length === 0) return null;

  if (SCOPE_EXEMPT_RE.test(question)) return null;

  const tested = detectGrammarFeatures(`${question} ${correctOption}`);
  const testedStrong = strongOnly(tested);
  if (testedStrong.length === 0) return null;

  if (testedStrong.some((feature) => allowed.has(feature))) return null;

  return `вопрос проверяет другую грамматику (${testedStrong.join(", ")}), вне материала юнита`;
}

/** Диагностический хелпер для логов и тестов. */
export function grammarFeatureList(text: string): GrammarFeature[] {
  return [...detectGrammarFeatures(text)].filter((feature) => STRONG_FEATURES.has(feature));
}
