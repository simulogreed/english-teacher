interface TopicTemplate {
  name: string;
  description: string;
}

export const TOPIC_TEMPLATES: Record<string, TopicTemplate[]> = {
  A1: [
    {
      name: "Глагол to be (Present Simple)",
      description:
        "Утвердительные, отрицательные и вопросительные формы: I am, you are, he is; краткие ответы Yes, I am / No, he isn't",
    },
    {
      name: "Артикли a / an",
      description:
        "Неопределённый артикль с исчисляемыми существительными в единственном числе; выбор между a и an по звуку",
    },
    { name: "Личные местоимения", description: "Субъектные формы: I, you, he, she, it, we, they" },
    {
      name: "Притяжательные прилагательные",
      description:
        "my, your, his, her, its, our, their; отличие от притяжательных местоимений (вводится только форма прилагательного)",
    },
    {
      name: "Present Simple",
      description:
        "Регулярные действия и факты; окончание -s/-es в 3-м лице; вспомогательный глагол do/does в вопросах и отрицаниях",
    },
    {
      name: "Глагол have got",
      description:
        "Обозначение принадлежности и характеристик; have got / has got; вопросы и отрицания",
    },
    {
      name: "Повелительное наклонение (Imperative)",
      description: "Команды и инструкции: Open your book. Don't run.",
    },
    {
      name: "Present Continuous",
      description:
        "Действия, происходящие прямо сейчас; образование с am/is/are + -ing; сигнальные слова now, at the moment",
    },
    {
      name: "Существительные: единственное и множественное число",
      description:
        "Правильное множественное с -s/-es; неправильные формы (man → men, child → children)",
    },
    {
      name: "Указательные местоимения",
      description: "this / that / these / those; различие по близости и числу",
    },
    {
      name: "Предлоги места",
      description:
        "in, on, at, under, next to, behind, in front of; базовое употребление для описания расположения предметов",
    },
    {
      name: "Количественные слова: some / any",
      description:
        "some в утвердительных предложениях, any в вопросах и отрицаниях; только для введения понятия",
    },
    {
      name: "Вопросительные слова",
      description:
        "what, who, where, when, how; построение простых вопросов без вспомогательного глагола и с ним",
    },
    {
      name: "Конструкция there is / there are",
      description:
        "Описание наличия предметов; вопросы и отрицания; there was / there were вводится опционально",
    },
    {
      name: "Прилагательные: базовое употребление",
      description:
        "Позиция перед существительным и после to be; нет степеней сравнения (только ознакомление)",
    },
    {
      name: "Can / Can't",
      description:
        "Выражение способности и возможности; вопросы Can you…?; отличие от could не разбирается",
    },
  ],
  A2: [
    {
      name: "Past Simple: правильные глаголы",
      description:
        "Образование с -ed; орфографические правила (stopped, tried); вопросы и отрицания с did",
    },
    {
      name: "Past Simple: неправильные глаголы",
      description:
        "Базовый список неправильных глаголов (50–80 форм); употребление с маркерами yesterday, last week, ago",
    },
    {
      name: "Глагол to be в Past Simple",
      description: "was / were; вопросы, отрицания, краткие ответы",
    },
    {
      name: "Future: going to",
      description:
        "Планы и намерения; предсказания на основе видимых признаков; структура am/is/are + going to + инфинитив",
    },
    {
      name: "Future: will",
      description:
        "Спонтанные решения, предложения, обещания; I'll, won't; на этом уровне — базовое разграничение с going to",
    },
    {
      name: "Present Continuous для будущего",
      description:
        "Запланированные личные договорённости (I'm meeting Tom tonight); сопоставление с going to",
    },
    {
      name: "Степени сравнения прилагательных",
      description:
        "-er / -est для коротких; more / most для длинных; неправильные (good → better → best)",
    },
    {
      name: "Наречия частотности",
      description:
        "always, usually, often, sometimes, rarely, never; позиция в предложении; вопросы How often…?",
    },
    {
      name: "Предлоги времени",
      description:
        "at (время), on (день), in (месяц, год, период); устойчивые выражения at night, in the morning, on Monday",
    },
    {
      name: "Исчисляемые и неисчисляемые существительные",
      description:
        "Разграничение; употребление a/an только с исчисляемыми; some/any/much/many/a lot of",
    },
    {
      name: "Притяжательный падеж ('s)",
      description: "John's car, the children's room; отличие от of для неодушевлённых предметов",
    },
    {
      name: "Объектные местоимения",
      description: "me, you, him, her, it, us, them; позиция после глагола и предлога",
    },
    {
      name: "Модальные глаголы: must / mustn't / don't have to",
      description:
        "Обязательность и запрет; разграничение mustn't (запрет) и don't have to (отсутствие необходимости)",
    },
    {
      name: "Модальные глаголы: should / shouldn't",
      description: "Совет и рекомендация; I think you should…",
    },
    {
      name: "Вопросительные конструкции с предлогами",
      description: "Who are you talking to? What are you looking for?",
    },
    {
      name: "Союзы: and, but, because, so, or",
      description: "Соединение простых предложений; базовая сложносочинённая связь",
    },
    {
      name: "Конструкция would like",
      description:
        "Вежливые просьбы и предложения; I'd like…, Would you like…?; отличие от like + -ing",
    },
    {
      name: "Предлоги движения",
      description:
        "to, into, out of, through, past, along, across; употребление с глаголами движения",
    },
  ],
  B1: [
    {
      name: "Present Perfect: введение",
      description:
        "Связь прошлого с настоящим; have/has + V3; маркеры ever, never, just, already, yet; отличие от Past Simple (действие vs. время)",
    },
    {
      name: "Present Perfect Continuous",
      description:
        "Действие, начавшееся в прошлом и продолжающееся сейчас; маркеры for, since, how long; акцент на длительности процесса",
    },
    {
      name: "Past Continuous",
      description:
        "Действие в процессе в прошлый момент; прерванное действие (was reading when…); фоновые действия в нарративе",
    },
    {
      name: "Used to",
      description:
        "Прошлые привычки и состояния, которых нет сейчас; отличие от would для привычек (вводится разграничение)",
    },
    {
      name: "Первый условный тип (First Conditional)",
      description:
        "Реальные условия в будущем; If + Present Simple, will + инфинитив; вариации с unless, as long as",
    },
    {
      name: "Второй условный тип (Second Conditional)",
      description:
        "Гипотетические / маловероятные ситуации; If + Past Simple, would + инфинитив; I wish + Past Simple",
    },
    {
      name: "Пассивный залог: Present и Past Simple",
      description: "is/are made, was/were built; когда использовать пассив; опускание агента",
    },
    {
      name: "Инфинитив и герундий (базовое разграничение)",
      description:
        "Глаголы с -ing (enjoy, finish, avoid) и с инфинитивом (want, decide, hope); глаголы с двумя формами без изменения смысла (like doing / to do)",
    },
    {
      name: "Модальные глаголы: could, might, may",
      description:
        "Возможность и вероятность в настоящем/будущем; степень уверенности; сопоставление might vs. may vs. could",
    },
    {
      name: "Модальные глаголы: must / can't (дедукция)",
      description: "Логический вывод о настоящем: He must be tired. She can't be serious.",
    },
    {
      name: "Относительные придаточные: defining",
      description:
        "who, which, that, where, when, whose; необходимые определения без запятых; возможность опустить that/which/who",
    },
    {
      name: "Косвенная речь: утверждения",
      description:
        "Сдвиг времён (is → was, will → would); смена местоимений и наречий места/времени",
    },
    {
      name: "Косвенная речь: вопросы и команды",
      description:
        "Косвенные вопросы (He asked where I lived); косвенные приказы (She told me to stop)",
    },
    {
      name: "Наречия и прилагательные: сравнение",
      description:
        "as…as, not as…as; конструкции much/far/a bit + сравнительная степень; the + превосходная",
    },
    {
      name: "Артикли: продвинутое употребление",
      description:
        "Определённый артикль с уникальными объектами, географическими названиями, обобщениями; нулевой артикль",
    },
    {
      name: "Предложения с -ing формой (причастные конструкции — введение)",
      description: "Feeling tired, he went to bed; замена придаточных времени и причины",
    },
    {
      name: "Связующие слова и дискурсивные маркеры",
      description:
        "however, although, despite, in spite of, therefore, as a result; оформление логической связи в тексте",
    },
  ],
  B2: [
    {
      name: "Present Perfect vs. Past Simple: углублённо",
      description:
        "Нюансы выбора в зависимости от временной перспективы говорящего; британский vs. американский узус",
    },
    {
      name: "Present Perfect Simple vs. Continuous: углублённо",
      description:
        "Акцент на результате (I've written the report) vs. процессе (I've been writing all day); постоянные vs. временные состояния",
    },
    {
      name: "Past Perfect Simple",
      description:
        "Предпрошедшее время для последовательности событий; had + V3; употребление в нарративе и в придаточных",
    },
    {
      name: "Past Perfect Continuous",
      description:
        "Длительное действие до определённого момента в прошлом; причина прошлого состояния (She was tired because she'd been working…)",
    },
    {
      name: "Future Perfect и Future Continuous",
      description:
        "will have done (действие завершится к моменту); will be doing (действие в процессе в будущий момент); разграничение двух форм",
    },
    {
      name: "Третий условный тип (Third Conditional)",
      description:
        "Нереальные условия в прошлом; If + Past Perfect, would have + V3; смешанные условные (mixed conditionals)",
    },
    {
      name: "Смешанный условный тип",
      description:
        "If I had studied harder, I would be a doctor now; комбинации 2-го и 3-го типов; выражение сожаления",
    },
    {
      name: "Пассивный залог: все времена",
      description:
        "Пассив в Present/Past/Future Perfect, Continuous; пассив с модальными глаголами (must be done, should have been told)",
    },
    {
      name: "Причастные конструкции (развёрнуто)",
      description:
        "-ing и -ed причастия в роли определения и обстоятельства; reduced relative clauses; абсолютные конструкции",
    },
    {
      name: "Инверсия (Inversion)",
      description:
        "Инверсия после never, rarely, not only, no sooner, hardly; условные предложения без if (Should you need help…, Had I known…)",
    },
    {
      name: "Относительные придаточные: non-defining",
      description:
        "Запятые и интонация; невозможность использовать that; which для ссылки на всё предложение",
    },
    {
      name: "Cleft sentences",
      description:
        "It was John who…; What I need is…; фокусировка информации; эмфатические конструкции",
    },
    {
      name: "Герундий и инфинитив: тонкости",
      description:
        "Глаголы с изменением смысла (remember doing vs. to do, stop doing vs. to do, try doing vs. to try); перфектный инфинитив и герундий",
    },
    {
      name: "Модальные глаголы в прошедшем",
      description:
        "should have done, could have done, must have done, needn't have done; ретроспективная оценка и критика",
    },
    {
      name: "Reported speech: продвинутое",
      description:
        "say vs. tell vs. ask; reporting verbs (admit, deny, suggest, insist, warn); конструкции с герундием и инфинитивом",
    },
    {
      name: "Артикли с абстрактными понятиями и обобщениями",
      description:
        "Life is short vs. The life of a teacher; употребление с именами собственными, учреждениями, СМИ",
    },
    {
      name: "Субъюнктив (Subjunctive)",
      description:
        "Формальный субъюнктив после suggest, recommend, insist, demand (It's essential that he be informed); архаичные формы",
    },
    {
      name: "Эмфатические конструкции",
      description:
        "do/does/did для усиления (I do agree); усилительные наречия; повторение для эффекта в письменной речи",
    },
  ],
  C1: [
    {
      name: "Видо-временная система: комплексный обзор",
      description:
        "Тончайшие различия между Simple и Continuous, Perfect и Simple в художественном, научном и публицистическом тексте; авторская перспектива и точка зрения",
    },
    {
      name: "Модальность: нюансы и оттенки",
      description:
        "Разграничение will/would/may/might/could/must/shall в контексте эпистемической и деонтической модальности; модальность в академическом и деловом стиле",
    },
    {
      name: "Условные конструкции: нестандартные формы",
      description:
        "were to (If he were to resign…); supposing, provided that, on condition that, as long as; условия в юридическом и формальном регистре",
    },
    {
      name: "Инфинитивные и герундиальные конструкции: углублённо",
      description:
        "Перфектный герундий (having done), перфектный инфинитив (to have done); пассивный герундий/инфинитив; конструкции типа be said to, be thought to",
    },
    {
      name: "Nominalization (номинализация)",
      description:
        "Преобразование глаголов и прилагательных в существительные (conclude → conclusion); роль номинализации в академическом и деловом письме",
    },
    {
      name: "Конструкции с дополнением + инфинитив/причастие",
      description:
        "see him run / running, make her do, have it done, want them to leave; системный обзор всех конструкций",
    },
    {
      name: "Косвенная речь: сложные случаи",
      description:
        "reporting verbs с нестандартными паттернами (threaten to, accuse of, congratulate on); опускание сдвига времён; репортаж в академических текстах",
    },
    {
      name: "Текстовая когезия и когерентность",
      description:
        "Reference (местоименная, лексическая), substitution, ellipsis; дискурсивные маркеры для структурирования аргументации",
    },
    {
      name: "Инверсия: продвинутые случаи",
      description:
        "Инверсия в формальных условных без if; инверсия после обстоятельств места (On the table lay a letter); стилистическая роль инверсии",
    },
    {
      name: "Предложные фразы и фразовые глаголы: системный подход",
      description:
        "Многозначность фразовых глаголов; стилистические эквиваленты (put off = postpone); употребление в разных регистрах",
    },
    {
      name: "Ellipsis и Substitution",
      description:
        "Опускание глагольных групп (A: Are you coming? B: I hope so / I think so); усечённые инфинитивы (I wanted to but couldn't); роль в разговорной и письменной речи",
    },
    {
      name: "Стилистические регистры: грамматические маркеры",
      description:
        "Разница в синтаксисе формального, нейтрального и разговорного стилей; грамматические особенности академического письма",
    },
    {
      name: "Придаточные предложения: все типы системно",
      description:
        "noun clauses, adverbial clauses, relative clauses; конкурирующие структуры; степень формальности",
    },
  ],
  C2: [
    {
      name: "Аспектуальные нюансы",
      description:
        "Как выбор вида и времени меняет смысл высказывания: завершённость, длительность, повторяемость и отношение говорящего к событию; практика на живых примерах из речи, новостей и художественных текстов",
    },
    {
      name: "Модальность в дискурсе",
      description:
        "Модальные глаголы как маркеры позиции автора (hedging); градация уверенности в академическом письме; историческая эволюция модальных значений",
    },
    {
      name: "Архаичные и литературные грамматические формы",
      description:
        "Субъюнктив в формальных и архаичных контекстах (lest he forget); инвертированные конструкции в поэзии и классической прозе",
    },
    {
      name: "Синтаксическая гибкость и вариативность",
      description:
        "Свободное использование сложных синтаксических структур ради стилистического эффекта; параллелизм, анафора, хиазм",
    },
    {
      name: "Грамматическая метафора",
      description:
        "Замена глагольных процессов именными группами для создания абстракции; теория Хэллидея применительно к построению текста",
    },
    {
      name: "Прагматика и грамматика",
      description:
        "Как грамматический выбор передаёт отношение, вежливость, иронию, дистанцию; имплицитные смыслы через синтаксис",
    },
    {
      name: "Исторические изменения в грамматике",
      description:
        "Эволюция форм (thou/thee → you); изменение значений модальных глаголов; разграничение prescriptive и descriptive грамматики",
    },
    {
      name: "Грамматика идиом и устойчивых выражений",
      description:
        "Внутренняя грамматика идиом; случаи, когда идиомы допускают трансформации (take a decision / make a decision), а когда — нет",
    },
    {
      name: "Дискурсивный анализ через грамматику",
      description:
        "Тема-рема, данное-новое; топикализация; информационная структура предложения в зависимости от контекста",
    },
  ],
};

