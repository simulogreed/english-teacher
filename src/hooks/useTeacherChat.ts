import { useState, useCallback, useRef, useEffect } from "react";
import { useChat } from "@ai-sdk/react";
import { createAgentUIStream, type ChatTransport } from "ai";
import { createChoreographerAgent, type ChoreographerMessage } from "@/agents/choreographer/agent";
import type { StudentContext } from "@/agents/choreographer/prompts";
import type { ActiveQuiz, QuizQuestion } from "@/types/quiz";
import type { CompletedQuizState, QuizStateData } from "@/types/chat";
import type { Roadmap } from "@/types/roadmap";
import { normalizeRoadmap, toRoadmapLevel } from "@/lib/roadmapNormalize";
import { logger } from "@/lib/logger";
import { classifyLlmFailure, describeLlmFailure } from "@/lib/llm/failureMessage";
import { runWithToolCallRetry } from "@/lib/llm/agentStream";
import { budgetForContext, fitHistoryToBudget } from "@/lib/llm/contextBudget";
import { getContextTokens } from "@/lib/llmRuntime";
import { saveErrorEvents } from "@/lib/db/queries";
import { buildLearnerContext, detectRecall, type RecallHit } from "@/lib/learnerTrack";
import { toChatMessages } from "@/agents/choreographer/chatHistory";
import type { FocusState, LearnerContext } from "@/types/learner-track";
import { stripPseudoToolCalls } from "@/lib/llm/sanitizeHistory";
import { decomposeMessage } from "@/lib/decomposeMessage";
import { hasLessonGenerationFailure } from "@/lib/generationFailure";
import { extractText } from "@/lib/attachments/extract";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_FILES,
  MAX_ATTACHMENT_TEXT,
  MAX_TOTAL_TEXT,
  getAttachmentData,
  kindOf,
  type AttachmentData,
} from "@/lib/attachments/types";

/**
 * Тост для «мёртвого» сообщения, откатываемого в onFinish (см. ниже).
 * onError при этом НЕ вызывался (error-объекта нет), поэтому у
 * describeLlmFailure нет входа — берём ту же самую трактовку, что и для
 * дедтаймаута сообщения из сбоя failureMessage (kind "timeout").
 */
const DEAD_SEND_REPLY_TEXT = "Модель не ответила вовремя. Попробуйте ещё раз.";

/**
 * data-части (вложения) `convertToModelMessages` молча выбрасывает — и это
 * правильно: файл не нужен модели-маршрутизатору. Но если сообщение состоит
 * ТОЛЬКО из вложений, у маршрутизатора не остаётся ни слова, а пустой
 * user-контент llama-server не переваривает. Для копии истории, уходящей
 * агенту, добавляем текстовую заглушку с именами файлов; настоящее содержимое
 * видит только инструмент `chat` — через `toChatMessages` (tools.ts).
 */
export function withAttachmentHint(history: ChoreographerMessage[]): ChoreographerMessage[] {
  return history.map((message) => {
    if (message.role !== "user") return message;
    if (message.parts.some((p) => p.type === "text")) return message;
    const names = message.parts
      .map(getAttachmentData)
      .filter((a): a is AttachmentData => a !== null)
      .map((a) => a.filename);
    if (names.length === 0) return message;
    return {
      ...message,
      parts: [
        ...message.parts,
        { type: "text", text: `[Student attached file(s): ${names.join(", ")}]` },
      ],
    } as ChoreographerMessage;
  });
}

/** Parts исходящего сообщения: текст (если есть) + data-части вложений. */
function buildMessageParts(
  text: string,
  attachments: AttachmentData[],
): ChoreographerMessage["parts"] {
  const parts: unknown[] = [];
  if (text.trim()) parts.push({ type: "text", text });
  for (const data of attachments) parts.push({ type: "data-attachment", data });
  if (parts.length === 0) parts.push({ type: "text", text });
  return parts as ChoreographerMessage["parts"];
}

export function extractQuizFromMessage(message: ChoreographerMessage): QuizQuestion[] | null {
  for (const part of message.parts) {
    // startLesson yields a synthetic message with nested parts
    if (part.type === "tool-startLesson" && part.state === "output-available") {
      const subMessage = part.output as { parts?: unknown[] } | null;
      if (subMessage?.parts) {
        for (const subPart of subMessage.parts as Array<{
          type: string;
          state?: string;
          output?: unknown;
        }>) {
          if (subPart.type === "tool-generateQuiz" && subPart.state === "output-available") {
            const data = subPart.output as { questions: QuizQuestion[] };
            if (data?.questions?.length) return data.questions;
          }
        }
      }
    }
    // startPracticalLesson — тоже synthetic message с nested parts.
    if (part.type === "tool-startPracticalLesson" && part.state === "output-available") {
      const subMessage = part.output as { parts?: unknown[] } | null;
      if (subMessage?.parts) {
        for (const subPart of subMessage.parts as Array<{
          type: string;
          state?: string;
          output?: unknown;
        }>) {
          if (subPart.type === "tool-generateQuiz" && subPart.state === "output-available") {
            const data = subPart.output as { questions: QuizQuestion[] };
            if (data?.questions?.length) return data.questions;
          }
        }
      }
    }
    // startQuiz — check nested parts first, then fallback to flat
    if (part.type === "tool-startQuiz" && part.state === "output-available") {
      const subMessage = part.output as unknown as { parts?: unknown[] } | null;
      if (subMessage?.parts) {
        for (const subPart of subMessage.parts as Array<{
          type: string;
          state?: string;
          output?: unknown;
        }>) {
          if (subPart.type === "tool-generateQuiz" && subPart.state === "output-available") {
            const data = subPart.output as { questions: QuizQuestion[] };
            if (data?.questions?.length) return data.questions;
          }
        }
      }
      // Плоский ответ startQuiz: { questions } без вложенных parts — либо
      // nested parts есть, но generateQuiz в них не нашёлся.
      const flat = part.output as unknown as { questions?: QuizQuestion[] } | null;
      if (flat?.questions?.length) return flat.questions;
    }
  }
  return null;
}

function stripHiddenSummary(messages: ChoreographerMessage[]): ChoreographerMessage[] {
  const filtered = messages.filter(
    (m) => !m.parts.some((p) => (p as { type: string }).type === "hidden-summary"),
  );
  // Исходный массив, если чистить нечего — ссылка позволяет вызывающей
  // стороне отличить «история не менялась» от бесполезной копии.
  return filtered.length === messages.length ? messages : filtered;
}

