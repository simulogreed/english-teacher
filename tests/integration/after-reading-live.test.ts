import { describe, it, expect } from "vitest";
import { generateAfterReading } from "@/lib/reader/generateAfterReading";
import { checkEvidence } from "@/lib/reader/validate";
import type {
  Reader,
  ReaderChapter,
  ReaderGapFillAnswerKey,
  ReaderMatchingAnswerKey,
  ReaderDiscussionAnswerKey,
} from "@/types/reader";

/**
 * F6 / AC-F6-1, AC-F6-3 [live LLM]: реальная 4B-модель строит after-reading по
 * тексту книги; evidence каждого задания подтверждается в тексте, payload не
 * содержит ответов. Один промах модели допустим — тест повторяет генерацию один
 * раз (внутри самой функции уже есть ровно один repair).
 *
 * Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/after-reading-live.test.ts
 * Без флага/без llama-server на :8081 тест пропускается — пропуск НЕ закрывает AC.
 */

const live =
  process.env.LIVE_LLM === "1" &&
  (await fetch("http://127.0.0.1:8081/health")
    .then((response) => response.ok)
    .catch(() => false));

const READER: Reader = {
  id: "r-live",
  chatId: null,
  title: "The Missing Letter",
  level: "A2",
  blurb: "Anna finds a letter and an old key in a quiet town.",
  people: [
    { name: "Anna", role: "librarian" },
    { name: "Marta", role: "retired teacher" },
  ],
  plan: {
    chapters: [
      { number: 1, title: "The Letter", summary: "Anna gets a strange letter." },
      { number: 2, title: "The Garden", summary: "Anna finds a key under a stone." },
    ],
    people: [
      { name: "Anna", role: "librarian" },
      { name: "Marta", role: "retired teacher" },
    ],
  },
  glossary: [],
  chapterCount: 2,
  currentChapter: 2,
  status: "completed",
  createdAt: "2026-10-24T00:00:00.000Z",
  updatedAt: "2026-10-24T00:00:00.000Z",
};

const CHAPTERS: ReaderChapter[] = [
  {
    id: "c1",
    readerId: "r-live",
    number: 1,
    title: "The Letter",
    text: "Anna worked in a small library near the sea. One rainy morning a letter arrived for her. It had no stamp and no address, only her name in blue ink. Inside there was one line: the key is under the stone in the garden. Anna read the sentence three times. She did not know who wrote it.",
    summary: "Anna gets a strange letter.",
    glossary: [],
    questions: [],
    wordCount: 60,
    createdAt: "2026-10-24T00:00:00.000Z",
  },
  {
    id: "c2",
    readerId: "r-live",
    number: 2,
    title: "The Garden",
    text: "Behind the library there was a small garden with old trees and a broken bench. Anna looked under every stone she could find. Her hands became cold and dirty. After twenty minutes she found a small black key under the last stone near the wall. She showed the key to Marta, her friend. Marta was silent for a moment and then said that there was one more door behind the old newspapers.",
    summary: "Anna finds a key under a stone.",
    glossary: [],
    questions: [],
    wordCount: 70,
    createdAt: "2026-10-24T00:00:00.000Z",
  },
];

function bookText(): string {
  return CHAPTERS.map((chapter) => `## ${chapter.title}\n\n${chapter.text}`).join("\n\n");
}

describe.skipIf(!live)("after-reading по реальной локальной LLM", () => {
  it("три группы упражнений с подтверждённым evidence и чистым payload", async () => {
    let exercises;
    try {
      exercises = await generateAfterReading({ reader: READER, chapters: CHAPTERS });
    } catch {
      // Модель может промахнуться дважды подряд — второй полный проход.
      exercises = await generateAfterReading({ reader: READER, chapters: CHAPTERS });
    }

    expect(exercises.map((exercise) => exercise.type)).toEqual([
      "gap-fill",
      "matching",
      "discussion",
    ]);
    expect(exercises.every((exercise) => exercise.chapterNumber === null)).toBe(true);

    const text = bookText();
    const gapFill = exercises[0];
    const matching = exercises[1];
    const discussion = exercises[2];

    for (const exercise of exercises) {
      const payload = JSON.stringify(exercise.payload);
      expect(payload).not.toContain("evidence");
      expect(payload).not.toContain("acceptIf");
    }

    const gapItems = (gapFill.answerKey as ReaderGapFillAnswerKey).items;
    expect(gapItems.length).toBeGreaterThanOrEqual(4);
    for (const item of gapItems) {
      expect(checkEvidence(item.evidence, text).ok).toBe(true);
    }

    const pairs = (matching.answerKey as ReaderMatchingAnswerKey).pairs;
    expect(pairs.length).toBeGreaterThanOrEqual(4);
    for (const pair of pairs) {
      expect(checkEvidence(pair.evidence, text).ok).toBe(true);
    }

    const samples = (discussion.answerKey as ReaderDiscussionAnswerKey).samples;
    expect(samples.length).toBeGreaterThanOrEqual(2);
    for (const sample of samples) {
      expect(checkEvidence(sample.evidence, text).ok).toBe(true);
    }
  }, 900_000);
});
