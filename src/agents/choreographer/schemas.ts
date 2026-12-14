import { z } from "zod";

export const grammarSchema = z.object({
  title: z.string().min(1).max(160).describe("Lesson title"),
  subtitle: z.string().min(1).max(1_200).describe("Warm intro in Russian"),
  ruleSummary: z.string().min(1).max(800).describe("Cheat sheet summary"),
  /**
   * Короткие can-do цели. Поле optional для обратной совместимости с
   * сохранёнными материалами; новый промпт просит модель всегда его заполнять.
   */
  objectives: z
    .array(z.string().min(1).max(240))
    .min(1)
    .max(4)
    .optional()
    .describe("1-4 observable learning outcomes in Russian"),
  rules: z
    .array(
      z.object({
        label: z.string().min(1).max(160).describe("Rule label"),
        formula: z.string().min(1).max(300).describe("Grammar formula"),
        explanation: z.string().min(1).max(2_500).describe("Form construction"),
        examples: z
          .array(
            z.object({
              sentence: z.string().min(1).max(500).describe("English example"),
              translation: z.string().min(1).max(500).describe("Russian translation"),
            }),
          )
          // Sanitizer может оставить одно валидное предложение после отбраковки.
          // Промпт при этом просит 2-4: quality gate ослабляет контракт, а не
          // молча отдаёт данные, не проходящие схему.
          .min(1)
          .max(4),
        exceptions: z
          .array(
            z.object({
              case: z.string().min(1).max(160).describe("Exception case"),
              detail: z.string().min(1).max(1_000).describe("Explanation"),
              example: z.string().min(1).max(500).describe("Example"),
            }),
          )
          .min(0)
          .max(3)
          .optional(),
      }),
    )
    .min(3)
    .max(8),
  usageScenarios: z
    .array(
      z.object({
        situation: z.string().min(1).max(160).describe("Scenario label"),
        description: z.string().min(1).max(1_200).describe("When this applies"),
        examples: z
          .array(
            z.object({
              sentence: z.string().min(1).max(500).describe("Example"),
              translation: z.string().min(1).max(500).describe("Russian translation"),
            }),
          )
          .min(1)
          .max(2),
      }),
    )
    // 1 — нижняя граница после delivery-first очистки; промпт просит 2-4.
    .min(1)
    .max(4),
  commonMistakes: z
    .array(
      z.object({
        mistake: z.string().min(1).max(500).describe("Wrong sentence"),
        correction: z.string().min(1).max(500).describe("Correct version"),
        why: z.string().min(1).max(1_000).describe("Why it's wrong"),
      }),
    )
    .min(1)
    .max(3)
    .optional(),
  memoryHook: z.string().min(1).max(600).describe("Catchy memory phrase"),
});

/**
 * Поэтапная генерация грамматики: сначала маленький план урока, затем
 * отдельные запросы на каждое правило и на usage/mistakes. Это снижает
 * нагрузку на локальную 3B–4B модель и не даёт ей копировать few-shot пример
 * вместо запрошенной темы.
 */
export const grammarOutlineSchema = z.object({
  title: z.string().min(1).max(160),
  subtitle: z.string().min(1).max(1_200),
  ruleSummary: z.string().min(1).max(800),
  objectives: z.array(z.string().min(1).max(240)).min(1).max(4),
  rulePlans: z
    .array(
      z.object({
        label: z.string().min(1).max(160),
        formula: z.string().min(1).max(300),
      }),
    )
    .min(3)
    .max(6),
  usageSituations: z
    .array(
      z.object({
        situation: z.string().min(1).max(160),
        description: z.string().min(1).max(800),
      }),
    )
    .min(2)
    .max(4),
  memoryHook: z.string().min(1).max(600),
});

export const grammarRuleDetailSchema = z.object({
  explanation: z.string().min(1).max(2_500),
  examples: z
    .array(
      z.object({
        sentence: z.string().min(1).max(500),
        translation: z.string().min(1).max(500),
      }),
    )
    .min(2)
    .max(3),
  exceptions: z
    .array(
      z.object({
        case: z.string().min(1).max(160),
        detail: z.string().min(1).max(1_000),
        example: z.string().min(1).max(500),
      }),
    )
    .max(2)
    .optional(),
});

