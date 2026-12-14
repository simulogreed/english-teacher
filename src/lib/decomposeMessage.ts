import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import type { RoleplayScene } from "@/types/roleplay";

export interface TextBubble {
  type: "text";
  text: string;
}

export interface LessonCardBubble {
  type: "lesson-card";
  toolName: string;
  result: unknown;
  /**
   * Контекст урока для карточек практики (PracticeHub): тема, правило и
   * слова из соседних частей того же урока. Заполняется только у
   * generateQuiz-пузыря; у остальных карточек undefined.
   */
  context?: LessonPracticeContext;
}

export interface LessonPracticeContext {
  topic?: string;
  level?: string;
  grammarTitle?: string;
  ruleSummary?: string;
  words?: Array<{ word: string; translation: string; example?: string }>;
}

export interface RoleplaySceneBubble {
  type: "roleplay-scene";
  result: RoleplayScene;
}

export interface CorrectionCardBubble {
  type: "correction-card";
  result: {
    errors: Array<{
      category: string;
      wrong: string;
      correct: string;
      explanation: string;
    }>;
    correctedSentence: string;
    tip?: string;
    score: number;
    scoreComment: string;
  };
}

/** Компактный output startReader: UI читает книгу из БД по `readerId`. */
export interface StartReaderOutput {
  readerId?: string;
  title?: string;
  level?: string;
  /** Откуда взят уровень: профиль, явная просьба, ±1-зажим или fallback. */
  levelSource?: string;
  requestedLevel?: string;
  /** Учебный фокус книги (темы в работе/освоенные/слабые места). */
  learningFocus?: unknown;
  chapterCount?: number;
  firstChapterNumber?: number;
  plan?: unknown;
  glossary?: unknown;
  questions?: unknown;
  /** Номер только что сгенерированной следующей главы (continueReader). */
  continuedChapter?: number;
  chapterTitle?: string;
  failed?: boolean;
  error?: string;
}

export type ReaderCardResult =
  | { generating: true; topic?: string; level?: string; mode?: "new" | "continue" }
  | { failed: true; error: string }
  | StartReaderOutput;

export interface ReaderCardBubble {
  type: "reader-card";
  result: ReaderCardResult;
}

export type VirtualBubble =
  TextBubble | LessonCardBubble | RoleplaySceneBubble | CorrectionCardBubble | ReaderCardBubble;

const DELEGATION_TOOL_TYPES = [
  "tool-startLesson",
  "tool-startPracticalLesson",
  "tool-startGrammar",
  "tool-startVocabulary",
  "tool-startQuiz",
  "tool-startIntro",
  "tool-createRoadmap",
  "tool-chat",
  "tool-startRoleplay",
  "tool-startReader",
  "tool-continueReader",
];

const LESSON_TOOL_RESULT_TYPES = [
  "tool-generateGrammarLesson",
  "tool-generatePracticalLesson",
  "tool-generateVocabulary",
  "tool-generateQuiz",
  "tool-generateRoadmap",
  "tool-generateRoleplayScene",
  "tool-generateCorrections",
  "hidden-summary",
];

const DEFAULT_READER_ERROR = "Не удалось создать книгу. Попробуйте ещё раз.";

function readerErrorText(value: unknown): string {
  return typeof value === "string" && value.trim() ? value : DEFAULT_READER_ERROR;
}

