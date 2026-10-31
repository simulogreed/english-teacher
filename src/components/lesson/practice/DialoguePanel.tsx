import { useEffect, useState } from "react";
import { llmGenerateObject } from "@/lib/llm/client";
import {
  buildDialoguePrompt,
  buildDialogueReplyPrompt,
  type PracticePromptVars,
} from "@/agents/choreographer/prompts";
import { usePracticeGeneration } from "@/hooks/usePracticeGeneration";
import { PracticeError, PracticeLoading, PracticePanelHeader } from "./PracticeShared";

interface Dialogue {
  title: string;
  lines: Array<{ speaker: "tutor" | "student"; text: string; translation: string }>;
}

interface DialogueReply {
  isCorrect: boolean;
  corrected: string;
  comment: string;
}

interface DialoguePanelProps extends PracticePromptVars {
  modelId: string;
  onClose: () => void;
}

/**
 * «Диалог»: сгенерированный мини-разговор с тьютором на тему урока — реплики
 * с переводом, правило и слова урока вживую. После диалога ученик сам отвечает
 * на последнюю реплику Эммы и получает разбор от модели.
 */
export function DialoguePanel({
  modelId,
  topic,
  level,
  ruleSummary,
  words,
  onClose,
}: DialoguePanelProps) {
  const [reply, setReply] = useState("");
  const { data, isLoading, isError, run } = usePracticeGeneration<Dialogue>();
  const {
    data: feedback,
    isLoading: isChecking,
    isError: isCheckError,
    run: runCheck,
    reset: resetCheck,
  } = usePracticeGeneration<DialogueReply>();

  const generate = () =>
    run(() =>
      llmGenerateObject<Dialogue>(
        modelId,
        "dialogueSchema",
        buildDialoguePrompt({ topic, level, ruleSummary, words }),
      ),
    ).then((next) => {
      // Новый диалог — новая реплика тьютора: старый ответ больше не актуален.
      if (next) {
        setReply("");
        resetCheck();
      }
      return next;
    });

  // Генерация запускается один раз при открытии карточки.
  useEffect(() => {
    void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Последняя реплика тьютора: если диалог кончился репликой ученика — берём
  // последнюю реплику Эммы, на которую ученик и должен ответить.
  const tutorLine =
    [...(data?.lines ?? [])].reverse().find((line) => line.speaker === "tutor")?.text ?? "";
  const canCheck = reply.trim().length > 0 && !isChecking && tutorLine.length > 0;

  const check = () => {
    if (!canCheck) return;
    void runCheck(() =>
      llmGenerateObject<DialogueReply>(
        modelId,
        "dialogueReplySchema",
        buildDialogueReplyPrompt({ topic, level, ruleSummary, words }, tutorLine, reply.trim()),
      ),
    );
  };

  const retry = () => {
    setReply("");
    resetCheck();
  };

  return (
    <div className="pt-1" data-testid="practice-dialogue">
      <PracticePanelHeader title="Диалог" onClose={onClose} />
      {isLoading && <PracticeLoading label="Придумываю диалог…" />}
      {isError && !isLoading && <PracticeError onRetry={() => void generate()} />}
      {data && !isLoading && !isError && (
        <div className="flex flex-col gap-2 animate-[fadeIn_0.2s_ease-out]">
          <div className="text-[13px] font-semibold text-[#1a1a1a]">{data.title}</div>
          <div className="flex flex-col gap-2">
            {data.lines.map((line, i) => (
              <div
                key={i}
                className={`flex flex-col gap-0.5 rounded-[12px] px-3 py-2 max-w-[85%] ${
                  line.speaker === "tutor"
                    ? "self-start rounded-[3px_12px_12px_12px] bg-[#f2f2f2]"
                    : "self-end rounded-[12px_3px_12px_12px] bg-practice-pink/10"
                }`}
              >
                <span
                  className={`text-[10px] font-semibold uppercase tracking-[0.06em] ${
                    line.speaker === "tutor" ? "text-[#6f58c9]" : "text-practice-pink"
                  }`}
                >
                  {line.speaker === "tutor" ? "Emma" : "Вы"}
                </span>
                <span className="text-[13px] text-[#1a1a1a] leading-[1.5]">{line.text}</span>
                <span className="text-[11px] text-[#999] italic">{line.translation}</span>
              </div>
            ))}
          </div>

          {tutorLine && (
            <div className="flex flex-col gap-2 mt-1.5 border-t border-[#ebebeb] pt-3">
              <div className="text-[12px] font-semibold tracking-[0.04em] uppercase text-[#888]">
                Ваш ход
              </div>
              <div className="rounded-lg bg-[#f2f2f2] px-3 py-2 text-[12.5px] text-[#444] leading-[1.5]">
                Emma: «{tutorLine}»
              </div>
              <label className="sr-only" htmlFor="practice-dialogue-reply">
                Ваш ответ Эмме на английском
              </label>
              <textarea
                id="practice-dialogue-reply"
                aria-label="Ваш ответ Эмме на английском"
                rows={3}
                value={reply}
                maxLength={300}
                disabled={isChecking}
                onChange={(e) => setReply(e.target.value)}
                placeholder="Hi Emma! I…"
                className="w-full rounded-lg border border-[#e8e8e8] bg-white px-3 py-2 text-[13px] text-[#1a1a1a] leading-[1.55] resize-none font-[inherit] focus:border-[#8b6fe8] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={check}
                  disabled={!canCheck}
                  className="rounded-lg bg-[#1a1a1a] px-3.5 py-1.5 text-[12.5px] font-medium text-white cursor-pointer font-[inherit] hover:opacity-80 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {isChecking ? "Проверяю…" : "Проверить ответ"}
                </button>
                {feedback && !isChecking && (
                  <button
                    type="button"
                    onClick={retry}
                    className="text-[12px] font-medium text-[#6f58c9] cursor-pointer hover:text-[#5a47a8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Ещё раз
                  </button>
                )}
              </div>

              <div aria-live="polite">
                {isChecking && <PracticeLoading label="Проверяю ответ…" />}
                {isCheckError && !isChecking && <PracticeError onRetry={check} />}
                {feedback && !isChecking && !isCheckError && (
                  <div
                    data-testid="practice-dialogue-feedback"
                    className={`rounded-lg px-3 py-2 text-[12.5px] leading-[1.5] ${
                      feedback.isCorrect
                        ? "bg-[#f0faf5] text-[#1a6642]"
                        : "bg-[#fff5f5] text-[#a02020]"
                    }`}
                  >
                    <div className="font-medium">{feedback.isCorrect ? "✓ Верно" : "✗ Почти"}</div>
                    <div className="mt-0.5">
                      <span className="font-medium">Как сказал бы носитель:</span>{" "}
                      {feedback.corrected}
                    </div>
                    <div className="mt-0.5 text-[#444]">{feedback.comment}</div>
                  </div>
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => void generate()}
            disabled={isLoading || isChecking}
            className="self-start text-[12px] font-medium text-[#6f58c9] cursor-pointer hover:text-[#5a47a8] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Другой диалог
          </button>
        </div>
      )}
    </div>
  );
}