export const grammarExtrasSchema = z.object({
  usageScenarios: z
    .array(
      z.object({
        situation: z.string().min(1).max(160),
        description: z.string().min(1).max(1_200),
        examples: z
          .array(
            z.object({
              sentence: z.string().min(1).max(500),
              translation: z.string().min(1).max(500),
            }),
          )
          .min(1)
          .max(2),
      }),
    )
    .min(2)
    .max(4),
  commonMistakes: z
    .array(
      z.object({
        mistake: z.string().min(1).max(500),
        correction: z.string().min(1).max(500),
        why: z.string().min(1).max(1_000),
      }),
    )
    .min(1)
    .max(3)
    .optional(),
});

/**
 * Практический (функциональный) урок: не грамматическая лекция, а репетиция
 * реальной ситуации. Ученик получает фразы, диалог-образец и продуктивное
 * задание, а квиз проверяет выбор фразы в контексте.
 */
export const practicalLessonSchema = z.object({
  title: z.string().min(1).max(160).describe("Practical lesson title"),
  subtitle: z.string().min(1).max(1_200).describe("Warm intro in Russian"),
  objectives: z
    .array(z.string().min(1).max(240))
    .min(1)
    .max(4)
    .describe("1-4 observable communicative outcomes in Russian"),
  scenario: z.object({
    title: z.string().min(1).max(160).describe("Situation name, e.g. 'At the airport check-in'"),
    setting: z
      .string()
      .min(1)
      .max(800)
      .describe("Where and when the situation happens, in Russian"),
    goal: z.string().min(1).max(500).describe("What the student must achieve, in Russian"),
    roles: z
      .array(
        z.object({
          role: z.string().min(1).max(200).describe("Role name, e.g. 'Passenger'"),
          task: z.string().min(1).max(400).describe("What this role does, in Russian"),
        }),
      )
      .min(2)
      .max(3),
  }),
  keyPhrases: z
    .array(
      z.object({
        phrase: z.string().min(1).max(300).describe("Useful English phrase/chunk"),
        translation: z.string().min(1).max(400).describe("Natural Russian translation"),
        whenToUse: z.string().min(1).max(500).describe("When to use it, in Russian"),
        example: z.string().min(1).max(500).describe("Short English example in the situation"),
      }),
    )
    .min(4)
    .max(8)
    .describe("4-8 key functional phrases for this situation"),
  dialogue: z
    .array(
      z.object({
        speaker: z.string().min(1).max(120).describe("Role/speaker name"),
        line: z.string().min(1).max(500).describe("English line"),
        translation: z.string().min(1).max(500).describe("Russian translation"),
      }),
    )
    .min(4)
    .max(10)
    .describe("Model dialogue showing the phrases in action"),
  commonMistakes: z
    .array(
      z.object({
        mistake: z.string().min(1).max(500).describe("Typical wrong phrase"),
        correction: z.string().min(1).max(500).describe("Correct phrase"),
        why: z.string().min(1).max(1_000).describe("Short explanation in Russian"),
      }),
    )
    .min(1)
    .max(3)
    .optional(),
  productionTask: z.object({
    prompt: z.string().min(1).max(800).describe("Communicative task in Russian"),
    checklist: z
      .array(z.string().min(1).max(300))
      .min(2)
      .max(5)
      .describe("What the student's answer should include"),
  }),
  memoryHook: z.string().min(1).max(500).describe("Short memorable phrase"),
});

/**
 * Введение в тему/план (инструмент startIntro, roadmap-юнит типа intro):
 * одно поле — готовый текст введения, который увидит ученик.
 */
export const introSchema = z.object({
  text: z.string().min(1).describe("Краткое введение на русском языке, 3-4 предложения"),
});

export const vocabularySchema = z.object({
  words: z
    .array(
      z.object({
        word: z.string().describe("English word or phrase"),
        partOfSpeech: z.string().describe("Part of speech, e.g. 'verb', 'noun', 'adverb'"),
        translation: z.string().describe("Russian translation"),
        example: z.string().describe("Example sentence using this word with the grammar rule"),
      }),
    )
    .min(4)
    .max(8)
    .describe("Vocabulary items for the lesson"),
});

/**
 * Карточка одного слова для глобального поиска вокабуляра: генерируется,
 * когда слова нет ни в одном уровне контент-пака (см. prompts/wordCard.ts).
 */
export const wordCardSchema = z.object({
  word: z.string().min(1).describe("The English word, exactly as requested"),
  pos: z.string().describe("Part of speech: noun, verb, adjective or adverb"),
  translation: z.string().min(1).describe("Russian translation"),
  phonetic: z.string().describe("IPA transcription, e.g. /rɪˈmembə(r)/"),
  definition: z.string().min(1).describe("Short definition in simple English"),
  examples: z
    .array(
      z.object({
        en: z.string().min(1).describe("Example sentence using the word"),
        ru: z.string().min(1).describe("Russian translation of the example"),
      }),
    )
    .min(3)
    .max(5)
    .describe("3–5 natural example sentences with Russian translations"),
  synonyms: z.array(z.string()).max(4).describe("Up to 4 common synonyms"),
  cefrLevel: z.enum(["A1", "A2", "B1", "B2", "C1", "C2"]).describe("CEFR level of the word"),
});