export function decomposeMessage(message: ChoreographerMessage): VirtualBubble[] {
  const bubbles: VirtualBubble[] = [];
  let hasDelegation = false;

  for (const part of message.parts) {
    const partRecord = part as Record<string, unknown>;

    // startReader/continueReader в процессе генерации: карточка-скелет без кнопок.
    if (part.type === "tool-startReader" || part.type === "tool-continueReader") {
      const state = partRecord.state;
      const continuing = part.type === "tool-continueReader";
      if (state === "input-streaming" || state === "input-available") {
        hasDelegation = true;
        const input = partRecord.input as
          | { topic?: unknown; level?: unknown; title?: unknown }
          | undefined;
        const topic = continuing ? input?.title : input?.topic;
        bubbles.push({
          type: "reader-card",
          result: {
            generating: true,
            ...(continuing ? { mode: "continue" as const } : {}),
            ...(typeof topic === "string" ? { topic } : {}),
            ...(!continuing && typeof input?.level === "string" ? { level: input.level } : {}),
          },
        });
        continue;
      }
      if (state === "output-error") {
        hasDelegation = true;
        bubbles.push({
          type: "reader-card",
          result: { failed: true, error: readerErrorText(partRecord.errorText) },
        });
        continue;
      }
    }

    if (
      DELEGATION_TOOL_TYPES.includes(part.type) &&
      "state" in part &&
      (part as { state?: string }).state === "output-available"
    ) {
      hasDelegation = true;
      const output = (part as Record<string, unknown>).output as Record<string, unknown> | null;

      const subMessage = output as { parts?: unknown[] } | null;
      if (subMessage?.parts) {
        // Контекст урока копится по ходу разбора частей: тема/уровень квиза,
        // правило из карточки грамматики и слова из карточки лексики — их
        // использует PracticeHub для генерации практик (чтение/письмо/…).
        let lessonContext: LessonPracticeContext | undefined;
        const collectLessonContext = (subPartType: string, output: unknown) => {
          const data = output as Record<string, unknown> | null;
          if (!data) return;
          if (subPartType === "tool-generateGrammarLesson") {
            lessonContext = {
              ...lessonContext,
              grammarTitle: typeof data.title === "string" ? data.title : undefined,
              ruleSummary: typeof data.ruleSummary === "string" ? data.ruleSummary : undefined,
            };
          }
          if (subPartType === "tool-generatePracticalLesson") {
            const scenario = data.scenario as Record<string, unknown> | undefined;
            const phrases = Array.isArray(data.keyPhrases)
              ? (data.keyPhrases as Array<Record<string, unknown>>)
              : [];
            lessonContext = {
              ...lessonContext,
              grammarTitle: typeof data.title === "string" ? data.title : undefined,
              ruleSummary:
                scenario && typeof scenario.goal === "string" ? scenario.goal : undefined,
              words: phrases
                .filter((item) => typeof item.phrase === "string")
                .map((item) => ({
                  word: String(item.phrase),
                  translation: typeof item.translation === "string" ? item.translation : "",
                  ...(typeof item.example === "string" ? { example: item.example } : {}),
                })),
            };
          }
          if (subPartType === "tool-generateVocabulary" && Array.isArray(data.words)) {
            lessonContext = {
              ...lessonContext,
              words: (data.words as Array<Record<string, unknown>>)
                .filter((w) => typeof w.word === "string")
                .map((w) => ({
                  word: String(w.word),
                  translation: typeof w.translation === "string" ? w.translation : "",
                  // Пример нужен флеш-картам (FlashcardsPanel); старые сообщения
                  // без него остаются валидными — поле опционально.
                  ...(typeof w.example === "string" ? { example: w.example } : {}),
                })),
            };
          }
        };

        const subParts = subMessage.parts as Array<{
          type: string;
          state?: string;
          text?: string;
          output?: unknown;
        }>;
        // Карточка ошибки startReader несёт текст ошибки сама — sibling text
        // из failed-output (F3 кладёт «Не удалось создать книгу: …») не дублируем.
        const hasFailedReader = subParts.some(
          (subPart) =>
            subPart.type === "tool-startReader" &&
            subPart.state === "output-available" &&
            (subPart.output as { failed?: boolean } | null | undefined)?.failed === true,
        );

        for (const subPart of subParts) {
          if (subPart.type === "text" && subPart.text?.trim() && !hasFailedReader) {
            bubbles.push({ type: "text", text: subPart.text });
          }
          if (subPart.type === "hidden-summary") {
            // ignore — hidden parts are not rendered in UI
          } else if (subPart.type === "tool-startReader" && subPart.state === "output-available") {
            const readerOutput = subPart.output as StartReaderOutput | null | undefined;
            if (readerOutput?.failed === true) {
              bubbles.push({
                type: "reader-card",
                result: { failed: true, error: readerErrorText(readerOutput.error) },
              });
            } else if (readerOutput && typeof readerOutput === "object") {
              bubbles.push({ type: "reader-card", result: readerOutput });
            }
          } else if (
            LESSON_TOOL_RESULT_TYPES.includes(subPart.type) &&
            subPart.state === "output-available"
          ) {
            collectLessonContext(subPart.type, subPart.output);
            if (subPart.type === "tool-generateRoleplayScene") {
              const { _agent, _tool, ...sceneData } = subPart.output as Record<string, unknown>;
              bubbles.push({
                type: "roleplay-scene",
                result: sceneData as unknown as RoleplayScene,
              });
            } else if (subPart.type === "tool-generateCorrections") {
              const { _agent, _tool, ...correctionData } = subPart.output as Record<
                string,
                unknown
              >;
              bubbles.push({
                type: "correction-card",
                result: correctionData as CorrectionCardBubble["result"],
              });
            } else {
              bubbles.push({
                type: "lesson-card",
                toolName: subPart.type.replace("tool-", ""),
                result: subPart.output,
                // Тема/уровень встроены в вывод квиза (tools.ts), правило и
                // слова — из соседних частей урока, разобранных выше.
                ...(subPart.type === "tool-generateQuiz"
                  ? {
                      context: {
                        topic: (subPart.output as { topic?: string } | null)?.topic,
                        level: (subPart.output as { level?: string } | null)?.level,
                        ...lessonContext,
                      },
                    }
                  : {}),
              });
            }
          }
        }
      } else if (output && typeof output._tool === "string") {
        // Ветка `generateChat` удалена: инструмент chat никогда не ставит
        // `_tool` в output, поэтому она была мёртвой. Внешний guard гарантирует
        // строковый `_tool`, так что ветка `_tool === undefined` тоже недостижима.
        const { _agent, _tool, ...data } = output;
        if (_tool === "generateRoleplayScene") {
          bubbles.push({
            type: "roleplay-scene",
            result: data as unknown as RoleplayScene,
          });
        } else {
          bubbles.push({
            type: "lesson-card",
            toolName: _tool as string,
            result: data,
          });
        }
      } else if (
        (part.type === "tool-startReader" || part.type === "tool-continueReader") &&
        output
      ) {
        // failed-output без `parts` (F3 сейчас всегда шлёт parts, но контракт
        // карточки не должен зависеть от этого): показываем карточку ошибки.
        const readerOutput = output as StartReaderOutput;
        if (readerOutput.failed === true) {
          bubbles.push({
            type: "reader-card",
            result: { failed: true, error: readerErrorText(readerOutput.error) },
          });
        } else if (readerOutput.readerId) {
          bubbles.push({ type: "reader-card", result: readerOutput });
        }
      }
    }
  }

  if (!hasDelegation) {
    const text = message.parts
      .filter((p) => p.type === "text")
      .map((p) => (p as { type: "text"; text: string }).text)
      .join("");
    if (text.trim()) {
      bubbles.push({ type: "text", text });
    }
  }

  return bubbles;
}
