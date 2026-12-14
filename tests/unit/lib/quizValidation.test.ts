import { describe, expect, it } from "vitest";
import { MIN_VALID_QUIZ_QUESTIONS, sanitizeQuizQuestions } from "@/lib/quizValidation";
import type { QuizQuestion } from "@/types/quiz";

const question = (overrides: Partial<QuizQuestion> = {}): QuizQuestion => ({
  question: "She ___ to school every day.",
  options: ["goes", "go", "going", "gone"],
  correctIndex: 0,
  explanation: "С he/she/it в Present Simple глагол получает -s: she goes.",
  ...overrides,
});

const validQuiz = (): QuizQuestion[] =>
  Array.from({ length: 10 }, (_, index) =>
    question({ question: `Item ${index + 1}: She ___ to school every day.` }),
  );

/**
 * Проверяет семантическую эквивалентность: тот же правильный ответ,
 * те же варианты (в любом порядке), тот же вопрос и объяснение.
 */
function expectSemanticallyEqual(actual: QuizQuestion[], expected: QuizQuestion[]) {
  expect(actual).toHaveLength(expected.length);
  for (let i = 0; i < actual.length; i++) {
    const a = actual[i];
    const e = expected[i];
    expect(a.question).toBe(e.question);
    expect(a.explanation).toBe(e.explanation);
    // Варианты могут быть перемешаны, но набор должен совпадать
    expect(new Set(a.options)).toEqual(new Set(e.options));
    // Правильный ответ должен указывать на тот же текст
    expect(a.options[a.correctIndex]).toBe(e.options[e.correctIndex]);
  }
}