export const quizSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().describe("The quiz question"),
        options: z.array(z.string()).min(4).max(4).describe("Exactly 4 answer options"),
        correctIndex: z
          .number()
          .min(0)
          .max(3)
          .describe("Zero-based index of the correct option (0-3)"),
        explanation: z.string().describe("Explanation of why the correct answer is right"),
      }),
    )
    .min(10)
    .max(10)
    .describe("Exactly 10 quiz questions"),
});

export const roleplaySceneSchema = z.object({
  title: z.string().describe("Scene title in English, e.g. 'Job Interview at TechCorp'"),
  subtitle: z.string().describe("Brief description in Russian of the scenario"),
  location: z.string().describe("Setting location, e.g. 'London, UK — TechCorp HQ'"),
  goal: z.string().describe("Learning goal, e.g. 'Professional English'"),
  level: z.string().describe("CEFR level, e.g. 'B2 Upper Intermediate'"),
  character: z.object({
    name: z.string().describe("Full name, e.g. 'Sarah Chen'"),
    role: z.string().describe("Job title and context, e.g. 'Senior HR Manager · TechCorp London'"),
    initials: z.string().describe("Two-letter initials, e.g. 'SC'"),
    personality: z
      .string()
      .describe("2-3 sentences describing personality, speaking style, and attitude"),
  }),
  openingMessage: z.string().describe("First in-character message to start the scene (in English)"),
  initialTip: z
    .string()
    .describe("First grammar/vocabulary tip for the student (in Russian, with English phrases)"),
  sceneContext: z
    .object({
      legend: z
        .string()
        .describe(
          "In-world premise in English: who the student is in the story and what they need (2-4 sentences). Never shown in the UI — used only as the character's internal knowledge.",
        ),
      setting: z
        .string()
        .describe(
          "Physical surroundings in English: the room/area, exits, transport options, landmarks. Concrete, so the character can point at real things.",
        ),
      worldFacts: z
        .array(z.string())
        .min(2)
        .max(6)
        .describe(
          "Specific in-world facts the character may naturally reference (signs, gate/line numbers, prices, opening hours, distances)",
        ),
      aspects: z
        .array(z.string())
        .min(2)
        .max(5)
        .describe(
          "Language aspects to practice in this situation (e.g. 'asking for directions', 'polite questions') — drive the tips, never spoken aloud by the character",
        ),
    })
    .describe(
      "Situational context/legend of the scene — goes into the character's system prompt only",
    ),
});

export const roleplayResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("continue"),
    characterMessage: z.string().describe("Your in-character response in English"),
    tip: z.object({
      text: z.string().describe("Grammar or vocabulary tip in Russian"),
      phrases: z.array(z.string()).min(1).max(4).describe("Useful English phrases to highlight"),
    }),
    score: z.number().min(0).max(100).describe("Progress toward goal, 0-100"),
  }),
  z.object({
    status: z.literal("completed"),
    closingMessage: z.string().describe("In-character farewell message in English"),
    congratulations: z.string().describe("Warm congratulations in Russian"),
    recommendations: z.object({
      good: z.array(z.string()).min(1).max(3).describe("What the student did well"),
      improve: z.array(z.string()).min(1).max(3).describe("What the student should work on"),
    }),
    score: z.number().min(0).max(100).describe("Final score 0-100"),
  }),
]);

export const correctionSchema = z.object({
  hasErrors: z.boolean().describe("Whether there are significant errors worth correcting"),
  errors: z
    .array(
      z.object({
        category: z
          .string()
          .describe("Short error category label, e.g. 'Irregular verb', 'Subject-verb agreement'"),
        wrong: z.string().describe("The incorrect phrase from the student's message"),
        correct: z.string().describe("The corrected version"),
        explanation: z.string().describe("Brief explanation in Russian of why this is wrong"),
      }),
    )
    .min(0)
    .max(4)
    .describe("Only significant errors, max 4"),
  correctedSentence: z
    .string()
    .describe("Full corrected version of the student's sentence with all fixes applied"),
  tip: z
    .string()
    .optional()
    .describe("Optional learning tip in Russian with English phrases, related to the errors found"),
  score: z.number().min(0).max(5).describe("Overall quality of the student's English, 0-5"),
  scoreComment: z
    .string()
    .describe(
      "Short encouraging comment about the score, in Russian, e.g. 'Хорошая структура, продолжай!'",
    ),
});

