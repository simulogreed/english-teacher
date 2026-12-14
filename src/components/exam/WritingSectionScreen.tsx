import { useState, useEffect, useRef } from "react";
import { useModelContext } from "@/contexts/ModelContext";
import { llmGenerateObject } from "@/lib/llm/client";
import { speakSequence, stopSpeech, isSpeechSupported } from "@/lib/speech";
import {
  WRITING_TASK1_SYSTEM,
  WRITING_TASK2_SYSTEM,
  WRITING_SCORING_SYSTEM,
  buildWritingScoringPrompt,
} from "@/agents/choreographer/prompts/toefl-writing";
import type { WritingBlock, WritingTaskResult, WritingScore } from "@/types/toefl";

interface WritingSectionScreenProps {
  level: string;
  onComplete: (results: WritingTaskResult[]) => void;
  onExit: () => void;
}

type WritingPhase =
  "loading" | "task1_reading" | "task1_lecture" | "task1_writing" | "task2_writing" | "scoring";

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function WritingSectionScreen({ level, onComplete, onExit }: WritingSectionScreenProps) {
  const { selectedModelId } = useModelContext();
  const [phase, setPhase] = useState<WritingPhase>("loading");
  const [task1Data, setTask1Data] = useState<WritingBlock | null>(null);
  const [task2Data, setTask2Data] = useState<WritingBlock | null>(null);
  const [task1Essay, setTask1Essay] = useState("");
  const [task2Essay, setTask2Essay] = useState("");
  /**
   * Результат Task 1 (B6).
   *
   * Раньше он клался в `window.__writingTask1Result` — глобальное
   * состояние окна: значение переживало размонтирование компонента и
   * могло утечь в другой экземпляр секции. Теперь результат живёт
   * в состоянии компонента рядом с остальными данными секции.
   */
  const [task1Result, setTask1Result] = useState<WritingTaskResult | null>(null);
  const [timer, setTimer] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const examStartTime = useRef(Date.now());

  useEffect(() => {
    examStartTime.current = Date.now();
    generateTasks();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      stopSpeech();
    };
  }, []);

  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (phase === "task1_writing" || phase === "task2_writing") {
      timerRef.current = setInterval(() => {
        setTimer((t) => {
          if (t <= 1) {
            clearInterval(timerRef.current!);
            handleAutoSubmit();
            return 0;
          }
          return t - 1;
        });
      }, 1000);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [phase]);

  async function generateTasks() {
    try {
      const [t1, t2] = await Promise.all([
        llmGenerateObject<WritingBlock>(
          selectedModelId,
          "writingBlockSchema",
          `Generate a TOEFL iBT Writing Task 1 (Integrated) for CEFR ${level} level. Subject area: Biology. The lecture must CHALLENGE the reading passage.`,
          WRITING_TASK1_SYSTEM,
        ),
        llmGenerateObject<WritingBlock>(
          selectedModelId,
          "writingBlockSchema",
          `Generate a TOEFL iBT Writing Task 2 (Academic Discussion) for CEFR ${level} level. Topic area: Urban planning.`,
          WRITING_TASK2_SYSTEM,
        ),
      ]);
      setTask1Data(t1);
      setTask2Data(t2);
      setPhase("task1_reading");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate writing tasks");
    }
  }

  function startTask1Writing() {
    if (!task1Data) return;
    setTimer(task1Data.timing.writing_sec);
    setPhase("task1_writing");
    setTimeout(() => textareaRef.current?.focus(), 100);
  }

  function playLecture() {
    if (!task1Data?.lecture || !isSpeechSupported()) {
      startTask1Writing();
      return;
    }
    speakSequence(
      [
        {
          text: task1Data.lecture.transcript,
          voiceHint: task1Data.lecture.speaker.voice_hint,
        },
      ],
      {
        onDone: () => {
          setTimeout(startTask1Writing, 1500);
        },
      },
    );
  }

  function handleAutoSubmit() {
    if (phase === "task1_writing") {
      submitTask1();
    } else if (phase === "task2_writing") {
      submitTask2();
    }
  }

  async function submitTask1() {
    if (timerRef.current) clearInterval(timerRef.current);
    const wc = countWords(task1Essay);
    const timeUsed = task1Data!.timing.writing_sec - timer;

    let score: WritingScore;
    try {
      score = await scoreWriting(task1Data!, task1Essay, wc, timeUsed);
    } catch {
      score = createFallbackWritingScore("integrated", wc);
    }
    const result: WritingTaskResult = {
      task_id: "task_1",
      task_type: "integrated",
      essay_text: task1Essay,
      word_count: wc,
      time_used_sec: timeUsed,
      score,
    };

    setTask1Essay("");
    setTask2Essay("");
    setTask1Result(result);
    if (task2Data) {
      setTimer(task2Data.timing.writing_sec);
      setPhase("task2_writing");
      setTimeout(() => textareaRef.current?.focus(), 100);
    }
  }

  async function submitTask2() {
    if (timerRef.current) clearInterval(timerRef.current);
    const wc = countWords(task2Essay);
    const timeUsed = task2Data!.timing.writing_sec - timer;

    let score: WritingScore;
    try {
      score = await scoreWriting(task2Data!, task2Essay, wc, timeUsed);
    } catch {
      score = createFallbackWritingScore("academic_discussion", wc);
    }
    const result2: WritingTaskResult = {
      task_id: "task_2",
      task_type: "academic_discussion",
      essay_text: task2Essay,
      word_count: wc,
      time_used_sec: timeUsed,
      score,
    };

    onComplete([task1Result, result2].filter(Boolean) as WritingTaskResult[]);
  }

  async function scoreWriting(
    block: WritingBlock,
    essay: string,
    wordCount: number,
    timeUsed: number,
  ): Promise<WritingScore> {
    const scoringPrompt = buildWritingScoringPrompt(block, essay, wordCount, timeUsed);

    const result = await llmGenerateObject<WritingScore>(
      selectedModelId,
      "writingScoreSchema",
      scoringPrompt,
      WRITING_SCORING_SYSTEM,
    );
    return normalizeWritingScore(result, block.task_type);
  }

  const currentEssay = phase === "task1_writing" ? task1Essay : task2Essay;
  const currentBlock = phase === "task1_writing" ? task1Data : task2Data;
  const wordCount = countWords(currentEssay);
  const minWords = currentBlock?.timing.min_words ?? 100;

  if (error) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="text-center">
          <p className="text-[14px] text-[#EF4444] mb-4">{error}</p>
          <button
            onClick={onExit}
            className="px-6 py-2 bg-[#1a1a18] text-white rounded-lg text-[14px] font-semibold"
          >
            Вернуться
          </button>
        </div>
      </div>
    );
  }

  if (phase === "loading") {
    return (
      <div className="flex-1 flex items-center justify-center bg-white">
        <div className="text-center">
          <div className="w-10 h-10 border-2 border-[#1a1a18] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-[14px] text-[#6b6b67]">Генерация заданий Writing...</p>
        </div>
      </div>
    );
  }

  if (phase === "task1_reading" && task1Data) {
    const passage = task1Data.reading_passage!;
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-white">
        <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb] bg-[#1E3A5F] text-white">
          <button
            onClick={onExit}
            className="text-[11px] opacity-70 hover:opacity-100 transition-opacity"
          >
            ← Выход
          </button>
          <div className="text-[10px] opacity-60 tracking-wider uppercase">
            WRITING · Task 1 of 2 · READING
          </div>
          <div className="text-[12px] font-medium text-[#C8A97A]">Read the passage</div>
        </div>
        <div className="flex-1 overflow-y-auto p-8">
          <div className="max-w-[700px] mx-auto">
            <div className="text-[10px] text-[#7A7570] font-mono tracking-wider uppercase mb-2">
              Read the following passage. You will hear a lecture that relates to it.
            </div>
            <h2 className="text-[18px] font-semibold font-serif mb-4">{passage.title}</h2>
            {passage.paragraphs.map((p, i) => (
              <p key={i} className="text-[14px] leading-[1.9] text-[#2A2420] font-serif mb-3">
                {p}
              </p>
            ))}
            <div className="mt-6 flex justify-center gap-3">
              <button
                onClick={playLecture}
                className="px-6 py-2.5 bg-[#1a1a18] text-white rounded-lg text-[14px] font-semibold hover:bg-[#333]"
              >
                Play Lecture Audio
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (phase === "task1_writing" && task1Data) {
    const passage = task1Data.reading_passage!;
    const passageWithLecture = task1Data.lecture;

    return (
      <div className="flex-1 flex flex-col min-h-0 bg-white">
        <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb] bg-[#9B2335] text-white">
          <button
            onClick={onExit}
            className="text-[11px] opacity-70 hover:opacity-100 transition-opacity"
          >
            ← Выход
          </button>
          <div className="text-[10px] opacity-80 tracking-wider uppercase">
            WRITING · Task 1 of 2 · INTEGRATED ESSAY
          </div>
          <div className="text-[12px] font-medium text-[#FFBABA]">
            {formatTime(timer)} remaining
          </div>
        </div>
        <div className="flex-1 flex overflow-hidden">
          <div className="w-1/2 border-r border-[#ebebeb] bg-[#F8F6F2] overflow-y-auto p-6">
            <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-3">
              Passage + Lecture (for reference)
            </div>
            <h3 className="text-[14px] font-semibold font-serif mb-3">{passage.title}</h3>
            {passage.paragraphs.map((p, i) => (
              <p key={i} className="text-[12px] leading-[1.8] text-[#2A2420] font-serif mb-2">
                {p}
              </p>
            ))}
            {passageWithLecture && (
              <div className="mt-4 pt-3 border-t border-[#DDD9D1]">
                <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-2">
                  Lecture (played)
                </div>
                <p className="text-[12px] text-[#6b6b67] font-serif italic">
                  {passageWithLecture.speaker.name}: {passageWithLecture.transcript.slice(0, 400)}
                  ...
                </p>
              </div>
            )}
          </div>
          <div className="w-1/2 flex flex-col">
            <div className="px-4 py-2 border-b border-[#ebebeb] bg-[#FAFAF8] flex items-center justify-between">
              <div className="flex gap-1">
                <ToolbarBtn label="Cut" cmd="cut" />
                <ToolbarBtn label="Copy" cmd="copy" />
                <ToolbarBtn label="Undo" cmd="undo" />
                <ToolbarBtn label="Redo" cmd="redo" />
              </div>
              <div className="text-[11px] font-mono">
                <span
                  style={{
                    color:
                      wordCount < minWords ? "#9B2335" : wordCount > 225 ? "#C8A97A" : "#2D6A4F",
                  }}
                >
                  {wordCount} / {minWords} min
                </span>
              </div>
            </div>
            <div className="flex-1 p-4">
              <div className="text-[10px] text-[#7A7570] font-mono tracking-wider uppercase mb-2">
                {task1Data.writing_prompt}
              </div>
              <textarea
                ref={textareaRef}
                value={task1Essay}
                onChange={(e) => setTask1Essay(e.target.value)}
                onPaste={(e) => {
                  e.preventDefault();
                }}
                className="w-full h-[calc(100%-40px)] resize-none border-none outline-none font-serif text-[13px] leading-[1.85] text-[#1a1a18] bg-transparent"
                placeholder="Begin writing your essay here..."
                style={{ fontFamily: "'Lora', Georgia, serif" }}
              />
            </div>
            <div className="px-4 py-3 border-t border-[#ebebeb] bg-[#FAFAF8] flex justify-between items-center">
              <div className="text-[11px] text-[#a0a09b]">
                {150}-225 words recommended
                {wordCount < (task1Data?.timing.min_words ?? 150) && (
                  <span className="text-[#9B2335]">
                    {" "}
                    · need {Math.max(0, (task1Data?.timing.min_words ?? 150) - wordCount)} more
                  </span>
                )}
              </div>
              <button
                onClick={submitTask1}
                disabled={wordCount < (task1Data?.timing.min_words ?? 150)}
                className="px-5 py-2 bg-[#1a1a18] text-white rounded-lg text-[13px] font-semibold hover:bg-[#333] disabled:opacity-40"
              >
                Submit & Continue to Task 2 →
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (phase === "task2_writing" && task2Data) {
    const disc = task2Data.discussion!;
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-white">
        <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb] bg-[#9B2335] text-white">
          <button
            onClick={onExit}
            className="text-[11px] opacity-70 hover:opacity-100 transition-opacity"
          >
            ← Выход
          </button>
          <div className="text-[10px] opacity-80 tracking-wider uppercase">
            WRITING · Task 2 of 2 · ACADEMIC DISCUSSION
          </div>
          <div className="text-[12px] font-medium text-[#FFBABA]">
            {formatTime(timer)} remaining
          </div>
        </div>
        <div className="flex-1 flex overflow-hidden">
          <div className="w-1/2 border-r border-[#ebebeb] bg-[#F8F6F2] overflow-y-auto p-6">
            <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-3">
              Discussion
            </div>
            <div className="space-y-3">
              <div className="p-3 bg-[#F0EDE8] border border-[#DDD9D1] rounded-[10px]">
                <div className="text-[9px] font-mono font-semibold tracking-wider uppercase text-[#7B3F00] mb-2">
                  {disc.professor_question.name}
                </div>
                <p className="text-[13px] font-serif leading-[1.7]">
                  {disc.professor_question.question}
                </p>
              </div>
              {disc.student_responses.map((s, i) => (
                <div key={i} className="p-3 bg-white border border-[#DDD9D1] rounded-[10px] ml-4">
                  <div className="text-[9px] font-mono font-semibold tracking-wider uppercase text-[#7A7570] mb-1">
                    {s.name}
                  </div>
                  <p className="text-[12px] font-serif leading-[1.7]">{s.text}</p>
                </div>
              ))}
              <div className="p-3 bg-[#EDF4FF] border border-[#BFDBFE] border-dashed rounded-[10px] ml-4">
                <div className="text-[9px] font-mono font-semibold tracking-wider uppercase text-[#1E3A5F] mb-1">
                  Your response
                </div>
                <p className="text-[12px] text-[#7A7570] italic">
                  Type your response in the editor →
                </p>
              </div>
            </div>
          </div>
          <div className="w-1/2 flex flex-col">
            <div className="px-4 py-2 border-b border-[#ebebeb] bg-[#FAFAF8] flex items-center justify-between">
              <div className="flex gap-1">
                <ToolbarBtn label="Cut" cmd="cut" />
                <ToolbarBtn label="Copy" cmd="copy" />
                <ToolbarBtn label="Undo" cmd="undo" />
                <ToolbarBtn label="Redo" cmd="redo" />
              </div>
              <div className="text-[11px] font-mono">
                <span style={{ color: wordCount < minWords ? "#9B2335" : "#2D6A4F" }}>
                  {wordCount} / {minWords} min {wordCount >= minWords ? "✓" : ""}
                </span>
              </div>
            </div>
            <div className="flex-1 p-4">
              <div className="text-[10px] text-[#7A7570] font-mono tracking-wider uppercase mb-2">
                {task2Data.writing_prompt}
              </div>
              <textarea
                ref={textareaRef}
                value={task2Essay}
                onChange={(e) => setTask2Essay(e.target.value)}
                onPaste={(e) => {
                  e.preventDefault();
                }}
                className="w-full h-[calc(100%-40px)] resize-none border-none outline-none font-serif text-[13px] leading-[1.85] text-[#1a1a18] bg-transparent"
                placeholder="Write your contribution to the discussion..."
                style={{ fontFamily: "'Lora', Georgia, serif" }}
              />
            </div>
            <div className="px-4 py-3 border-t border-[#ebebeb] bg-[#FAFAF8] flex justify-between items-center">
              <div className="text-[11px] text-[#a0a09b]">Minimum 100 words</div>
              <button
                onClick={submitTask2}
                disabled={wordCount < (task2Data?.timing.min_words ?? 100)}
                className="px-5 py-2 bg-[#1a1a18] text-white rounded-lg text-[13px] font-semibold hover:bg-[#333] disabled:opacity-40"
              >
                Complete Writing Section →
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

function ToolbarBtn({ label, cmd }: { label: string; cmd: string }) {
  return (
    <button
      onClick={() => document.execCommand(cmd)}
      className="px-2 py-1 border border-[#DDD9D1] rounded text-[10px] text-[#6b6b67] hover:bg-[#f0f0f0] font-mono"
    >
      {label}
    </button>
  );
}

/**
 * Приводит оценку Writing к шкале 0-30 (B5).
 *
 * Рубрика ETS — 1-5 баллов, в разделе Writing должно быть 0-30.
 * Модель могла вернуть 4 или 5 (рубрика) вместо 24-30 — итоговый балл
 * экзамена тогда не складывался из четырёх секций по 30.
 *
 * Значение 1-5 пересчитывается по правилу ETS (5/5 → 27, 4/5 → 20,
 * 3/5 → 13, 2/5 → 7, 1/5 → 3); значение вне 0-30 обрезается.
 */
export function normalizeWritingScore(
  raw: WritingScore,
  taskType: "integrated" | "academic_discussion",
): WritingScore {
  const clamp = (n: number, lo: number, hi: number, fallback: number): number => {
    if (!Number.isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, Math.round(n)));
  };
  const dims = Object.keys(raw?.scores ?? {}) as (keyof WritingScore["scores"])[];
  const rubricValues = dims.map((d) => clamp(raw.scores[d], 1, 5, 1));
  const avg = rubricValues.length
    ? rubricValues.reduce((a, b) => a + b, 0) / rubricValues.length
    : 1;

  const rawScore = typeof raw?.toefl_score === "number" ? raw.toefl_score : NaN;
  let score: number;
  if (!Number.isFinite(rawScore)) {
    score = Math.round((avg / 5) * 30);
  } else if (rawScore >= 1 && rawScore <= 5) {
    const byRubric = { 5: 27, 4: 20, 3: 13, 2: 7, 1: 3 } as Record<number, number>;
    score = byRubric[Math.round(rawScore)] ?? Math.round((rawScore / 5) * 30);
  } else {
    score = clamp(rawScore, 0, 30, Math.round((avg / 5) * 30));
  }

  const scores = { ...raw.scores } as WritingScore["scores"];
  dims.forEach((d, i) => {
    scores[d] = rubricValues[i];
  });

  return {
    ...raw,
    task_type: raw?.task_type ?? taskType,
    scores,
    total_raw: clamp(
      raw?.total_raw ?? rubricValues.reduce((a, b) => a + b, 0),
      dims.length,
      dims.length * 5,
      dims.length,
    ),
    toefl_score: clamp(score, 0, 30, 0),
  };
}

function createFallbackWritingScore(
  taskType: "integrated" | "academic_discussion",
  wc: number,
): WritingScore {
  return {
    task_type: taskType,
    scores:
      taskType === "integrated"
        ? { content_accuracy: 2, content_completeness: 2, language_use: 2, organization: 2 }
        : { position_clarity: 2, argument_quality: 2, engagement: 2, language_use: 2 },
    total_raw: 8,
    toefl_score: 10,
    word_count: wc,
    key_points_covered: {
      point_1: false,
      point_2: false,
      point_3: false,
      overall_relationship_stated: false,
    },
    feedback: {
      strengths: ["Attempted the task"],
      improvements: ["Need more development", "Work on organization"],
      rewritten_sentence: "",
      vocabulary_suggestions: [],
    },
  };
}

// Промпты генерации и скоринга Writing перенесены в prompts/toefl-writing.ts
// (единая папка промптов приложения).
