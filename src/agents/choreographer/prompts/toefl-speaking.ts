import type { SpeakingBlock } from "@/types/toefl";

/**
 * TOEFL Speaking — промпты генерации заданий и скоринга устного ответа.
 *
 * Раньше жили прямо в `SpeakingSectionScreen.tsx`.
 *
 * speakingBlockSchema — текстовый путь (TEXT_JSON_SCHEMAS), поэтому точная
 * JSON-структура продублирована в системном промпте — здесь это осознанно,
 * а не дубль Zod-схемы.
 */

const SPEAKING_JSON_STRUCTURE = `JSON structure (include EVERY field, use null where a block does not apply):
{
  "task_id": "task_N",
  "task_type": "...",
  "level": "...",
  "timing": { "reading_sec": number|null, "prep_sec": number, "response_sec": number },
  "prompt": { "stem": "...", "instruction": "..." } | null,
  "reading_passage": { "title": "...", "body": "...", "key_term": "..." } | null,
  "lecture": {
    "title": "...",
    "duration_sec": number,
    "speaker": { "name": "...", "voice_hint": "male" | "female" },
    "transcript": "...",
    "example_used": "..."
  } | null,
  "speaking_question": "...",
  "sample_answer": "...",
  "key_points": ["...", "...", "..."],
  "scoring_rubric": { "delivery": "...", "language_use": "...", "topic_dev": "..." }
}`;

const SPEAKING_SYSTEM_TEMPLATE = `You are a TOEFL iBT Speaking task generator.
Return ONLY valid JSON. No markdown. No explanations outside the JSON.
${SPEAKING_JSON_STRUCTURE}`;

export interface SpeakingTaskSpec {
  task_type: SpeakingBlock["task_type"];
  label: string;
  user: (level: string) => string;
}

export const SPEAKING_TASK_SPECS: SpeakingTaskSpec[] = [
  {
    task_type: "independent",
    label: "Task 1 (Independent)",
    user: (level) => `Generate a TOEFL iBT Speaking Task 1 (Independent) for CEFR ${level} level.

Requirements:
- prompt.stem must present a genuine binary choice or preference question, universally relatable (no specialist knowledge).
- prompt.instruction: one short sentence telling the student what to include in the answer.
- reading_passage: null, lecture: null (the student only speaks, there is nothing to read or listen to).
- timing: { "reading_sec": null, "prep_sec": 15, "response_sec": 45 }.
- speaking_question repeats the choice question.
- sample_answer: 90-100 words, scores 4/4 on all rubric dimensions.
- key_points: exactly 3 items: main preference + 1 reason + 1 example.
- Do NOT generate questions about politics, religion, or controversial social topics.

Examples of good stems:
- "Some students prefer to study alone. Others prefer to study in groups. Which do you prefer?"
- "Do you agree that technology has made communication less personal? Use examples."`,
  },
  {
    task_type: "integrated_campus",
    label: "Task 2 (Campus announcement)",
    user: (
      level,
    ) => `Generate a TOEFL iBT Speaking Task 2 (Integrated Campus) for CEFR ${level} level.

Requirements:
- prompt: null.
- reading_passage: a campus announcement or notice, 60-90 words in 1-2 short paragraphs; key_term is the central topic of the announcement (for example "new campus shuttle route").
- lecture: transcript is a conversation of 100-140 words in which one student states an opinion about the announcement and gives exactly TWO reasons. lecture.speaker is that student. example_used is a short quoted phrase capturing the opinion.
- timing: { "reading_sec": 30, "prep_sec": 30, "response_sec": 60 }.
- speaking_question: "The student expresses an opinion about the announcement. Explain the opinion and the reasons the student gives."
- sample_answer: 100-115 words, scores 4/4.
- key_points: exactly 3 items: the opinion + reason 1 + reason 2.`,
  },
  {
    task_type: "integrated_academic",
    label: "Task 3 (Integrated Academic)",
    user: (
      level,
    ) => `Generate a TOEFL iBT Speaking Task 3 (Integrated Academic) for CEFR ${level} level.

Requirements for reading_passage:
- 75-100 words. Define the key_term clearly in the first sentence.
- Academic register. No examples — the passage only defines the concept. Exactly 2 short paragraphs.

Requirements for lecture.transcript:
- 200-250 words.
- The professor gives ONE concrete, memorable, real-world example of the key_term.
- Do NOT restate the definition. Start with a story or scenario.
- Include 2-3 natural spoken hesitations: "um", "right?", "so, uh".
- The example must clearly connect back to the definition in the reading.
- lecture.speaker is the professor (choose a name and voice_hint).

Other fields:
- prompt: null.
- timing: { "reading_sec": 45, "prep_sec": 30, "response_sec": 60 }.
- speaking_question: "Using the example from the lecture, explain what [key_term] means."
- sample_answer: 110-120 words, scores 4/4. It must name the concept, describe the professor's example accurately and link the example back to the concept.
- key_points: exactly 3 items: the definition + the example + the link back to the concept.`,
  },
  {
    task_type: "integrated_lecture",
    label: "Task 4 (Integrated Lecture)",
    user: (
      level,
    ) => `Generate a TOEFL iBT Speaking Task 4 (Integrated Lecture) for CEFR ${level} level.

Requirements:
- prompt: null, reading_passage: null (there is no reading — the student only listens).
- lecture: an academic mini-lecture transcript of 160-200 words that explains ONE process, phenomenon or theory with a concrete example. lecture.speaker is the professor (choose a name and voice_hint). example_used is the central example in one short phrase.
- timing: { "reading_sec": null, "prep_sec": 20, "response_sec": 60 }.
- speaking_question: "Using the information from the lecture, explain [the concept] — how it works or why it happens."
- sample_answer: 100-115 words, scores 4/4.
- key_points: exactly 3 items: the concept + a key detail from the lecture + the outcome or connection.`,
  },
];