describe("sanitizeQuizQuestions (AC-F5-1)", () => {
  it("отбрасывает вопрос с дублирующимися вариантами (после пунктуации и регистра)", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({ options: ["goes", "Goes!", "go", "gone"] }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toMatch(/дубль варианта/);
  });

  it("отбрасывает вопрос, где не ровно 4 варианта, и пустые варианты", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({ options: ["goes", "go", "going"] }),
      question({ question: "Another one.", options: ["goes", "   ", "going", "gone"] }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected.map((item) => item.reason)).toEqual(["не 4 варианта", "пустой вариант"]);
  });

  it("отбрасывает дробный, отрицательный и выходящий за диапазон correctIndex", () => {
    const { questions } = sanitizeQuizQuestions([
      question({ correctIndex: 1.5 }),
      question({ question: "Second.", correctIndex: -1 }),
      question({ question: "Third.", correctIndex: 4 }),
    ]);

    expect(questions).toHaveLength(0);
  });

  it("отбрасывает нормализованный дубль вопроса", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question(),
      question({ question: "she ___ to school every day?" }),
    ]);

    expect(questions).toHaveLength(1);
    expect(rejected[0].reason).toBe("дубль вопроса");
  });

  it("отбрасывает варианты all/none of the above и «все вышеперечисленное»", () => {
    const { questions } = sanitizeQuizQuestions([
      question({ options: ["goes", "go", "going", "None of the above."] }),
      question({ question: "Second.", options: ["goes", "go", "All of the above", "gone"] }),
      question({
        question: "Third.",
        options: ["goes", "go", "going", "Все вышеперечисленное"],
      }),
    ]);

    expect(questions).toHaveLength(0);
  });

  it("отбрасывает противоречивые short answers в объяснении и вопросе", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({ explanation: "Правильно: Yes, she doesn't." }),
      question({ question: "No, she does — верно?", explanation: "Короткий ответ выше." }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected.every((item) => item.reason === "противоречивый короткий ответ")).toBe(true);
  });

  it("принимает согласованные short answers", () => {
    const { questions } = sanitizeQuizQuestions([
      question({ explanation: "Короткий ответ: Yes, she does. Полный: she goes to school." }),
      question({
        question: "Second: she ___ to school every day.",
        explanation: "Короткий ответ: No, she doesn't. Полный: she does not go.",
      }),
    ]);

    expect(questions).toHaveLength(2);
  });

  it("принимает валидный квиз целиком (семантически эквивалентен после shuffle)", () => {
    const quiz = validQuiz();
    const { questions, rejected } = sanitizeQuizQuestions(quiz);

    expect(rejected).toEqual([]);
    expect(questions).toHaveLength(10);
    expectSemanticallyEqual(questions, quiz);
    expect(questions.length).toBeGreaterThanOrEqual(MIN_VALID_QUIZ_QUESTIONS);
  });

  it("сохраняет 8 валидных вопросов из 10", () => {
    const quiz = validQuiz();
    quiz[3] = question({ question: "Bad one.", options: ["goes", "goes", "going", "gone"] });
    quiz[7] = question({ question: "Bad two.", explanation: "Да." });

    const { questions, rejected } = sanitizeQuizQuestions(quiz);

    expect(questions).toHaveLength(8);
    expect(rejected).toHaveLength(2);
    expect(questions.length).toBeGreaterThanOrEqual(MIN_VALID_QUIZ_QUESTIONS);
  });

  it("отбрасывает объяснение короче 10 символов или повторяющее вопрос", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({ explanation: "Так надо." }),
      question({ explanation: "She ___ to school every day." }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected.map((item) => item.reason)).toEqual([
      "слишком короткое объяснение",
      "объяснение повторяет вопрос",
    ]);
  });

  // ─── F6: Новые проверки ───

  it("отбрасывает тавтологию: ответ повторяет вопрос", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question: "What does 'I stayed at the hotel' mean?",
        options: ["I stayed at the hotel", "I left the hotel", "I booked a room", "I checked out"],
        correctIndex: 0,
        explanation: "Фраза означает, что человек остался в отеле.",
      }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toMatch(/тавтология/);
  });

  it("отбрасывает вопрос на русском для grammar-квиза", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question: "Что нужно сделать, если вы приехали в аэропорт?",
        options: ["Запросите направления", "Найдите терминал", "Проверьте багаж", "Купите билет"],
        correctIndex: 0,
        explanation: "Нужно запросить направления в аэропорту.",
      }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toMatch(/вопрос на русском/);
  });

  it("очищает двойную букву из вариантов: 'a) has worked' → 'has worked'", () => {
    const { questions } = sanitizeQuizQuestions([
      question({
        question: "Choose the correct form: She ___ on this project for three years.",
        options: ["a) has worked", "b) has been working", "c) worked", "d) is working"],
        correctIndex: 1,
        explanation: "Present Perfect Continuous подчёркивает длительность действия.",
      }),
    ]);

    expect(questions).toHaveLength(1);
    expect(new Set(questions[0].options)).toEqual(
      new Set(["has worked", "has been working", "worked", "is working"]),
    );
    // correctIndex может измениться после shuffle, но правильный ответ должен быть "has been working"
    expect(questions[0].options[questions[0].correctIndex]).toBe("has been working");
  });

  // ─── F6.1: ложноположительные классы, найденные в живом прогоне (run2) ───

  it("не считает тавтологией situation-matching: условие-ситуация и paraphrase-ответ", () => {
    // Из прогона: «She has finished her report…» + опция «She has just finished it» —
    // совпадение лексики легально, это не тавтология.
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question: "She has finished her report. The meeting is about to start.",
        options: [
          "She has been writing it for hours",
          "She has just finished it",
          "She has not started yet",
          "She was finishing it slowly",
        ],
        correctIndex: 1,
        explanation: "Пример завершённого действия с результатом в настоящем.",
      }),
    ]);

    expect(rejected).toEqual([]);
    expect(questions).toHaveLength(1);
  });

  it("не считает тавтологией correction-задание (ответ содержит условие по замыслу)", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question: "Correct the mistake: 'They have been playing tennis since two hours.'",
        options: [
          "They have been playing tennis for two hours",
          "They have played tennis since two hours",
          "They are playing tennis for two hours",
          "They played tennis two hours",
        ],
        correctIndex: 0,
        explanation: "Период длительности требует for, а не since.",
      }),
    ]);

    expect(rejected).toEqual([]);
    expect(questions).toHaveLength(1);
  });

  it("ловит настоящую тавтологию в meaning-вопросе с кавычками", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question: "What does the phrase 'I stayed at the hotel' mean?",
        options: ["I stayed at the hotel", "I left the hotel", "I booked a room", "I checked out"],
        correctIndex: 0,
        explanation: "Дословное повторение условия не является объяснением.",
      }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toMatch(/тавтология/);
  });

  it("не отбраковывает translate-задание с русским исходником в кавычках", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question: "Translate into English: 'Я жду этого уже три часа.'",
        options: [
          "I have been waiting for it for three hours",
          "I wait it since three hours",
          "I am waiting it from three hours",
          "I have waited it three hours ago",
        ],
        correctIndex: 0,
        explanation: "Длительность до момента речи — Present Perfect Continuous + for.",
      }),
    ]);

    expect(rejected).toEqual([]);
    expect(questions).toHaveLength(1);
  });

  it("shuffle распределяет правильные ответы по разным позициям", () => {
    // Все вопросы с correctIndex=0 — после shuffle должны распределиться
    const quiz = Array.from({ length: 20 }, (_, i) =>
      question({ question: `Shuffle test ${i + 1}: She ___ to school.` }),
    );
    const { questions } = sanitizeQuizQuestions(quiz);

    const positions = questions.map((q) => q.correctIndex);
    const uniquePositions = new Set(positions);
    // С 20 вопросами все 4 позиции должны использоваться
    expect(uniquePositions.size).toBeGreaterThanOrEqual(3);
  });
});

