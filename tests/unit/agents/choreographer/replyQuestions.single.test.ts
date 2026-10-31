import { describe, expect, it } from "vitest";
import { enforceSingleQuestion } from "@/agents/choreographer/replyQuestions";

/**
 * ЖЕЛАЕМОЕ поведение пост-фильтра реплики `chat` по пересобранному контракту
 * AC-9/AC-13 (rework-3). Наблюдаемый инвариант ЯЗЫКОНЕЗАВИСИМ (Emma смешивает
 * языки) и при этом НИЧЕГО НЕ УДАЛЯЕТ:
 *
 *  1. сохраняемый вопрос = последний вопрос ≥4 слов с признаком задания
 *     (англ.: wh-слово или инверсия вспомогательного; рус.: вопросительное
 *     слово или частица «ли») → иначе последний вопрос ≥4 слов → иначе, если
 *     все вопросы короче 4 слов, «?» не остаётся ни у одного;
 *  2. прочие вопросы вопросом не остаются, но ТЕКСТ СОХРАНЯЕТСЯ: предложение
 *     демотируется («?» → «.»), у вопроса-уточнения в скобках «?» убирается
 *     внутрь скобок, текст остаётся;
 *  3. ничего не удаляется; результат тримится, двойные пробелы схлопываются;
 *  4. языковых ветвлений «пропустить/не пропустить» нет — алгоритм один.
 *
 * Требование «риторика удаляется целиком» СНЯТО контрактом: демотированный
 * вопрос-задание читается как утверждение — это цена за гарантию «текст не
 * теряется» (validation-3: удаление русских вопросов давало реплики 10 и
 * 0 символов).
 */

/**
 * Цитаты реплики. Апостроф считается кавычкой ТОЛЬКО когда не примыкает к
 * букве: `what's … you've`, `isn't`, `don't` — это сокращения, а не цитаты.
 * Наивная маска `/[«“"']…[»”"']/` съедала `what's one small thing you've`
 * целиком и портила САМ текст ожидания, а не текст продукта (validation-4).
 */
const QUOTED = /«[^»]{0,120}»|“[^”]{0,120}”|"[^"]{0,120}"|(?<!\w)'[^']{0,120}'(?!\w)/g;

/** Вопросы реплики: предложения вне кавычек, оканчивающиеся на «?». */
function questions(reply: string): string[] {
  return reply
    .replace(QUOTED, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.endsWith("?"));
}

/** Сколько «?» осталось вне кавычек — наблюдаемый критерий AC-9. */
function marks(reply: string): number {
  return (reply.replace(QUOTED, " ").match(/\?/g) ?? []).length;
}