/** Системный промпт генератора заданий Speaking. */
export const SPEAKING_SYSTEM = SPEAKING_SYSTEM_TEMPLATE;

export const SPEAKING_SCORING_SYSTEM = `You are a certified TOEFL iBT Speaking rater. Score the student's response using the official ETS 4-point rubric. Return ONLY a valid JSON object. No markdown.`;

export function buildSpeakingScoringPrompt(
  task: SpeakingBlock,
  transcript: string,
  durationSec: number,
  wpm: number,
): string {
  return `Task type: ${task.task_type}
Speaking prompt: ${task.speaking_question}
Student response (transcript):
${transcript}

Audio metadata:
- Duration spoken: ${durationSec}s (of ${task.timing.response_sec}s available)
- Estimated WPM: ${wpm}

Reference key_points: ${task.key_points.join("; ")}
Sample answer (4/4): ${task.sample_answer}

SCALE — IMPORTANT:
- "scores" and "total" are on the ETS 1-4 rubric scale (total = sum of the three, 3-12).
- "toefl_equivalent" is the TOEFL Speaking section score: an INTEGER from 0 to 30
  (30 = best, 0 = worst), NOT the 1-4 rubric value. Convert the rubric result to
  the 0-30 scale yourself: a 4/4 response is roughly 24-30, 3/4 is 17-23,
  2/4 is 10-16, 1/4 is 0-9.

Score on each dimension (1-4):
- delivery: pronunciation clarity, pace (WPM), fluency, pausing
- language_use: grammar accuracy, vocabulary range, sentence variety
- topic_dev: completeness, relevance, use of details/examples

Return JSON:
{
  "scores": { "delivery": N, "language_use": N, "topic_dev": N },
  "total": N,
  "toefl_equivalent": N,
  "feedback": {
    "strengths": ["str1", "str2"],
    "improvements": ["imp1", "imp2"],
    "model_sentence": "improved version"
  },
  "coverage": { "point_1": bool, "point_2": bool, "point_3": bool }
}`;
}