describe("sanitizeQuizQuestions: контракт принятых вопросов (AC-F5-2)", () => {
  it("у каждого принятого вопроса 4 варианта, один correctIndex и объяснение", () => {
    const quiz = validQuiz();
    quiz[0] = question({ explanation: "No, she does." });

    const { questions } = sanitizeQuizQuestions(quiz);

    expect(questions).toHaveLength(9);
    for (const item of questions) {
      expect(item.options).toHaveLength(4);
      expect(Number.isInteger(item.correctIndex)).toBe(true);
      expect(item.correctIndex).toBeGreaterThanOrEqual(0);
      expect(item.correctIndex).toBeLessThanOrEqual(3);
      expect(item.explanation.trim().length).toBeGreaterThanOrEqual(10);
      expect(item.explanation).not.toBe(item.question);
    }
  });
});

// ─── F8 (roadmap quality): объяснения, двусмысленность, дубли, scope ────────
describe("sanitizeQuizQuestions: шаблон объяснения (F8)", () => {
  it("переписывает «Правильный ответ — X» в живое объяснение с вариантом", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question: "She ___ her homework already.",
        options: ["has finished", "finishes", "finish", "finished"],
        correctIndex: 0,
        explanation:
          "Правильный ответ — has finished. Действие завершено, а результат важен сейчас.",
      }),
    ]);

    expect(rejected).toHaveLength(0);
    expect(questions).toHaveLength(1);
    const explanation = questions[0].explanation;
    expect(explanation).not.toMatch(/^Правильный ответ/iu);
    expect(explanation).toContain("has finished");
    expect(explanation).toMatch(/завершено/);
  });

  it("переписывает английский шаблон «Correct answer:»", () => {
    const { questions } = sanitizeQuizQuestions([
      question({
        question: "She ___ her homework already.",
        options: ["has finished", "finishes", "finish", "finished"],
        correctIndex: 0,
        explanation: "Correct answer: has finished. Действие завершено к настоящему моменту.",
      }),
    ]);

    expect(questions).toHaveLength(1);
    expect(questions[0].explanation).not.toMatch(/^Correct answer/iu);
    expect(questions[0].explanation).toContain("has finished");
  });

  it("отбрасывает объяснение не на русском", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question: "She ___ her homework already.",
        options: ["has finished", "finishes", "finish", "finished"],
        correctIndex: 0,
        explanation: "This phrase is polite and directly asks for the location information.",
      }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toBe("объяснение не на русском");
  });
});