const LEVEL_CODES: Record<string, readonly string[]> = {
  beginner: ["A1", "A2"],
  intermediate: ["B1", "B2"],
  advanced: ["C1", "C2"],
};

function topicLevelCodes(level?: string): readonly string[] {
  if (!level) return [];
  const upper = level.toUpperCase();
  if (/^[ABC][12]$/.test(upper)) return [upper];
  return LEVEL_CODES[level.toLowerCase()] ?? [];
}

/**
 * Описание темы по точному названию.
 *
 * Раньше поиск шёл через `includes()` в обе стороны и без учёта уровня:
 * запрос «Past Simple» получал описание только правильных глаголов, а
 * случайное совпадение подстроки могло подменить scope урока. Здесь:
 *   1) сначала ищем точное совпадение по всем уровням;
 *   2) затем — однозначный prefix вида «Тема: подтема» в пределах уровня;
 *   3) при неоднозначности возвращаем undefined, чтобы генератор не получил
 *      ложное ограничение.
 */
export function findTopicDescription(topicName: string, level?: string): string | undefined {
  const query = topicName.toLowerCase().trim().replace(/\s+/g, " ");
  if (!query) return undefined;

  const all = Object.values(TOPIC_TEMPLATES).flat();
  const exact = all.find((t) => t.name.toLowerCase() === query);
  if (exact) return exact.description;

  const codes = topicLevelCodes(level);
  const scoped = codes.length > 0 ? codes.flatMap((code) => TOPIC_TEMPLATES[code] ?? []) : all;

  const prefixes = scoped.filter((t) => {
    const name = t.name.toLowerCase();
    if (!name.startsWith(query) || name.length === query.length) return false;
    // «Present Perfect» матчит «Present Perfect: введение», но не
    // «Present Perfect Continuous» — продолжение должно быть подписью/уточнением.
    const separator = name.slice(query.length).trimStart()[0];
    return [":", "(", "[", "-", "–", "—"].includes(separator);
  });

  return prefixes.length === 1 ? prefixes[0].description : undefined;
}