function stripEmptyMessages(messages: ChoreographerMessage[]): ChoreographerMessage[] {
  return messages.filter((m) => m.parts.length > 0);
}

/**
 * Текст последней реплики ученика в истории — ровно тот, который ушёл в
 * разбор ошибок и в репетиторский `chat`. Берётся из истории, а не из
 * lastInputRef: программные отправки (sendDirectMessage, отложенная отправка)
 * и откат не должны оставлять детектор с пустым текстом.
 */
function lastUserText(history: ChoreographerMessage[]): string {
  const messages = toChatMessages(history);
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") return messages[i].content;
  }
  return "";
}

function logMessageTree(message: ChoreographerMessage) {
  const lines: string[] = [];
  lines.push(`[useTeacherChat:message] ${message.id}`);
  lines.push(`  └─ CHOREOGRAPHER (message completed)`);

  message.parts.forEach((part, i) => {
    const isLast = i === message.parts.length - 1;
    const prefix = isLast ? "      └─" : "      ├─";

    if (part.type.startsWith("tool-")) {
      const toolPart = part as {
        type: string;
        state?: string;
        input?: unknown;
        output?: unknown;
      };
      const state = toolPart.state ?? "unknown";
      const toolName = part.type.replace("tool-", "");

      const outputObj = toolPart.output as { _agent?: string; _tool?: string } | null;
      const agentName = outputObj?._agent ?? "unknown";
      const toolResult = outputObj?._tool ?? "unknown";

      lines.push(`  ${prefix} → ${toolName.toUpperCase()} (${agentName})`);
      lines.push(`  ${prefix}   state=${state}`);

      if (state === "output-error" && "errorText" in toolPart) {
        lines.push(`  ${prefix}   error: ${(toolPart as { errorText?: string }).errorText}`);
      }

      if (toolPart.input) {
        const inputStr = JSON.stringify(toolPart.input);
        const inputPreview = inputStr.length > 50 ? inputStr.slice(0, 50) + "..." : inputStr;
        lines.push(`  ${prefix}   input: ${inputPreview}`);
      }

      if (part.type === "tool-startLesson" && state === "output-available") {
        const subMessage = toolPart.output as { parts?: unknown[] } | null;
        const parts = subMessage?.parts;
        if (parts) {
          lines.push(`  ${prefix}   ├─ SUB-AGENTS:`);
          parts.forEach((sub, j) => {
            const subPart = sub as {
              type: string;
              state?: string;
              _agent?: string;
              _tool?: string;
            };
            const subIsLast = j === parts.length - 1;
            const subPrefix = subIsLast ? "      │       └─" : "      │       ├─";
            const subAgent = subPart._agent ?? "unknown";
            const subTool = subPart._tool ?? subPart.type.replace("tool-", "");
            lines.push(`  ${subPrefix} ${subAgent} → ${subTool}`);
          });
        }
      }

      if (part.type === "tool-chat") {
        lines.push(`  ${prefix}   └─ RESULT: ${toolResult}`);
      }
    } else if (part.type === "text") {
      const textContent = (part as { text: string }).text;
      const textPreview = textContent.slice(0, 40).replace(/\n/g, " ");
      lines.push(`  ${prefix} → TEXT: "${textPreview}..."`);
    } else if (part.type === "step-start") {
      lines.push(`  ${prefix} → step-start`);
    } else if (part.type === "reasoning") {
      lines.push(`  ${prefix} → reasoning`);
    } else {
      lines.push(`  ${prefix} → ${part.type}`);
    }
  });

  logger.info("[useTeacherChat:tree]", "message structure", { tree: lines.join("\n") });
}

export interface UseTeacherChatOptions {
  modelId: string;
  customPrompt?: string;
  roadmapContext?: string | null;
  onRoadmapCreated?: (roadmap: Roadmap) => void;
  getActiveRoadmap?: () => Roadmap | null;
  /** Тема, выбранная в профиле кнопкой «Изучить»: детерминированный goal roadmap. */
  getSourceTopic?: () => string | null;
  /** Вызывается при сбое стрима с понятным сообщением (см. failureMessage.ts). */
  onChatError?: (message: string) => void;
  /**
   * Итог ответа модели (F2): `ok=false` — пригодного ответа нет (сбой, пустое
   * или «мёртвое» сообщение), `aborted=true` — пользователь нажал Stop
   * (это не ошибка). ChatCard по нему не закрывает юнит плана при сбое.
   */
  onReplySettled?: (result: { ok: boolean; aborted: boolean }) => void;
  onLessonStart?: (topic: string) => void;
  onQuizComplete?: (topic: string, quiz: ActiveQuiz) => Promise<string | void>;
  getProfileContext?: () => Omit<StudentContext, "learner"> & { focus?: FocusState | null };
  /**
   * Ход обработан параллельным разбором ошибок (correctionSchema): список
   * категорий реплики, может быть пустым. По нему живёт фокус learner-трека.
   */
  onErrorTurn?: (events: { category: string; correct: string }[]) => void;
  /**
   * Ход вернул due-слово в речь ученика (F7, AC-12): прогресс повторения
   * пишет хук профиля. Колбэк не связан с треком ошибок — вызывается
   * независимо от его результата.
   */
  onRecallWord?: (hit: RecallHit) => void;
  /**
   * Откат уничтожил сообщения в состоянии — известно только этому хуку.
   * Гарантированная запись снапшота в хранилище (ChatCard → useChats):
   * зеркальный эффект троттлится во время стрима и мог пропустить синхронизацию
   * снапшота — «мёртвое» сообщение воскресало после reload (run-10).
   */
  onRollbackPersist?: (chatId: string | undefined, messages: ChoreographerMessage[]) => void;
  chatId?: string;
  savedQuizState?: QuizStateData;
  onQuizStateChange?: (quizState: QuizStateData) => void;
}

