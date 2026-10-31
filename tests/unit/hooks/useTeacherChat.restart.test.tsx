import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useTeacherChat } from "@/hooks/useTeacherChat";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import type { QuizQuestion } from "@/types/quiz";
import type { QuizStateData } from "@/types/chat";

/**
 * «Пройти заново» — локальный перезапуск ТОГО ЖЕ квиза (раньше кнопка
 * «Попробовать ещё раз» уходила в агент новым сообщением и генерировала
 * новые вопросы):
 *  - модель не вызывается, новое сообщение в чате не появляется;
 *  - прогресс обнуляется, messageId/questions сохраняются, попытка растёт;
 *  - провал сразу фиксируется в completedQuizStates и уходит в профиль
 *    (раньше ветка «Нужно повторить» в markQuizResult была мёртвым кодом,
 *    а карточка после переключения чата «обнулялась» до неотвеченной);
 *  - сохранённый прогресс переживает уход в другой чат и возврат.
 */

const h = vi.hoisted(() => ({
  chatState: null as { messages: ChoreographerMessage[] } | null,
  sendMessage: vi.fn(),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: vi.fn(() => ({
    messages: h.chatState!.messages,
    input: "",
    setInput: vi.fn(),
    sendMessage: h.sendMessage,
    setMessages: (m: ChoreographerMessage[]) => {
      h.chatState!.messages = m;
    },
    status: "ready",
    stop: vi.fn(),
  })),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const QUESTIONS: QuizQuestion[] = [
  { question: "2+2?", options: ["4", "5"], correctIndex: 0, explanation: "Два плюс два — четыре." },
  { question: "3+3?", options: ["6", "7"], correctIndex: 0, explanation: "Три плюс три — шесть." },
];

function quizMessage(id = "quiz-1"): ChoreographerMessage {
  return {
    id,
    role: "assistant",
    parts: [
      { type: "tool-startQuiz", state: "output-available", output: { questions: QUESTIONS } },
    ],
  } as unknown as ChoreographerMessage;
}

function textMessage(id: string, text: string): ChoreographerMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

/** Состояние квиза чата, как его пишет buildQuizState (без вопросов). */
function savedState(
  quiz: null | {
    currentQuestion?: number;
    score?: number;
    userAnswers?: (number | null)[];
    retryCount?: number;
    isCompleted?: boolean;
    isPassed?: boolean;
  },
): QuizStateData {
  return {
    activeQuiz: quiz
      ? {
          messageId: "quiz-1",
          currentQuestion: quiz.currentQuestion ?? 0,
          score: quiz.score ?? 0,
          userAnswers: quiz.userAnswers ?? [null, null],
          retryCount: quiz.retryCount ?? 0,
          isCompleted: quiz.isCompleted ?? false,
          isPassed: quiz.isPassed ?? false,
          answeredCurrent: false,
        }
      : null,
    completedQuizIds: [],
    completedQuizStates: [],
  };
}

const emptyState = () => savedState(null);

/** Прогоняет квиз до конца, отвечая на все вопросы неверно (score 0). */
function failQuiz(result: { current: ReturnType<typeof useTeacherChat> }): void {
  for (let i = 0; i < QUESTIONS.length; i++) {
    act(() => result.current.submitQuizAnswer(1));
    act(() => result.current.advanceQuizQuestion());
  }
}

describe("useTeacherChat: перезапуск квиза «Пройти заново»", () => {
  beforeEach(() => {
    h.chatState = { messages: [] };
    h.sendMessage.mockReset();
    vi.clearAllMocks();
  });

  it("перезапускает тот же квиз без обращения к модели", () => {
    const { result } = renderHook(() =>
      useTeacherChat({ modelId: "local", chatId: "chat-1", savedQuizState: savedState(null) }),
    );

    act(() =>
      result.current.setMessages([quizMessage()], {
        chatId: "chat-1",
        savedQuizState: savedState(null),
      }),
    );
    expect(result.current.activeQuiz?.messageId).toBe("quiz-1");

    failQuiz(result);
    expect(result.current.activeQuiz).toMatchObject({
      isCompleted: true,
      isPassed: false,
      score: 0,
    });
    const messagesBefore = h.chatState!.messages.length;

    act(() => result.current.restartQuiz());

    expect(result.current.activeQuiz).toMatchObject({
      messageId: "quiz-1",
      currentQuestion: 0,
      score: 0,
      answeredCurrent: false,
      isCompleted: false,
      isPassed: false,
      retryCount: 1,
    });
    expect(result.current.activeQuiz?.userAnswers).toEqual([null, null]);
    expect(result.current.activeQuiz?.questions).toEqual(QUESTIONS);

    // Ни одного обращения к агенту и ни одного нового сообщения в чате.
    expect(h.sendMessage).not.toHaveBeenCalled();
    expect(h.chatState!.messages).toHaveLength(messagesBefore);
  });

  it("провал сразу фиксируется в completedQuizStates и уходит в профиль один раз", () => {
    const onQuizComplete = vi.fn();
    const { result } = renderHook(() =>
      useTeacherChat({
        modelId: "local",
        chatId: "chat-1",
        savedQuizState: savedState(null),
        onQuizComplete,
      }),
    );

    act(() =>
      result.current.setMessages([quizMessage()], {
        chatId: "chat-1",
        savedQuizState: savedState(null),
      }),
    );
    failQuiz(result);

    expect(result.current.completedQuizStates).toEqual([
      { messageId: "quiz-1", score: 0, isPassed: false, retryCount: 0, questionsCount: 2 },
    ]);
    expect(onQuizComplete).toHaveBeenCalledTimes(1);
    expect(onQuizComplete.mock.calls[0][1]).toMatchObject({ isPassed: false, score: 0 });

    // Повторный рендер/действия не задваивают анализ (каждый вызов — LLM).
    act(() => result.current.submitQuizAnswer(0));
    expect(onQuizComplete).toHaveBeenCalledTimes(1);
  });

  it("повторная загрузка чата не закрывает завершённый квиз (guard)", () => {
    const { result } = renderHook(() =>
      useTeacherChat({ modelId: "local", chatId: "chat-1", savedQuizState: savedState(null) }),
    );

    act(() =>
      result.current.setMessages([quizMessage()], {
        chatId: "chat-1",
        savedQuizState: savedState(null),
      }),
    );
    failQuiz(result);

    // Фолбэк-скан истории не должен ни обнулить результат, ни спрятать кнопку
    // повтора: активный квиз остаётся активным.
    act(() =>
      result.current.setMessages([quizMessage()], {
        chatId: "chat-1",
        savedQuizState: emptyState(),
      }),
    );

    expect(result.current.activeQuiz).toMatchObject({
      messageId: "quiz-1",
      isCompleted: true,
      score: 0,
    });
    expect(result.current.completedQuizStates[0]).toMatchObject({ score: 0 });
  });

  it("уход в другой чат и возврат сохраняют прогресс, а не начинают квиз с нуля", () => {
    const midQuiz = savedState({ currentQuestion: 1, score: 1, userAnswers: [0, null] });
    const { result } = renderHook(() =>
      useTeacherChat({ modelId: "local", chatId: "chat-1", savedQuizState: midQuiz }),
    );

    act(() =>
      result.current.setMessages([quizMessage()], { chatId: "chat-1", savedQuizState: midQuiz }),
    );
    // Сохранённый прогресс подхватывается сразу при первой загрузке.
    expect(result.current.activeQuiz).toMatchObject({ currentQuestion: 1, score: 1 });

    // Пользователь открыл чат без квиза — активный квиз очищается.
    act(() =>
      result.current.setMessages([textMessage("b1", "другой чат")], {
        chatId: "chat-2",
        savedQuizState: emptyState(),
      }),
    );
    expect(result.current.activeQuiz).toBeNull();

    // Возврат: восстановлен именно сохранённый прогресс, а не нулевой.
    act(() =>
      result.current.setMessages([quizMessage()], { chatId: "chat-1", savedQuizState: midQuiz }),
    );
    expect(result.current.activeQuiz).toMatchObject({
      messageId: "quiz-1",
      currentQuestion: 1,
      score: 1,
      isCompleted: false,
    });
    expect(result.current.activeQuiz?.userAnswers).toEqual([0, null]);
  });

  it("вторая попытка после перезапуска считается и фиксируется с retryCount = 1", () => {
    const onQuizComplete = vi.fn();
    const { result } = renderHook(() =>
      useTeacherChat({
        modelId: "local",
        chatId: "chat-1",
        savedQuizState: savedState(null),
        onQuizComplete,
      }),
    );

    act(() =>
      result.current.setMessages([quizMessage()], {
        chatId: "chat-1",
        savedQuizState: savedState(null),
      }),
    );
    failQuiz(result);
    act(() => result.current.restartQuiz());

    // Вторая попытка — на этот раз сдана.
    for (let i = 0; i < QUESTIONS.length; i++) {
      act(() => result.current.submitQuizAnswer(0));
      act(() => result.current.advanceQuizQuestion());
    }

    expect(result.current.activeQuiz).toMatchObject({
      isCompleted: true,
      isPassed: true,
      score: 2,
      retryCount: 1,
    });
    expect(result.current.completedQuizStates).toEqual([
      { messageId: "quiz-1", score: 2, isPassed: true, retryCount: 1, questionsCount: 2 },
    ]);

    // Провал уже отчитан, сдачу отчитывает handleQuizComplete — и только один
    // раз, даже если его вызвали повторно (клик по восстановленной карточке).
    expect(onQuizComplete).toHaveBeenCalledTimes(1);
    act(() => {
      void result.current.handleQuizComplete();
      void result.current.handleQuizComplete();
    });
    expect(onQuizComplete).toHaveBeenCalledTimes(2);
    expect(onQuizComplete.mock.calls[1][1]).toMatchObject({ isPassed: true, retryCount: 1 });
  });

  it("перезапуск снимает quiz-lock: история снова видит квиз", () => {
    const { result } = renderHook(() =>
      useTeacherChat({ modelId: "local", chatId: "chat-1", savedQuizState: savedState(null) }),
    );

    act(() =>
      result.current.setMessages([quizMessage()], {
        chatId: "chat-1",
        savedQuizState: savedState(null),
      }),
    );
    failQuiz(result);

    // Завершённый квиз под защитой lock: скан истории не поднимает его заново
    // (иначе карточка выглядела бы неотвеченной с нулевым счётом).
    act(() =>
      result.current.setMessages([quizMessage()], {
        chatId: "chat-1",
        savedQuizState: emptyState(),
      }),
    );
    expect(result.current.activeQuiz).toMatchObject({ isCompleted: true, score: 0 });

    // После перезапуска lock снят — квиз снова активен и восстанавливаем.
    act(() => result.current.restartQuiz());
    act(() => result.current.clear());
    act(() =>
      result.current.setMessages([quizMessage()], {
        chatId: "chat-1",
        savedQuizState: emptyState(),
      }),
    );

    expect(result.current.activeQuiz).toMatchObject({
      messageId: "quiz-1",
      isCompleted: false,
      currentQuestion: 0,
    });
    expect(result.current.completedQuizStates).toEqual([]);
  });
});
