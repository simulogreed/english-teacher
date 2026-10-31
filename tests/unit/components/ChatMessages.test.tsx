import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChatMessages } from "@/components/ChatMessages";
import { EmptyState } from "@/components/EmptyState";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";

/**
 * ChatMessages — карусель сообщений с автоскроллом и индикатором набора.
 *
 * Принцип: тесты проверяют наблюдаемое поведение (рендер пузырей, пустое
 * состояние, автоскролл, typing-indicator), а не внутренние ref/state.
 */

/**
 * Детерминированные id: счётчик вместо `Date.now()` — два сообщения,
 * созданные в одну миллисекунду, иначе совпадают как React-ключи соседних
 * MessageBubble (в прогонах встречалось «two children with the same key»).
 */
let messageSeq = 0;
const nextMessageId = (prefix: string): string => `${prefix}-${++messageSeq}`;

const makeMessage = (overrides: Partial<ChoreographerMessage> = {}): ChoreographerMessage => ({
  id: nextMessageId("msg"),
  role: "assistant",
  parts: [{ type: "text", text: "Hello" }],
  ...overrides,
});

const makeUserMessage = (text: string, id?: string): ChoreographerMessage => ({
  id: id ?? nextMessageId("user"),
  role: "user",
  parts: [{ type: "text", text }],
});

function renderChat(messages: ChoreographerMessage[], isLoading = false) {
  return render(
    <ChatMessages
      messages={messages}
      activeQuiz={null}
      completedQuizStates={[]}
      isLoading={isLoading}
      onQuizAnswer={vi.fn()}
      onQuizAdvance={vi.fn()}
      onQuizRetry={vi.fn()}
      onQuizComplete={vi.fn()}
    />,
  );
}

describe("ChatMessages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("рендерит хотя бы один MessageBubble для непустой истории", () => {
    renderChat([makeMessage({ parts: [{ type: "text", text: "First" }] })]);

    expect(screen.getByText("First")).toBeInTheDocument();
  });

  it("при пустой истории не рендерит MessageBubble", () => {
    renderChat([]);

    expect(screen.queryByText("Hello")).not.toBeInTheDocument();
    // Контейнер существует, но пузырей нет
    expect(screen.queryByText("First")).not.toBeInTheDocument();
  });

  it("показывает TypingIndicator только когда isLoading И есть сообщения", () => {
    // isLoading = true, messages = [] → нет индикатора
    const { rerender } = renderChat([], true);
    expect(screen.queryByText("Preparing your lesson...")).not.toBeInTheDocument();

    // isLoading = true, messages > 0 → есть индикатор
    rerender(
      <ChatMessages
        messages={[makeUserMessage("Hi")]}
        activeQuiz={null}
        completedQuizStates={[]}
        isLoading={true}
        onQuizAnswer={vi.fn()}
        onQuizAdvance={vi.fn()}
        onQuizRetry={vi.fn()}
        onQuizComplete={vi.fn()}
      />,
    );
    expect(screen.getByText("Preparing your lesson...")).toBeInTheDocument();

    // isLoading = false → индикатор исчезает
    rerender(
      <ChatMessages
        messages={[makeUserMessage("Hi")]}
        activeQuiz={null}
        completedQuizStates={[]}
        isLoading={false}
        onQuizAnswer={vi.fn()}
        onQuizAdvance={vi.fn()}
        onQuizRetry={vi.fn()}
        onQuizComplete={vi.fn()}
      />,
    );
    expect(screen.queryByText("Preparing your lesson...")).not.toBeInTheDocument();
  });

  it("автоскроллится вниз при добавлении нового сообщения (плавно)", () => {
    const { container, rerender } = renderChat([makeUserMessage("One")]);
    const div = container.firstChild as HTMLDivElement;
    // Имитируем наполненный скролл
    Object.defineProperty(div, "scrollTop", { value: 0, writable: true });
    const scrollToSpy = vi.spyOn(div, "scrollTo");

    rerender(
      <ChatMessages
        messages={[makeUserMessage("One"), makeMessage({ parts: [{ type: "text", text: "Two" }] })]}
        activeQuiz={null}
        completedQuizStates={[]}
        isLoading={false}
        onQuizAnswer={vi.fn()}
        onQuizAdvance={vi.fn()}
        onQuizRetry={vi.fn()}
        onQuizComplete={vi.fn()}
      />,
    );

    expect(scrollToSpy).toHaveBeenCalledWith(
      expect.objectContaining({ top: div.scrollHeight, behavior: "smooth" }),
    );
  });

  it("НЕ скроллится, если количество сообщений не выросло (re-render без новых)", () => {
    const { container, rerender } = renderChat([makeUserMessage("One")]);
    const div = container.firstChild as HTMLDivElement;
    const scrollToSpy = vi.spyOn(div, "scrollTo");
    scrollToSpy.mockClear(); // сброс вызова от монтирования

    // Тот же массив по ссылке — длина не изменилась
    rerender(
      <ChatMessages
        messages={[makeUserMessage("One")]}
        activeQuiz={null}
        completedQuizStates={[]}
        isLoading={false}
        onQuizAnswer={vi.fn()}
        onQuizAdvance={vi.fn()}
        onQuizRetry={vi.fn()}
        onQuizComplete={vi.fn()}
      />,
    );

    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it("роли и части сообщений передаются в MessageBubble без потерь", () => {
    const userMsg = makeUserMessage("User says hi");
    // Реальный ответ репетитора приходит инструментом `chat`: text-часть с
    // текстом плюс служебная hidden-summary (tools.ts:782-810). hidden-summary
    // валидна ТОЛЬКО внутри `tool-chat` → `output.parts[]` — как top-level
    // part она отвергается типами (TS2322) и молча выкидывается
    // decomposeMessage, поэтому фикстура повторяет боевую структуру.
    const asstMsg = makeMessage({
      parts: [
        {
          type: "tool-chat",
          toolCallId: "call-chat-1",
          state: "output-available",
          input: { context: "grammar", language: "english" },
          output: {
            parts: [
              { type: "text", text: "Assistant replies" },
              { type: "hidden-summary", text: "[CHAT: corrections=0, score=N/A]" },
            ],
          },
        },
      ],
    });

    renderChat([userMsg, asstMsg]);

    expect(screen.getByText("User says hi")).toBeInTheDocument();
    // Текст из tool-chat.output.parts доехал до пузыря...
    expect(screen.getByText("Assistant replies")).toBeInTheDocument();
    // ...служебная сводка НЕ рендерится...
    expect(screen.queryByText("[CHAT: corrections=0, score=N/A]")).not.toBeInTheDocument();
    // ...и пузырь не свалился в fallback нерендеримого ответа.
    expect(screen.queryByTestId("unrenderable-reply-fallback")).not.toBeInTheDocument();
  });

  // Сценарий «isLoading=false + есть сообщения → индикатора нет» покрыт выше
  // реальной проверкой по фразе TypingIndicator («Preparing your lesson...»):
  // `queryByTestId("typing-indicator")` здесь сознательно не используется —
  // TypingIndicator не рендерит data-testid, и такой запрос проходил бы
  // вхолостую для любого компонента (мёртвое покрытие).
});