/**
 * Микро-задание на одну конструкцию (инструмент `startDrill`).
 * Ровно три поля: задание, эталонный ответ (в текст не идёт — живёт в
 * hidden-summary, чтобы Emma могла проверить ответ ученика) и подсказка.
 */
export const drillSchema = z.object({
  question: z
    .string()
    .min(1)
    .describe("One micro-task in English that forces the student to USE the construct"),
  modelAnswer: z.string().min(1).describe("A sample correct English sentence using the construct"),
  hint: z.string().min(1).describe("One short hint in Russian — a nudge, never the full answer"),
});

export const quizAnalysisSchema = z.object({
  strong: z.array(z.string()).describe("Areas the student performed well in"),
  weak: z.array(z.string()).describe("Areas that need improvement"),
  tip: z.array(z.string()).describe("Study tips for improvement"),
  comment: z.string().describe("Encouraging tutor comment in Russian"),
  summary: z.string().describe("1-2 sentence context summary of the quiz result"),
});

export const roadmapSchema = z.object({
  goal: z
    .string()
    .min(1)
    .max(500)
    .describe("What the student wants to achieve, e.g. 'improve grammar for B2 exam'"),
  level: z.enum(["beginner", "intermediate", "advanced"]).describe("Student's current level"),
  cefrLevel: z
    .string()
    .min(1)
    .max(40)
    .describe(
      "Текущий CEFR ученика из PROFILE, не целевой уровень из цели (например, цель B1 при текущем A2 → cefrLevel A2)",
    ),
  units: z
    .array(
      z.object({
        title: z
          .string()
          .min(1)
          .max(160)
          .describe("Unit title, e.g. 'Present Simple vs Present Continuous'"),
        description: z
          .string()
          .min(1)
          .max(700)
          .describe("1-2 sentences about what this unit covers"),
        type: z
          .enum(["intro", "lesson"])
          .default("lesson")
          .describe(
            "intro = overview without deep grammar, lesson = specific sub-topic with rules + quiz",
          ),
        lessonKind: z
          .enum(["grammar", "practical", "review"])
          .default("grammar")
          .describe(
            "lesson only: grammar = rule/form lesson; practical = real-life functional lesson; review = mixed retrieval practice",
          ),
        suggestedTopics: z
          .array(z.string().min(1).max(160))
          .min(0)
          .max(3)
          .describe(
            "1-3 specific topic names per lesson, e.g. ['Present Simple affirmative', 'Present Simple questions']. For intro: empty.",
          ),
      }),
    )
    .min(5)
    .max(8)
    .describe("Ordered list of learning units. FIRST=overview(intro), REST=lessons"),
});

export const toeflPassageSchema = z.object({
  id: z.number().describe("Passage index (1 or 2)"),
  title: z.string().describe("Passage title"),
  paragraphs: z.array(z.string()).min(3).max(5).describe("Array of paragraphs"),
  vocabularyWord: z.string().describe("Word for Q8"),
  vocabularyContext: z.string().describe("Sentence with the word"),
  insertSentence: z.string().describe("Sentence to insert for Q9"),
  questions: z
    .array(
      z.union([
        z.object({
          type: z.literal("basic"),
          questionNumber: z.number().describe("Question number 1-7"),
          question: z.string().describe("Question about the passage"),
          options: z.array(z.string()).length(4).describe("4 answer options"),
          correctIndex: z.number().min(0).max(3).describe("Zero-based index of correct answer"),
        }),
        z.object({
          type: z.literal("vocabulary"),
          questionNumber: z.number().describe("Question number 8"),
          word: z.string().describe("The highlighted word"),
          question: z.string().describe("Question asking for synonym"),
          options: z.array(z.string()).length(4).describe("4 options with synonyms"),
          correctIndex: z.number().min(0).max(3).describe("Zero-based index of correct answer"),
        }),
        z.object({
          type: z.literal("insert"),
          questionNumber: z.number().describe("Question number 9"),
          sentenceToInsert: z.string().describe("The sentence to insert"),
          options: z
            .array(
              z.object({
                position: z.enum(["A", "B", "C", "D"]),
                description: z.string().describe("Description in Russian"),
              }),
            )
            .length(4),
          correctPosition: z.enum(["A", "B", "C", "D"]).describe("Correct position"),
        }),
        z.object({
          type: z.literal("proseSummary"),
          questionNumber: z.number().describe("Question number 10"),
          introSentence: z.string().describe("Fixed introductory sentence"),
          options: z
            .array(
              z.object({
                id: z.string().describe("Option ID: A-F"),
                text: z.string().describe("Summary option text"),
              }),
            )
            .length(6)
            .describe("6 answer choices"),
          correctAnswers: z.array(z.string()).min(3).max(3).describe("3 correct option IDs"),
        }),
      ]),
    )
    .length(10)
    .describe("10 questions per passage"),
});

