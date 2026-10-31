import { describe, expect, it } from "vitest";
import { factIssue, vocabPairIssue } from "@/lib/lessonFactCheck";
import { sanitizeGrammarLesson, type GrammarLesson } from "@/lib/lessonQuality";
import { sanitizeVocabulary } from "@/lib/vocabularyQuality";

/**
 * Детектор baseline-классов фактических ошибок run-7 (F6, AC-F6-1):
 * — ложные запреты грамматичных форм;
 * — запрет коротких ответов («только yes/no»);
 * — did ↔ множественное число;
 * — polite request → «политический запрос»;
 * — «полная форма неправильная/неестественная»;
 * — кальки и выдуманный русский («Не живу — not am», «Оно не снегает»,
 *   «каждый утром»);
 * — известные неверные пары «слово — перевод» («chicken — говядина»).
 */

type FactCase = { text: string; reason: RegExp };

const POSITIVE_CASES: FactCase[] = [
  { text: "Отрицание: не говорите does not play, скажите doesn't play.", reason: /ложный запрет/ },
  { text: "Не пишите can go, а пишите can go to the room.", reason: /ложный запрет/ },
  { text: "Для будущего: не используйте will в условном предложении.", reason: /ложный запрет/ },
  { text: "Краткий ответ: отвечайте только yes/no.", reason: /только yes\/no/ },
  { text: "Answer only yes / no.", reason: /только yes\/no|only\s+yes/ },
  { text: "«Did» — для множественного числа.", reason: /множественного числа/ },
  { text: "Polite request — это «политический запрос».", reason: /политическ/ },
  { text: "«No, they did not» — неестественная форма.", reason: /полная форма/ },
  { text: "Полная форма «do not» — это ошибка.", reason: /полная форма/ },
  { text: "Не живу — not am.", reason: /Не живу — not am/ },
  { text: "Оно не снегает зимой.", reason: /снегает/ },
  { text: "Я бегаю каждый утром.", reason: /каждый утром/ },
];

const NEGATIVE_CASES: string[] = [
  "Оно не работает зимой.",
  "Я бегаю каждое утро.",
  "«No, they didn't» — обычный и естественный ответ.",
  "«No, they did not» тоже правильный, но формальнее.",
  "Полная форма did not никогда не будет ошибкой.",
  "Did не зависит от числа и лица.",
  "К политике эти слова отношения не имеют.",
  "После can идёт начальная форма глагола, to не обязателен.",
  "На уроке мы не говорим по-русски: всё по-английски.",
  // run-10: запрет неграмматичных форм — легитимное объяснение правила.
  'Не говорите "What time the flight is?", говорите "What time is the flight?".',
  'Не говорите "I am go", скажите "I am going".',
  'Не говорите "He go" — третье лицо требует -s.',
];

describe("factIssue: baseline-положительные", () => {
  it.each(POSITIVE_CASES.map((c) => [c.text, c.reason] as const))("%s", (text, reason) => {
    expect(factIssue(text)).toMatch(reason);
  });
});

describe("factIssue: корректный текст не отбрасывается", () => {
  it.each(NEGATIVE_CASES)("%s", (text) => {
    expect(factIssue(text)).toBeNull();
  });
});

describe("vocabPairIssue: известные неверные пары", () => {
  it("chicken — говядина (baseline run-7)", () => {
    expect(vocabPairIssue("chicken", "говядина")).toMatch(/не «говядина»/);
    expect(vocabPairIssue("Chickens", "говядина")).toMatch(/не «говядина»/);
  });

  it("beef — говядина и chicken — курица допустимы", () => {
    expect(vocabPairIssue("beef", "говядина")).toBeNull();
    expect(vocabPairIssue("chicken", "курица")).toBeNull();
  });
});

// ─── Интеграция с sanitizeGrammarLesson ────────────────────────────────