/**
 * Контракт mission/contract.md — AC-1..AC-3 закрывается поведением:
 * что реально появилось в документе, а не вызовами внутренних функций.
 *
 * Сигнатуры компонентов взяты из исходников, а не выдуманы:
 *  - MessageBubble печатает метку «{label} • now» (MessageBubble.tsx:81-83,
 *    99-101, 120-122) — она есть ТОЛЬКО у пузыря;
 *  - EmptyState — единственный <h1> «English Teacher» плюс вводящий абзац и
 *    пять кнопок-подсказок (EmptyState.tsx:16-36). `data-testid` у него нет,
 *    поэтому queryByTestId прошёл бы вхолостую — бьём по реальной разметке.
 */

const ASSISTANT_BUBBLE_LABEL = /^English Teacher\s*•\s*now$/;
const USER_BUBBLE_LABEL = /^Me\s*•\s*now$/;
const EMPTY_STATE_LEAD =
  /Ask me anything about English grammar, vocabulary, or practice your writing skills/i;

const emptyStateMarkers = () => ({
  heading: screen.queryByRole("heading", { level: 1, name: "English Teacher" }),
  lead: screen.queryByText(EMPTY_STATE_LEAD),
  suggestion: screen.queryByRole("button", { name: "Explain Present Perfect tense" }),
});

