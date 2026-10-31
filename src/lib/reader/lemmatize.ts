/**
 * Детерминированный лемматизатор для graded reader engine (F1).
 *
 * Правила — эвристики, а не морфологический парсер (критерий F1: покрытие и тесты,
 * а не «идеальная лингвистика»):
 * - неправильные формы — небольшая таблица irregulars;
 * - plurals: `-s` / `-es` / `-ies` → `-y`;
 * - `-ed` / `-ing` (с вычитанием удвоенной согласной; `-ied` → `-y`);
 * - silent-e: `-ing`/`-ed` с вычитанным `e` → база (small table);
 * - contractions (`don't` → `do` и т.п.);
 * - неизвестное слово остаётся собой.
 *
 * Детерминированность: чистые функции, без LLM и без облака; один и тот же
 * вход всегда даёт один и тот же выход.
 */

/** Апостроф/дефис внутри слова не разбивает токен (contraction/compound). */
const TOKEN_RE = /[a-z0-9]+(?:['-][a-z0-9]+)*/g;

const CONTRACTIONS: Record<string, string> = {
  // be
  "aren't": "be",
  "isn't": "be",
  "wasn't": "be",
  "weren't": "be",
  // auxiliaries → base lemma
  "can't": "can",
  "won't": "will",
  "don't": "do",
  "didn't": "do",
  "doesn't": "do",
  couldnt: "could",
  "couldn't": "could",
  shouldnt: "should",
  "shouldn't": "should",
  wouldnt: "would",
  "wouldn't": "would",
  mustnt: "must",
  "mustn't": "must",
  neednt: "need",
  "needn't": "need",
  // have
  "haven't": "have",
  "hasn't": "have",
  "hadn't": "have",
  // will
  "i'll": "will",
  "you'll": "will",
  "he'll": "will",
  "she'll": "will",
  "we'll": "will",
  "they'll": "will",
  "it'll": "will",
  // would (’d-формы; live-главы полны she’d/he’d — без записей это off-list мусор)
  "i'd": "would",
  "you'd": "would",
  "he'd": "would",
  "she'd": "would",
  "it'd": "would",
  "we'd": "would",
  "they'd": "would",
  "that'd": "that",
  // be
  "i'm": "be",
  "i've": "have",
  "you're": "be",
  "we're": "be",
  "they're": "be",
  // legacy keys without apostrophe (older token shapes)
  cant: "can",
  wont: "will",
  isnt: "be",
  arent: "be",
  wasnt: "be",
  werent: "be",
  didnt: "do",
  doesnt: "do",
  havent: "have",
  hasnt: "have",
  hadnt: "have",
  im: "be",
  ive: "have",
  youre: "be",
  theyre: "be",
  weve: "have",
};

const IRREGULAR_LEMMA: Record<string, string> = {
  // be
  am: "be",
  is: "be",
  are: "be",
  was: "be",
  were: "be",
  been: "be",
  being: "be",
  // do
  do: "do",
  does: "do",
  did: "do",
  done: "do",
  doing: "do",
  // have
  have: "have",
  has: "have",
  had: "have",
  having: "have",
  // go
  go: "go",
  goes: "go",
  went: "go",
  gone: "go",
  // make / see / take / write / buy / bring / think / find
  make: "make",
  makes: "make",
  made: "make",
  see: "see",
  saw: "see",
  seen: "see",
  take: "take",
  takes: "take",
  took: "take",
  taken: "take",
  write: "write",
  writes: "write",
  wrote: "write",
  written: "write",
  buy: "buy",
  bought: "buy",
  bring: "bring",
  brought: "bring",
  think: "think",
  thought: "think",
  find: "find",
  found: "find",
  // irregular plurals / pronouns-as-lemmas
  people: "person",
  children: "child",
  men: "man",
  women: "woman",
  feet: "foot",
  teeth: "tooth",
  mice: "mouse",
  geese: "goose",
  // irregular verbs / pronoun-as-lemma
  ran: "run",
  slept: "sleep",
  his: "he",
  him: "he",
  her: "she",
  them: "they",
  their: "they",
  our: "we",
  us: "we",
  your: "you",
  my: "i",
  me: "i",
};

/** Суффиксы с вычитанным silent e: -ing/-ed → база (типовые глаголы). */
const SILENT_E_LEMMAS: Record<string, string> = {
  making: "make",
  writing: "write",
  coming: "come",
  giving: "give",
  having: "have",
  living: "live",
  loving: "love",
  liking: "like",
  using: "use",
  moving: "move",
  hoping: "hope",
  smiling: "smile",
  dancing: "dance",
  driving: "drive",
  riding: "ride",
  hiding: "hide",
  deciding: "decide",
  creating: "create",
  taking: "take",
  used: "use",
  moved: "move",
  hoped: "hope",
  smiled: "smile",
  danced: "dance",
  decided: "decide",
  created: "create",
  lived: "live",
  loved: "love",
  liked: "like",
  closed: "close",
  changed: "change",
};

function doubleConsonant(word: string): string {
  if (word.length > 2 && word.endsWith(word.slice(-2, -1)) && !"aeiouys".includes(word.slice(-1))) {
    return word.slice(0, -1);
  }
  return word;
}

/**
 * Лемма токена: неправильная форма → база; суффиксы -ies/-ied/-ing/-ed/-es/-s,
 * contraction → база; неизвестное → само себя.
 * Идемпотентно: `lemmatize(lemmatize(x)) === lemmatize(x)`.
 */
export function lemmatize(token: string): string {
  const word = token.trim().toLowerCase();
  if (!word) return word;
  // Притяжательное -’s не создаёт новое слово: «Lena’s» → «lena», «cat’s» →
  // «cat». Сначала — чтобы “she’s”/“it’s” тоже сворачивались к базе.
  if (word.length > 3 && word.endsWith("'s")) return lemmatize(word.slice(0, -2));
  const contractionBase = CONTRACTIONS[word];
  if (contractionBase) return contractionBase;

  const silentEBase = SILENT_E_LEMMAS[word];
  if (silentEBase) return silentEBase;

  let base = word;
  if (base.length > 3 && base.endsWith("ies")) {
    base = `${base.slice(0, -3)}y`;
  } else if (base.length > 3 && base.endsWith("ied")) {
    base = `${base.slice(0, -3)}y`;
  } else if (base.length > 3 && base.endsWith("ing")) {
    base = doubleConsonant(base.slice(0, -3));
  } else if (base.length > 3 && base.endsWith("ed")) {
    base = doubleConsonant(base.slice(0, -2));
  } else if (
    base.length > 2 &&
    base.endsWith("es") &&
    /(?:s|x|z|ch|sh|[aeiou])$/.test(base.slice(0, -2))
  ) {
    base = base.slice(0, -2);
  } else if (base.length > 3 && base.endsWith("s") && !base.endsWith("ss")) {
    base = base.slice(0, -1);
  }

  return IRREGULAR_LEMMA[base] ?? base;
}

/** Токены текста: lowercase, слова с апострофами/дефисами внутри не разбиваются. */
export function tokenize(text: string): string[] {
  // Типографский апостроф (U+2019) — нормальная буква внутри слова в живых
  // главах («she’s», «Lena’s»); без нормализации токен рвётся на «she» + «s».
  const tokens = text.toLowerCase().replace(/’/g, "'").match(TOKEN_RE);
  return tokens ?? [];
}

/** Текст → нормализованный поток лемм: lowercase, токены через `lemmatize`, одиночный пробел. */
export function lemmatizeText(text: string): string {
  return tokenize(text).map(lemmatize).join(" ").trim();
}