describe("sanitizeQuizQuestions: единственный правильный ответ (F8)", () => {
  it("отбрасывает вопрос, где дистрактор — верный ответ плюс уточнение времени", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question: "Which option correctly uses the Present Perfect Continuous?",
        options: [
          "I have been reading for a long time",
          "I have been reading",
          "I have read",
          "I read",
        ],
        correctIndex: 1,
        explanation:
          "I have been reading — длительное действие, которое началось раньше и продолжается.",
      }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toContain("второй вариант тоже верен");
  });

  it("не трогает вопрос, где длинный вариант неверен (yesterday с Present Perfect)", () => {
    const { questions } = sanitizeQuizQuestions([
      question({
        question: "Which sentence is grammatically correct?",
        options: [
          "I have been reading yesterday",
          "I have been reading",
          "I has been reading",
          "I have reading",
        ],
        correctIndex: 1,
        explanation:
          "I have been reading — верно: с Present Perfect Continuous нельзя использовать yesterday.",
      }),
    ]);

    expect(questions).toHaveLength(1);
  });

  it("отбрасывает «Which sentence…» с формой вместо предложения", () => {
    const { rejected } = sanitizeQuizQuestions([
      question({
        question: "Which sentence correctly describes someone who has just finished a task?",
        options: ["has finished", "She has been working", "She has worked", "She works"],
        correctIndex: 0,
        explanation:
          "has finished — это форма Present Perfect Simple, но в варианте нет предложения.",
      }),
    ]);

    expect(rejected[0].reason).toContain("не предложение");
  });
});

describe("sanitizeQuizQuestions: дубли формулировок (F8)", () => {
  it("отбрасывает тот же вопрос другими словами", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question:
          "Which option correctly uses the Present Perfect Continuous to describe an action that started in the past?",
        options: ["has been waiting", "has waited", "waits", "waited"],
        correctIndex: 0,
        explanation:
          "«has been waiting» — Present Perfect Continuous: действие началось раньше и продолжается.",
      }),
      question({
        question:
          "Which option correctly uses the Present Perfect Continuous to describe an action starting in the past?",
        options: ["has been reading", "has read", "reads", "read"],
        correctIndex: 0,
        explanation:
          "«has been reading» — Present Perfect Continuous: действие началось раньше и продолжается.",
      }),
    ]);

    expect(questions).toHaveLength(1);
    expect(rejected[0].reason).toContain("похожий вопрос");
  });

  it("не считает дублем переводы разных предложений в одинаковой формулировке", () => {
    const { questions } = sanitizeQuizQuestions([
      question({
        question: "What does 'She has been reading the book' mean?",
        options: [
          "Она читает книгу уже какое-то время",
          "Она прочитала книгу",
          "Она будет читать книгу",
          "Она читала книгу вчера",
        ],
        correctIndex: 0,
        explanation:
          "Present Perfect Continuous передаёт длительность: она начала читать и продолжает.",
      }),
      question({
        question: "What does 'He has been waiting for you' mean?",
        options: [
          "Он ждёт тебя уже какое-то время",
          "Он подождал тебя",
          "Он будет ждать тебя",
          "Он ждал тебя вчера",
        ],
        correctIndex: 0,
        explanation:
          "Present Perfect Continuous передаёт длительность: он начал ждать и продолжает.",
      }),
    ]);

    expect(questions).toHaveLength(2);
  });
});

