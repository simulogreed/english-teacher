import { useState, useCallback, useRef, useEffect } from "react";
import { speakSequence, stopSpeech, isSpeechSupported } from "@/lib/speech";
import { stripOptionLetter } from "./answerKeys";
import type { TOEFLListeningBlock } from "@/types/toefl";

interface ListeningSectionScreenProps {
  blocks: TOEFLListeningBlock[];
  onComplete: (answers: Record<string, Record<number, string | string[]>>) => void;
  /**
   * Выход из секции (B17).
   *
   * У Reading есть кнопка «← Выход», а у Listening — нет: ученик, у
   * которого озвучка не закончилась или сломался сценарий, оказывался
   * в секции без единого способа выйти — только перезапуск приложения.
   */
  onExit?: () => void;
}

type PlayState = "idle" | "playing" | "played";

/** Общий лимит секции Listening: 45 минут на три блока. */
const LISTENING_TIME_LIMIT_SEC = 45 * 60;

/** Формат mm:ss для таймера. */
function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

export function ListeningSectionScreen({
  blocks,
  onComplete,
  onExit,
}: ListeningSectionScreenProps) {
  const [currentBlockIdx, setCurrentBlockIdx] = useState(0);
  const [playState, setPlayState] = useState<PlayState>("idle");
  const [currentQ, setCurrentQ] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Record<number, string | string[]>>>({});
  const [progress, setProgress] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /**
   * Оставшееся время Listening (B12).
   *
   * Раньше в шапке стояли константы "34:50" для лекции и "31:20" для
   * беседы — они не менялись никогда, то есть счётчик не шёл. Теперь
   * это настоящий отсчёт от общего лимита секции (Listening в TOEFL iBT
   * — около 60 минут; для локального приложения берём 45 минут на все
   * три блока, 15 на каждый). Переход между блоками время НЕ сбрасывает —
   * лимит общий на секцию.
   */
  const [secondsLeft, setSecondsLeft] = useState(LISTENING_TIME_LIMIT_SEC);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const block = blocks[currentBlockIdx];
  const isLecture = block.block_type === "lecture";
  const totalQuestions = block.questions.length;
  const question = block.questions[currentQ];
  const isLastBlock = currentBlockIdx === blocks.length - 1;
  const isLastQ = currentQ === totalQuestions - 1;

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      stopSpeech();
    };
  }, []);

  const blockAnswers = answers[currentBlockIdx] ?? {};

  // Актуальные ответы — ref, чтобы «Завершить раздел» видел последний ответ.
  const answersRef = useRef(answers);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  function speakTranscript() {
    if (!isSpeechSupported()) {
      setPlayState("played");
      return;
    }
    const speakerHints = new Map(block.audio.speakers.map((s) => [s.id, s.voice_hint] as const));
    const lines = block.audio.transcript.map((t) => ({
      text: t.text,
      voiceHint: speakerHints.get(t.speaker_id) ?? null,
    }));

    if (timerRef.current) clearInterval(timerRef.current);
    setPlayState("playing");
    setProgress(0);
    speakSequence(lines, {
      onProgress: (pct) => setProgress(pct),
      onDone: () => {
        if (timerRef.current) clearInterval(timerRef.current);
        setProgress(100);
        setPlayState("played");
      },
    });
  }

  const handleAnswer = useCallback(
    (answer: string | string[]) => {
      setAnswers((prev) => ({
        ...prev,
        [currentBlockIdx]: { ...prev[currentBlockIdx], [currentQ]: answer },
      }));
    },
    [currentBlockIdx, currentQ],
  );

  const handleNext = useCallback(() => {
    if (isLastQ) {
      if (isLastBlock) {
        // B2: отдаём актуальные ответы. Снимок `answers` из замыкания
        // useCallback на один клик отставал от state — ответ на последний
        // вопрос последнего блока не попадал в результат.
        onComplete({ ...answersRef.current });
      } else {
        setCurrentBlockIdx((prev) => prev + 1);
        setCurrentQ(0);
        setPlayState("idle");
        setProgress(0);
      }
    } else {
      setCurrentQ((prev) => prev + 1);
    }
  }, [isLastQ, isLastBlock, onComplete, currentBlockIdx]);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      {/* Chrome Header */}
      <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb] bg-[#1a1a18] text-white">
        <div className="flex items-center gap-4">
          {onExit && (
            <button
              onClick={onExit}
              className="text-[11px] opacity-70 hover:opacity-100 transition-opacity"
            >
              ← Выход
            </button>
          )}
          <div className="text-[10px] opacity-60 tracking-wider uppercase">
            TOEFL iBT · Listening
          </div>
        </div>
        <div className="flex items-center gap-6">
          <div
            className={`text-[12px] font-medium ${
              secondsLeft <= 60 ? "text-[#EF4444]" : "text-[#C8A97A]"
            }`}
            data-testid="listening-timer"
          >
            ⏱ {formatClock(secondsLeft)}
          </div>
          <div className="text-[11px] opacity-80">
            {isLecture ? "Lecture" : "Conversation"} · {currentBlockIdx + 1} of {blocks.length}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[760px] mx-auto p-8 flex flex-col gap-6">
          {/* Audio Player Bar */}
          <div className="flex items-center gap-4 p-4 bg-[#F8F6F2] border border-[#DDD9D1] rounded-[10px]">
            <div className="w-[44px] h-[44px] bg-[#1a1a18] rounded-full flex items-center justify-center shrink-0">
              <svg width="18" height="18" viewBox="0 0 24 24">
                <path
                  d="M3 18v-6a9 9 0 0 1 18 0v6"
                  fill="none"
                  stroke="white"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"
                  fill="none"
                  stroke="white"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div className="flex-1">
              <div className="text-[14px] font-semibold font-serif">{block.audio.title}</div>
              <div className="text-[12px] text-[#7A7570]">
                {block.audio.speakers.map((s) => s.name).join(", ")} · Duration{" "}
                {Math.floor(block.audio.duration_sec / 60)}:
                {(block.audio.duration_sec % 60).toString().padStart(2, "0")}
              </div>
            </div>
            {playState === "idle" && (
              <button
                onClick={speakTranscript}
                className="px-5 py-2 bg-[#1a1a18] text-white rounded-lg text-[13px] font-medium hover:bg-[#333]"
              >
                Play
              </button>
            )}
            {playState === "playing" && (
              <div className="flex flex-col items-end gap-1">
                <div className="w-[120px] h-1 bg-[#DDD9D1] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#1a1a18] rounded-full transition-all"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <div className="text-[10px] text-[#7A7570] font-mono">Playing...</div>
              </div>
            )}
            {playState === "played" && (
              <div className="flex flex-col items-end gap-1">
                <div className="w-[120px] h-1 bg-[#DDD9D1] rounded-full overflow-hidden">
                  <div className="h-full bg-[#1a1a18] rounded-full" style={{ width: "100%" }} />
                </div>
                <div className="text-[10px] text-[#2D6A4F] font-mono font-semibold tracking-wider uppercase">
                  ✓ Played
                </div>
              </div>
            )}
          </div>

          {playState === "played" && (
            <>
              <div className="text-[12px] text-[#7A7570] italic border-l-3 border-[#C8A97A] pl-3">
                The audio has been played. You may not replay it. Answer the question based on what
                you heard.
              </div>

              {/* Question */}
              <div data-testid="listening-question">
                <div className="text-[10px] text-[#7A7570] font-mono tracking-wider uppercase mb-2">
                  QUESTION {question.question_id.replace("q", "")} —{" "}
                  {questionTypeLabel(question.question_type)}
                </div>
                <div className="text-[15px] font-serif leading-relaxed mb-4">
                  {question.stem}
                  {question.question_type === "multi_select" && (
                    <span className="block mt-1 text-[12px] text-[#7A7570] font-sans font-normal">
                      <strong>Click on 2 answers.</strong>
                    </span>
                  )}
                </div>

                {question.replay_snippet && (
                  <div className="flex items-center gap-3 bg-[#FFF7ED] border border-[#FCD34D] rounded-[10px] p-3 mb-4">
                    <span className="text-[11px] text-[#7B3F00] italic">
                      {question.replay_snippet.transcript_excerpt}
                    </span>
                  </div>
                )}

                {question.table ? (
                  <TableMatch
                    table={question.table}
                    answer={blockAnswers[currentQ] as unknown as Record<string, string> | undefined}
                    onAnswer={(val) => handleAnswer(val as unknown as string | string[])}
                  />
                ) : question.select_count === 2 ? (
                  <CheckboxMCQ
                    options={question.options}
                    answer={blockAnswers[currentQ] as string[] | undefined}
                    onAnswer={(val) => handleAnswer(val)}
                  />
                ) : (
                  <StandardMCQ
                    options={question.options}
                    answer={blockAnswers[currentQ] as string | undefined}
                    onAnswer={(val) => handleAnswer(val)}
                  />
                )}
              </div>
            </>
          )}

          {/* Footer Navigation */}
          {playState === "played" && (
            <div className="pt-4 border-t border-[#DDD9D1] flex justify-between items-center">
              <div className="flex gap-1.5">
                {Array.from({ length: totalQuestions }).map((_, idx) => (
                  <div
                    key={idx}
                    className={`w-[6px] h-[6px] rounded-full ${
                      idx === currentQ
                        ? "bg-[#1a1a18]"
                        : blockAnswers[idx]
                          ? "bg-[#2D6A4F]"
                          : "bg-[#DDD9D1]"
                    }`}
                  />
                ))}
              </div>
              <button
                onClick={handleNext}
                disabled={!blockAnswers[currentQ]}
                className="px-6 py-2 bg-[#1a1a18] text-white rounded-lg text-[14px] font-semibold hover:bg-[#333] disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isLastBlock && isLastQ ? "Завершить раздел →" : "Next →"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function questionTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    gist_content: "Gist Content",
    gist_purpose: "Gist Purpose",
    detail: "Detail",
    function: "Function",
    attitude: "Attitude",
    multi_select: "Select 2",
    table_match: "Table Match",
  };
  return labels[type] ?? type;
}

function StandardMCQ({
  options,
  answer,
  onAnswer,
}: {
  options: { id: string; text: string }[];
  answer: string | undefined;
  onAnswer: (val: string) => void;
}) {
  return (
    <div className="space-y-2">
      {options.map((opt) => (
        <button
          key={opt.id}
          onClick={() => onAnswer(opt.id)}
          className={`w-full text-left p-3 rounded-lg border transition-all ${
            answer === opt.id
              ? "border-[#1a1a18] bg-[#F0EDE8]"
              : "border-[#DDD9D1] hover:border-[#AAA]"
          }`}
        >
          <span className="text-[11px] font-bold text-[#7A7570] mr-2">{opt.id}</span>
          <span className="text-[14px]">{stripOptionLetter(opt.text)}</span>
        </button>
      ))}
    </div>
  );
}

function CheckboxMCQ({
  options,
  answer,
  onAnswer,
}: {
  options: { id: string; text: string }[];
  answer: string[] | undefined;
  onAnswer: (val: string[]) => void;
}) {
  const selected = answer ?? [];

  const toggle = (id: string) => {
    if (selected.includes(id)) {
      onAnswer(selected.filter((a) => a !== id));
    } else if (selected.length < 2) {
      onAnswer([...selected, id]);
    }
  };

  return (
    <div>
      <div className="text-[11px] text-[#1E3A5F] font-mono mb-2">
        Selected: {selected.length} / 2
      </div>
      <div className="space-y-2">
        {options.map((opt) => {
          const isSelected = selected.includes(opt.id);
          return (
            <button
              key={opt.id}
              onClick={() => toggle(opt.id)}
              className={`w-full text-left p-3 rounded-lg border transition-all flex items-start gap-3 ${
                isSelected
                  ? "border-[#1E3A5F] bg-[#F0F7FF]"
                  : "border-[#DDD9D1] hover:border-[#AAA]"
              }`}
            >
              <div
                className={`w-[14px] h-[14px] rounded-[3px] flex items-center justify-center shrink-0 mt-[3px] border ${
                  isSelected ? "bg-[#1a1a18] border-[#1a1a18]" : "border-[#DDD9D1]"
                }`}
              >
                {isSelected && (
                  <svg
                    className="w-2.5 h-2.5 text-white"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={3}
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                )}
              </div>
              <span className="text-[14px]">{stripOptionLetter(opt.text)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TableMatch({
  table,
  answer,
  onAnswer,
}: {
  table: { columns: string[]; rows: { statement: string; correct_col: string }[] };
  answer: Record<string, string> | undefined;
  onAnswer: (val: Record<string, string>) => void;
}) {
  const selections = answer ?? {};

  const setCol = (rowIdx: number, col: string) => {
    onAnswer({ ...selections, [rowIdx]: col });
  };

  const allFilled = table.rows.every((_, i) => selections[i]);

  return (
    <div>
      <div className="border border-[#DDD9D1] rounded-[10px] overflow-hidden text-[12px]">
        <div
          className="grid bg-[#F8F6F2] border-b border-[#DDD9D1] font-mono text-[9px] tracking-wider uppercase text-[#7A7570] p-2 gap-2 items-center"
          style={{ gridTemplateColumns: `2fr repeat(${table.columns.length}, 1fr)` }}
        >
          <span className="pl-2">Statement</span>
          {table.columns.map((col) => (
            <span key={col} className="text-center">
              {col}
            </span>
          ))}
        </div>
        {table.rows.map((row, rIdx) => (
          <div
            key={rIdx}
            className="grid border-b border-[#DDD9D1] last:border-b-0 p-2 gap-2 items-center"
            style={{ gridTemplateColumns: `2fr repeat(${table.columns.length}, 1fr)` }}
          >
            <span className="text-[12.5px] font-serif pl-2">{row.statement}</span>
            {table.columns.map((col) => (
              <button
                key={col}
                onClick={() => setCol(rIdx, col)}
                className={`w-[18px] h-[18px] rounded-full border mx-auto ${
                  selections[rIdx] === col
                    ? "bg-[#1a1a18] border-[#1a1a18]"
                    : "border-[#DDD9D1] hover:border-[#AAA]"
                }`}
              />
            ))}
          </div>
        ))}
      </div>
      {!allFilled && (
        <div className="text-[11px] text-[#7A7570] mt-2">Select one option in each row</div>
      )}
    </div>
  );
}