export const toeflReadingSchema = z.object({
  passages: z.array(toeflPassageSchema).length(2),
});

export const toeflListeningQuestionSchema = z.object({
  question_id: z.string().describe("Unique question ID, e.g. 'q1'"),
  question_type: z
    .enum([
      "gist_content",
      "gist_purpose",
      "detail",
      "function",
      "attitude",
      "multi_select",
      "table_match",
    ])
    .describe("Type of listening question"),
  stem: z.string().describe("The question text"),
  replay_snippet: z
    .object({
      start_s: z.number().describe("Timestamp start of replay fragment"),
      end_s: z.number().describe("Timestamp end of replay fragment"),
      transcript_excerpt: z.string().describe("Verbatim transcript text for the fragment"),
    })
    .nullable()
    .describe("Only for function/attitude with replay. null if no replay."),
  options: z
    .array(
      z.object({
        id: z.enum(["A", "B", "C", "D"]),
        text: z.string().describe("Option text"),
      }),
    )
    .length(4)
    .describe("Always exactly 4 options"),
  correct_ids: z
    .array(z.string())
    .min(1)
    .max(2)
    .describe("Correct option IDs, e.g. ['C'] or ['A','D']"),
  select_count: z
    .union([z.literal(1), z.literal(2)])
    .describe("How many answers the student must select"),
  table: z
    .object({
      columns: z.array(z.string()).min(2).max(3).describe("Column headers, e.g. ['Yes', 'No']"),
      rows: z
        .array(
          z.object({
            statement: z.string().describe("Statement to categorize"),
            correct_col: z.string().describe("Correct column value from columns array"),
          }),
        )
        .min(3)
        .max(5)
        .describe("Table rows with statements"),
    })
    .nullable()
    .describe("Only for table_match. null otherwise."),
  explanation: z.string().describe("Brief 1-2 sentence explanation of the correct answer"),
});

export const toeflListeningBlockSchema = z.object({
  block_id: z.string().describe("Unique block ID (uuid)"),
  block_type: z.enum(["lecture", "conversation"]).describe("Type of listening block"),
  level: z.string().describe("CEFR level, e.g. 'B2'"),
  topic: z.string().describe("Topic of the audio, e.g. 'Marine mammal physiology'"),
  subject_area: z.string().describe("Subject area, e.g. 'Biology / Natural Sciences'"),
  audio: z
    .object({
      title: z.string().describe("Display title for the audio player"),
      duration_sec: z.number().describe("Approximate duration in seconds"),
      speakers: z
        .array(
          z.object({
            id: z.string().describe("Speaker ID, e.g. 'professor' or 'student_1'"),
            name: z.string().describe("Full name, e.g. 'Professor Chen'"),
            voice_hint: z.enum(["male", "female"]).describe("Voice hint for TTS"),
          }),
        )
        .min(1)
        .max(3)
        .describe("Speakers in this audio"),
      transcript: z
        .array(
          z.object({
            speaker_id: z.string().describe("Speaker ID reference"),
            text: z.string().describe("Utterance text"),
            timestamp_s: z.number().describe("Start timestamp in seconds"),
          }),
        )
        .min(8)
        .describe("At least 8 utterances for lecture, 8+ for conversation"),
    })
    .describe("Audio metadata and transcript"),
  questions: z
    .array(toeflListeningQuestionSchema)
    .describe("Array of 6 questions for lecture, 5 for conversation"),
});

export const toeflListeningSchema = z.object({
  blocks: z
    .array(toeflListeningBlockSchema)
    .min(2)
    .max(3)
    .describe("2-3 blocks: 2 lectures + 1 conversation, or 1+1 for quick mode"),
});

// ─── Практика урока (PracticeHub): карточки активностей ──────────────
// Все схемы генерируются one-shot через llmGenerateObject, не через
// инструменты роутера: активность живёт внутри карточки урока, а не в чате.

