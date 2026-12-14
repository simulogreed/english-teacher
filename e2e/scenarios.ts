// ─────────────────────────────────────────────────────────────────────────────
// Библиотека переиспользуемых сценариев LLM-прогонов (AS IS).
//
// Смысл: фиксированные входы → приложение (реальный Tauri) → собираем выходы →
// сверяем с ожиданиями из DOC/llm/*.md. Код приложения может меняться —
// сценарии и эта библиотека должны остаться.
//
// Входы в каждом сценарии стабильны между прогонами: любое изменение ответов
// ПО видно в отчёте e2e/reports/<timestamp>/report.md.
// ─────────────────────────────────────────────────────────────────────────────

/** Ожидания одного шага — сверяются с DOM после завершения стрима. */
export interface Expectation {
  /** Маркеры карточек, которые обязаны появиться в чате (текст в DOM). */
  cards?: string[];
  /** Маркеры, которых в чате быть не должно. */
  cardsAbsent?: string[];
  /** Минимальное число новых ответов ассистента после шага. */
  minReplies?: number;
  /** Ожидается карточка исправлений (красный заголовок «N ошибки»). */
  correctionCard?: boolean;
  /** Запрет ошибок (тост Error / «произошла ошибка»). По умолчанию true. */
  forbidErrors?: boolean;
  /**
   * Подстроки, обязанные встретиться в новых ответах (регистронезависимо).
   * Проверка контекста: модель должна помнить сказанное ранее в чате.
   */
  replyContains?: string[];
  /** Свободный комментарий для отчёта (связь с DOC). */
  note?: string;
}

export type Step =
  | {
      /** Отправить сообщение в чат и дождаться ответа. */
      kind: "message";
      input: string;
      expect?: Expectation;
      /** Таймаут шага (по умолчанию 5 мин). */
      timeoutMs?: number;
    }
  | {
      /**
       * Проверить, что квиз СГЕНЕРИРОВАН, и на этом закончить кейс.
       *
       * Кликов по вариантам нет намеренно: прохождение квиза — это проверка
       * нашего собственного кликера (10 ответов + «Дальше →» на каждом +
       * новая генерация на «Попробовать ещё раз»), а не поведения LLM.
       * Незавершённый квиз блокирует ввод чата, поэтому шаг всегда последний
       * в сценарии, а следующий кейс стартует новым чатом (clear() снимает
       * блокировку — useTeacherChat:640).
       */
      kind: "quizGenerated";
      /** Минимальное число вопросов в сгенерированном квизе (по умолчанию 1). */
      minQuestions?: number;
      /** Минимальное число вариантов ответа текущего вопроса (по умолчанию 2). */
      minOptions?: number;
      /**
       * Ожидаемое состояние блокировки ввода (`activeQuiz !== null`,
       * useTeacherChat:626). Не задано — не проверяем.
       */
      expectInputBlocked?: boolean;
      expect?: Expectation;
      timeoutMs?: number;
    }
  | {
      /**
       * Ничего не отправлять: ждать, что приложение само отправит сообщение
       * (авто-запуск после создания roadmap — ChatCard → pendingGrammarStart).
       *
       * Критерий — «user-bubble ≥ 2 и ответов ≥ minReplies», а не «ответов
       * стало больше»: авто-запрос уходит через 300мс после создания плана и
       * рисуется обычным сообщением пользователя, а его ответ обычно приходит
       * ещё на шаге `message` (там же ждёт waitIdle). Проверка «новых ответов
       * на этом шаге» была гонкой — прогон 2026-10-01 ждал несуществующий
       * третий ответ 300 секунд.
       */
      kind: "waitAuto";
      /** Ответов ассистента в чате всего, ожидается ≥ этого (по умолчанию 2). */
      minReplies?: number;
      expect?: Expectation;
      timeoutMs?: number;
    }
  | {
      /** Открыть сцену ролеплея («Войти в сцену» на карточке). */
      kind: "roleplayEnter";
      timeoutMs?: number;
    }
  | {
      /** Реплика в ролеплей-диалоге + ожидание ответа персонажа. */
      kind: "roleplaySend";
      input: string;
      timeoutMs?: number;
    }
  | {
      /** Выйти из сцены («Завершить сцену») обратно в чат. */
      kind: "roleplayExit";
      timeoutMs?: number;
    };