describe("ChatMessages: контракт AC-1..AC-3", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("AC-1: при непустой истории отрисован хотя бы один MessageBubble", () => {
    renderChat([makeMessage({ parts: [{ type: "text", text: "First" }] })]);

    // Метка пузыря рендерится только внутри MessageBubble — если бы пузырей
    // не было в DOM, запрос не нашёл бы ни одного совпадения.
    const bubbles = screen.queryAllByText(ASSISTANT_BUBBLE_LABEL);
    expect(bubbles.length).toBeGreaterThanOrEqual(1);
  });

  it("AC-1: MessageBubble отрисован и для user-, и для assistant-сообщения", () => {
    renderChat([
      makeUserMessage("User says hi"),
      makeMessage({ parts: [{ type: "text", text: "Assistant replies" }] }),
    ]);

    expect(screen.getByText(USER_BUBBLE_LABEL)).toBeInTheDocument();
    expect(screen.getByText(ASSISTANT_BUBBLE_LABEL)).toBeInTheDocument();
  });

  it("AC-2: при непустой истории EmptyState НЕ отрисован", () => {
    renderChat([
      makeUserMessage("User says hi"),
      makeMessage({ parts: [{ type: "text", text: "Assistant replies" }] }),
    ]);

    const { heading, lead, suggestion } = emptyStateMarkers();
    expect(heading).toBeNull();
    expect(lead).toBeNull();
    expect(suggestion).toBeNull();
  });

  it("AC-2 (контроль): те же запросы НАХОДЯТ EmptyState, когда он отрисован", () => {
    // Доказательство невакантности: если бы разметка EmptyState изменилась или
    // запросы били мимо цели, предыдущий тест проходил бы вхолостую.
    render(<EmptyState onSuggestionSelect={vi.fn()} />);

    const { heading, lead, suggestion } = emptyStateMarkers();
    expect(heading).not.toBeNull();
    expect(lead).not.toBeNull();
    expect(suggestion).not.toBeNull();
  });

  it("AC-3: текст пузыря совпадает с текстом переданной части сообщения", () => {
    renderChat([
      makeUserMessage("User says hi"),
      makeMessage({ parts: [{ type: "text", text: "Assistant replies" }] }),
    ]);

    // user-пузырь: следующий сосед метки — сам пузырь с текстом (MessageBubble.tsx:84-91).
    const userBubble = screen.getByText(USER_BUBBLE_LABEL).nextElementSibling as HTMLElement;
    expect(userBubble).not.toBeNull();
    expect(userBubble).toHaveTextContent(/^User says hi$/);

    // assistant-пузырь: текст идёт через MarkdownText и попадает в <p>.
    const assistantParagraph = screen.getByText("Assistant replies");
    expect(assistantParagraph.tagName).toBe("P");
    expect(assistantParagraph).toHaveTextContent(/^Assistant replies$/);
  });

  it("AC-3: каждое сообщение показывает свой собственный текст, без перемешивания", () => {
    renderChat([
      makeUserMessage("первый вопрос", "u-1"),
      makeMessage({ id: "a-1", parts: [{ type: "text", text: "первый ответ" }] }),
      makeUserMessage("второй вопрос", "u-2"),
      makeMessage({ id: "a-2", parts: [{ type: "text", text: "второй ответ" }] }),
    ]);

    for (const text of ["первый вопрос", "первый ответ", "второй вопрос", "второй ответ"]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.getAllByText(ASSISTANT_BUBBLE_LABEL)).toHaveLength(2);
    expect(screen.getAllByText(USER_BUBBLE_LABEL)).toHaveLength(2);
  });

  it("AC-2 (имитация регрессии): если EmptyState появился рядом с пузырями, AC-2 упал бы", () => {
    // Прямое доказательство невакантности AC-2: рендерим ровно ту ситуацию,
    // которую AC-2 запрещает (пузыри И EmptyState в одном документе) и убеждаемся,
    // что те же самые запросы её НАХОДЯТ. Значит проверка AC-2 не может пройти
    // вхолостую при реальной регрессии компонента.
    render(
      <>
        <ChatMessages
          messages={[makeMessage({ parts: [{ type: "text", text: "Assistant replies" }] })]}
          activeQuiz={null}
          completedQuizStates={[]}
          isLoading={false}
          onQuizAnswer={vi.fn()}
          onQuizAdvance={vi.fn()}
          onQuizRetry={vi.fn()}
          onQuizComplete={vi.fn()}
        />
        <EmptyState onSuggestionSelect={vi.fn()} />
      </>,
    );

    const { heading, lead, suggestion } = emptyStateMarkers();
    expect(heading).not.toBeNull();
    expect(lead).not.toBeNull();
    expect(suggestion).not.toBeNull();
    // ...и пузыри при этом тоже на месте — документ неоднозначен.
    expect(screen.getByText(ASSISTANT_BUBBLE_LABEL)).toBeInTheDocument();
  });
});