/** «Чтение»: небольшой текст на тему урока со словами урока. */
export const readingTextSchema = z.object({
  title: z.string().min(1).describe("Story title in English"),
  text: z.string().min(1).describe("A short story (100-160 words) in English"),
  translation: z.string().min(1).describe("Краткий пересказ текста на русском (2-3 предложения)"),
  wordsUsed: z.array(z.string()).min(2).describe("Lesson vocabulary words used in the text"),
});

/** «Письмо»: проверка текста ученика на слова и правило урока. */
export const writingFeedbackSchema = z.object({
  score: z.number().min(0).max(100).describe("Оценка 0-100"),
  verdict: z.string().min(1).describe("Короткий вердикт на русском (1 предложение)"),
  errors: z
    .array(
      z.object({
        wrong: z.string().min(1).describe("Фрагмент с ошибкой"),
        correct: z.string().min(1).describe("Исправленный вариант"),
        explanation: z.string().min(1).describe("Объяснение на русском"),
      }),
    )
    .max(6)
    .describe("Найденные ошибки (может быть пустым)"),
  praised: z.string().min(1).describe("Что ученик сделал хорошо (1-2 предложения на русском)"),
  usedWords: z.array(z.string()).describe("Слова урока, которые ученик употребил"),
});

/** «Перевод»: предложения для перевода RU → EN. */
export const translationSentencesSchema = z.object({
  sentences: z
    .array(
      z.object({
        ru: z.string().min(1).describe("Предложение на русском"),
        en: z.string().min(1).describe("Эталонный перевод на английский"),
      }),
    )
    .min(4)
    .max(5)
    .describe("4-5 предложений на перевод"),
});

/** «Перевод»: проверка ответов ученика. */
export const translationCheckSchema = z.object({
  results: z
    .array(
      z.object({
        isCorrect: z.boolean().describe("Верен ли ответ ученика"),
        corrected: z.string().min(1).describe("Правильный вариант на английском"),
        comment: z.string().min(1).describe("Короткий комментарий на русском"),
      }),
    )
    .min(1)
    .describe("Результат проверки каждого предложения (в том же порядке)"),
});

/** «Диалог»: проверка ответа ученика на последнюю реплику тьютора. */
export const dialogueReplySchema = z.object({
  isCorrect: z.boolean(),
  corrected: z.string().min(1),
  comment: z.string().min(1).describe("1-2 предложения на русском"),
});

/** «Диалог»: мини-диалог с тьютором на тему урока. */
export const dialogueSchema = z.object({
  title: z
    .string()
    .min(1)
    .describe("Название ситуации на русском, например «Знакомство на конференции»"),
  lines: z
    .array(
      z.object({
        speaker: z.enum(["tutor", "student"]).describe("Кто говорит реплику"),
        text: z.string().min(1).describe("Реплика на английском"),
        translation: z.string().min(1).describe("Перевод реплики на русский"),
      }),
    )
    .min(6)
    .max(10)
    .describe("Реплики диалога, начиная с тьютора"),
});

// ─── Graded reader (F3): план книги и JSON главы ─────────────────────
// Текст главы приходит ОТДЕЛЬНЫМ вызовом (plain prose, 500–700 слов), поэтому
// в JSON-схеме главы нет `paragraphs[]`. Схемы идут нативным structured output
// (`generateObject`); инструмент дополнительно делает safeParse.

/** План книги: title/blurb, персонажи (People) и 8–10 глав. */
export const readerPlanSchema = z.object({
  title: z.string().min(1).describe("Book title in English"),
  blurb: z.string().min(1).describe("Short back-cover blurb in English (1-2 sentences)"),
  people: z
    .array(
      z.object({
        name: z.string().min(1).describe("Character name"),
        role: z.string().min(1).describe("Role in the story, e.g. 'detective'"),
      }),
    )
    .min(2)
    .max(6)
    .describe("2-6 main characters"),
  chapters: z
    .array(
      z.object({
        number: z.number().int().min(1).describe("Chapter number, 1-based"),
        title: z.string().min(1).describe("Chapter title in English"),
        summary: z.string().min(1).describe("What happens in the chapter (1-2 sentences)"),
      }),
    )
    .min(8)
    .max(10)
    .describe("8-10 chapters in order"),
});

