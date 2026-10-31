import { z } from "zod";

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
          questionNumber: z.number(),
          question: z.string(),
          options: z.array(z.string()).length(4),
          correctIndex: z.number().min(0).max(3),
        }),
        z.object({
          type: z.literal("vocabulary"),
          questionNumber: z.number(),
          word: z.string(),
          question: z.string(),
          options: z.array(z.string()).length(4),
          correctIndex: z.number().min(0).max(3),
        }),
        z.object({
          type: z.literal("insert"),
          questionNumber: z.number(),
          sentenceToInsert: z.string(),
          options: z
            .array(
              z.object({
                position: z.enum(["A", "B", "C", "D"]),
                description: z.string(),
              }),
            )
            .length(4),
          correctPosition: z.enum(["A", "B", "C", "D"]),
        }),
        z.object({
          type: z.literal("proseSummary"),
          questionNumber: z.number(),
          introSentence: z.string(),
          options: z
            .array(
              z.object({
                id: z.string(),
                text: z.string(),
              }),
            )
            .length(6),
          correctAnswers: z.array(z.string()).min(3).max(3),
        }),
      ]),
    )
    .length(10),
});

export const toeflReadingSchema = z.object({
  passages: z.array(toeflPassageSchema).length(2),
});

export type TOEFLPassage = z.infer<typeof toeflPassageSchema>;
export type TOEFLReadingTest = z.infer<typeof toeflReadingSchema>;
export type TOEFLQuestion = TOEFLPassage["questions"][0];

export interface UserAnswer {
  questionIndex: number;
  answer: string | string[];
}

export const toeflListeningQuestionSchema = z.object({
  question_id: z.string(),
  question_type: z.enum([
    "gist_content",
    "gist_purpose",
    "detail",
    "function",
    "attitude",
    "multi_select",
    "table_match",
  ]),
  stem: z.string(),
  replay_snippet: z
    .object({
      start_s: z.number(),
      end_s: z.number(),
      transcript_excerpt: z.string(),
    })
    .nullable(),
  options: z
    .array(
      z.object({
        id: z.enum(["A", "B", "C", "D"]),
        text: z.string(),
      }),
    )
    .length(4),
  correct_ids: z.array(z.string()).min(1).max(2),
  select_count: z.union([z.literal(1), z.literal(2)]),
  table: z
    .object({
      columns: z.array(z.string()).min(2).max(3),
      rows: z
        .array(
          z.object({
            statement: z.string(),
            correct_col: z.string(),
          }),
        )
        .min(3)
        .max(5),
    })
    .nullable(),
  explanation: z.string(),
});

export const toeflListeningBlockSchema = z.object({
  block_id: z.string(),
  block_type: z.enum(["lecture", "conversation"]),
  level: z.string(),
  topic: z.string(),
  subject_area: z.string(),
  audio: z.object({
    title: z.string(),
    duration_sec: z.number(),
    speakers: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          voice_hint: z.enum(["male", "female"]),
        }),
      )
      .min(1)
      .max(3),
    transcript: z
      .array(
        z.object({
          speaker_id: z.string(),
          text: z.string(),
          timestamp_s: z.number(),
        }),
      )
      .min(8),
  }),
  questions: z.array(toeflListeningQuestionSchema),
});

export const toeflListeningSchema = z.object({
  blocks: z.array(toeflListeningBlockSchema).min(2).max(3),
});

export type TOEFLListeningQuestion = z.infer<typeof toeflListeningQuestionSchema>;
export type TOEFLListeningBlock = z.infer<typeof toeflListeningBlockSchema>;
export type TOEFLListeningSection = z.infer<typeof toeflListeningSchema>;

// ─── SPEAKING ───────────────────────────────────────────────

export type SpeakingTaskType =
  "independent" | "integrated_campus" | "integrated_academic" | "integrated_lecture";

