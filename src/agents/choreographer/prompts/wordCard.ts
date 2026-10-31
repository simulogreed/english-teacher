/**
 * Промпт генератора карточки одного слова (wordCardSchema) — глобальный
 * поиск вокабуляра, когда слова нет ни в одном уровне контент-пака.
 */
export interface WordCardPromptVars {
  word: string;
}

export function buildWordCardPrompt({ word }: WordCardPromptVars): string {
  return `Create a dictionary card for the English word "${word}" for a Russian-speaking English learner. Fill every field: the word itself unchanged, part of speech, Russian translation, IPA transcription, a short definition in simple English, 3 to 5 natural example sentences each with its Russian translation (the word must be used in every example), up to 4 common synonyms, and the CEFR level (A1–C2) of the word.`;
}