/** JSON главы: заголовок/краткое содержание, глоссарий и вопросы. */
export const readerChapterJsonSchema = z.object({
  title: z.string().min(1).describe("Chapter title in English"),
  summary: z.string().min(1).describe("What happens in this chapter (1-2 sentences)"),
  glossary: z
    .array(
      z.object({
        word: z.string().min(1).describe("New word from the chapter, base form"),
        translation: z.string().min(1).describe("Russian translation"),
        definition: z.string().optional().describe("Simple English definition"),
        example: z.string().optional().describe("Exact sentence from the chapter using the word"),
      }),
    )
    .min(8)
    .max(12)
    .describe("8-12 new words of this chapter"),
  questions: z
    .array(
      z.object({
        question: z.string().min(1).describe("Comprehension question in English"),
        answer: z.string().min(1).describe("Reference answer in English"),
        acceptIf: z.array(z.string()).optional().describe("Alternative acceptable answers"),
        evidence: z.string().min(1).describe("Exact substring of the chapter text"),
      }),
    )
    .min(2)
    .max(3)
    .describe("2-3 comprehension questions"),
});

/**
 * After-reading (F6): упражнения по всей книге. Ответы и evidence живут
 * отдельно от payload (answerKey), чтобы UI не мог показать их до reveal.
 * evidence каждого задания — точная подстрока текста книги.
 */
export const readerAfterReadingSchema = z.object({
  gapFill: z
    .array(
      z.object({
        sentence: z.string().min(1).describe("English sentence with ___ for the missing word"),
        answer: z.string().min(1).describe("The missing word or phrase"),
        acceptIf: z.array(z.string()).optional().describe("Alternative acceptable answers"),
        evidence: z.string().min(1).describe("Exact substring of the book text"),
      }),
    )
    .min(4)
    .max(6)
    .describe("4-6 gap-fill sentences"),
  matching: z
    .array(
      z.object({
        left: z.string().min(1).describe("Left item, e.g. a character or place"),
        right: z.string().min(1).describe("Right item that matches the left one"),
        evidence: z.string().min(1).describe("Exact substring of the book text"),
      }),
    )
    .min(4)
    .max(6)
    .describe("4-6 matching pairs"),
  discussion: z
    .array(
      z.object({
        question: z.string().min(1).describe("Discussion or writing prompt in English"),
        answer: z.string().min(1).describe("Sample answer / key points"),
        evidence: z.string().min(1).describe("Exact substring of the book text"),
      }),
    )
    .min(2)
    .max(3)
    .describe("2-3 discussion questions"),
});

// ─── TOEFL Reading: разбитая генерация ─────────────────────────
//
// Один большой JSON (пассаж + 10 вопросов) локальная модель 3B–4B
// стабильно НЕ доводит: обрывает ответ на 8-м вопросе, а `jsonrepair`
// превращает обрыв в вопрос с одним вариантом ответа. Поэтому
// материал генерируется ДВУМЯ запросами:
//
//   1) toeflPassageTextSchema  — текст пассажа (плоский, без вложенности);
//   2) toeflPassageQuestionsSchema — вопросы к готовому тексту.
//
// Каждый запрос помещается в один «экран» ответа модели, а вопросы
// приходят уже по тексту, поэтому вопросы действительно по нему.

/** Текст пассажа без вопросов — плоская структура, модель тянет её легко. */
export const toeflPassageTextSchema = z.object({
  id: z.number().describe("Passage index (1 or 2)"),
  title: z.string().min(1).describe("Passage title"),
  paragraphs: z
    .array(z.string().min(1))
    .min(3)
    .max(12)
    // Абзацы — ТОЛЬКО строки. Модель, увидев объектную форму
    // {"text": "..."}, начинает открывать объекты и забывает их закрывать
    // (в ответе остаются 14 незакрытых "{"), и такой JSON не чинится.
    .describe("Array of paragraphs, each a plain STRING (not an object)"),
  vocabularyWord: z.string().min(1).describe("One word from the passage used for Q8"),
  vocabularyContext: z.string().min(1).describe("Sentence from the passage that contains the word"),
  insertSentence: z.string().min(1).describe("Sentence to insert for Q9"),
});

/**
 * Вопросы пассажа — по группам.
 *
 * Один запрос на все 10 вопросов локальная модель не вывозит: в
 * «insert»-вопросе она теряет часть позиций [A]..[D], а типы вопросов
 * путает (на месте vocabulary отдаёт basic). Поэтому вопросы запрашиваются
 * НЕСКОЛЬКИМИ запросами, в каждом — вопросы ОДНОЙ формы:
 *
 *   - toeflBasicQuestionsSchema    — 7 вопросов basic (Q1-Q7);
 *   - toeflVocabularyQuestionSchema — 1 вопрос vocabulary (Q8);
 *   - toeflInsertQuestionSchema     — 1 вопрос insert (Q9);
 *   - toeflProseSummarySchema       — 1 вопрос proseSummary (Q10).
 *
 * Формы различаются только структурой, поэтому в каждой группе у модели
 * нет выбора, куда положить поля.
 */