export interface SpeakingBlock {
  task_id: string;
  task_type: SpeakingTaskType;
  level: string;
  timing: {
    reading_sec: number | null;
    prep_sec: number;
    response_sec: number;
  };
  prompt: { stem: string; instruction: string } | null;
  reading_passage: { title: string; body: string; key_term: string } | null;
  lecture: {
    title: string;
    duration_sec: number;
    speaker: { name: string; voice_hint: "male" | "female" };
    transcript: string;
    example_used: string;
  } | null;
  speaking_question: string;
  sample_answer: string;
  key_points: string[];
  scoring_rubric: {
    delivery: string;
    language_use: string;
    topic_dev: string;
  };
}

export interface SpeakingScore {
  scores: { delivery: number; language_use: number; topic_dev: number };
  total: number;
  toefl_equivalent: number;
  feedback: {
    strengths: string[];
    improvements: string[];
    model_sentence: string;
  };
  coverage: { point_1: boolean; point_2: boolean; point_3: boolean };
}

export interface SpeakingTaskResult {
  task_id: string;
  task_type: SpeakingTaskType;
  transcript: string;
  duration_sec: number;
  wpm: number;
  score: SpeakingScore;
}

// ─── WRITING ────────────────────────────────────────────────

export type WritingTaskType = "integrated" | "academic_discussion";

export interface WritingBlock {
  task_id: string;
  task_type: WritingTaskType;
  level: string;
  timing: {
    reading_sec: number | null;
    writing_sec: number;
    min_words: number;
    max_words: number | null;
    target_words: number;
  };
  reading_passage: {
    title: string;
    paragraphs: string[];
    three_points: string[];
  } | null;
  lecture: {
    title: string;
    duration_sec: number;
    speaker: { name: string; voice_hint: "male" | "female" };
    transcript: string;
    counter_points: string[];
    relationship: "challenges" | "supports";
  } | null;
  discussion: {
    professor_question: {
      name: string;
      question: string;
      topic_area: string;
    };
    student_responses: {
      name: string;
      position: string;
      text: string;
    }[];
  } | null;
  writing_prompt: string;
  scoring_criteria: {
    key_points_to_cover: string[];
    sample_response: string;
    avoid_elements: string[];
  };
}

export interface WritingScore {
  task_type: WritingTaskType;
  scores: Record<string, number>;
  total_raw: number;
  toefl_score: number;
  word_count: number;
  key_points_covered: Record<string, boolean>;
  feedback: {
    strengths: string[];
    improvements: string[];
    rewritten_sentence: string;
    vocabulary_suggestions: { original: string; better: string; reason: string }[];
  };
}

export interface WritingTaskResult {
  task_id: string;
  task_type: WritingTaskType;
  essay_text: string;
  word_count: number;
  time_used_sec: number;
  score: WritingScore;
}

// ─── EXAM SESSION ───────────────────────────────────────────

export interface ExamSession {
  id: string;
  userId: string;
  level: string;
  status: "in_progress" | "completed" | "abandoned";
  readingScore: number | null;
  readingTotal: number | null;
  readingAnswers: Record<number, string | string[]> | null;
  listeningScore: number | null;
  listeningTotal: number | null;
  listeningAnswers: Record<string, Record<number, string | string[]>> | null;
  speakingScore: number | null;
  speakingTasks: SpeakingTaskResult[] | null;
  writingScore: number | null;
  writingTasks: WritingTaskResult[] | null;
  overallScore: number | null;
  recommendations: ExamRecommendations | null;
  durationSec: number | null;
  completedAt: string | null;
  createdAt: string;
}

export interface ExamRecommendations {
  summary: string;
  sections: {
    reading?: { strengths: string[]; improvements: string[] };
    listening?: { strengths: string[]; improvements: string[] };
    speaking?: { strengths: string[]; improvements: string[] };
    writing?: { strengths: string[]; improvements: string[] };
  };
  nextSteps: string[];
}
