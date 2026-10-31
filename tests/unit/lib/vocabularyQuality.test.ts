import { describe, it, expect } from "vitest";
import { MIN_VALID_VOCABULARY_WORDS, sanitizeVocabulary } from "@/lib/vocabularyQuality";

// Валидных карточек 8: порог AC-F7-2 (≥8 слов в уроке), контекст не
// передаётся — релевантность/кросс-тенс проверяются в отдельных тестах.
const validWords = [
  {
    word: "deadline",
    partOfSpeech: "noun",
    translation: "крайний срок",
    example: "The deadline is on Friday.",
  },
  {
    word: "reliable",
    partOfSpeech: "adjective",
    translation: "надёжный",
    example: "She is a reliable friend.",
  },
  {
    word: "arrive",
    partOfSpeech: "verb",
    translation: "прибывать",
    example: "We arrive at the station at nine.",
  },
  {
    word: "abroad",
    partOfSpeech: "adverb",
    translation: "за границей",
    example: "They go abroad every summer.",
  },
  {
    word: "journey",
    partOfSpeech: "noun",
    translation: "поездка",
    example: "My journey to work takes an hour.",
  },
  {
    word: "luggage",
    partOfSpeech: "noun",
    translation: "багаж",
    example: "She packs her luggage the night before.",
  },
  {
    word: "crowded",
    partOfSpeech: "adjective",
    translation: "переполненный",
    example: "The train is crowded in the morning.",
  },
  {
    word: "recommend",
    partOfSpeech: "verb",
    translation: "рекомендовать",
    example: "I recommend this hotel to everyone.",
  },
];

/** Контекст Present-урока: тема + текст грамматики. */
const presentContext = {
  topic: "Present Perfect",
  description: "Связь прошлого с настоящим; have/has + V3; маркеры ever, never, just, already, yet",
  text: "Формула: have/has + V3. I have finished the task. She has visited London. I have lost my keys. My journey is long. She packs her luggage. The train is crowded. I recommend this trip.",
};