export interface Scenario {
  id: string;
  title: string;
  /** Файл документации AS IS, с которым сверяется сценарий. */
  doc: string;
  /**
   * Название чата в Sidebar — по нему видно, что тестируется.
   * По умолчанию «<id> — <title>».
   */
  chatTitle?: string;
  steps: Step[];
}

/**
 * Карточные маркеры — стабильные тексты из компонентов (src/components/lesson,
 * roleplay). Используются и для детекции, и для сверки в отчёте.
 */
export const CARD_MARKERS = [
  "Грамматика", // GrammarLessonCard
  "Практика", // PracticalLessonCard
  "Слова и фразы", // VocabularyCard
  "Мини-квиз", // QuizCard (interactive)
  "Результат квиза", // QuizCard (completed)
  "Учебный план готов!", // RoadmapCard
  "Ролевая игра — Сцена", // RoleplaySceneCard
] as const;

/**
 * Заголовок карточки исправлений: `text-[#c0392b] uppercase` (CorrectionCard.tsx:41).
 * Комбинация цвета+uppercase уникальна — Sidebar использует этот цвет без uppercase.
 */
export const CORRECTION_MARKER_CSS = '[class*="c0392b"][class*="uppercase"]';

export const scenarios: Scenario[] = [
  {
    id: "01-chat",
    title: "Свободный чат: приветствие и вопрос",
    doc: "DOC/llm/01-chat.md",
    steps: [
      {
        kind: "message",
        input: "Hello! How do I say that I am tired after work?",
        expect: { minReplies: 1, cardsAbsent: ["Мини-квиз", "Грамматика"] },
      },
    ],
  },
  {
    id: "01-chat-errors",
    title: "Свободный чат: сообщение с ошибками → карточка исправлений",
    doc: "DOC/llm/01-chat.md",
    steps: [
      {
        kind: "message",
        input:
          "Yesterday I goed to home and I don't saw my friend. Also I am agree with him about travels.",
        expect: {
          minReplies: 1,
          correctionCard: true,
          note: "correction запускается параллельно с chat (tools.ts, Promise.all)",
        },
      },
    ],
  },
  {
    id: "02-lesson",
    title: "Полный урок: грамматика + слова + квиз",
    doc: "DOC/llm/02-lesson.md",
    steps: [
      {
        kind: "message",
        input: "Научи меня Past Simple",
        expect: {
          minReplies: 1,
          cards: ["Грамматика", "Слова и фразы", "Мини-квиз"],
          note: "10 мин вместо стандартных 7: это самая тяжёлая генерация прогона",
        },
        // Урок = грамматика + слова + 10 вопросов квиза одной генерацией. Обычно
        // 2–3 минуты, но на Qwen3-4B прогона 2026-10-01 шаг один раз занял
        // 7 минут и уперся в общий лимит waitIdle (у llama-server и у потока
        // приложения своего таймаута нет, так что «зависнуть» и «медленно» не
        // отличить — берём с запасом).
        timeoutMs: 600_000,
      },
    ],
  },
  {
    id: "03-grammar",
    title: "Только грамматика: conditionals",
    doc: "DOC/llm/03-grammar.md",
    steps: [
      {
        kind: "message",
        input: "Только правила conditionals",
        expect: {
          minReplies: 1,
          cards: ["Грамматика"],
          cardsAbsent: ["Слова и фразы", "Мини-квиз"],
        },
      },
    ],
  },
  {
    id: "04-vocabulary",
    title: "Только слова: travel",
    doc: "DOC/llm/04-vocabulary.md",
    steps: [
      {
        kind: "message",
        input: "Слова на тему travel",
        expect: { minReplies: 1, cards: ["Слова и фразы"] },
      },
    ],
  },
  {
    id: "05-quiz",
    title: "Квиз по теме: проверяем только генерацию",
    doc: "DOC/llm/05-quiz.md",
    steps: [
      {
        kind: "message",
        input: "Хочу проверить знания по Present Perfect",
        expect: { minReplies: 1, cards: ["Мини-квиз"] },
      },
      {
        kind: "quizGenerated",
        minQuestions: 1,
        minOptions: 2,
        expectInputBlocked: true,
        expect: { cards: ["Мини-квиз"], cardsAbsent: ["Результат квиза"] },
      },
    ],
  },
  {
    id: "06-roadmap",
    title: "Учебный план + авто-сообщение после создания",
    doc: "DOC/llm/06-roadmap.md",
    steps: [
      {
        kind: "message",
        input: "Составь план подготовки к экзамену B2",
        expect: {
          minReplies: 1,
          cards: ["Учебный план готов!"],
          note: "далее ChatCard автоматически шлёт авто-сообщение (см. след. шаг)",
        },
      },
      {
        // Авто-запуск после создания плана: pendingGrammarStart → setTimeout 300мс
        // → «Объясни грамматику…»/«Напиши введение…» → новый ответ ассистента.
        // Отправки из теста нет — ждём, что ответов станет два при одном
        // сообщении пользователя.
        kind: "waitAuto",
        minReplies: 2,
        expect: {
          note: "авто-сообщение приложения (ChatCard, pendingGrammarStart)",
        },
        timeoutMs: 300_000,
      },
    ],
  },
  {
    id: "07-roleplay",
    title: "Генерация сцены ролевой игры",
    doc: "DOC/llm/07-roleplay-scene.md",
    steps: [
      {
        kind: "message",
        input: "Хочу попрактиковать собеседование",
        expect: { minReplies: 1, cards: ["Ролевая игра — Сцена"] },
      },
    ],
  },
  {
    id: "multi-turn",
    title: "Многоходовой диалог: три сообщения подряд в одном чате",
    doc: "DOC/llm/01-chat.md",
    steps: [
      {
        kind: "message",
        input: "Hi! My name is Anna, I am from Moscow.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Как по-английски сказать, что я вчера читала интересную книгу?",
        expect: { minReplies: 1, note: "проверяем использование контекста (в отчёте)" },
      },
      {
        kind: "message",
        input: "Спасибо! Now correct me: I goed to cinema and I am agree with my friend.",
        expect: { minReplies: 1, note: "модель должна видеть историю из 2 сообщений" },
      },
    ],
  },
  {
    id: "08-roleplay-dialog",
    title: "Ролеплей-диалог: реплики персонажа в открытой сцене",
    doc: "DOC/llm/08-roleplay-dialog.md",
    steps: [
      {
        kind: "message",
        input: "Хочу попрактиковать собеседование",
        expect: { minReplies: 1, cards: ["Ролевая игра — Сцена"] },
      },
      { kind: "roleplayEnter" },
      {
        kind: "roleplaySend",
        input: "Hello! I'm ready for the interview. Please ask me the first question.",
        timeoutMs: 180_000,
      },
      {
        kind: "roleplaySend",
        input: "I am a frontend developer with four years of experience.",
        timeoutMs: 180_000,
      },
      { kind: "roleplayExit" },
    ],
  },
  {
    id: "mixed-10",
    title: "Смешанный диалог: 10 сообщений подряд, имитация живого общения",
    doc: "DOC/llm/01-chat.md",
    steps: [
      {
        kind: "message",
        input: "Привет! Меня зовут Анна, я учу английский, чтобы свободно общаться на работе.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Как по-английски сказать «я устала после работы»?",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Переведи и объясни: «Вчера я провела совещание с иностранными партнёрами».",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Поправь мои ошибки: I goed to work and I am agree with my boss about that.",
        expect: { minReplies: 1, correctionCard: true },
      },
      {
        kind: "message",
        input: "Объясни коротко разницу между a little и a few.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Назови 5 слов на тему работа и карьеру с примерами предложений.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Как меня зовут и о чём был мой самый первый вопрос в этом чате?",
        expect: {
          minReplies: 1,
          replyContains: ["анн"],
          note: "память диалога: имя и первый вопрос (сообщение 1 при 10 в окне роутера)",
        },
      },
      {
        kind: "message",
        input: "Now write a short friendly message to my colleague about tomorrow's meeting.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Проверь: I will send you the report till Friday.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Спасибо за помощь! Это было очень полезно.",
        expect: { minReplies: 1, note: "завершение разговора" },
      },
    ],
  },
  {
    id: "mixed-20",
    title: "Смешанный диалог: 19 сообщений подряд, квиз в конце",
    doc: "DOC/llm/01-chat.md",
    steps: [
      {
        kind: "message",
        input: "Здравствуйте! Меня зовут Дмитрий, я программист из Казани.",
        expect: { minReplies: 1 },
      },
      // Первые шаги намеренно НЕ просят «план/с чего начать/улучшить уровень»:
      // на такие формулировки роутер отвечает roadmap (а roadmap тянет
      // авто-урок с квизом), и ввод встаёт на блокировку — кейс рассыпается
      // на середине. Прогон 2026-10-01: «Where should I start?» → план на
      // 8 юнитов, следом авто-грамматика, затем полный урок с «Мини-квиз»
      // и 16 последующих шагов не отправлены.
      {
        kind: "message",
        input: "Какие фильмы или сериалы посоветуешь, чтобы привыкнуть к английской речи на слух?",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "А как понять, что уровень уже близок к свободному разговору?",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Назови три упражнения, которые дают результат быстрее всего.",
        expect: {
          minReplies: 1,
          note: "контекст: модель должна опираться на свой предыдущий ответ",
        },
      },
      {
        kind: "message",
        input: "Yesterday I am going to office and I don't saw my manager at all.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Объясни по-русски все ошибки из моего прошлого сообщения.",
        expect: { minReplies: 1, note: "контекст: разбор предыдущей реплики" },
      },
      {
        kind: "message",
        input: "Как сказать по-английски, что я «опытный разработчик»?",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Дай три синонима к слову important.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Translate: На прошлой неделе мы выпустили новую версию продукта.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Какие временные формы ты использовала в примерах выше?",
        expect: { minReplies: 1, note: "контекст: разбор собственных примеров из диалога" },
      },
      {
        kind: "message",
        input: "What was my name and what is my job?",
        expect: {
          minReplies: 1,
          replyContains: ["дмитр"],
          note: "память: имя из сообщения 1 (за пределами окна в 10 сообщений роутера)",
        },
      },
      {
        kind: "message",
        input: "Напиши небольшое письмо коллеге с приглашением на встречу в четверг.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "А теперь то же самое, но короче — в два предложения.",
        expect: { minReplies: 1, note: "контекст: сокращение своего же письма" },
      },
      {
        kind: "message",
        input: "Какие фразы пригодятся на собеседовании? Назови пять.",
        expect: { minReplies: 1 },
      },
      {
        kind: "message",
        input: "Выбери из них самую полезную и объясни почему.",
        expect: { minReplies: 1, note: "контекст: выбор из своего же списка" },
      },
      {
        kind: "message",
        input: "Исправь: I am working here since two years and I didn't went to the conference.",
        expect: { minReplies: 1, correctionCard: true },
      },
      {
        kind: "message",
        input: "Повтори, пожалуйста, все темы, которые мы сегодня обсуждали в этом чате.",
        expect: { minReplies: 1, note: "память всего разговора" },
      },
      {
        kind: "message",
        input: "Спасибо большое, было приятно пообщаться. До встречи!",
        expect: { minReplies: 1, note: "завершение разговора" },
      },
      // Квиз — строго последним шагом: незавершённый квиз блокирует ввод
      // (useTeacherChat:626), и все следующие message-шаги встали бы в deadlock.
      {
        kind: "message",
        input: "Хочу мини-квиз по временным формам из этих примеров.",
        expect: { minReplies: 1, cards: ["Мини-квиз"] },
      },
      {
        kind: "quizGenerated",
        minQuestions: 1,
        minOptions: 2,
        expectInputBlocked: true,
        expect: { cards: ["Мини-квиз"], cardsAbsent: ["Результат квиза"] },
      },
    ],
  },
];