/** Группа из семи обычных вопросов (Q1-Q7). */
export const toeflBasicQuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        questionNumber: z.number().describe("Question number 1-7"),
        question: z.string().min(1).describe("Question about the passage"),
        options: z
          .array(z.string().min(1))
          .length(4)
          .describe("EXACTLY 4 answer options, text only, no letters"),
        correctIndex: z.number().min(0).max(3).describe("0-based index of the correct option"),
      }),
    )
    .length(7)
    .describe("EXACTLY 7 basic questions"),
});

/** Вопрос на слово в контексте (Q8). */
export const toeflVocabularyQuestionSchema = z.object({
  questionNumber: z.number().describe("Question number 8"),
  word: z.string().min(1).describe("The word being tested"),
  question: z.string().min(1).describe("Question asking for a synonym"),
  options: z
    .array(z.string().min(1))
    .length(4)
    .describe("EXACTLY 4 synonym options, text only, no letters"),
  correctIndex: z.number().min(0).max(3).describe("0-based index of the correct option"),
});

/** Вопрос «вставь предложение» (Q9). */
export const toeflInsertQuestionSchema = z.object({
  questionNumber: z.number().describe("Question number 9"),
  sentenceToInsert: z.string().min(1).describe("The sentence to insert"),
  positions: z
    .array(z.string().min(1))
    .length(4)
    .describe("EXACTLY 4 position descriptions, in the order A, B, C, D"),
  correctPosition: z.enum(["A", "B", "C", "D"]).describe("Correct position"),
});

/** Вопрос «выбери 3 главные мысли» (Q10). */
export const toeflProseSummarySchema = z.object({
  questionNumber: z.number().describe("Question number 10"),
  introSentence: z.string().min(1).describe("Fixed introductory sentence"),
  options: z
    .array(z.string().min(1))
    .length(6)
    .describe("EXACTLY 6 summary option texts, in the order A, B, C, D, E, F"),
  correctLetters: z
    .array(z.string().min(1))
    .length(3)
    .describe("EXACTLY 3 correct letters from A-F"),
});

// ─── TOEFL Listening: разбитая генерация ─────────────────────
//
// Как и в Reading, блок «транскрипт + 5-6 вопросов» одним запросом
// локальная модель не доводит: обрывает JSON, и вопросы приходят
// без части вариантов ответа. Поэтому блок собирается из двух
// запросов: сначала транскрипт, потом вопросы к нему.

/** Транскрипт аудиоблока — плоская структура. */
export const toeflListeningAudioSchema = z.object({
  title: z.string().min(1).describe("Display title for the audio player"),
  topic: z.string().min(1).describe("Topic of the audio"),
  subject_area: z.string().min(1).describe("Subject area"),
  duration_sec: z.number().describe("Approximate duration in seconds"),
  speakers: z
    .array(
      z.object({
        id: z.string().min(1).describe("Speaker ID, e.g. 'professor'"),
        name: z.string().min(1).describe("Full name"),
        voice_hint: z.enum(["male", "female"]).describe("Voice hint for TTS"),
      }),
    )
    .min(1)
    .max(3),
  transcript: z
    .array(
      z.object({
        speaker_id: z.string().min(1).describe("Speaker ID reference"),
        text: z.string().min(1).describe("Utterance text"),
        timestamp_s: z.number().describe("Start timestamp in seconds"),
      }),
    )
    .min(6)
    .describe("At least 6 utterances"),
});

/** Вопросы Listening — плоские, без union-типов и вложенных опций. */
export const toeflListeningQuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        question_id: z.string().min(1).describe("Unique question ID, e.g. 'q1'"),
        question_type: z
          .enum([
            "gist_content",
            "gist_purpose",
            "detail",
            "function",
            "attitude",
            "multi_select",
            "table_match",
          ])
          .describe("Type of listening question"),
        stem: z.string().min(1).describe("The question text"),
        option_texts: z
          .array(z.string().min(1))
          .length(4)
          .describe("EXACTLY 4 answer option texts, in order A,B,C,D"),
        correct_ids: z.array(z.string().min(1)).describe("Correct option ids (A-D)"),
        select_count: z.union([z.literal(1), z.literal(2)]).describe("How many to pick"),
        explanation: z.string().describe("Why the answer is correct"),
      }),
    )
    .min(3)
    .describe("Questions for the block"),
});
