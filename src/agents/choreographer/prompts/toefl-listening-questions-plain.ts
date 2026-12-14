/**
 * TOEFL Listening — генерация вопросов в ОБЫЧНОМ ТЕКСТЕ.
 *
 * Как и в Reading, в JSON локальная модель теряет структуру: не
 * закрывает массивы `options`. Формат с метками (`Q1 |`, `A |`,
 * `CORRECT |`) пишется стабильно.
 *
 * Разбор ответа — в `src/lib/exam/questionText.ts`.
 */

export interface TranscriptForQuestions {
  speaker_id: string;
  text: string;
  timestamp_s: number;
}

/** Текст транскрипта для вставки в промпт. */
export function transcriptBlock(transcript: TranscriptForQuestions[]): string {
  return transcript.map((u) => `[${u.timestamp_s}s] ${u.speaker_id}: ${u.text}`).join("\n");
}

/** Вопросы Listening-блока. */
export function buildListeningQuestionsPlainPrompt(
  level: string,
  blockType: "lecture" | "conversation",
  qCount: number,
  transcript: TranscriptForQuestions[],
): string {
  const types =
    blockType === "lecture"
      ? "gist_content, detail, function, attitude, detail, gist_purpose"
      : "gist_content, detail, function, attitude, detail";
  return `You are a TOEFL iBT item writer. Write exactly ${qCount} questions for the given Listening ${blockType} (CEFR ${level}).

Question types to use, in this order: ${types}.

Output them in EXACTLY this plain-text format (no JSON, no markdown, no bullet points):

Q1 | What is the main topic of the conversation?
A | first option text
B | second option text
C | third option text
D | fourth option text
CORRECT | A

Q2 | ...
A | ...
B | ...
C | ...
D | ...
CORRECT | C

... and so on up to Q${qCount}.

RULES:
- Exactly ${qCount} questions, labelled Q1 through Q${qCount}.
- Each question has exactly 4 options: lines starting with "A |", "B |", "C |", "D |".
- Option text has NO letter prefix of its own.
- The "CORRECT |" line names the letter of the right option.
- Every question is answerable from the transcript.
- Stop after Q${qCount}. Do not add anything else.

TRANSCRIPT:
${transcriptBlock(transcript)}

Level: CEFR ${level}. Type: ${blockType}.`;
}
