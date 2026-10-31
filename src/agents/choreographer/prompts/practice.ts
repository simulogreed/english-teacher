/**
 * Промпты карточек практики урока (PracticeHub): чтение, письмо, перевод,
 * диалог. Генерируются one-shot через llmGenerateObject — не через
 * инструменты роутера: активность живёт внутри карточки урока.
 */

export interface PracticePromptVars {
  /** Тема урока, например "Present Simple". */
  topic: string;
  /** Уровень студента (beginner/intermediate/advanced или CEFR). */
  level: string;
  /** Краткая выжимка правила из карточки грамматики. */
  ruleSummary?: string;
  /** Слова урока (word — перевод). */
  words?: Array<{ word: string; translation: string }>;
}

function wordsLine(words?: Array<{ word: string; translation: string }>): string {
  if (!words || words.length === 0) return "No vocabulary list available.";
  return words.map((w) => `${w.word} (${w.translation})`).join("; ");
}

export function buildReadingTextPrompt({
  topic,
  level,
  ruleSummary,
  words,
}: PracticePromptVars): string {
  return `Write a short story in English for a ${level}-level Russian-speaking learner about "${topic}".

REQUIREMENTS:
- 100-160 words, simple sentences, one short paragraph or two.
- The story MUST naturally use the grammar rule of the lesson${ruleSummary ? `: ${ruleSummary}` : ""}.
- The story MUST use at least 4 of these lesson vocabulary words: ${wordsLine(words)}.
- "wordsUsed" — ONLY the lesson words that appear verbatim in your text; never add a word "for show".
- "translation" = краткий пересказ истории на русском, 2-3 предложения (не дословный перевод).
- friendly, positive tone; present the words in natural context, no definitions.`;
}

export function buildWritingCheckPrompt(
  { topic, level, ruleSummary, words }: PracticePromptVars,
  studentText: string,
): string {
  return `Проверь текст ученика уровня ${level} по теме "${topic}".

ПРАВИЛО УРОКА: ${ruleSummary ?? topic}
СЛОВА УРОКА: ${wordsLine(words)}

ТЕКСТ УЧЕНИКА:
"""
${studentText}
"""

ТРЕБОВАНИЯ:
- Оцени, насколько текст следует правилу урока и использует его слова.
- errors: только реальные ошибки (грамматика, словоупотребление, порядок слов). "wrong" — ТОЧНАЯ подстрока из текста ученика; если ошибки нет — не выдумывай её.
- Если ошибок нет: errors = [] и score ≥ 70.
- praised: что получилось хорошо — обязательно конкретно.
- usedWords: слова урока, которые ученик действительно употребил (только если они есть в тексте).
- score: 0-100, будь доброжелателен, но честен; пустой текст — score 0.`;
}

export function buildTranslationSentencesPrompt({
  topic,
  level,
  ruleSummary,
  words,
}: PracticePromptVars): string {
  return `Составь 4-5 предложений для перевода с русского на английский для ученика уровня ${level} по теме "${topic}".

REQUIREMENTS:
- Each Russian sentence, translated to English, MUST exercise the lesson grammar rule${ruleSummary ? `: ${ruleSummary}` : ""}.
- Use lesson vocabulary where natural: ${wordsLine(words)}.
- Sentences go from easier to harder. Everyday situations.
- Каждое русское предложение однозначно: без местоимений с двойным прочтением (он/она/оно без явного подлежащего).
- "en" is the reference translation: grammatically perfect, natural English.`;
}

export function buildTranslationCheckPrompt(
  sentences: Array<{ ru: string; en: string }>,
  answers: Array<string>,
): string {
  const pairs = sentences
    .map(
      (s, i) =>
        `${i + 1}. RU: ${s.ru}\n   Reference EN: ${s.en}\n   Student EN: ${answers[i]?.trim() || "(пусто)"}`,
    )
    .join("\n\n");
  return `Проверь переводы ученика. Эталон — Reference, но считай верным любой грамматически правильный вариант, передающий тот же смысл (синонимы и другой порядок слов — не ошибка).

${pairs}

ТРЕБОВАНИЯ:
- results: по одному результату на каждое предложение, в том же порядке.
- isCorrect: true, если перевод грамматически корректен и передаёт смысл.
- corrected: правильный вариант на английском (эталон или исправление ответа ученика).
- comment: короткий комментарий на русском (1 предложение): что верно или в чём ошибка.`;
}

export function buildDialoguePrompt({
  topic,
  level,
  ruleSummary,
  words,
}: PracticePromptVars): string {
  return `Create a mini-dialogue in English for a ${level}-level Russian-speaking learner practising "${topic}".

REQUIREMENTS:
- 7 lines: 4 tutor lines and 3 student lines, strictly alternating tutor/student, starting with the tutor.
- The dialogue MUST END with a tutor QUESTION the learner can answer.
- The dialogue MUST repeatedly use the lesson grammar rule${ruleSummary ? `: ${ruleSummary}` : ""}.
- Weave in lesson vocabulary naturally: ${wordsLine(words)}.
- Everyday situation related to the topic (e.g. meeting a friend, at a café, planning a trip).
- Each line is short (max 15 words). "translation" = перевод реплики на русский.
- "title" = название ситуации на русском.`;
}

export function buildDialogueReplyPrompt(
  { topic, level, ruleSummary }: PracticePromptVars,
  tutorLine: string,
  studentReply: string,
): string {
  return `Ученик уровня ${level} отвечает на последнюю реплику тьютора в диалоге по теме "${topic}".

РЕПЛИКА ТЬЮТОРА:
"""
${tutorLine}
"""

ОТВЕТ УЧЕНИКА:
"""
${studentReply}
"""

ПРАВИЛО УРОКА: ${ruleSummary ?? topic}

ТРЕБОВАНИЯ:
- Проверь грамматику по правилу урока, уместность и смысл ответа.
- Считай верным любой естественный вариант, который отвечает на реплику тьютора.
- corrected: как эту мысль сказал бы носитель — естественный английский.
- comment: коротко по-русски, 1-2 предложения: что верно или в чём ошибка.
- Не выдумывай ошибок: если ответ корректен, isCorrect = true.
- isCorrect: true, если ответ грамматически корректен, уместен и отвечает на реплику.`;
}