/** Каждое предложение входа должно найтись в выходе (текст не теряется). */
function wordsOf(sentence: string): string[] {
  return sentence
    .replace(/[?!.,:;"'()«»]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

/** Каждое не-вопросное предложение входа присутствует в выходе. */
function expectStatementsPreserved(inp: string, out: string): void {
  for (const s of inp.split(/(?<=[.!?])\s+/)) {
    const t = s.trim();
    if (t.length === 0 || t.endsWith("?")) continue;
    for (const w of wordsOf(t)) expect(out.toLowerCase()).toContain(w);
  }
}

describe("enforceSingleQuestion: приоритет сохраняемого вопроса", () => {
  it("последний вопрос-задание с маркером побеждает более ранний и более позднюю риторику", () => {
    const inp =
      "And honestly, the best part? You already survived the airport chaos in Beijing. " +
      "So, what's one small thing you've tried with your English lately? The one that felt easiest?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out), `вопросов не один: «${out}»`).toHaveLength(1);
    expect(questions(out)[0]).toContain("what's one small thing you've tried with your English");
    expect(questions(out)[0]).not.toContain("The one that felt easiest");
  });

  it("приоритет маркера работает и в обратную сторону: поздняя риторика не вытесняет раннее задание", () => {
    const inp = "So, what's one small thing you've tried with your English lately? The best part?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out)).toHaveLength(1);
    expect(questions(out)[0]).toContain("what's one small thing you've tried with your English");
  });

  it("русский вопрос с частицей «ли» — маркер задания, а не риторика", () => {
    const inp = "Интересно. А ты говорил по-английски, когда стеснялся ошибки?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out)).toHaveLength(1);
    expect(questions(out)[0]).toContain("стеснялся ошибки");
  });

  it("русский вопрос с вопросительным словом — тоже маркер задания", () => {
    const inp = "Хорошо. Что ты делал, когда не знал, что сказать?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out)).toHaveLength(1);
    expect(questions(out)[0]).toContain("Что ты делал");
  });

  it("фолбэк: если маркера нет — остаётся последний вопрос ≥4 слов (без маркера)", () => {
    // Ни wh-слова, ни инверсии, ни «ли» — выбирать нечего, вопрос не выдумывается.
    const inp = "Nice trip, honestly. You survived the gate and the flight both?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out)).toHaveLength(1);
    expect(questions(out)[0]).toBe("You survived the gate and the flight both?");
  });

  it("все вопросы короче 4 слов → «?» не остаётся ни у одного, текст сохранён", () => {
    const out = enforceSingleQuestion("Really? And then? The best part?");

    expect(marks(out), `«?» остались: «${out}»`).toBe(0);
    for (const w of ["really", "then", "best part"]) expect(out.toLowerCase()).toContain(w);
  });

  it("смешанный случай: короткие риторики демотируются, длинное задание остаётся", () => {
    const inp = "Huh? Right? So what did you actually say to her at the gate?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out)).toHaveLength(1);
    expect(questions(out)[0]).toContain("what did you actually say to her at the gate");
    for (const w of ["huh", "right"]) expect(out.toLowerCase()).toContain(w);
  });
});

describe("enforceSingleQuestion: демоция лишних вопросов сохраняет текст", () => {
  it("раннее задание демотируется в утверждение, позднее остаётся", () => {
    const inp = "What did you end up doing on that trip, really? Where did you stay in the end?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out)).toHaveLength(1);
    expect(out).toContain("What did you end up doing on that trip, really.");
    expect(out).toContain("Where did you stay in the end?");
    expect(marks(out)).toBe(1);
  });

  it("риторика ≥4 слов НЕ удаляется — она становится утверждением", () => {
    const inp =
      "Your last trip sounds amazing. What did you try there in Chinese last summer? The best part?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out)).toHaveLength(1);
    expect(out).toContain("The best part."); // демотировано, а не выброшено
    expect(out).toContain("Your last trip sounds amazing.");
    expect(marks(out)).toBe(1);
  });

  it("вопрос-уточнение в скобках: «?» убирается внутрь скобок, текст остаётся", () => {
    const inp =
      "Honestly, that trip changed a lot. So, what's one small thing you've tried about it lately? (Like a phrase, a mistake, or a moment?)";
    const out = enforceSingleQuestion(inp);

    expect(marks(out), `«?» вне цитат должен быть ровно один: «${out}»`).toBe(1);
    expect(out).toContain("Like a phrase, a mistake, or a moment"); // текст уточнения сохранён
    expect(out).not.toContain("moment?");
  });

  it("скобочный вопрос не вытесняет настоящее задание", () => {
    const out = enforceSingleQuestion("So how did it go? (Right?)");

    expect(questions(out)).toHaveLength(1);
    expect(questions(out)[0]).toContain("how did it go");
    expect(out.toLowerCase()).toContain("right");
  });

  it("каждое не-вопросное предложение входа присутствует в выходе", () => {
    const inp =
      "That sounds exciting! I went to Vilnius last year. So, what would you try there next time?";
    const out = enforceSingleQuestion(inp);

    expectStatementsPreserved(inp, out);
    expect(out).toContain("That sounds exciting!");
    expect(out).toContain("I went to Vilnius last year.");
  });

  it("апострофы в сокращениях (what's / you've / isn't) не маскируются как цитаты", () => {
    // Регресс: наивная маска кавычек `[«“"']…[»”"']` съедает `what's … you've`.
    // AC-9 «текст не теряется» — в выходе обязаны быть все слова входа.
    const inp = "So, what's one small thing you've tried with your English lately? The best part?";
    const out = enforceSingleQuestion(inp);

    expect(out).toContain("what's one small thing you've tried with your English lately?");
    expect(out).toContain("The best part.");
    const lower = out.toLowerCase();
    for (const w of wordsOf(inp)) if (w.length > 3) expect(lower).toContain(w);
  });

  it("демотированный вопрос сохраняет все свои слова", () => {
    const inp = "You did it! Tell me about your best trip? How did it feel?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out)).toHaveLength(1);
    expect(out).toContain("Tell me about your best trip.");
    // wordsOf() приводит к нижнему регистру — сравниваем тоже без регистра.
    const lower = out.toLowerCase();
    for (const w of wordsOf("Tell me about your best trip?")) expect(lower).toContain(w);
  });
});

describe("enforceSingleQuestion: живая таблица кейсов обоих языков", () => {
  const cases: Array<{ name: string; inp: string; keep: string }> = [
    {
      name: "live-факт validation-3: один вопрос по-русски — реплика не меняется",
      inp: "Ок, понял. Так что ты когда-нибудь пробовал что-то необычное, например, спросить что-то в незнакомом языке, не боясь ошибиться?",
      keep: "спросить что-то в незнакомом языке, не боясь ошибиться?",
    },
    {
      name: "live-факт validation-3: русская реплика с двумя вопросами — остаётся один «?»",
      inp: "Классно, что ты заговорил. Что тебе помогло раньше всего? Как ты почувствовал себя в первый раз?",
      keep: "Как ты почувствовал себя в первый раз?",
    },
    {
      name: "русский: риторика + задание",
      inp: "Отличная история. Какой самый сложный момент был?",
      keep: "Какой самый сложный момент был?",
    },
    {
      name: "русский: скобочное уточнение",
      inp: "Звучит интересно. Расскажешь подробнее про первый разговор? (С кем и о чём?)",
      keep: "Расскажешь подробнее про первый разговор?",
    },
    {
      name: "английский: риторика + задание",
      inp: "Sounds great. What did you say to her at the gate? The best part?",
      keep: "What did you say to her at the gate?",
    },
    {
      name: "английский: инверсия вспомогательного как маркер",
      inp: "Wow. Could you try that phrase with a colleague tomorrow? Really?",
      keep: "Could you try that phrase with a colleague tomorrow?",
    },
  ];

  for (const { name, inp, keep } of cases) {
    it(name, () => {
      const out = enforceSingleQuestion(inp);

      expect(questions(out), `вопросов не один: «${out}»`).toHaveLength(1);
      expect(marks(out), `«?» вне цитат должен быть ровно один: «${out}»`).toBe(1);
      expect(out, `сохранён не тот вопрос: «${out}»`).toContain(keep);
      expectStatementsPreserved(inp, out);
      expect(out.trim(), "реплика не пустая").not.toBe("");
    });
  }

  it("смешанная реплика (русский текст + английский вопрос) — тот же алгоритм", () => {
    const inp = "Окей, классно. What did you end up doing on that trip?";
    const out = enforceSingleQuestion(inp);

    expect(questions(out)).toHaveLength(1);
    expect(questions(out)[0]).toContain("What did you end up doing on that trip");
    expect(out).toContain("Окей, классно.");
  });

  it("текст без вопросов не изменяется", () => {
    const text = "Oh, I went to Vilnius last year — the old town was lovely.\n**Nice.**";
    expect(enforceSingleQuestion(text)).toBe(text);
  });

  it("одиночное задание не трогается", () => {
    const text = "That sounds exciting! So, what's one small thing you'd try next time?";
    expect(enforceSingleQuestion(text)).toBe(text);
  });

  it("фраза ученика в кавычках с «?» не считается вопросом и не трогается", () => {
    const inp =
      'She just said "Where are we going?" and left. So what did you answer her in the end that day?';
    expect(enforceSingleQuestion(inp)).toBe(inp);
  });

  it("кириллица в кавычках внутри английской реплики не ломает демоцию", () => {
    // Внешний вопрос — «The best part?» (3 слова) → по контракту keeper'а нет,
    // «?» вне цитат не остаётся (AC-13: иначе 0 «?»). Цитата не редактируется.
    const inp = "You asked «Где ближайший магазин?» and moved on. The best part?";
    const out = enforceSingleQuestion(inp);

    expect(marks(out), `«?» вне цитат: «${out}»`).toBe(0);
    expect(out).toContain("The best part.");
    expect(out).toContain("Где ближайший магазин?"); // цитата ученика цела
  });

  it("цитата с кириллическим «?» не съедает демоцию внешнего задания", () => {
    const inp =
      "You asked «Где ближайший магазин?» and moved on. So what did you do there afterwards?";
    const out = enforceSingleQuestion(inp);

    expect(marks(out), `«?» вне цитат должен быть ровно один: «${out}»`).toBe(1);
    expect(questions(out)[0]).toContain("So what did you do there afterwards");
    expect(out).toContain("Где ближайший магазин?");
  });

  it("одиночный кириллический гомоглиф в латинской реплике не отключает демоцию", () => {
    // Live-факт rework-3: «local diаlect» с кириллической «а» от 4B-модели.
    const inp = "So what's one small thing you've tried lately on that triр? The best part?";
    const out = enforceSingleQuestion(inp);

    expect(marks(out)).toBe(1);
    expect(questions(out)[0]).toContain("what's one small thing you've tried lately");
    expect(out).toContain("The best part.");
  });
});

describe("enforceSingleQuestion: инварианты результата", () => {
  const inputs = [
    "And honestly, the best part? So, what's one small thing you've tried with your English lately? (Like a phrase?)",
    "Классно, что ты заговорил. Что тебе помогло раньше всего? Как ты почувствовал себя в первый раз?",
    "Sounds great. What did you say to her at the gate? The best part?",
    "Really? And then? The best part?",
    "So how did it go? (Right?)",
    "I went to Vilnius last year and loved it.",
  ];

  for (const inp of inputs) {
    it(`идемпотентность и сохранение текста: «${inp.slice(0, 40)}…»`, () => {
      const once = enforceSingleQuestion(inp);

      // Повторный проход ничего не меняет (f(f(x)) === f(x)).
      expect(enforceSingleQuestion(once)).toBe(once);
      expect(marks(once)).toBeLessThanOrEqual(1);
      expect(once).toBe(once.trim());
      expect(once, "остались двойные пробелы").not.toMatch(/[^\S\n]{2}/);
      expect(once, "пустая реплика").not.toBe("");
      expectStatementsPreserved(inp, once);
      for (const w of wordsOf(inp.replace(QUOTED, " "))) {
        if (w.length > 3) expect(once.toLowerCase()).toContain(w);
      }
    });
  }
});