describe("sanitizeQuizQuestions: scope юнита (F8)", () => {
  const scope = {
    material:
      "Present Perfect Simple: Subject + have/has + past participle. She has finished her homework. " +
      "They have lived in Moscow for five years. Present Perfect Continuous: have/has been + verb-ing. " +
      "He has been working on the project all morning.",
  };

  it("отбрасывает вопрос про to be в юните Present Perfect", () => {
    const { questions, rejected } = sanitizeQuizQuestions(
      [
        question({
          question: "___ you ready for the lesson?",
          options: ["Are", "Is", "Am", "Be"],
          correctIndex: 0,
          explanation: "С местоимением you используется are: это вопрос о состоянии.",
        }),
      ],
      scope,
    );

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toContain("вне материала юнита");
  });

  it("принимает вопрос по материалу юнита", () => {
    const { questions } = sanitizeQuizQuestions(
      [
        question({
          question: "She ___ her homework already.",
          options: ["has finished", "finishes", "finish", "finished"],
          correctIndex: 0,
          explanation:
            "«has finished» — Present Perfect Simple: действие завершено, результат важен сейчас.",
        }),
      ],
      scope,
    );

    expect(questions).toHaveLength(1);
  });

  it("не применяет scope к meaning-вопросам с пересказом в ответе", () => {
    const { questions } = sanitizeQuizQuestions(
      [
        question({
          question: "What does 'She has been reading the book for two hours' indicate?",
          options: [
            "She started reading and is still reading now",
            "She finished the book yesterday",
            "She will read the book tomorrow",
            "She reads books every day",
          ],
          correctIndex: 0,
          explanation:
            "Present Perfect Continuous показывает, что действие началось два часа назад и продолжается.",
        }),
      ],
      scope,
    );

    expect(questions).toHaveLength(1);
  });
});

describe("sanitizeQuizQuestions: практический квиз — фразы урока (F8)", () => {
  const phrases = [
    "Could you repeat the flight number, please?",
    "I didn't catch that. Could you say it again?",
    "I'd like to check in my suitcase.",
    "Is there a fee for a large suitcase?",
  ];

  it("отбрасывает «что сказать» с другой уместной фразой урока в дистракторах", () => {
    const { questions, rejected } = sanitizeQuizQuestions(
      [
        question({
          question: "What should you say when you did not hear the question?",
          options: [
            "Could you repeat the flight number, please?",
            "I didn't catch that. Could you say it again?",
            "My suitcase is very heavy.",
            "The flight leaves at nine.",
          ],
          correctIndex: 0,
          explanation:
            "«Could you repeat the flight number, please?» — вежливая просьба повторить номер рейса.",
        }),
      ],
      { keyPhrases: phrases },
    );

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toContain("тоже уместная фраза урока");
  });

  it("не трогает «что сказать» с явно неподходящими дистракторами", () => {
    const { questions } = sanitizeQuizQuestions(
      [
        question({
          question: "What should you say when you did not hear the question?",
          options: [
            "Could you repeat the flight number, please?",
            "My suitcase is very heavy.",
            "The flight leaves at nine.",
            "I am from Moscow.",
          ],
          correctIndex: 0,
          explanation:
            "«Could you repeat the flight number, please?» — вежливая просьба повторить номер рейса.",
        }),
      ],
      { keyPhrases: phrases },
    );

    expect(questions).toHaveLength(1);
  });
});

describe("sanitizeQuizQuestions: ответ дословно в условии (F8)", () => {
  it("отбрасывает вопрос, где правильный ответ целиком стоит в стеме", () => {
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        question:
          "Complete the dialogue: 'Where is the baggage counter?' — 'It’s near the gate. Could you please tell me where the baggage check-in counter is?'",
        options: [
          "I'd like to check in my suitcase, please.",
          "I have a checked bag — can I get a boarding pass?",
          "Could you please tell me where the baggage check-in counter is?",
          "Could you repeat that, please?",
        ],
        correctIndex: 2,
        explanation:
          "Фраза повторяет вопрос, который уже был задан, и является логичным продолжением диалога.",
      }),
    ]);

    expect(questions).toHaveLength(0);
    expect(rejected[0].reason).toContain("тавтология");
  });
});

