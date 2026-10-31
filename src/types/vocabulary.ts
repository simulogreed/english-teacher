export interface VocabEntry {
  id: string;
  word: string;
  pos: string;
  translation: string;
  phonetic: string;
  definition: string;
  examples: { en: string; ru: string }[];
  synonyms: string[];
  cefrLevel: string;
  groupName: string;
  createdAt: string;
}

export interface UserWordProgress {
  id: string;
  userId: string;
  wordId: string;
  mastery: number;
  isFavorite: boolean;
  lastReviewedAt: string | null;
}

export interface VocabEntryWithProgress extends VocabEntry {
  mastery: number;
  isFavorite: boolean;
  lastReviewedAt: string | null;
}

export interface VocabGroup {
  id: string;
  name: string;
  cefrLevel: string;
  description: string;
  sortOrder: number;
}