describe("sanitizeVocabulary: гейт карточек F7", () => {
  it("выбрасывает грамматические ярлыки вместо слов", () => {
    const result = sanitizeVocabulary([
      { word: "do not", partOfSpeech: "verb", translation: "не", example: "I do not play." },
      {
        word: "negative sentence",
        partOfSpeech: "noun",
        translation: "отрицательное предложение",
        example: "A negative sentence has not.",
      },
      {
        word: "subject + does not + verb",
        partOfSpeech: "phrase",
        translation: "подлежащее и глагол",
        example: "Subject + does not + verb.",
      },
      ...validWords,
    ]);

    expect(result.words).toEqual(validWords);
    expect(result.removed).toHaveLength(3);
    expect(result.ok).toBe(true);
  });

  it("выбрасывает карточку, пример которой не содержит слово", () => {
    const result = sanitizeVocabulary([
      {
        word: "situation",
        partOfSpeech: "noun",
        translation: "ситуация",
        example: "He never goes to the park.",
      },
      ...validWords,
    ]);

    expect(result.words.map((w) => w.word)).not.toContain("situation");
    expect(result.removed.join(" ")).toContain("situation");
  });

  it("выбрасывает карточку, пример которой написан по-русски", () => {
    const result = sanitizeVocabulary([
      {
        word: "situation",
        partOfSpeech: "noun",
        translation: "ситуация",
        example: "My situation — моя ситуация.",
      },
      ...validWords,
    ]);

    expect(result.words.map((w) => w.word)).not.toContain("situation");
  });

  it("выбрасывает карточку, перевод которой без кириллицы", () => {
    const result = sanitizeVocabulary([
      {
        word: "situation",
        partOfSpeech: "noun",
        translation: "situation",
        example: "My situation is difficult.",
      },
      ...validWords,
    ]);

    expect(result.words.map((w) => w.word)).not.toContain("situation");
  });

  it("выбрасывает дубль слова с учётом регистра", () => {
    const result = sanitizeVocabulary([
      ...validWords,
      {
        word: "Deadline",
        partOfSpeech: "noun",
        translation: "срок",
        example: "The deadline is near.",
      },
    ]);

    expect(result.words).toHaveLength(validWords.length);
    expect(result.removed.join(" ")).toContain("дубль");
  });

  it("принимает словоформу: play в примере plays", () => {
    const result = sanitizeVocabulary([
      ...validWords,
      {
        word: "play",
        partOfSpeech: "verb",
        translation: "играть",
        example: "She plays football every Sunday.",
      },
    ]);

    expect(result.words.map((w) => w.word)).toContain("play");
  });

  it("принимает фразу check in с дефисом в примере", () => {
    const result = sanitizeVocabulary([
      ...validWords,
      {
        word: "check in",
        partOfSpeech: "phrase",
        translation: "регистрироваться",
        example: "We check-in at the hotel at noon.",
      },
    ]);

    expect(result.words.map((w) => w.word)).toContain("check in");
  });

  it("выбрасывает служебные слова: артикли, am — я, did", () => {
    const result = sanitizeVocabulary([
      {
        word: "the",
        partOfSpeech: "noun",
        translation: "определённый артикль",
        example: "The book is here.",
      },
      {
        word: "a",
        partOfSpeech: "noun",
        translation: "неопределённый артикль",
        example: "I have a book.",
      },
      { word: "am", partOfSpeech: "verb", translation: "я", example: "I am a student." },
      { word: "did", partOfSpeech: "verb", translation: "делал", example: "I did my homework." },
      { word: "was", partOfSpeech: "verb", translation: "был", example: "He was at home." },
      ...validWords,
    ]);

    expect(result.words).toEqual(validWords);
    expect(result.removed.join(" ")).toContain("am");
    expect(result.removed.join(" ")).toContain("did");
  });

  it("не отбрасывает служебные слова внутри фразы из 2+ слов", () => {
    const result = sanitizeVocabulary([
      ...validWords,
      {
        word: "a lot of",
        partOfSpeech: "phrase",
        translation: "много",
        example: "She has a lot of experience.",
      },
    ]);

    expect(result.words.map((w) => w.word)).toContain("a lot of");
  });

  it("дедуп по лемме: walk/walks/walking/walked — одна карточка", () => {
    const result = sanitizeVocabulary([
      ...validWords,
      {
        word: "walks",
        partOfSpeech: "verb",
        translation: "гуляет",
        example: "She walks in the park daily.",
      },
      {
        word: "walking",
        partOfSpeech: "verb",
        translation: "гуляя",
        example: "He is walking to school now.",
      },
      {
        word: "walked",
        partOfSpeech: "verb",
        translation: "гулял",
        example: "They walked along the river.",
      },
      {
        word: "walk",
        partOfSpeech: "verb",
        translation: "гулять",
        example: "I walk to work every day.",
      },
    ]);

    const walks = result.words.filter((w) => /^walk/.test(w.word));
    expect(walks).toHaveLength(1);
  });

  it("дедуп по лемме: child и children — одна карточка", () => {
    const result = sanitizeVocabulary([
      ...validWords,
      {
        word: "children",
        partOfSpeech: "noun",
        translation: "дети",
        example: "Children love fairy tales.",
      },
      {
        word: "child",
        partOfSpeech: "noun",
        translation: "ребёнок",
        example: "The child is sleeping.",
      },
    ]);

    const child = result.words.filter((w) => w.word === "child" || w.word === "children");
    expect(child).toHaveLength(1);
    expect(result.removed.join(" ")).toContain("дубль");
  });

  it("отбрасывает известные baseline-пары: chicken — говядина", () => {
    const result = sanitizeVocabulary([
      {
        word: "chicken",
        partOfSpeech: "noun",
        translation: "говядина",
        example: "Chicken is cooked in the oven.",
      },
      ...validWords,
    ]);

    expect(result.words.map((w) => w.word)).not.toContain("chicken");
    expect(result.removed.join(" ")).toContain("chicken");
    expect(result.ok).toBe(true);
  });

  it("obrezaет пробелы и возвращает ok:false, когда валидных слов меньше порога", () => {
    const result = sanitizeVocabulary([
      {
        word: "  deadline  ",
        partOfSpeech: "noun",
        translation: "  крайний срок  ",
        example: "The deadline is on Friday.",
      },
      ...validWords.slice(1, 4),
      {
        word: "not",
        partOfSpeech: "adverb",
        translation: "не",
        example: "I do not play football.",
      },
    ]);

    expect(result.ok).toBe(false);
    expect(result.words).toHaveLength(4);
    expect(result.words[0]?.word).toBe("deadline");
    expect(result.reason).toContain(`нужно ≥${MIN_VALID_VOCABULARY_WORDS}`);
  });
});

