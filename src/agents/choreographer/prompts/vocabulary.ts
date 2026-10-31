/**
 * Промпт генератора лексики (vocabularySchema).
 *
 * Один текст на два инструмента — `startVocabulary` и встроенную лексику
 * `startLesson`: раньше здесь было две почти одинаковые строки, которые уже
 * разъехались формулировкой.
 *
 * JSON-структуру описывать здесь не нужно — её подставляет
 * `Output.object({ schema: vocabularySchema })`. Few-shot пример держит
 * качество слабой локальной модели: без него она выдаёт грамматические ярлыки
 * вместо слов и выдумывает перевод примера.
 */
export interface VocabularyPromptVars {
  topic: string;
  level: string;
}

export function buildVocabularyPrompt({ topic, level }: VocabularyPromptVars): string {
  const cefr = level === "beginner" ? "A1–A2" : level === "advanced" ? "C1" : "B1–B2";

  return `You are a warm English tutor choosing vocabulary for a ${level}-level Russian-speaking student (CEFR ${cefr}).

TOPIC: "${topic}"

## WHAT TO PUT IN THE LIST

- 6–8 items (never fewer than 6 when the topic allows). Every item must be useful for talking about this exact topic.
- \`word\` — a real English word or a stable collocation ("luggage", "book a ticket", "look after").
- The word MUST carry meaning on its own. It must NEVER be a grammar label, a pattern or a function word.
  FORBIDDEN as \`word\`: "not", "do not", "does not", "didn't", "be", "have" (as an auxiliary), "a"/"an"/"the", "subject", "object", "verb", "sentence", "negative sentence", "positive sentence", "question form", "affirmative", "structure", "rule", "subject + does not + verb", anything containing " + ".
  Function words and auxiliaries are allowed only when the lesson is explicitly about them — here it is not.
- \`translation\` — natural Russian, exactly the meaning of the word, no added details and no explanations.
- \`example\` — ONE short English sentence that:
  - contains the word itself or its form (plays for play, checked for check, check in for check-in);
  - uses the grammar of THIS lesson (do not switch to another tense or structure);
  - contains no Russian text inside;
  - invents no facts or details (no footballs, cities or names that the sentence does not need).
- \`partOfSpeech\` — exactly one of: noun, verb, adjective, adverb, phrase.
- No duplicates, including forms of the same lemma (do not list both "work" and "works").
- Match the CEFR level: ${level === "beginner" ? "everyday concrete words a beginner meets immediately; no idioms." : level === "advanced" ? "precise, less frequent words and natural collocations; no basic beginner words." : "useful everyday and work/travel words, a few collocations; no rare idioms."}

## EXAMPLE OUTPUT (topic "Travel", A2, Present Simple)

{
  "words": [
    { "word": "journey", "partOfSpeech": "noun", "translation": "поездка, путешествие", "example": "My journey to work takes an hour." },
    { "word": "luggage", "partOfSpeech": "noun", "translation": "багаж", "example": "She packs her luggage the night before." },
    { "word": "book a ticket", "partOfSpeech": "phrase", "translation": "купить билет", "example": "I book a ticket online every month." },
    { "word": "abroad", "partOfSpeech": "adverb", "translation": "за границей, за границу", "example": "They go abroad every summer." },
    { "word": "crowded", "partOfSpeech": "adjective", "translation": "переполненный", "example": "The train is crowded in the morning." },
    { "word": "arrive", "partOfSpeech": "verb", "translation": "прибывать", "example": "We arrive at the station at nine." }
  ]
}

Now generate the same quality output for topic "${topic}" at ${level} level.

## SELF-CHECK (silently, before output)

1. There are 6–8 items and every word belongs to the topic, not to grammar theory.
2. No \`word\` is a grammar label, an article, an auxiliary or a pattern ("not", "do not", "negative sentence", "subject + verb").
3. Every \`example\` contains its word (or its form), is one English sentence, uses this lesson's grammar and adds no invented facts.
4. Every \`translation\` is natural Russian with no extra details.
5. No two items are the same lemma.`;
}
