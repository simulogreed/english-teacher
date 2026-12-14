import { useState, useRef, useEffect } from "react";
import { useModelContext } from "@/contexts/ModelContext";
import { llmGenerateObject } from "@/lib/llm/client";
import { speakSequence, stopSpeech, isSpeechSupported } from "@/lib/speech";
import { transcribeBlob } from "@/lib/stt";
import { logger } from "@/lib/logger";
import type { SpeakingBlock, SpeakingTaskResult, SpeakingScore } from "@/types/toefl";
import {
  SPEAKING_TASK_SPECS,
  SPEAKING_SYSTEM,
  SPEAKING_SCORING_SYSTEM,
  buildSpeakingScoringPrompt,
  type SpeakingTaskSpec,
} from "@/agents/choreographer/prompts/toefl-speaking";

interface SpeakingSectionScreenProps {
  level?: string;
  onComplete: (results: SpeakingTaskResult[]) => void;
  onExit: () => void;
}

type SpeakingPhase =
  | "loading"
  | "permission"
  | "reading"
  | "listening"
  | "prep"
  | "recording"
  | "processing"
  | "result";

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// Промпты генерации и скоринга Speaking перенесены в prompts/toefl-speaking.ts
// (единая папка промптов приложения). speakingBlockSchema — текстовый путь
// (TEXT_JSON_SCHEMAS), поэтому точная JSON-структура продублирована в
// системном промпте — это осознанно, а не дубль Zod-схемы.

/**
 * Модель на текстовом пути может вернуть объект неполной структуры —
 * собираем задание заново с безопасными значениями по умолчанию, чтобы
 * UI и оценка не падали на отсутствующих полях.
 */
export function normalizeTask(
  raw: SpeakingBlock,
  spec: SpeakingTaskSpec,
  index: number,
  level: string,
): SpeakingBlock {
  const timing = raw.timing ?? ({} as SpeakingBlock["timing"]);
  const lecture = raw.lecture
    ? {
        title: raw.lecture.title || "Lecture",
        duration_sec: Number(raw.lecture.duration_sec) > 0 ? Number(raw.lecture.duration_sec) : 120,
        speaker: {
          name: raw.lecture.speaker?.name || "Speaker",
          voice_hint:
            raw.lecture.speaker?.voice_hint === "male" ? ("male" as const) : ("female" as const),
        },
        transcript: typeof raw.lecture.transcript === "string" ? raw.lecture.transcript : "",
        example_used: raw.lecture.example_used ?? "",
      }
    : null;
  const reading_passage = raw.reading_passage
    ? {
        title: raw.reading_passage.title ?? "",
        body: raw.reading_passage.body ?? "",
        key_term: raw.reading_passage.key_term ?? "",
      }
    : null;
  return {
    ...raw,
    task_id: raw.task_id || `task_${index + 1}`,
    task_type: spec.task_type,
    level: raw.level || level,
    timing: {
      reading_sec: timing.reading_sec ?? null,
      prep_sec: Number(timing.prep_sec) > 0 ? Number(timing.prep_sec) : 30,
      response_sec: Number(timing.response_sec) > 0 ? Number(timing.response_sec) : 60,
    },
    prompt: raw.prompt && typeof raw.prompt.stem === "string" ? raw.prompt : null,
    reading_passage,
    lecture,
    speaking_question: raw.speaking_question ?? "",
    sample_answer: raw.sample_answer ?? "",
    key_points: Array.isArray(raw.key_points)
      ? raw.key_points.filter((p): p is string => typeof p === "string")
      : [],
    scoring_rubric: raw.scoring_rubric ?? { delivery: "", language_use: "", topic_dev: "" },
  };
}