describe("sanitizeVocabulary: контекст урока (F7 — релевантность и кросс-тенс)", () => {
  it("отбрасывает слово не из урока с переданным контекстом", () => {
    const result = sanitizeVocabulary(
      [
        {
          word: "football",
          partOfSpeech: "noun",
          translation: "футбол",
          example: "He plays football daily.",
        },
        {
          word: "already",
          partOfSpeech: "adverb",
          translation: "уже",
          example: "I have already finished.",
        },
        {
          word: "visit",
          partOfSpeech: "verb",
          translation: "посещать",
          example: "She has visited London.",
        },
        {
          word: "finish",
          partOfSpeech: "verb",
          translation: "заканчивать",
          example: "We have finished it.",
        },
        {
          word: "lost",
          partOfSpeech: "noun",
          translation: "потерянный",
          example: "I have lost my keys.",
        },
        ...validWords.slice(4),
      ],
      presentContext,
    );

    expect(result.words.map((w) => w.word)).not.toContain("football");
    expect(result.removed.join(" ")).toContain("football");
    expect(result.ok).toBe(true);
  });

  it("принимает словоформу урока: visit по visited из грамматики", () => {
    const result = sanitizeVocabulary(
      [
        {
          word: "visit",
          partOfSpeech: "verb",
          translation: "посещать",
          example: "I have visited Paris twice.",
        },
        ...validWords.slice(4),
      ],
      presentContext,
    );

    expect(result.words.map((w) => w.word)).toContain("visit");
  });

  it("кросс-тенс: past-маркер (yesterday) в Present-уроке отброшен", () => {
    const result = sanitizeVocabulary(
      [
        {
          word: "visit",
          partOfSpeech: "verb",
          translation: "посещать",
          example: "I visited Paris yesterday.",
        },
        {
          word: "abroad",
          partOfSpeech: "adverb",
          translation: "за границей",
          example: "They went abroad last summer.",
        },
        {
          word: "already",
          partOfSpeech: "adverb",
          translation: "уже",
          example: "I have already finished it.",
        },
        {
          word: "finish",
          partOfSpeech: "verb",
          translation: "заканчивать",
          example: "We have finished the task.",
        },
        {
          word: "task",
          partOfSpeech: "noun",
          translation: "задача",
          example: "The task is small.",
        },
        {
          word: "lost",
          partOfSpeech: "noun",
          translation: "потерянный",
          example: "I have lost my keys.",
        },
        ...validWords.slice(4),
      ],
      presentContext,
    );

    expect(result.words.map((w) => w.word)).not.toContain("visit");
    expect(result.words.map((w) => w.word)).not.toContain("abroad");
    expect(result.removed.join(" ")).toContain("past-форма");
    expect(result.ok).toBe(true);
  });

  it("кросс-тенс: V2-форма слова (went) в Present-уроке отброшена", () => {
    const result = sanitizeVocabulary(
      [
        {
          word: "went",
          partOfSpeech: "verb",
          translation: "ходил",
          example: "She goes to the gym.",
        },
        ...validWords.slice(4),
      ],
      presentContext,
    );

    expect(result.words.map((w) => w.word)).not.toContain("went");
  });

  it("reference-лист из 10 курированных слов проходит без потерь", () => {
    const curated = [
      {
        word: "check-in",
        partOfSpeech: "noun",
        translation: "регистрация",
        example: "Check-in opens at noon.",
      },
      {
        word: "boarding pass",
        partOfSpeech: "noun",
        translation: "посадочный талон",
        example: "Show your boarding pass here.",
      },
      {
        word: "gate",
        partOfSpeech: "noun",
        translation: "выход на посадку",
        example: "The gate is over there.",
      },
      {
        word: "luggage",
        partOfSpeech: "noun",
        translation: "багаж",
        example: "My luggage was heavy.",
      },
      {
        word: "aisle seat",
        partOfSpeech: "phrase",
        translation: "место у прохода",
        example: "I prefer an aisle seat.",
      },
      {
        word: "passport control",
        partOfSpeech: "phrase",
        translation: "паспортный контроль",
        example: "Passport control took an hour.",
      },
      {
        word: "departure",
        partOfSpeech: "noun",
        translation: "отправление",
        example: "The departure board is here.",
      },
      {
        word: "arrival",
        partOfSpeech: "noun",
        translation: "прибытие",
        example: "Arrival is in the morning.",
      },
      {
        word: "carry-on",
        partOfSpeech: "noun",
        translation: "ручная кладь",
        example: "A carry-on goes above your seat.",
      },
      {
        word: "recommend",
        partOfSpeech: "verb",
        translation: "рекомендовать",
        example: "I recommend this airline.",
      },
    ];

    const result = sanitizeVocabulary(curated, { topic: "Airport check-in", reference: true });

    expect(result.ok).toBe(true);
    expect(result.words).toEqual(curated);
    expect(result.removed).toHaveLength(0);
  });

  it("без контекста релевантность не проверяется (личные слова остаются)", () => {
    const result = sanitizeVocabulary([
      {
        word: "commit",
        partOfSpeech: "verb",
        translation: "совершать",
        example: "I commit to daily practice.",
      },
      ...validWords.slice(4),
    ]);

    expect(result.words.map((w) => w.word)).toContain("commit");
    expect(result.removed).toHaveLength(0);
  });
});