function makeLesson(): GrammarLesson {
  return {
    title: "Present Simple",
    subtitle: "Сегодня разберём привычки и факты.",
    ruleSummary: "Формула: Subject + V1. Для he/she/it добавляем -s.",
    rules: [
      {
        label: "Утверждение",
        formula: "Subject + V1",
        explanation: "Глагол стоит в первой форме, без вспомогательного do.",
        examples: [
          { sentence: "I drink tea every morning.", translation: "Я пью чай каждое утро." },
          { sentence: "They live in Moscow.", translation: "Они живут в Москве." },
        ],
      },
      {
        label: "Отрицание",
        formula: "Subject + do/does not + V1",
        explanation: "Перед глаголом ставим do not или does not.",
        examples: [
          { sentence: "I do not drink coffee.", translation: "Я не пью кофе." },
          {
            sentence: "She does not work on Sunday.",
            translation: "Она не работает в воскресенье.",
          },
        ],
      },
      {
        label: "Вопрос",
        formula: "Do/Does + subject + V1?",
        explanation: "Вспомогательный глагол выходит в начало предложения.",
        examples: [
          { sentence: "Do you like apples?", translation: "Ты любишь яблоки?" },
          { sentence: "Does he play tennis?", translation: "Он играет в теннис?" },
        ],
      },
    ],
    usageScenarios: [
      {
        situation: "Регулярные привычки",
        description: "Действие повторяется каждый день по утрам.",
        examples: [{ sentence: "We walk to school.", translation: "Мы ходим в школу пешком." }],
      },
      {
        situation: "Факты и расписание",
        description: "Правда о мире и неизменное расписание.",
        examples: [
          { sentence: "The train leaves at nine.", translation: "Поезд отправляется в девять." },
        ],
      },
    ],
    commonMistakes: [
      {
        mistake: "She go to school.",
        correction: "She goes to school.",
        why: "В третьем лице нужен -s.",
      },
    ],
    memoryHook: "Present Simple — привычка, факт, расписание.",
  };
}

describe("sanitizeGrammarLesson: детектор фактических ошибок", () => {
  it("чистый урок проходит без удалений", () => {
    const result = sanitizeGrammarLesson(makeLesson());
    expect(result.ok).toBe(true);
    expect(result.removed).toEqual([]);
  });

  it("калька в переводе примера выбрасывает правило (<3 → урок бракуется)", () => {
    const lesson = makeLesson();
    lesson.rules[0]!.examples[1] = {
      sentence: "They were at the hotel.",
      translation: "Оно не снегает там.",
    };

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(false);
    expect(result.removed.join(" ")).toMatch(/Утверждение: .*снегает/);
  });

  it("одна битая калька — урок остаётся валидным, но пункт удалён", () => {
    const lesson = makeLesson();
    lesson.rules = [
      { ...lesson.rules[0]! },
      { ...lesson.rules[1]! },
      { ...lesson.rules[2]! },
      {
        label: "Краткий ответ",
        formula: "Yes, I do / No, I don't",
        explanation: "Отвечаем вспомогательным глаголом.",
        examples: [
          { sentence: "Do you smoke? — No, I don't.", translation: "Ты куришь? — Нет, не курю." },
          {
            sentence: "Does he smoke? — No, he doesn't.",
            translation: "Он курит? — Нет, не курит.",
          },
        ],
      },
    ] as GrammarLesson["rules"];
    lesson.rules[3]!.examples[1]!.translation = "Я бегаю каждый утром.";

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    expect(result.removed.join(" ")).toMatch(/Краткий ответ: .*каждый утром/);
    expect(result.lesson.rules).toHaveLength(3);
  });

  it("false-запрет, заполняющий весь ruleSummary одной фразой, бракует урок", () => {
    const lesson = makeLesson();
    lesson.ruleSummary = "Отрицание: не говорите does not play, скажите doesn't play.";

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("ruleSummary: после чистки поле пустое");
  });

  it("запрет «только yes/no», заполняющий весь memory hook, бракует урок", () => {
    const lesson = makeLesson();
    lesson.memoryHook = "Краткий ответ: отвечайте только yes/no.";

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("memoryHook: после чистки поле пустое");
  });

  // run-8: урок про аэропорт с ложным запретом грамматичной формы в ОДНОМ
  // предложении ruleSummary — предложение удаляется, урок остаётся живым.
  it("run-8: одно испорченное предложение ruleSummary удаляется, урок валиден", () => {
    const lesson = makeLesson();
    lesson.ruleSummary =
      "Резервация — бронь места на рейс." +
      " Полёт длится несколько часов, посадка — вход в самолёт." +
      " Задержка — рейс уходит позже расписания." +
      " Гейт — выход к самолёту, паспорт контролируют перед посадкой." +
      " Не говорите will can, скажите will be able to.";

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    expect(result.lesson.ruleSummary).not.toMatch(/Не говорите/);
    expect(result.removed.join(" ")).toMatch(/ruleSummary: .*ложный запрет/);
  });

  // run-10: урок про аэропорт, где объяснения легитимно запрещают
  // НЕграмматичные формы («как спрашивать о вылете/багаже») — такие запреты
  // после фикса не считаются фактической ошибкой, урок собирается.
  it("run-10: урок аэропорта с легитимными «Не говорите …» собирается", () => {
    const lesson = makeLesson();
    lesson.rules = [
      {
        label: "Вопрос о времени вылета",
        formula: "What time + does + subject + fly?",
        explanation: 'Не говорите "What time the flight is?", говорите "What time is the flight?".',
        examples: [{ sentence: "What time is the flight?", translation: "Во сколько рейс?" }],
      },
      {
        label: "Вопрос о количестве багажа",
        formula: "How much luggage…?",
        explanation: 'Не говорите "How many luggages", багаж неисчисляем.',
        examples: [
          { sentence: "How much luggage do you have?", translation: "Сколько у вас багажа?" },
        ],
      },
      {
        label: "Отрицательный ответ",
        formula: "No, … don't",
        explanation: 'Не говорите "He no have", нужен "He doesn\'t have".',
        examples: [{ sentence: "No, I don't have any.", translation: "Нет, у меня нет." }],
      },
    ] as GrammarLesson["rules"];

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    expect(result.removed).toEqual([]);
    expect(result.lesson.rules).toHaveLength(3);
  });

  it("run-8: после чистки ruleSummary осталось меньше 40 символов → урок бракуется", () => {
    const lesson = makeLesson();
    lesson.ruleSummary = "Формула: Subject + V1. Не говорите does not play.";

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/ruleSummary: .*символов/);
  });

  it("сценарий с калькой выбрасывается", () => {
    const lesson = makeLesson();
    lesson.usageScenarios[0]!.description = "Действие повторяется каждый утром.";

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    expect(result.removed.join(" ")).toMatch(/Регулярные привычки: .*каждый утром/);
    expect(result.lesson.usageScenarios).toHaveLength(1);
  });

  it("commonMistake с «политическим запросом» в correction выбрасывается", () => {
    const lesson = makeLesson();
    lesson.commonMistakes?.push({
      mistake: "polite request",
      correction: "политический запрос",
      why: "вежливая просьба по-русски.",
    });

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    expect(result.removed.join(" ")).toMatch(/частые ошибки: «polite request» — .*политическ/);
    expect(result.lesson.commonMistakes).toHaveLength(1);
  });

  it("поле mistake не сканируется: в нём законных кальках быть и должно", () => {
    const lesson = makeLesson();
    lesson.commonMistakes?.push({
      mistake: "«Did» нужен только для множественного числа.",
      correction: "Did + начальная форма — для всех лиц и чисел.",
      why: "did одинаковый для he и they.",
    });

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    expect(result.lesson.commonMistakes).toHaveLength(2);
  });
});