export function SpeakingSectionScreen({
  level = "B1",
  onComplete,
  onExit,
}: SpeakingSectionScreenProps) {
  const { selectedModelId } = useModelContext();
  const [taskIdx, setTaskIdx] = useState(0);
  const [phase, setPhase] = useState<SpeakingPhase>("loading");
  const [tasks, setTasks] = useState<SpeakingBlock[]>([]);
  const [results, setResults] = useState<SpeakingTaskResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [generationDone, setGenerationDone] = useState(false);
  const [timer, setTimer] = useState(0);
  const [notes, setNotes] = useState("");
  const [currentResult, setCurrentResult] = useState<SpeakingTaskResult | null>(null);
  const [isRecording, setIsRecording] = useState(false);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animFrameRef = useRef<number>(0);

  const currentTask = tasks[taskIdx];

  // Генерация заданий на монтирование: строго последовательно — первое
  // готово, запускаем сразу, остальные приходят в фоне, пока ученик
  // отвечает (пик KV-кэша — один запрос). Сбой отдельного задания
  // пропускается, полный отказ — экран ошибки.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let succeeded = 0;
      for (let i = 0; i < SPEAKING_TASK_SPECS.length; i++) {
        if (cancelled) return;
        try {
          const task = await generateTask(SPEAKING_TASK_SPECS[i], i);
          if (cancelled) return;
          succeeded++;
          setTasks((prev) => [...prev, task]);
        } catch (err) {
          if (cancelled) return;
          logger.warn("speaking", "task generation failed", err);
        }
      }
      if (cancelled) return;
      setGenerationDone(true);
      if (succeeded === 0) {
        logger.error(
          "speaking",
          "failed to generate speaking tasks",
          new Error("all tasks failed"),
        );
        setError("Не удалось сгенерировать задания Speaking. Попробуйте ещё раз позже.");
      }
    })();
    return () => {
      cancelled = true;
      if (timerRef.current) clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      cancelAnimationFrame(animFrameRef.current);
      stopSpeech();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Задание появилось — запускаем (переход вперёд ждёт его на спиннере);
  // генерация кончилась и новых заданий больше не будет — завершаем секцию.
  useEffect(() => {
    if (phase !== "loading") return;
    const next = tasks[taskIdx];
    if (next) {
      enterTask(next);
    } else if (generationDone && taskIdx > 0) {
      onComplete(results);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, tasks, taskIdx, generationDone, results]);

  async function generateTask(spec: SpeakingTaskSpec, index: number): Promise<SpeakingBlock> {
    const raw = await llmGenerateObject<SpeakingBlock>(
      selectedModelId,
      "speakingBlockSchema",
      spec.user(level),
      SPEAKING_SYSTEM,
    );
    return normalizeTask(raw, spec, index, level);
  }

  function startTimer(seconds: number, onDone: () => void) {
    if (timerRef.current) clearInterval(timerRef.current);
    setTimer(seconds);
    timerRef.current = setInterval(() => {
      setTimer((t) => {
        if (t <= 1) {
          clearInterval(timerRef.current!);
          onDone();
          return 0;
        }
        return t - 1;
      });
    }, 1000);
  }

  async function startRecording(task: SpeakingBlock) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ].find((m) => MediaRecorder.isTypeSupported(m));

      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 128000 });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.start(100);
      setIsRecording(true);

      startWaveform(stream);

      startTimer(task.timing.response_sec, () => {
        stopRecording();
      });
    } catch (err) {
      setError("Microphone access denied. Please allow microphone access and try again.");
    }
  }

  function stopRecording() {
    if (!mediaRecorderRef.current) return;
    const recorder = mediaRecorderRef.current;

    return new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType });
        streamRef.current?.getTracks().forEach((t) => t.stop());
        setIsRecording(false);
        resolve(blob);
      };
      recorder.stop();
    }).then((blob) => {
      processRecording(blob);
    });
  }

  function startWaveform(stream: MediaStream) {
    if (!canvasRef.current) return;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    const canvas = canvasRef.current;
    const c = canvas.getContext("2d")!;

    function draw() {
      analyser.getByteTimeDomainData(data);
      c.clearRect(0, 0, canvas.width, canvas.height);
      c.lineWidth = 2;
      c.strokeStyle = "#1A1714";
      c.beginPath();
      data.forEach((v, i) => {
        const x = (i / data.length) * canvas.width;
        const y = (v / 128.0) * (canvas.height / 2);
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      });
      c.stroke();
      animFrameRef.current = requestAnimationFrame(draw);
    }
    draw();
  }

  async function processRecording(blob: Blob) {
    setPhase("processing");

    const durationSec = currentTask!.timing.response_sec - timer;
    let transcript = "";
    let wpm = 0;

    if (blob.size > 5000) {
      try {
        transcript = await transcribeBlob(blob);
        const words = transcript.split(/\s+/).filter(Boolean).length;
        wpm = durationSec > 0 ? Math.round((words / durationSec) * 60) : 0;
      } catch (err) {
        logger.warn("speaking", "transcription failed", err);
        transcript =
          err instanceof Error && err.name === "NoSpeech"
            ? "[No speech detected]"
            : "[Transcription failed]";
      }
    } else {
      transcript = "[No speech detected]";
    }

    let score: SpeakingScore;
    try {
      score = await scoreSpeaking(transcript, durationSec, wpm);
    } catch {
      score = createFallbackSpeakingScore();
    }

    const result: SpeakingTaskResult = {
      task_id: currentTask!.task_id,
      task_type: currentTask!.task_type,
      transcript,
      duration_sec: durationSec,
      wpm,
      score,
    };

    setCurrentResult(result);
    setPhase("result");
  }

  async function scoreSpeaking(
    transcript: string,
    durationSec: number,
    wpm: number,
  ): Promise<SpeakingScore> {
    const prompt = buildSpeakingScoringPrompt(currentTask!, transcript, durationSec, wpm);
    const raw = await llmGenerateObject<SpeakingScore>(
      selectedModelId,
      "speakingScoreSchema",
      prompt,
      SPEAKING_SCORING_SYSTEM,
    );
    return normalizeSpeakingScore(raw);
  }

  function handleNextTask() {
    const allResults = [...results, currentResult!];
    if (taskIdx < tasks.length - 1) {
      setResults(allResults);
      setCurrentResult(null);
      const nextIndex = taskIdx + 1;
      setTaskIdx(nextIndex);
      enterTask(tasks[nextIndex]);
    } else if (!generationDone) {
      // Следующее задание ещё генерируется — ждём на спиннере:
      // watcher-эффект запустит его (или завершит секцию), когда
      // фоновая генерация дойдёт до конца.
      setResults(allResults);
      setCurrentResult(null);
      setTaskIdx(taskIdx + 1);
      setPhase("loading");
    } else {
      onComplete(allResults);
    }
  }

  /** Запускает задание: чтение (если есть) → лекция (если есть) → подготовка. */
  function enterTask(task: SpeakingBlock) {
    setNotes("");
    if (task.reading_passage) {
      setPhase("reading");
      startTimer(45, () => afterReading(task));
    } else {
      afterReading(task);
    }
  }

  function afterReading(task: SpeakingBlock) {
    if (task.lecture && task.lecture.transcript) {
      playLecture(task);
    } else {
      startPrep(task);
    }
  }

  function startPrep(task: SpeakingBlock) {
    setPhase("prep");
    startTimer(task.timing.prep_sec, () => {
      setPhase("recording");
      startRecording(task);
    });
  }

  function playLecture(task: SpeakingBlock) {
    if (!task.lecture || !isSpeechSupported()) {
      startPrep(task);
      return;
    }
    setPhase("listening");
    speakSequence([{ text: task.lecture.transcript, voiceHint: task.lecture.speaker.voice_hint }], {
      onDone: () => startPrep(task),
    });
  }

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
          <p className="text-[14px] text-[#6b6b67]">
            {tasks.length === 0
              ? "Генерация заданий Speaking..."
              : "Генерируем следующее задание..."}
          </p>
        </div>
      </div>
    );
  }

  // Пока генерация не закончена — показываем полное число заданий
  // (4), после — фактическое число успешных.
  const totalTasks = generationDone ? tasks.length : SPEAKING_TASK_SPECS.length;
  const taskLabel = `Task ${taskIdx + 1} of ${totalTasks}`;
  const taskTypeLabel =
    currentTask?.task_type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) ?? "";

  if (phase === "reading" && currentTask?.reading_passage) {
    const passage = currentTask.reading_passage;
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
            SPEAKING · {taskLabel} · READING
          </div>
          <div className="text-[12px] font-medium text-[#C8A97A]">{formatTime(timer)}</div>
        </div>
        <div className="flex-1 overflow-y-auto p-8">
          <div className="max-w-[700px] mx-auto">
            <h3 className="text-[16px] font-semibold font-serif mb-4">{passage.title}</h3>
            <p className="text-[14px] leading-[1.9] text-[#2A2420] font-serif">{passage.body}</p>
            <div className="mt-6 text-center text-[11px] text-[#7A7570] italic">
              Reading time: {formatTime(timer)}. A lecture will play next.
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (phase === "listening" && currentTask?.lecture) {
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-white">
        <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb] bg-[#2D6A4F] text-white">
          <button
            onClick={onExit}
            className="text-[11px] opacity-70 hover:opacity-100 transition-opacity"
          >
            ← Выход
          </button>
          <div className="text-[10px] opacity-60 tracking-wider uppercase">
            SPEAKING · {taskLabel} · LISTENING
          </div>
          <div className="text-[11px]">Listen carefully</div>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-8 gap-4">
          <div className="flex items-center gap-3 p-4 bg-[#F8F6F2] border border-[#DDD9D1] rounded-[10px] w-full max-w-[500px]">
            <div className="w-[38px] h-[38px] bg-[#1a1a18] rounded-full flex items-center justify-center shrink-0 text-white text-[14px]">
              ♪
            </div>
            <div className="flex-1">
              <div className="text-[13px] font-semibold">{currentTask.lecture.title}</div>
              <div className="text-[11px] text-[#7A7570]">{currentTask.lecture.speaker.name}</div>
            </div>
            <div className="w-[60px] h-1 bg-[#DDD9D1] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#2D6A4F] rounded-full animate-pulse"
                style={{ width: "100%" }}
              />
            </div>
          </div>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Take notes (not evaluated)..."
            className="w-full max-w-[500px] h-[80px] p-3 border border-[#DDD9D1] rounded-lg text-[12px] font-serif resize-none bg-[#FFFEF7]"
          />
        </div>
      </div>
    );
  }

  if (phase === "prep") {
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-white">
        <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb] bg-[#7B3F00] text-white">
          <button
            onClick={onExit}
            className="text-[11px] opacity-70 hover:opacity-100 transition-opacity"
          >
            ← Выход
          </button>
          <div className="text-[10px] opacity-60 tracking-wider uppercase">
            SPEAKING · {taskLabel} · {taskTypeLabel} · PREPARATION
          </div>
          <div className="text-[12px] font-medium text-[#C8A97A]">Prep: {formatTime(timer)}</div>
        </div>
        <div className="flex-1 overflow-y-auto p-8">
          <div className="max-w-[700px] mx-auto space-y-4">
            <div className="flex items-center gap-3">
              <span className="px-2 py-0.5 rounded text-[9px] font-semibold tracking-wider uppercase bg-[#FFF7ED] text-[#7B3F00] border border-[#FDBA74]">
                {taskLabel}
              </span>
              <span className="text-[10px] text-[#7A7570] font-mono">
                {currentTask?.timing.response_sec} sec response
              </span>
            </div>
            <div className="border-l-3 border-[#C8A97A] bg-[#FFFBF4] p-4 rounded-r-lg">
              <p className="text-[14px] font-serif leading-[1.7]">
                {currentTask?.speaking_question}
              </p>
              {currentTask?.prompt?.instruction && (
                <p className="text-[12px] text-[#7A7570] italic mt-2">
                  {currentTask.prompt.instruction}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 border border-[#DDD9D1] rounded-[10px] text-center">
                <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-1">
                  Preparation
                </div>
                <div className="text-[24px] font-semibold text-[#7B3F00]">{formatTime(timer)}</div>
              </div>
              <div className="p-3 border border-[#DDD9D1] rounded-[10px] text-center opacity-40">
                <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-1">
                  Response
                </div>
                <div className="text-[24px] font-semibold">
                  {formatTime(currentTask?.timing.response_sec ?? 0)}
                </div>
              </div>
            </div>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Take notes (not evaluated)..."
              className="w-full h-[60px] p-3 border border-[#DDD9D1] rounded-lg text-[12px] font-serif resize-none bg-[#FAFAF8]"
            />
          </div>
        </div>
      </div>
    );
  }

  if (phase === "recording") {
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-white">
        <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb] bg-[#9B2335] text-white">
          <div className="text-[10px] opacity-80 tracking-wider uppercase">
            SPEAKING · {taskLabel} · RECORDING
          </div>
          <div className="text-[12px] font-medium text-[#FFBABA]">
            {formatTime(timer)} remaining
          </div>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-8 gap-4">
          <div className="border-l-3 border-[rgba(155,35,53,0.3)] bg-[#FFF1F2] p-3 rounded-r-lg text-[13px] font-serif text-[#6b6b67] max-w-[600px] w-full">
            {currentTask?.speaking_question}
          </div>
          <div className="flex flex-col items-center gap-3 p-6 border border-dashed border-[#FECDD3] rounded-2xl bg-[#FFF8F8] w-full max-w-[500px]">
            <canvas
              ref={canvasRef}
              width={400}
              height={44}
              className="w-full"
              style={{ height: "44px" }}
            />
            <div
              className={`w-14 h-14 rounded-full flex items-center justify-center text-white text-[22px] ${isRecording ? "bg-[#9B2335]" : "bg-[#1a1a18]"}`}
              style={
                isRecording
                  ? { boxShadow: "0 0 0 8px rgba(155,35,53,0.15), 0 0 0 16px rgba(155,35,53,0.06)" }
                  : { boxShadow: "0 0 0 8px rgba(26,23,20,0.08)" }
              }
            >
              🎙
            </div>
            <div className="text-[10px] font-mono text-[#9B2335] tracking-wider uppercase font-semibold">
              {isRecording ? "● Recording" : "Starting..."}
            </div>
          </div>
          <div className="text-[10px] text-[#7A7570] font-mono">
            Recording stops automatically in {formatTime(timer)}
          </div>
        </div>
      </div>
    );
  }

  if (phase === "processing") {
    return (
      <div className="flex-1 flex items-center justify-center bg-white">
        <div className="text-center">
          <div className="w-10 h-10 border-2 border-[#1a1a18] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-[14px] text-[#6b6b67]">Processing response...</p>
          <p className="text-[11px] text-[#a0a09b] mt-1">Transcribing and evaluating your speech</p>
        </div>
      </div>
    );
  }

  if (phase === "result" && currentResult) {
    const s = currentResult.score;
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-white">
        <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb] bg-[#2D6A4F] text-white">
          <button
            onClick={onExit}
            className="text-[11px] opacity-70 hover:opacity-100 transition-opacity"
          >
            ← Выход
          </button>
          <div className="text-[10px] opacity-60 tracking-wider uppercase">
            SPEAKING · {taskLabel} · COMPLETED
          </div>
          <div className="text-[11px]">Score: {s.toefl_equivalent} / 30</div>
        </div>
        <div className="flex-1 overflow-y-auto p-8">
          <div className="max-w-[600px] mx-auto space-y-4">
            <div className="grid grid-cols-4 gap-3">
              <ScoreCard label="Delivery" score={s.scores.delivery} max={4} />
              <ScoreCard label="Language" score={s.scores.language_use} max={4} />
              <ScoreCard label="Topic Dev" score={s.scores.topic_dev} max={4} />
              <div className="p-3 border border-[#DDD9D1] rounded-[10px] bg-[#F8F6F2] text-center">
                <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-1">
                  TOEFL ≈
                </div>
                <div className="text-[20px] font-semibold text-[#2D6A4F]">{s.toefl_equivalent}</div>
                <div className="text-[10px] text-[#7A7570]">of 30</div>
              </div>
            </div>
            <div className="border border-[#DDD9D1] rounded-lg p-4">
              <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-2">
                Your Transcript
              </div>
              <p className="text-[12px] font-serif text-[#2A2420] leading-[1.7]">
                {currentResult.transcript}
              </p>
            </div>
            {s.feedback.improvements.length > 0 && (
              <div className="bg-[#FFFBF4] border border-[#E8E0C8] rounded-lg p-4">
                <div className="text-[9px] text-[#C8A97A] font-mono tracking-wider uppercase mb-2">
                  Feedback
                </div>
                {s.feedback.improvements.map((imp, i) => (
                  <p key={i} className="text-[12px] text-[#2A2420] leading-[1.6]">
                    • {imp}
                  </p>
                ))}
              </div>
            )}
            <div className="text-center pt-2">
              <button
                onClick={handleNextTask}
                className="px-8 py-2.5 bg-[#1a1a18] text-white rounded-lg text-[14px] font-semibold hover:bg-[#333]"
              >
                {taskIdx < tasks.length - 1 ? "Next Task →" : "Complete Speaking →"}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

function ScoreCard({ label, score, max }: { label: string; score: number; max: number }) {
  return (
    <div className="p-3 border border-[#DDD9D1] rounded-[10px] text-center">
      <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-1">
        {label}
      </div>
      <div className="text-[20px] font-semibold">
        {score}
        <span className="text-[12px] text-[#7A7570]">/{max}</span>
      </div>
    </div>
  );
}

/**
 * Приводит оценку Speaking к шкале 0-30.
 *
 * Рубрика ETS — 1-4 балла, а в разделе Speaking должно быть 0-30.
 * Модель (даже с явным требованием в промпте) могла вернуть 3 или 4 вместо
 * 12 или 25 — и тогда итоговый балл экзамена «разъезжался»: секция
 * давала 4 из 30, а в сумме участвовало число не из той шкалы.
 *
 * Если модель вернула 1-4 (рубрика) — пересчитываем по правилу ETS
 * (4/4 → 25, 3/4 → 19, 2/4 → 13, 1/4 → 6). Если вернула число вне
 * 0-30 — обрезаем.
 */
export function normalizeSpeakingScore(raw: SpeakingScore): SpeakingScore {
  const clamp = (n: number, lo: number, hi: number, fallback: number): number => {
    if (!Number.isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, Math.round(n)));
  };
  const rubric = clamp(raw?.scores?.delivery ?? 1, 1, 4, 1);
  const rubricLang = clamp(raw?.scores?.language_use ?? 1, 1, 4, 1);
  const rubricTopic = clamp(raw?.scores?.topic_dev ?? 1, 1, 4, 1);
  const avg = (rubric + rubricLang + rubricTopic) / 3;

  // Модель могла вернуть 0-4 (рубрика) — пересчитываем; 0-30 — оставляем.
  const rawEq = typeof raw?.toefl_equivalent === "number" ? raw.toefl_equivalent : NaN;
  let eq: number;
  if (!Number.isFinite(rawEq)) {
    eq = Math.round((avg / 4) * 30);
  } else if (rawEq <= 4 && rawEq >= 1) {
    const byRubric = { 4: 25, 3: 19, 2: 13, 1: 6 } as Record<number, number>;
    eq = byRubric[Math.round(rawEq)] ?? Math.round((rawEq / 4) * 30);
  } else {
    eq = clamp(rawEq, 0, 30, Math.round((avg / 4) * 30));
  }

  return {
    ...raw,
    scores: { delivery: rubric, language_use: rubricLang, topic_dev: rubricTopic },
    total: clamp(
      raw?.total ?? rubric + rubricLang + rubricTopic,
      3,
      12,
      rubric + rubricLang + rubricTopic,
    ),
    toefl_equivalent: clamp(eq, 0, 30, 0),
  };
}

function createFallbackSpeakingScore(): SpeakingScore {
  return {
    scores: { delivery: 1, language_use: 1, topic_dev: 1 },
    total: 3,
    toefl_equivalent: 4,
    feedback: {
      strengths: [],
      improvements: ["No speech was detected. Please check your microphone."],
      model_sentence: "",
    },
    coverage: { point_1: false, point_2: false, point_3: false },
  };
}

// buildScoringPrompt перенесён в prompts/toefl-speaking.ts (buildSpeakingScoringPrompt).