describe("sanitizeQuizQuestions: один пункт не повторяется (F8)", () => {
  it("третий вопрос с тем же правильным ответом отбрасывается", () => {
    const base = {
      options: ["A", "B", "C", "D"],
      correctIndex: 0,
    };
    const { questions, rejected } = sanitizeQuizQuestions([
      question({
        ...base,
        question: "A passenger wants to confirm the bag number. What do they say?",
        options: [
          "Could you please confirm the bag number?",
          "I'd like a coffee.",
          "My suitcase is blue.",
          "Here is my passport.",
        ],
        explanation: "«Could you please confirm the bag number?» — просьба подтвердить номер.",
      }),
      question({
        ...base,
        question: "A passenger checks their bag tag. What do they ask the agent?",
        options: [
          "Could you please confirm the bag number?",
          "I'd like a coffee.",
          "My suitcase is blue.",
          "Here is my passport.",
        ],
        explanation: "«Could you please confirm the bag number?» — просьба подтвердить номер.",
      }),
      question({
        ...base,
        question: "The agent explains the tag. What does the passenger ask next?",
        options: [
          "Could you please confirm the bag number?",
          "I'd like a coffee.",
          "My suitcase is blue.",
          "Here is my passport.",
        ],
        explanation: "«Could you please confirm the bag number?» — просьба подтвердить номер.",
      }),
    ]);

    expect(questions).toHaveLength(2);
    expect(rejected[0].reason).toContain("похожий вопрос");
  });
});

describe("sanitizeQuizQuestions: семантика футурных вопросов (F8)", () => {
  it("отбрасывает «спонтанное решение» с запланированным временем в ответе", () => {
    const { rejected } = sanitizeQuizQuestions([
      question({
        question: "Which sentence shows a spontaneous decision?",
        options: [
          "I will study for the exam tomorrow",
          "I am going to study for the exam tomorrow",
          "I studied for the exam yesterday",
          "I study for the exam every day",
        ],
        correctIndex: 0,
        explanation:
          "«I will study for the exam tomorrow» — will выражает решение, принятое в момент речи.",
      }),
    ]);

    expect(rejected[0].reason).toContain("противоречие");
  });

  it("принимает спонтанное решение без запланированного маркера", () => {
    const { questions } = sanitizeQuizQuestions([
      question({
        question: "Which sentence shows a spontaneous decision?",
        options: [
          "I will help you with that bag",
          "I am going to help you with that bag",
          "I helped you with that bag",
          "I help you with that bag",
        ],
        correctIndex: 0,
        explanation:
          "«I will help you with that bag» — решение принято прямо сейчас, в момент речи.",
      }),
    ]);

    expect(questions).toHaveLength(1);
  });
});

describe("sanitizeQuizQuestions: тавтология в «Which tense is correct» (F8)", () => {
  it("не освобождает вопрос от проверки из-за слова correct в стеме", () => {
    const { rejected } = sanitizeQuizQuestions([
      question({
        question:
          "I have visited three different cities this year. Which tense is correct because the focus is on the result?",
        options: [
          "I have visited three different cities this year.",
          "I visited three different cities this year.",
          "I visit three different cities this year.",
          "I am visiting three different cities this year.",
        ],
        correctIndex: 0,
        explanation:
          "Present Perfect уместен: результат к настоящему важен, а не конкретное время в прошлом.",
      }),
    ]);

    expect(rejected[0].reason).toContain("тавтология");
  });

  it("по-прежнему освобождает настоящее correction-задание", () => {
    const { questions } = sanitizeQuizQuestions([
      question({
        question: "Correct the sentence: 'I has finished my work.'",
        options: [
          "I have finished my work.",
          "I has finished my work.",
          "I had finished my work.",
          "I finishing my work.",
        ],
        correctIndex: 0,
        explanation: "С I используется have: I have finished my work. Форма has — для he/she/it.",
      }),
    ]);

    expect(questions).toHaveLength(1);
  });
});