describe("sanitizeVocabulary: мягкая релевантность (run-11 — отельный словарь)", () => {
  // Текст отельного урока — просьбы; «towel», «pillow» и т.п. в нём не
  // встречаются, описание юнита по-русски (run-11, unit key=3).
  const hotelContext = {
    topic: "Hotel: requests and problems",
    description: "Вежливые просьбы: Could I have…? I'm afraid…; reporting problems",
    text: "Could I have a bigger room, please? The engineer came to repair it. I would like a pillow and a towel. Ask at the reception desk.",
  };

  const hotelWords = [
    {
      word: "towel",
      partOfSpeech: "noun",
      translation: "полотенце",
      example: "Could I have a fresh towel, please?",
    },
    {
      word: "pillow",
      partOfSpeech: "noun",
      translation: "подушка",
      example: "I would like a soft pillow.",
    },
    {
      word: "repair",
      partOfSpeech: "verb",
      translation: "чинить",
      example: "They came to repair the shower.",
    },
    {
      word: "reception",
      partOfSpeech: "noun",
      translation: "стойка приёма",
      example: "The reception is on the ground floor.",
    },
    ...validWords.slice(0, 5),
  ];

  it("добирает до порога словами вне тематики и не бракует их", () => {
    const result = sanitizeVocabulary(hotelWords, hotelContext);

    expect(result.ok).toBe(true);
    expect(result.words).toHaveLength(8);
    // Релевантные — первыми (первый проход), добор — во втором.
    expect(result.words.slice(0, 4).map((w) => w.word)).toEqual([
      "towel",
      "pillow",
      "repair",
      "reception",
    ]);
    expect(result.removed.join(" ")).not.toContain("вне темы");
    expect(result.removed.join(" ")).toContain("добор до порога");
    // 9-я карточка вне тематики не попала в добор (порог достигнут) —
    // она честно отброшена со старым сообщением.
    expect(result.words.map((w) => w.word)).not.toContain("journey");
    expect(result.removed.join(" ")).toContain("«journey»: не встречается в материале урока");
  });

  it("если проверенных слов хватает, слово вне тематики отбрасывается", () => {
    const result = sanitizeVocabulary(
      [
        {
          word: "football",
          partOfSpeech: "noun",
          translation: "футбол",
          example: "He plays football daily.",
        },
        ...validWords,
      ],
      {
        topic: "Present Perfect",
        text: "I have finished the task. deadline reliable arrive abroad journey luggage crowded recommend",
      },
    );

    expect(result.words.map((w) => w.word)).not.toContain("football");
    expect(result.removed.join(" ")).toContain("football");
    expect(result.ok).toBe(true);
  });

  it("ok:false, когда валидных меньше порога даже с добором (стоп-лист и дубли)", () => {
    const result = sanitizeVocabulary(
      [
        {
          word: "towel",
          partOfSpeech: "noun",
          translation: "полотенце",
          example: "Could I have a fresh towel, please?",
        },
        {
          word: "pillow",
          partOfSpeech: "noun",
          translation: "подушка",
          example: "I would like a soft pillow.",
        },
        {
          word: "repair",
          partOfSpeech: "verb",
          translation: "чинить",
          example: "They came to repair the shower.",
        },
        { word: "the", partOfSpeech: "noun", translation: "артикль", example: "The book is here." },
        { word: "am", partOfSpeech: "verb", translation: "я", example: "I am a student." },
        {
          word: "Towel",
          partOfSpeech: "noun",
          translation: "полотенце",
          example: "A towel is in the bath.",
        },
      ],
      hotelContext,
    );

    expect(result.ok).toBe(false);
    expect(result.words).toHaveLength(3);
    expect(result.reason).toContain(`нужно ≥${MIN_VALID_VOCABULARY_WORDS}`);
  });
});
