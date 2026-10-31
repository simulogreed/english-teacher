/**
 * Детерминированный пост-фильтр реплики `chat` (AC-9/AC-13): вне кавычек в
 * реплике остаётся ровно один «?» — вопрос-задание. 4B-модель нарушает
 * промпт риторикой и уточнениями в скобках и на любом языке, поэтому лишние
 * «?» убирает код — без нового вызова модели.
 *
 * Инвариант языконезависим (Emma смешивает языки), а контракт запрещает
 * терять содержание: предложения НЕ удаляются, лишние вопросы демотируются
 * («?» → «.»). Гарды по убыванию приоритета:
 *  1. Нет «?» в реплике → только трим и схлопывание двойных пробелов;
 *     вопросов не выдумываем.
 *  2. Кавычки/цитаты ученика (QUOTE_MASK) не считаются вопросами и не
 *     редактируются — «?» внутри цитат сохраняется как есть.
 *  3. keeper (сохраняемый вопрос, среди вопросов на «?»): последний вопрос
 *     ≥4 слов с маркером задания; иначе последний вопрос ≥4 слов; иначе
 *     «?» не остаётся ни у одного (реплика без вопроса не ломается).
 *     Маркер задания: англ. wh-слово (QUESTION_WORD) или инверсия
 *     вспомогательного (AUXILIARY_INVERSION); рус. вопросительное слово или
 *     частица «ли» — по ТОКЕНУ, не подстрокой («что-то», «как-то»,
 *     «чем-нибудь» — не маркер; «что»/«как»/«почему» отдельным словом —
 *     маркер).
 *  4. Все прочие «?» в тексте (в т.ч. в скобках) заменяются на «.»; ни одно
 *     слово не удаляется, реплика никогда не выбрасывается.
 *  5. Результат должен быть содержательным (не пусто, есть буквы, длиннее
 *     SUBSTANTIAL_MIN_CHARS); иначе реплика возвращается как есть (трим +
 *     двойные пробелы).
 * Двойные пробелы и пробел перед точкой в результате зачищаются.
 */

/** Кавычки/цитаты: тот же класс, что в live-проверке questionSentences(). */
const QUOTE_MASK = /[«“"'][^«»“”"']{0,120}[»”"']/g;
/** Единый проход по тексту: цитата (не трогаем) или «?» (решаем судьбу). */
const QUOTE_OR_MARK = new RegExp(`${QUOTE_MASK.source}|\\?`, "g");

/** Вопросительное слово — сильный сигнал «задания» (AC-9). */
const QUESTION_WORD = /\b(what|why|how|where|when|who|whom|whose|which)\b/i;
/** Инверсия вспомогательного + слово — второй английский маркер (AC-9). */
const AUXILIARY_INVERSION =
  /\b(do|does|did|is|are|was|were|can|could|would|will|should|have|has|had|must|may|might)\s+\w/i;

/** Русские маркеры задания: вопросительные слова и частица «ли» (AC-9).
 * Матчатся по токену целиком — «что-то», «как-то», «чем-нибудь» не маркеры. */
const RU_QUESTION_TOKENS = new Set([
  "что",
  "чем",
  "чём",
  "как",
  "какой",
  "какая",
  "какое",
  "какие",
  "каков",
  "каково",
  "кто",
  "кого",
  "кому",
  "кем",
  "чей",
  "чья",
  "где",
  "куда",
  "откуда",
  "когда",
  "почему",
  "отчего",
  "зачем",
  "сколько",
  "который",
  "ли",
]);

/** Безопасный порог: короче — «огрызок», реплика возвращается как есть. */
const SUBSTANTIAL_MIN_CHARS = 15;

/** Предложения с разделителями; sep — пробелы/переводы строк ПЕРЕД текстом. */
interface Sentence {
  sep: string;
  text: string;
}

/** Трим края, схлопнуть кратные пробелы (переводы строк не трогаем). */
function cleanup(text: string): string {
  return text
    .replace(/[^\S\r\n]{2,}/g, " ")
    .replace(/[^\S\r\n]+\./g, ".")
    .trim();
}

function isSubstantial(text: string): boolean {
  return text.length > SUBSTANTIAL_MIN_CHARS && /\p{L}/u.test(text);
}

function splitSentences(text: string): Sentence[] {
  const items: Sentence[] = [];
  const re = /\n+|(?<=[.!?])\s+/g;
  let start = 0;
  let pendingSep = "";
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    items.push({ sep: pendingSep, text: text.slice(start, match.index) });
    pendingSep = match[0];
    start = match.index + match[0].length;
  }
  items.push({ sep: pendingSep, text: text.slice(start) });
  return items;
}

function maskQuotes(text: string): string {
  return text.replace(QUOTE_MASK, " ");
}

function isQuestion(s: Sentence): boolean {
  return maskQuotes(s.text).trim().endsWith("?");
}

function tokens(text: string): string[] {
  return text
    .replace(/[?!.,:;"'()]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Слова вопроса — та же метрика, по которой live-тест меряет «≥4 слов». */
function wordCount(text: string): number {
  return tokens(text).length;
}

/** Маркер задания по токену: англ. wh/инверсия либо рус. слово/«ли». */
function isTaskQuestion(s: Sentence): boolean {
  const masked = maskQuotes(s.text);
  if (QUESTION_WORD.test(masked) || AUXILIARY_INVERSION.test(masked)) return true;
  return tokens(masked)
    .map((t) => t.toLowerCase())
    .some((t) => RU_QUESTION_TOKENS.has(t));
}

/** Смещение последнего «?» вне кавычек; цитаты проход съедает целиком. */
function lastMarkOffset(text: string): number {
  const walk = new RegExp(QUOTE_OR_MARK.source, "g");
  let found = -1;
  let match: RegExpExecArray | null;
  while ((match = walk.exec(text))) if (match[0] === "?") found = match.index;
  return found;
}

/**
 * Приводит реплику к инварианту «ровно один вопрос-задание вне кавычек».
 * Чистая функция, вопросов не выдумывает, содержание реплики не теряет
 * (гарды и выбор keeper — в шапке файла).
 */
export function enforceSingleQuestion(text: string): string {
  if (!text.includes("?")) return cleanup(text);

  const sentences = splitSentences(text);

  // Смещения начала каждого предложения в исходном тексте.
  let cursor = 0;
  const offsets: number[] = [];
  for (const s of sentences) {
    cursor += s.sep.length;
    offsets.push(cursor);
    cursor += s.text.length;
  }

  const candidates = sentences.map((s, i) => ({ i, s })).filter(({ s }) => isQuestion(s));
  const withWords = candidates.filter(({ s }) => wordCount(s.text) >= 4);
  const tasks = withWords.filter(({ s }) => isTaskQuestion(s));

  const keeper = tasks[tasks.length - 1] ?? withWords[withWords.length - 1] ?? null;

  const last = keeper ? offsets[keeper.i] + lastMarkOffset(keeper.s.text) : -1;

  // Демоция: цитаты не трогаем, все «?» кроме keeper-а превращаем в «.».
  const walk = new RegExp(QUOTE_OR_MARK.source, "g");
  let out = "";
  let cut = 0;
  let match: RegExpExecArray | null;
  while ((match = walk.exec(text))) {
    out += text.slice(cut, match.index);
    out += match[0] === "?" && match.index !== last ? "." : match[0];
    cut = match.index + match[0].length;
  }
  out += text.slice(cut);

  // Гард 5: демоция огрызнулась (пусто/без букв/слишком коротко) — как есть.
  if (!isSubstantial(cleanup(out))) return cleanup(text);

  return cleanup(out);
}
