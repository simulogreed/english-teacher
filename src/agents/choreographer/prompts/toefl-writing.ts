import type { WritingBlock } from "@/types/toefl";

/**
 * TOEFL Writing — промпты генерации заданий и скоринга эссе.
 *
 * Раньше жили прямо в `WritingSectionScreen.tsx`.
 */

export const WRITING_TASK1_SYSTEM = `You are a TOEFL iBT Writing Task 1 generator.
Return ONLY valid JSON. No markdown. No explanations.

Generate a TOEFL iBT Writing Task 1 (Integrated) with:
- reading_passage: 3 paragraphs (230-280 words total), each presenting ONE clear claim. three_points must be exactly 3 strings.
- lecture: relationship = "challenges". transcript 230-270 words. counter_points must be 3 strings matching three_points order.
- writing_prompt: "Summarize the points in the lecture, explain how they relate to the reading."
- timing: { reading_sec: 180, writing_sec: 1200, min_words: 150, max_words: 225, target_words: 200 }
- scoring_criteria.sample_response: 210-225 words, score 5/5, uses reporting verbs.

JSON structure:
{
  "task_id": "task_1",
  "task_type": "integrated",
  "level": "LEVEL",
  "timing": { "reading_sec": 180, "writing_sec": 1200, "min_words": 150, "max_words": 225, "target_words": 200 },
  "reading_passage": { "title": "...", "paragraphs": ["p1","p2","p3"], "three_points": ["point1","point2","point3"] },
  "lecture": { "title": "...", "duration_sec": 120, "speaker": {"name":"Prof. Smith","voice_hint":"female"}, "transcript": "...", "counter_points": ["cp1","cp2","cp3"], "relationship": "challenges" },
  "discussion": null,
  "writing_prompt": "Summarize the points in the lecture, explain how they relate to the reading.",
  "scoring_criteria": { "key_points_to_cover": [...], "sample_response": "...", "avoid_elements": [...] }
}`;

export const WRITING_TASK2_SYSTEM = `You are a TOEFL iBT Writing Task 2 generator.
Return ONLY valid JSON. No markdown.

Generate a TOEFL iBT Writing Task 2 (Academic Discussion):
- discussion.professor_question: open-ended debatable question (60-80 words)
- discussion.student_responses: exactly 2 students with OPPOSITE positions, each 55-70 words
- writing_prompt: "Contribute your own perspective to the discussion. Aim for 100+ words."
- timing: { reading_sec: null, writing_sec: 600, min_words: 100, max_words: null, target_words: 150 }

JSON structure:
{
  "task_id": "task_2",
  "task_type": "academic_discussion",
  "level": "LEVEL",
  "timing": { "reading_sec": null, "writing_sec": 600, "min_words": 100, "max_words": null, "target_words": 150 },
  "reading_passage": null,
  "lecture": null,
  "discussion": {
    "professor_question": { "name": "Professor Kim", "question": "...", "topic_area": "Urban planning" },
    "student_responses": [{ "name": "Andrew", "position": "pro X", "text": "..." }, { "name": "Yuki", "position": "pro Y", "text": "..." }]
  },
  "writing_prompt": "Contribute your own perspective to the discussion. Aim for 100+ words.",
  "scoring_criteria": { "key_points_to_cover": [...], "sample_response": "...", "avoid_elements": [...] }
}`;

export const WRITING_SCORING_SYSTEM = `You are a certified TOEFL iBT Writing rater. Score the student's essay using the official ETS 5-point Writing rubric. Return ONLY a valid JSON object. No markdown, no preamble.`;

export function buildWritingScoringPrompt(
  block: WritingBlock,
  essay: string,
  wordCount: number,
  timeUsed: number,
): string {
  const isTask1 = block.task_type === "integrated";
  let prompt = `Task type: ${block.task_type}\nWriting prompt: ${block.writing_prompt}\nWord count: ${wordCount}\nTime used: ${timeUsed}s of ${block.timing.writing_sec}s\n\n`;

  if (isTask1 && block.reading_passage && block.lecture) {
    prompt += `Reading three_points:\n${block.reading_passage.three_points.map((p, i) => `${i + 1}. ${p}`).join("\n")}\n\n`;
    prompt += `Lecture counter_points:\n${block.lecture.counter_points.map((p, i) => `${i + 1}. ${p}`).join("\n")}\n`;
    prompt += `Lecture relationship: ${block.lecture.relationship}\n\n`;
    prompt += `key_points_to_cover:\n${block.scoring_criteria.key_points_to_cover.map((p, i) => `${i + 1}. ${p}`).join("\n")}\n`;
  }

  if (!isTask1 && block.discussion) {
    prompt += `Professor question: ${block.discussion.professor_question.question}\n`;
    block.discussion.student_responses.forEach((s, i) => {
      prompt += `Student ${String.fromCharCode(65 + i)} (${s.name}): ${s.text}\n`;
    });
    prompt += "\n";
  }

  prompt += `\nStudent essay:\n${essay}\n\nReference sample (5/5):\n${block.scoring_criteria.sample_response}\n`;

  if (isTask1) {
    prompt += `\nScore on dimensions (1-5 each):
- content_accuracy: correctly represents lecture vs reading relationship
- content_completeness: covers all 3 counter-points
- language_use: grammar, vocabulary, sentence variety
- organization: intro, body structure, transitions`;
  } else {
    prompt += `\nScore on dimensions (1-5 each):
- position_clarity: clear stance stated and maintained
- argument_quality: originality of reasoning, quality of examples
- engagement: responds to at least one peer's point meaningfully
- language_use: grammar, vocabulary, academic register`;
  }

  prompt += `\n\nSCALE — IMPORTANT:
- "scores" are on the ETS 1-5 rubric scale (1-5 each).
- "total_raw" is the sum of the four "scores" (4-20).
- "toefl_score" is the TOEFL Writing section score: an INTEGER from 0 to 30
  (30 = best, 0 = worst), NOT the rubric sum. Convert it yourself:
  a full 5/5 response is roughly 24-30, 4/5 is 17-23, 3/5 is 10-16,
  2/5 is 4-9, 1/5 is 0-3.

Return JSON with this exact structure:
{
  "task_type": "${block.task_type}",
  "scores": { ${isTask1 ? '"content_accuracy": N, "content_completeness": N, "language_use": N, "organization": N' : '"position_clarity": N, "argument_quality": N, "engagement": N, "language_use": N'} },
  "total_raw": number,
  "toefl_score": number,
  "word_count": ${wordCount},
  "key_points_covered": { "point_1": bool, "point_2": bool, "point_3": bool, "overall_relationship_stated": bool },
  "feedback": {
    "strengths": ["strength1", "strength2"],
    "improvements": ["improvement1", "improvement2"],
    "rewritten_sentence": "improved version of weakest sentence",
    "vocabulary_suggestions": [{ "original": "word", "better": "better word", "reason": "why" }]
  }
}`;
  return prompt;
}
