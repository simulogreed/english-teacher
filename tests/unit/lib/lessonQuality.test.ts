import { describe, it, expect } from "vitest";
import { sanitizeGrammarLesson, type GrammarLesson } from "@/lib/lessonQuality";

/**
 * Программный гейт урока (F6): модель выдаёт противоречивые short answers,
 * повторы одной метафоры и кальки в переводах. Спорное отбрасывается;
 * правило выбрасывается только при нуле валидных примеров (run-9), а не
 * при одном; пригодность — не меньше трёх правил.
 */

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
        description: "Действие повторяется каждый день или каждую неделю.",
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
    memoryHook: "Present Simple — как оно есть: привычка, факт, расписание.",
  };
}

describe("sanitizeGrammarLesson: повтор предложений", () => {
  it("удаляет повтор внутри поля, оставляя первое вхождение", () => {
    const lesson = makeLesson();
    const sentence = "Глагол стоит в первой форме, без вспомогательного do.";
    lesson.ruleSummary = `${sentence} ${sentence}`;

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lesson.ruleSummary).toBe(sentence);
    expect(result.removed.join(" ")).toMatch(/повтор предложения/);
  });
});

describe("sanitizeGrammarLesson: фактические ошибки", () => {
  it("выбрасывает противоречивый short answer «Yes, she doesn't»", () => {
    const lesson = makeLesson();
    lesson.rules[0].examples.push({
      sentence: "Yes, she doesn't play tennis.",
      translation: "Да, она не играет в теннис.",
    });

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lesson.rules[0].examples).toHaveLength(2);
    expect(result.lesson.rules[0].examples.some((item) => item.sentence.includes("doesn't"))).toBe(
      false,
    );
    expect(result.removed.join(" ")).toMatch(/противоречивый короткий ответ/);
  });

  it("выбрасывает перевод без кириллицы", () => {
    const lesson = makeLesson();
    lesson.rules[1].examples.push({
      sentence: "He runs fast.",
      translation: "He runs very fast.",
    });

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lesson.rules[1].examples).toHaveLength(2);
    expect(result.removed.join(" ")).toMatch(/перевод без кириллицы/);
  });

  it("сохраняет правило с одним валидным примером (run-9), отбрасывает битый пример", () => {
    const lesson = makeLesson();
    lesson.rules.push({
      label: "Краткий ответ",
      formula: "Yes/No + subject + auxiliary",
      explanation: "Короткий ответ состоит из подлежащего и вспомогательного глагола.",
      examples: [
        { sentence: "No, I don't.", translation: "Нет, я не играю." },
        { sentence: "Yes, she doesn't.", translation: "Да, она не играет." },
      ],
    });

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Противоречивый пример отброшен, правило с ОДНИМ валидным примером живо.
    expect(result.lesson.rules).toHaveLength(4);
    const shortAnswer = result.lesson.rules.find((rule) => rule.label === "Краткий ответ");
    expect(shortAnswer?.examples).toHaveLength(1);
    expect(result.removed.join(" ")).toMatch(/противоречивый короткий ответ/);
  });

  it("правило с нулём валидных примеров отбрасывается — урок бракуется", () => {
    const lesson = makeLesson();
    // Оба примера без кириллицы → 0 валидных → правило выброшено → 2 из 3.
    lesson.rules[0].examples = [
      { sentence: "I drink tea every morning.", translation: "I drink tea every morning." },
      { sentence: "They live in Moscow.", translation: "They live in Moscow." },
    ];

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(/осталось 2 правил/);
    expect(result.removed.join(" ")).toMatch(/Утверждение: нет валидных примеров/);
  });

  it("меньше трёх пригодных правил — ok:false с причиной", () => {
    const lesson = makeLesson();
    // Оба примера противоречивы → правило отброшено → остаётся 2 из 3.
    lesson.rules[0].examples = [
      { sentence: "Yes, she doesn't like it.", translation: "Да, ей это не нравится." },
      { sentence: "No, I do like it.", translation: "Нет, мне это нравится." },
    ];

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(/осталось 2 правил/);
  });

  it("выбрасывает commonMistakes, где исправление совпадает с ошибкой", () => {
    const lesson = makeLesson();
    lesson.commonMistakes = [
      {
        mistake: "She go to school.",
        correction: "She go to school.",
        why: "В третьем лице нужен -s.",
      },
    ];

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lesson.commonMistakes).toBeUndefined();
    expect(result.removed.join(" ")).toMatch(/исправление совпадает с ошибкой/);
  });
});

describe("sanitizeGrammarLesson: валидный урок", () => {
  it("оставляет корректный урок без изменений", () => {
    const lesson = makeLesson();

    const result = sanitizeGrammarLesson(lesson);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.removed).toEqual([]);
    expect(result.lesson).toEqual(lesson);
  });
});

// ─── F8: согласование формулы с подлежащими ─────────────────────
import {
  formulaAgreementIssue,
  formulaLooksLikeProse,
  sanitizeGrammarLesson,
} from "@/lib/lessonQuality";

describe("formulaAgreementIssue (F8)", () => {
  it("ловит are после singular-местоимений", () => {
    expect(formulaAgreementIssue("I/He/She/We/They are going to + verb")).toContain(
      "не согласуется",
    );
    expect(formulaAgreementIssue("He are ready")).toContain("не согласуется");
  });

  it("принимает корректные формулы", () => {
    expect(formulaAgreementIssue("Subject + am/is/are + going to + verb")).toBeNull();
    expect(formulaAgreementIssue("He/She/It + is + verb-ing")).toBeNull();
    expect(formulaAgreementIssue("We/You/They + are + verb-ing")).toBeNull();
    expect(formulaAgreementIssue("I + am + ready")).toBeNull();
  });
});

describe("formulaLooksLikeProse (F8)", () => {
  it("ловит подмену формулы описанием употребления", () => {
    expect(
      formulaLooksLikeProse(
        "Present Perfect Simple — без указания времени (например, 'I have seen him') vs. Present Perfect Continuous — с указанием продолжительности",
      ),
    ).toBe(true);
    expect(formulaLooksLikeProse("Simple — часто без артиклей, Continuous — с артиклём")).toBe(
      true,
    );
  });

  it("принимает курированные формулы с русскими метапеременными", () => {
    expect(formulaLooksLikeProse("Subject + V2 (-ed) — для всех лиц и чисел")).toBe(false);
    expect(formulaLooksLikeProse("Did + subject + начальная форма?")).toBe(false);
    expect(formulaLooksLikeProse("Subject + have/has + past participle")).toBe(false);
  });
});