// ─── Интеграция с sanitizeVocabulary ───────────────────────────────────

const validWords = [
  { word: "beef", partOfSpeech: "noun", translation: "говядина", example: "Beef is red meat." },
  { word: "pork", partOfSpeech: "noun", translation: "свинина", example: "Pork comes from pigs." },
  {
    word: "lamb",
    partOfSpeech: "noun",
    translation: "баранина",
    example: "We ordered lamb chops.",
  },
  { word: "fish", partOfSpeech: "noun", translation: "рыба", example: "The fish is fresh today." },
  {
    word: "steak",
    partOfSpeech: "noun",
    translation: "стейк",
    example: "He grilled a steak for dinner.",
  },
  {
    word: "sausage",
    partOfSpeech: "noun",
    translation: "колбаса",
    example: "This sausage tastes smoky.",
  },
  {
    word: "shrimp",
    partOfSpeech: "noun",
    translation: "креветка",
    example: "They fried shrimp with garlic.",
  },
  {
    word: "salmon",
    partOfSpeech: "noun",
    translation: "лосось",
    example: "Salmon is rich in vitamins.",
  },
  {
    word: "chicken",
    partOfSpeech: "noun",
    translation: "говядина",
    example: "Chicken is white meat.",
  },
] as const;

describe("sanitizeVocabulary: детектор неверных пар", () => {
  it("chicken — говядина отбрасывается, остальное сохраняется", () => {
    const check = sanitizeVocabulary([...validWords]);

    expect(check.ok).toBe(true);
    expect(check.removed.join(" ")).toMatch(/chicken.*не «говядина»/);
    expect(check.words).toHaveLength(8);
    expect(check.words.some((w) => w.word === "chicken")).toBe(false);
  });

  it("если после чистки меньше порога — словарь не собран", () => {
    const onlyChicken = validWords.slice(0, 3); // beef/pork/lamb валидны, порог 8
    const check = sanitizeVocabulary([...onlyChicken, validWords[4]!]);

    expect(check.ok).toBe(false);
    expect(check.words).toHaveLength(4);
  });
});