export function useTeacherChat({
  modelId,
  customPrompt,
  roadmapContext,
  onRoadmapCreated,
  getActiveRoadmap,
  getSourceTopic,
  onChatError,
  onReplySettled,
  onLessonStart,
  onQuizComplete,
  getProfileContext,
  onErrorTurn,
  onRecallWord,
  onRollbackPersist,
  chatId,
  savedQuizState,
  onQuizStateChange,
}: UseTeacherChatOptions) {
  const [input, setInput] = useState("");
  // Прикреплённые к следующему сообщению файлы: живут здесь, а не в ChatCard,
  // чтобы откат при ошибке отправки (onError) возвращал их вместе со вводом.
  const [attachments, setAttachments] = useState<AttachmentData[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [attachmentsBusy, setAttachmentsBusy] = useState(false);
  const attachmentsRef = useRef<AttachmentData[]>([]);
  const lastAttachmentsRef = useRef<AttachmentData[]>([]);
  const addBusyRef = useRef(false);

  /** Единая точка записи: ref синхронизирован с state синхронно, без гонок. */
  const commitAttachments = useCallback((next: AttachmentData[]) => {
    attachmentsRef.current = next;
    setAttachments(next);
  }, []);

  /**
   * Извлекает текст из выбранных файлов и кладёт в черновик вложений.
   * Бюджет символов считается по уже прикреплённому — общий потолок задан
   * MAX_TOTAL_TEXT (контекст llama-server конечен).
   */
  const addAttachments = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || addBusyRef.current) return;
      addBusyRef.current = true;
      setAttachmentsBusy(true);
      setAttachmentError(null);
      try {
        const next = [...attachmentsRef.current];
        let error: string | null = null;
        for (const file of files) {
          if (next.length >= MAX_ATTACHMENT_FILES) {
            error = `Можно прикрепить не больше ${MAX_ATTACHMENT_FILES} файлов`;
            break;
          }
          if (file.size > MAX_ATTACHMENT_BYTES) {
            error = `Файл «${file.name}» больше 10 МБ`;
            continue;
          }
          const usedChars = next.reduce((sum, a) => sum + a.text.length, 0);
          const budget = Math.min(MAX_ATTACHMENT_TEXT, MAX_TOTAL_TEXT - usedChars);
          if (budget <= 0) {
            error = "Слишком большой объём вложений для контекста модели";
            break;
          }
          try {
            const { text, truncated } = await extractText(file, budget);
            const data: AttachmentData = {
              filename: file.name,
              kind: kindOf(file.name),
              size: file.size,
              text,
              truncated,
            };
            const existing = next.findIndex((a) => a.filename === data.filename);
            if (existing >= 0) {
              next[existing] = data;
            } else {
              next.push(data);
            }
          } catch (err) {
            error = err instanceof Error ? err.message : String(err);
          }
        }
        commitAttachments(next);
        setAttachmentError(error);
      } finally {
        addBusyRef.current = false;
        setAttachmentsBusy(false);
      }
    },
    [commitAttachments],
  );

  const removeLastAttachment = useCallback(() => {
    commitAttachments(attachmentsRef.current.slice(0, -1));
  }, [commitAttachments]);

  const clearAttachments = useCallback(() => {
    commitAttachments([]);
    setAttachmentError(null);
  }, [commitAttachments]);

  /**
   * Забирает черновик вложений для отправки и запоминает его для возможного
   * отката в onError (там черновик уже пуст — файлы нельзя терять).
   */
  const takeAttachments = useCallback((): AttachmentData[] => {
    const current = attachmentsRef.current;
    lastAttachmentsRef.current = current;
    if (current.length > 0) commitAttachments([]);
    return current;
  }, [commitAttachments]);
  const [activeQuiz, setActiveQuiz] = useState<ActiveQuiz | null>(null);
  /** Тема последнего урока — для onQuizComplete и фолбэков темы квиза. */
  const lessonContextRef = useRef<{ topic: string }>({ topic: "" });
  const stepCounterRef = useRef(0);
  const lastInputRef = useRef("");
  /**
   * Снимок истории «до отправки» с меткой чата-владельца. Откат (onError,
   * пустой ответ) выполняется только при совпадении владельца: раньше после
   * переключения чата восстановление подставляло историю ДРУГОГО чата и
   * стирало его сообщения (в e2e это выглядело как «новые ответы: −3»).
   */
  const messagesBeforeSendRef = useRef<{ chatId?: string; messages: ChoreographerMessage[] }>({
    messages: [],
  });
  const completedQuizzesRef = useRef<Set<string>>(new Set(savedQuizState?.completedQuizIds ?? []));
  const completedQuizzesMapRef = useRef<Map<string, CompletedQuizState>>(
    new Map((savedQuizState?.completedQuizStates ?? []).map((s) => [s.messageId, s])),
  );
  /** Чат, для которого уже восстанавливали сохранённый квиз (один раз на чат). */
  const restoredQuizForRef = useRef<string | null | undefined>(undefined);

  const onRoadmapCreatedRef = useRef(onRoadmapCreated);
  onRoadmapCreatedRef.current = onRoadmapCreated;
  const getActiveRoadmapRef = useRef(getActiveRoadmap);
  getActiveRoadmapRef.current = getActiveRoadmap;
  const getSourceTopicRef = useRef(getSourceTopic);
  getSourceTopicRef.current = getSourceTopic;
  const onChatErrorRef = useRef(onChatError);
  onChatErrorRef.current = onChatError;
  const onReplySettledRef = useRef(onReplySettled);
  onReplySettledRef.current = onReplySettled;
  const onLessonStartRef = useRef(onLessonStart);
  onLessonStartRef.current = onLessonStart;
  const onQuizCompleteRef = useRef(onQuizComplete);
  onQuizCompleteRef.current = onQuizComplete;
  const onQuizStateChangeRef = useRef(onQuizStateChange);
  onQuizStateChangeRef.current = onQuizStateChange;

  // Sync quiz state changes to DB
  const activeQuizRef = useRef(activeQuiz);
  activeQuizRef.current = activeQuiz;

  const buildQuizState = useCallback(
    (): QuizStateData => ({
      activeQuiz: activeQuizRef.current
        ? {
            messageId: activeQuizRef.current.messageId,
            currentQuestion: activeQuizRef.current.currentQuestion,
            score: activeQuizRef.current.score,
            userAnswers: activeQuizRef.current.userAnswers,
            retryCount: activeQuizRef.current.retryCount,
            isCompleted: activeQuizRef.current.isCompleted,
            isPassed: activeQuizRef.current.isPassed,
            answeredCurrent: activeQuizRef.current.answeredCurrent,
          }
        : null,
      completedQuizIds: [...completedQuizzesRef.current],
      completedQuizStates: [...completedQuizzesMapRef.current.values()],
    }),
    [],
  );

  const quizStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!chatId) return;
    if (quizStateTimerRef.current) {
      clearTimeout(quizStateTimerRef.current);
    }
    quizStateTimerRef.current = setTimeout(() => {
      onQuizStateChangeRef.current?.(buildQuizState());
    }, 500);
    return () => {
      if (quizStateTimerRef.current) {
        clearTimeout(quizStateTimerRef.current);
      }
    };
  }, [activeQuiz, chatId, buildQuizState]);

  const modelIdRef = useRef(modelId);
  modelIdRef.current = modelId;
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const customPromptRef = useRef(customPrompt);
  customPromptRef.current = customPrompt;
  const roadmapContextRef = useRef(roadmapContext);
  roadmapContextRef.current = roadmapContext;
  const getProfileContextRef = useRef(getProfileContext);
  getProfileContextRef.current = getProfileContext;
  const onErrorTurnRef = useRef(onErrorTurn);
  onErrorTurnRef.current = onErrorTurn;
  const onRecallWordRef = useRef(onRecallWord);
  onRecallWordRef.current = onRecallWord;
  /** Гарантированный персист снапшота при откате (см. onRollbackPersist). */
  const onRollbackPersistRef = useRef(onRollbackPersist);
  onRollbackPersistRef.current = onRollbackPersist;
  /** Learner-контекст (F2) текущей отправки: БД читается один раз на send. */
  const learnerRef = useRef<LearnerContext | null>(null);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chatRef = useRef<any>(null!);

  // Локальный транспорт: агент выполняется в процессе приложения,
  // модель — llama-server на 127.0.0.1:8081. Никакого HTTP-бэкенда.
  const recentMessagesRef = useRef<ChoreographerMessage[]>([]);
  /** Контекст llama-server текущей отправки — бюджет истории инструмента chat. */
  const contextTokensRef = useRef<number | null>(null);
  /** id последней user-реплики из истории — messageId записи трека ошибок. */
  const lastUserMessageIdRef = useRef<string | null>(null);

  const buildAgent = useCallback(() => {
    const profileContext = getProfileContextRef.current?.();
    // Learner-контекст собран prefetch'ем sendMessages и присоединяется здесь:
    // студент и трек едут в промпт одной структурой (prompts/context.ts).
    const profile = profileContext
      ? { ...profileContext, learner: learnerRef.current ?? undefined }
      : undefined;
    const activeUnit =
      getActiveRoadmapRef
        .current?.()
        ?.units.find((unit) => unit.status === "in_progress" || unit.status === "failed") ??
      undefined;
    const activeUnitContext = activeUnit
      ? {
          title: activeUnit.title,
          description: activeUnit.description,
          suggestedTopics: activeUnit.suggestedTopics,
          type: activeUnit.type === "intro" ? ("intro" as const) : ("lesson" as const),
          lessonKind: activeUnit.lessonKind,
        }
      : undefined;
    return createChoreographerAgent(
      modelIdRef.current,
      customPromptRef.current,
      roadmapContextRef.current ?? undefined,
      profile ? () => profile : undefined,
      {
        getRecentMessages: () => recentMessagesRef.current,
        // Тот же лимит, что у транспорта: инструмент `chat` собирает свой
        // запрос из полной истории и без бюджета упирался в 18k токенов.
        getContextTokens: () => contextTokensRef.current,
        // Трек ошибок (AC-1): агент отдаёт распарсенные ошибки correctionSchema,
        // запись в БД — здесь (один db_run_batch на реплику). Колбэк приходит
        // каждый ход (и пустой — ход анализировался без ошибок): пустой список
        // в БД не пишется, но идёт в фокус learner-трека (F2).
        onCorrections: (events) => {
          // Порядок важен (validation-1, finding 2): события хода должны быть
          // ЗАПИСАНЫ до расчёта фокуса — onErrorTurn читает статистику из БД,
          // и при fire-and-forget записи она могла не увидеть события текущего
          // хода (сдвиг появления фокуса и сломанный гистерезис снятия).
          const saved =
            events.length > 0
              ? saveErrorEvents(
                  events.map((e) => ({
                    chatId: chatIdRef.current ?? null,
                    messageId: lastUserMessageIdRef.current,
                    category: e.category,
                    wrong: e.wrong,
                    correct: e.correct,
                  })),
                ).then(
                  () => true,
                  (error) => {
                    // Запись не состоялась: статистика не увидит событий хода,
                    // считать фокус/гистерезис по ней нельзя (validation-2).
                    logger.error(
                      "[useTeacherChat] error-track",
                      "not saved; error turn skipped",
                      error,
                    );
                    return false;
                  },
                )
              : Promise.resolve(true);
          // Фокус learner-трека (F2): пустой список — тоже ход (реплика была
          // разобрана, ошибок фокуса нет). Проброс в профиль асинхронный,
          // сбой не роняет чат.
          void saved.then((ok) =>
            ok
              ? Promise.resolve(onErrorTurnRef.current?.(events)).catch((error) =>
                  logger.error("[useTeacherChat] error-turn", "focus update failed", error),
                )
              : undefined,
          );
          // Возвращённое в речь due-слово (F7): решение принимает detectRecall
          // по learner-контексту этой отправки и по тексту реплики ученика —
          // тот же, что разбирал разбор ошибок. От трека ошибок не зависит:
          // свой fire-and-forget, чтобы не ломать порядок «запись → фокус».
          const recall = detectRecall(
            learnerRef.current,
            lastUserText(recentMessagesRef.current),
            events,
          );
          if (recall) {
            void Promise.resolve(onRecallWordRef.current?.(recall)).catch((error) =>
              logger.error("[useTeacherChat] recall-word", "recall progress failed", error),
            );
          }
        },
      },
      undefined,
      activeUnitContext,
      () => getSourceTopicRef.current?.() ?? null,
      // Привязка книги к чату: startReader пишет chatId, continueReader
      // продолжает книгу этого чата, а не просто последнюю активную.
      () => chatIdRef.current ?? null,
    );
  }, []);

  const transportRef = useRef<ChatTransport<ChoreographerMessage> | null>(null);
  if (!transportRef.current) {
    transportRef.current = {
      sendMessages: async ({ messages, abortSignal }) => {
        // Из истории убираются текстовые имитации tool call: однажды попав
        // в историю, они заставляют модель отвечать «chat({...})» на каждом
        // следующем сообщении (см. src/lib/llm/sanitizeHistory.ts).
        const history = stripPseudoToolCalls(messages as ChoreographerMessage[]);
        recentMessagesRef.current = history;
        // id последней user-реплики: записи трека ошибок ссылаются на реплику,
        // в которой ошибку нашли.
        lastUserMessageIdRef.current =
          [...history].reverse().find((m) => m.role === "user")?.id ?? null;
        // Копия для агента: к сообщениям «только вложение» добавляется текстовая
        // заглушка, иначе у модели-маршрутизатора не будет чего читать.
        const hintedHistory = withAttachmentHint(history);
        // Бюджет контекста (F1): история уходила в модель целиком, и длинный
        // чат получал 400 «exceeds the available context size». Контекст — из
        // llm_status, резерв — на system/tools/ответ; нет статуса — fallback.
        const contextTokens = await getContextTokens();
        // Инструмент chat читает тот же лимит через getContextTokens-callback.
        contextTokensRef.current = contextTokens;
        const budgetedHistory = fitHistoryToBudget(hintedHistory, {
          budgetTokens: budgetForContext(contextTokens),
        });
        // Поток агента с защитой от «текста вместо tool call»:
        // первая попытка мониторится до первого tool-входа, при провале —
        // повтор с nudge-сообщением о нарушении формата (см. agentStream.ts).
        const makeAttempt =
          (nudge: string | null) =>
          (signal: AbortSignal): ReturnType<typeof createAgentUIStream> => {
            const agent = buildAgent();
            const uiMessages = nudge
              ? [
                  ...budgetedHistory,
                  {
                    id: "tool-retry-nudge",
                    role: "user",
                    parts: [{ type: "text", text: nudge }],
                  },
                ]
              : budgetedHistory;
            return createAgentUIStream({
              agent,
              uiMessages,
              abortSignal: signal,
            });
          };
        // Learner-контекст (F2) собирается НА КАЖДУЮ отправку: один обход
        // error_events + одно due-слово SM-2. Сбой БД не роняет отправку —
        // buildLearnerContext отдаёт null, реплика просто едет без фокуса.
        learnerRef.current = await buildLearnerContext(getProfileContextRef.current?.());

        const stream = await runWithToolCallRetry(makeAttempt, abortSignal);
        return stream as unknown as Awaited<ReturnType<typeof createAgentUIStream>>;
      },
      reconnectToStream: async () => null,
    };
  }

  const chat = useChat<ChoreographerMessage>({
    // SDK transport type is not exported; runtime shape is verified in tests.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    transport: transportRef.current as any,
    experimental_throttle: 500,
    onError: (error) => {
      // Откат истории + возврат текста и вложений — одна точка (rollbackSend).
      rollbackSend();
      // Пользователю — понятная фраза о причине сбоя; сырые детали транспорта
      // («fetch failed», «TypeError: ...») остаются только в логе.
      const failureMessage = describeLlmFailure(error);
      onChatErrorRef.current?.(failureMessage);
      // Юнит плана не закрывается: генерация материала не удалась (F2).
      onReplySettledRef.current?.({ ok: false, aborted: false });
      logger.error("[useTeacherChat] onError", "chat error", {
        name: error.name,
        message: error.message,
        kind: classifyLlmFailure(error),
      });
      // Отложенная очистка — useChat может добавить пустое сообщение после onError
      setTimeout(() => {
        const currentMessages = chat.messages;
        const cleaned = stripEmptyMessages(currentMessages);
        if (cleaned.length !== currentMessages.length) {
          chat.setMessages(cleaned);
        }
      }, 0);
    },
    onFinish: ({ message, isAbort, isError }) => {
      logger.info("[useTeacherChat] onFinish", "message completed", {
        messageId: message.id,
        role: message.role,
        partsCount: message.parts?.length,
        partsTypes: message.parts?.map((p) => p.type),
        isAbort,
        isError,
      });

      logMessageTree(message);

      /** Итог ответа ассистента: ChatCard решает по нему судьбу юнита плана. */
      const settle = (ok: boolean) => {
        if (message.role !== "assistant") return;
        onReplySettledRef.current?.({ ok, aborted: isAbort });
      };

      /**
       * Пустой ответ (0 частей) — в т.ч. Stop до первого tool-part: сообщение
       * удаляется из чата, НО текст и вложения возвращаются пользователю
       * (раньше lastInputRef очищался в начале onFinish — и Stop терял
       * сообщение: история откатывалась, поле ввода оставалось пустым).
       * Снимки не очищаются: отправка не удалась, очистка только при успехе.
       */
      if (message.parts.length === 0) {
        logger.info("[useTeacherChat] removing empty message from chat", `id=${message.id}`);
        settle(false);
        rollbackSend({ deferHistory: true });
        return;
      }

      /**
       * «Мёртвое» сообщение, которое раньше оставалось в чате НАВСЕГДА в виде
       * красного fallback-пузыря (MessageBubble NO_RENDERABLE_REPLY_TEXT): parts
       * есть, но рендеримого контента нет — обычно дедлайн/сбой оборвал стрим
       * на незамкнутом tool-part (input-available/output-error), и
       * decomposeMessage отдаёт 0 бублов. Откат по тому же инварианту, что и
       * при пустом ответе; onError не вызывался, поэтому тост кладём сами.
       *
       * Откат требует И «0 бублов», И незамкнутый tool-part: есть валидные
       * выводы, которые декомпозиция не рендерит (например, tool-startDrill —
       * вне DELEGATION_TOOL_TYPES, текст живёт внутри output.parts), — их
       * откатывать нельзя. state === "output-available" гарантирует, что
       * инструмент завершился с результатом.
       * Для isError (onError уже откатил и показал тост) ветку не уводим:
       * иначе пользователь получит второй тост поверх первого.
       */
      if (
        message.role === "assistant" &&
        !isError &&
        decomposeMessage(message).length === 0 &&
        message.parts.some(
          (p) =>
            p.type.startsWith("tool-") &&
            "state" in p &&
            (p as { state?: string }).state !== "output-available",
        )
      ) {
        logger.info("[useTeacherChat] removing dead message from chat", `id=${message.id}`);
        settle(false);
        rollbackSend({ deferHistory: true });
        // Пользователь сам остановил запрос (Stop на незамкнутом tool-part):
        // причина не в модели, тост не нужен. При isError ветка не достигается
        // — там rollback и тост уже сделал onError.
        if (!isAbort) {
          // run-8: если инструмент упал с осмысленной ошибкой (например,
          // LessonQualityError «Не удалось собрать корректный урок: …»),
          // показываем её текст, а не generic «модель не ответила» — реальная
          // причина и есть ответ, почему урок не собрался. Текст уже
          // человекочитаемый, без стек-трейса.
          const toolErrorPart = message.parts.find(
            (p) =>
              p.type.startsWith("tool-") &&
              (("state" in p && (p as { state?: string }).state === "output-error") ||
                (typeof (p as { errorText?: string }).errorText === "string" &&
                  (p as { errorText?: string }).errorText!.trim() !== "")),
          );
          const toolErrorText = (toolErrorPart as { errorText?: string } | undefined)?.errorText;
          onChatErrorRef.current?.(
            (typeof toolErrorText === "string" && toolErrorText.trim()) || DEAD_SEND_REPLY_TEXT,
          );
        }
        return;
      }

      for (const part of message.parts) {
        if (part.type === "tool-startLesson" && part.state === "output-available") {
          if ("input" in part) {
            lessonContextRef.current.topic = (part.input as { topic?: string }).topic ?? "";
          }
          onLessonStartRef.current?.(lessonContextRef.current.topic);
        }
        if (part.type === "tool-startPracticalLesson" && part.state === "output-available") {
          if ("input" in part) {
            lessonContextRef.current.topic = (part.input as { topic?: string }).topic ?? "";
          }
          onLessonStartRef.current?.(lessonContextRef.current.topic);
        }
        // startGrammar — фиксируем тему урока
        if (part.type === "tool-startGrammar" && part.state === "output-available") {
          if ("input" in part) {
            lessonContextRef.current.topic = (part.input as { topic?: string }).topic ?? "";
          }
          onLessonStartRef.current?.(lessonContextRef.current.topic);
        }

        // createRoadmap — persist roadmap to localStorage + DB + render panel
        if (
          part.type === "tool-createRoadmap" &&
          (part.state === "output-available" || part.state === "output-error")
        ) {
          if (part.state === "output-error") {
            const errorText = (part as { errorText?: string }).errorText ?? "unknown error";
            logger.error("[useTeacherChat] createRoadmap failed", errorText);
          }

          const output = part.output as {
            _agent?: string;
            _tool?: string;
            goal?: string;
            level?: "beginner" | "intermediate" | "advanced";
            cefrLevel?: string;
            units?: Array<{
              title: string;
              description: string;
              type?: "intro" | "lesson" | "test";
              lessonKind?: "grammar" | "practical" | "review";
              suggestedTopics: string[];
            }>;
          };
          if (output?.goal && output?.units?.length) {
            const normalized = normalizeRoadmap({
              goal: output.goal,
              level: toRoadmapLevel(output.level, output.cefrLevel),
              cefrLevel: output.cefrLevel,
              units: output.units,
            });
            const roadmap: Roadmap = {
              id: crypto.randomUUID(),
              chatId: "", // будет перезаписан в handleRoadmapCreated
              ...normalized,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
            onRoadmapCreatedRef.current?.(roadmap);
          }
        }
      }

      const questions = extractQuizFromMessage(message);
      if (questions) {
        setActiveQuiz((prev) => ({
          messageId: message.id,
          questions,
          currentQuestion: 0,
          score: 0,
          userAnswers: new Array(questions.length).fill(null),
          retryCount: prev ? prev.retryCount : 0,
          isCompleted: false,
          isPassed: false,
          answeredCurrent: false,
        }));
      }

      /**
       * Сообщение осталось в истории — отправка удалась. Только теперь
       * страховочные снимки текста и вложений не нужны: при откате они
       * должны пережить onFinish (инвариант rollbackSend).
       */
      if (message.role === "assistant" && !isError && !isAbort) {
        lastInputRef.current = "";
        lastAttachmentsRef.current = [];
      }

      // Пригодный ответ получен: юнит плана, ожидавший материал, можно закрывать.
      // Сбой генерации урока приходит текстом-заглушкой (tools.ts), а не
      // ошибкой: без проверки юнит закрывался как completed (F2, run-7).
      settle(!isError && !isAbort && !hasLessonGenerationFailure(message.parts));
    },
  });
  chatRef.current = chat;

  /**
   * Единая точка отката неудавшейся отправки (onError, Stop до первого
   * tool-part, провал квиза): история — к состоянию «до отправки», а текст
   * и вложения — ОБРАТНО пользователю.
   *
   * Инвариант: любой откат возвращает текст в поле ввода — иначе Stop до
   * первого tool-part терял сообщение навсегда (история откатывалась, а поле
   * оставалось пустым). lastInputRef/lastAttachmentsRef здесь НЕ очищаются:
   * очистка — только на пути успешной отправки (см. onFinish), чтобы
   * повторный откат всё ещё имел что восстановить.
   *
   * @param deferHistory отложить восстановление истории на следующий тик —
   *   useChat ещё дописывает свои сообщения после onFinish (в onError
   *   восстановление синхронное, состояние уже записано).
   */
  const rollbackSend = useCallback(
    (opts?: { deferHistory?: boolean }) => {
      const restore = () => {
        const snap = messagesBeforeSendRef.current;
        if (snap.chatId !== undefined && snap.chatId !== chatIdRef.current) return;
        chat.setMessages(snap.messages);
        // Гарантированная запись снапшота в хранилище: зеркальный эффект
        // ChatCard троттлится, пока стрим формально «загружен» (isLoading), и
        // мог пропустить синхронизацию отката — dead-сообщение оставалось
        // в persist'е и воскресало после reload (run-10, step 99).
        onRollbackPersistRef.current?.(chatIdRef.current, snap.messages);
      };
      if (opts?.deferHistory) {
        setTimeout(() => {
          restore();
        }, 0);
      } else {
        restore();
      }
      if (lastInputRef.current) {
        setInput(lastInputRef.current);
      }
      // Откатываем и вложения: сообщение ушло из чата, файлы нельзя терять.
      if (attachmentsRef.current.length === 0 && lastAttachmentsRef.current.length > 0) {
        commitAttachments(lastAttachmentsRef.current);
      }
    },
    [chat, commitAttachments],
  );

  const sendDirectMessage = useCallback(
    (text: string, attachments?: AttachmentData[], opts?: { hidden?: boolean }) => {
      // Явно переданные вложения (отложенная отправка) или черновик не должны
      // «съедаться» программным вызовом без текста и без файлов.
      const attachmentParts = attachments ?? [];
      if (!text.trim() && attachmentParts.length === 0) return;
      stepCounterRef.current = 0;
      lastInputRef.current = text;
      lastAttachmentsRef.current = attachmentParts;
      const cleaned = stripEmptyMessages(stripHiddenSummary(chat.messages));
      if (cleaned.length !== chat.messages.length) {
        chat.setMessages(cleaned);
      }
      messagesBeforeSendRef.current = { chatId: chatIdRef.current, messages: [...cleaned] };
      logger.info("[useTeacherChat] sendDirectMessage", "sending message", {
        inputLength: text.length,
        inputPreview: text.slice(0, 50),
        attachmentCount: attachmentParts.length,
        hidden: !!opts?.hidden,
      });
      // hidden: служебная команда приложения (автозапуск урока, квиз из панели
      // плана и т.п.). Она остаётся в истории для маршрутизатора и сохраняется
      // в БД, но не рендерится пузырём пользователя (см. MessageBubble).
      chat.sendMessage({
        parts: buildMessageParts(text, attachmentParts),
        ...(opts?.hidden ? { metadata: { source: "app" } } : {}),
      });
    },
    [chat],
  );

  const sendMessage = useCallback(() => {
    if (!input.trim() && attachmentsRef.current.length === 0) return;
    stepCounterRef.current = 0;
    lastInputRef.current = input;
    const attachmentParts = takeAttachments();
    const cleaned = stripEmptyMessages(stripHiddenSummary(chat.messages));
    if (cleaned.length !== chat.messages.length) {
      chat.setMessages(cleaned);
    }
    messagesBeforeSendRef.current = { chatId: chatIdRef.current, messages: [...cleaned] };
    logger.info("[useTeacherChat] sendMessage", "sending message", {
      inputLength: input.length,
      inputPreview: input.slice(0, 50),
      attachmentCount: attachmentParts.length,
    });
    chat.sendMessage({ parts: buildMessageParts(input, attachmentParts) });
    setInput("");
  }, [input, chat, takeAttachments]);

  const submitQuizAnswer = useCallback((answerIndex: number) => {
    setActiveQuiz((prev) => {
      if (!prev || prev.isCompleted || prev.answeredCurrent) return prev;

      const isCorrect = answerIndex === prev.questions[prev.currentQuestion].correctIndex;
      const newAnswers = [...prev.userAnswers];
      newAnswers[prev.currentQuestion] = answerIndex;
      const newScore = isCorrect ? prev.score + 1 : prev.score;

      return {
        ...prev,
        score: newScore,
        userAnswers: newAnswers,
        answeredCurrent: true,
      };
    });
  }, []);

  const advanceQuizQuestion = useCallback(() => {
    setActiveQuiz((prev) => {
      if (!prev || !prev.answeredCurrent || prev.isCompleted) return prev;

      const nextQuestion = prev.currentQuestion + 1;
      const isLastQuestion = nextQuestion >= prev.questions.length;

      if (isLastQuestion) {
        const isPassed = prev.score >= Math.ceil(prev.questions.length * 0.8);
        // Результат фиксируем синхронно в момент завершения — включая провал:
        // иначе карточка квиза после переключения чата «обнулялась» до
        // неотвеченной, а анализ ошибок в markQuizResult был мёртвым кодом.
        // Мутация рефа идемпотентна, поэтому безопасна при двойном вызове
        // updater'а (StrictMode).
        completedQuizzesRef.current.add(prev.messageId);
        completedQuizzesMapRef.current.set(prev.messageId, {
          messageId: prev.messageId,
          score: prev.score,
          isPassed,
          retryCount: prev.retryCount,
          questionsCount: prev.questions.length,
        });
        return {
          ...prev,
          isCompleted: true,
          isPassed,
          answeredCurrent: false,
        };
      }

      return {
        ...prev,
        currentQuestion: nextQuestion,
        answeredCurrent: false,
      };
    });
  }, []);

  /**
   * Проваленный квиз тоже уходит в профиль (разбор ошибок и слабых тем) —
   * раньше это ветка была мертва: handleQuizComplete звался только при сдаче.
   * Сданного квиза здесь не касаемся — его зовёт ChatCard (auto-advance).
   * Ключ по messageId+retryCount не даёт задвоить вызов при ребендерах;
   * после «Пройти заново» retryCount растёт и новая попытка снова репортится.
   */
  const reportedResultsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const quiz = activeQuiz;
    if (!quiz?.isCompleted || quiz.isPassed) return;
    const key = `${quiz.messageId}#${quiz.retryCount}`;
    if (reportedResultsRef.current.has(key)) return;
    reportedResultsRef.current.add(key);
    onQuizCompleteRef.current?.(lessonContextRef.current.topic, quiz);
  }, [activeQuiz]);

  /**
   * Пропс savedQuizState меняется при переключении чатов — переносим его
   * отметки в рефы: без этого после возврата в чат исторические карточки
   * завершённых квизов теряли результат и снова выглядели неотвеченными.
   */
  useEffect(() => {
    if (!savedQuizState) return;
    for (const id of savedQuizState.completedQuizIds) {
      completedQuizzesRef.current.add(id);
    }
    for (const state of savedQuizState.completedQuizStates) {
      completedQuizzesMapRef.current.set(state.messageId, state);
    }
  }, [savedQuizState]);

  /**
   * «Пройти заново» — локальный перезапуск ТОГО ЖЕ квиза: те же вопросы,
   * новый отсчёт попытки, без обращения к модели. Нового сообщения в чате
   * не появляется, активный квиз не обнуляется — окна, в котором его мог бы
   * поднять fallback-скан истории (и сбросить прогресс до нуля), нет.
   */
  const restartQuiz = useCallback(() => {
    const prev = activeQuizRef.current;
    if (!prev || !prev.isCompleted || prev.isPassed) return;

    // Снимаем quiz-lock, иначе восстановление истории проигнорирует квиз.
    completedQuizzesRef.current.delete(prev.messageId);
    completedQuizzesMapRef.current.delete(prev.messageId);

    logger.info("[useTeacherChat] restartQuiz", "restarting the same quiz", {
      messageId: prev.messageId,
      retryCount: prev.retryCount + 1,
      questions: prev.questions.length,
    });

    setActiveQuiz({
      ...prev,
      currentQuestion: 0,
      score: 0,
      userAnswers: new Array(prev.questions.length).fill(null),
      answeredCurrent: false,
      isCompleted: false,
      isPassed: false,
      retryCount: prev.retryCount + 1,
    });
  }, []);

  /**
   * Закрыть квиз БЕЗ результата (F9): недоделанный квиз прошлого урока не
   * должен блокировать переход панели и не должен попасть в профиль как «0/N».
   * quiz-lock по messageId не даёт восстановлению истории поднять его снова.
   */
  const discardQuiz = useCallback(() => {
    const quiz = activeQuizRef.current;
    if (!quiz) return;
    completedQuizzesRef.current.add(quiz.messageId);
    setActiveQuiz(null);
    logger.info("[useTeacherChat] discardQuiz", "quiz closed without result", {
      messageId: quiz.messageId,
      questions: quiz.questions.length,
    });
  }, []);

  const handleQuizComplete = useCallback(
    async (skipClear?: boolean) => {
      const quiz = activeQuiz;

      if (!skipClear) {
        setActiveQuiz(null);
      }

      // Mark quiz as completed to prevent restoration (quiz lock)
      if (quiz) {
        completedQuizzesRef.current.add(quiz.messageId);
        completedQuizzesMapRef.current.set(quiz.messageId, {
          messageId: quiz.messageId,
          score: quiz.score,
          isPassed: quiz.isPassed,
          retryCount: quiz.retryCount,
          questionsCount: quiz.questions.length,
        });
      }

      // Notify profile sync about quiz completion. Тема квиза из панели плана
      // может быть пустой — фолбэк темы решает ChatCard; гонять анализ второй
      // раз (например, клик «Продолжить» по восстановленной карточке) нельзя:
      // каждый вызов — отдельный запрос в модель.
      const topic = lessonContextRef.current.topic;
      if (quiz) {
        const key = `${quiz.messageId}#${quiz.retryCount}`;
        if (!reportedResultsRef.current.has(key)) {
          reportedResultsRef.current.add(key);
          onQuizCompleteRef.current?.(topic, quiz);
        }
      }
    },
    [activeQuiz],
  );

  const completedQuizStates = [...completedQuizzesMapRef.current.values()];

  return {
    messages: chat.messages,
    input,
    setInput,
    sendMessage,
    sendDirectMessage,
    attachments,
    attachmentError,
    attachmentsBusy,
    addAttachments,
    removeLastAttachment,
    clearAttachments,
    isLoading: chat.status === "submitted" || chat.status === "streaming",
    status: chat.status,
    stop: chat.stop,
    clear: () => {
      chat.setMessages([]);
      setActiveQuiz(null);
      messagesBeforeSendRef.current = { messages: [] };
    },
    setMessages: (
      messages: ChoreographerMessage[],
      context?: { chatId: string | null; savedQuizState?: QuizStateData },
    ) => {
      // Восстановленная из БД история тоже может содержать текстовые
      // имитации tool call — вычищаем их и при показе, не только при отправке.
      const cleaned = stripPseudoToolCalls(stripHiddenSummary(messages));
      chat.setMessages(cleaned);

      // Контекст подсказывает, историю какого чата загружаем (при переключении
      // чатов пропс savedQuizState ещё указывает на прежний чат).
      const chatKey = context?.chatId ?? chatIdRef.current ?? undefined;
      const saved = context?.savedQuizState ?? savedQuizState;

      // Активный квиз по-прежнему есть во входящей истории — не трогаем его.
      // Иначе фолбэк-скан ниже пересоздал бы его с нулевым прогрессом, а
      // saved из пропса в этот момент мог устареть. Проверка привязана к
      // messageId, а не к chatKey: работает и при повторной загрузке того же
      // чата, и когда сохранённое состояние ещё не успели записать.
      if (activeQuizRef.current && cleaned.some((m) => m.id === activeQuizRef.current!.messageId)) {
        return;
      }

      /**
       * Восстанавливаем сохранённый квиз, если этот чат ещё не восстанавливали,
       * ИЛИ если сейчас активного квиза нет: пользователь мог уйти в другой чат
       * и вернуться — без этого сохранённый прогресс терялся (фолбэк-скан
       * начинал квиз заново с нуля), а завершённый квиз вовсе закрывался без
       * кнопки «Пройти заново». При живом активном квизе saved в пропсе может
       * устареть — его не подкладываем, чтобы не сбросить текущий прогресс.
       */
      const savedQuiz = saved?.activeQuiz;
      if (savedQuiz && (restoredQuizForRef.current !== chatKey || !activeQuizRef.current)) {
        // Find the message to extract questions
        const msg = cleaned.find((m) => m.id === savedQuiz.messageId);
        const questions = msg ? extractQuizFromMessage(msg) : null;
        if (questions) {
          setActiveQuiz({
            messageId: savedQuiz.messageId,
            questions,
            currentQuestion: savedQuiz.currentQuestion,
            score: savedQuiz.score,
            userAnswers: savedQuiz.userAnswers,
            retryCount: savedQuiz.retryCount,
            isCompleted: savedQuiz.isCompleted,
            isPassed: savedQuiz.isPassed,
            answeredCurrent: savedQuiz.answeredCurrent,
          });
          restoredQuizForRef.current = chatKey;
          return;
        }
      }

      // Fallback: extract from messages (fresh quiz without saved state)
      for (let i = cleaned.length - 1; i >= 0; i--) {
        const m = cleaned[i];
        const questions = extractQuizFromMessage(m);
        if (questions) {
          // Don't restore completed quizzes (quiz lock)
          if (completedQuizzesRef.current.has(m.id)) {
            continue;
          }
          setActiveQuiz({
            messageId: m.id,
            questions,
            currentQuestion: 0,
            score: 0,
            userAnswers: new Array(questions.length).fill(null),
            retryCount: 0,
            isCompleted: false,
            isPassed: false,
            answeredCurrent: false,
          });
          return;
        }
      }
      setActiveQuiz(null);
    },
    activeQuiz,
    completedQuizStates,
    submitQuizAnswer,
    advanceQuizQuestion,
    restartQuiz,
    handleQuizComplete,
    discardQuiz,
    onChatError,
    flushQuizState: () => {
      if (!chatId) return;
      onQuizStateChangeRef.current?.(buildQuizState());
    },
  };
}
