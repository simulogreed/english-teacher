import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { ExamDashboard } from "@/components/exam/ExamDashboard";
import { llmGenerateObject } from "@/lib/llm/client";
import { buildPassage } from "@/lib/exam/passageBuilder";
import { buildListeningBlock } from "@/lib/exam/listeningBuilder";
import { createExamSession, listExamSessions, updateExamResults } from "@/lib/db";
import { logger } from "@/lib/logger";

vi.mock("@/contexts/ModelContext", () => ({
  useModelContext: () => ({ selectedModelId: "local" }),
}));

vi.mock("@/lib/llm/client", () => ({ llmGenerateObject: vi.fn() }));
vi.mock("@/lib/exam/passageBuilder", () => ({ buildPassage: vi.fn() }));
vi.mock("@/lib/exam/listeningBuilder", () => ({ buildListeningBlock: vi.fn() }));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/db", () => ({
  createExamSession: vi.fn(),
  listExamSessions: vi.fn(),
  updateExamResults: vi.fn(),
}));

vi.mock("@/components/exam/TOEFLTestScreen", () => ({
  TOEFLTestScreen: ({
    test,
    onComplete,
    listeningBlocks,
    onExit,
  }: {
    test: { passages: unknown[] };
    onComplete?: (
      answers: Record<number, string | string[]>,
      lastPassageIndex?: number,
    ) => void;
    listeningBlocks?: unknown[];
    onExit: () => void;
  }) => (
    <div>
      <span>{`MOCK-READING passages:${test.passages.length}`}</span>
      {onComplete && (
        <button onClick={() => onComplete({ 0: "A", 1: "A" }, 0)}>reading-done</button>
      )}
      {listeningBlocks && <button onClick={onExit}>exam-done</button>}
    </div>
  ),
}));

vi.mock("@/components/exam/ListeningSectionScreen", () => ({
  ListeningSectionScreen: ({
    blocks,
    onComplete,
  }: {
    blocks: unknown[];
    onComplete: (answers: Record<string, unknown>) => void;
  }) => (
    <div>
      <span>{`MOCK-LISTENING blocks:${blocks.length}`}</span>
      <button onClick={() => onComplete({})}>listening-done</button>
    </div>
  ),
}));

vi.mock("@/components/exam/SectionBreak", () => ({
  SectionBreak: ({ section, onStart }: { section: string; onStart: () => void }) => (
    <div>
      <span>{`MOCK-BREAK ${section}`}</span>
      <button onClick={onStart}>break-start</button>
    </div>
  ),
}));

vi.mock("@/components/exam/SpeakingSectionScreen", () => ({
  SpeakingSectionScreen: ({ onComplete }: { onComplete: (results: unknown[]) => void }) => (
    <div>
      <span>MOCK-SPEAKING</span>
      <button onClick={() => onComplete([{ task_id: "s1", score: { toefl_equivalent: 22 } }])}>
        speaking-done
      </button>
    </div>
  ),
}));

vi.mock("@/components/exam/WritingSectionScreen", () => ({
  WritingSectionScreen: ({ onComplete }: { onComplete: (results: unknown[]) => void }) => (
    <div>
      <span>MOCK-WRITING</span>
      <button onClick={() => onComplete([{ task_id: "w1", score: { toefl_score: 24 } }])}>
        writing-done
      </button>
    </div>
  ),
}));

vi.mock("@/components/exam/ExamResultsModal", () => ({
  ExamResultsModal: () => <div>MOCK-RESULTS-MODAL</div>,
}));

const BASIC_Q = {
  type: "basic",
  questionNumber: 1,
  question: "What is the main idea?",
  options: ["Option A", "Option B", "Option C", "Option D"],
  correctIndex: 0,
};

const LISTENING_Q = {
  question_id: "q1",
  question_type: "detail",
  stem: "What is the lecture about?",
  replay_snippet: null,
  options: [
    { id: "A", text: "option a" },
    { id: "B", text: "option b" },
    { id: "C", text: "option c" },
    { id: "D", text: "option d" },
  ],
  correct_ids: ["A"],
  select_count: 1,
  table: null,
  explanation: "",
};

const PASSAGE_1 = { id: "p1", questions: [BASIC_Q] };
const PASSAGE_2 = { id: "p2", questions: [BASIC_Q] };
const LECTURE_1 = { id: "l1", questions: [LISTENING_Q] };
const LECTURE_2 = { id: "l2", questions: [LISTENING_Q] };
const CONVERSATION = { id: "c1", questions: [LISTENING_Q] };
/** Блок, в котором LLM не сгенерировала ни одного вопроса. */
const EMPTY_BLOCK = { id: "empty", questions: [] };

type Handlers = Record<
  "passage1" | "passage2" | "lecture1" | "lecture2" | "conversation",
  () => Promise<unknown>
>;

/**
 * Ответы выдаются по содержанию промпта.
 *
 * Материал Reading и Listening собирается из двух запросов
 * (см. src/lib/exam/passageBuilder.ts и listeningBuilder.ts), поэтому
 * мокируются именно эти сборщики, а не llmGenerateObject.
 */
function installGeneration(handlers: Handlers) {
  vi.mocked(buildPassage).mockImplementation(((
    _model: string,
    _level: string,
    passageNum: number,
  ) => {
    if (passageNum === 1) return handlers.passage1() as never;
    return handlers.passage2() as never;
  }) as never);

  vi.mocked(buildListeningBlock).mockImplementation(((
    _model: string,
    _level: string,
    blockType: "lecture" | "conversation",
    topic: string,
  ) => {
    if (blockType === "conversation") return handlers.conversation() as never;
    if (topic === "the history of photography") return handlers.lecture1() as never;
    return handlers.lecture2() as never;
  }) as never);
}

function ok<T>(value: T) {
  return () => Promise.resolve(value);
}

function fail<T>(message: string) {
  return () => Promise.reject(new Error(message));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function renderDashboard() {
  render(<ExamDashboard onClose={vi.fn()} />);
}

async function startExam() {
  fireEvent.click(screen.getByRole("button", { name: /^CEFR B1/ }));
  fireEvent.click(screen.getByRole("button", { name: /Начать полный тест/ }));
}

beforeEach(() => {
  vi.mocked(llmGenerateObject).mockReset();
  vi.mocked(buildPassage).mockReset();
  vi.mocked(buildListeningBlock).mockReset();
  vi.mocked(createExamSession).mockResolvedValue({ id: "sess-1" } as never);
  vi.mocked(listExamSessions).mockResolvedValue([] as never);
  vi.mocked(updateExamResults).mockReset();
  vi.mocked(updateExamResults).mockResolvedValue({} as never);
  vi.mocked(logger.info).mockReset();
  vi.mocked(logger.warn).mockReset();
  vi.mocked(logger.error).mockReset();
});

describe("ExamDashboard generation", () => {
  it("opens Reading after the first passage and prefetches the rest one by one", async () => {
    const p2 = deferred<unknown>();
    installGeneration({
      passage1: ok(PASSAGE_1),
      passage2: () => p2.promise,
      lecture1: ok(LECTURE_1),
      lecture2: ok(LECTURE_2),
      conversation: ok(CONVERSATION),
    });

    renderDashboard();
    await startExam();

    // Reading открывается с первым пассажем, второй ещё в генерации,
    // и в полёте ровно две сборки — не пять параллельно.
    await screen.findByText("MOCK-READING passages:1");
    expect(buildPassage).toHaveBeenCalledTimes(2);

    p2.resolve(PASSAGE_2);
    await screen.findByText("MOCK-READING passages:2");
  });

  it("holds the Listening section until all three blocks are ready", async () => {
    const l1 = deferred<unknown>();
    const l2 = deferred<unknown>();
    const conv = deferred<unknown>();
    installGeneration({
      passage1: ok(PASSAGE_1),
      passage2: ok(PASSAGE_2),
      lecture1: () => l1.promise,
      lecture2: () => l2.promise,
      conversation: () => conv.promise,
    });

    renderDashboard();
    await startExam();
    await screen.findByText("MOCK-READING passages:2");

    fireEvent.click(screen.getByText("reading-done"));
    await screen.findByText("MOCK-BREAK Listening");
    fireEvent.click(screen.getByText("break-start"));

    // Пока блоков не хватает — спиннер, секция не стартует.
    await screen.findByText(/Генерируем Listening-секцию/);
    expect(screen.queryByText(/MOCK-LISTENING/)).not.toBeInTheDocument();

    l1.resolve(LECTURE_1);
    await waitFor(() => expect(buildListeningBlock).toHaveBeenCalledTimes(1));
    l2.resolve(LECTURE_2);
    await waitFor(() => expect(buildListeningBlock).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/MOCK-LISTENING/)).not.toBeInTheDocument();

    // Третий блок дописывается в слот — экран сам сменяется секцией.
    conv.resolve(CONVERSATION);
    await screen.findByText("MOCK-LISTENING blocks:3");
  });

  it("offers a retry when the listening prefetch fails", async () => {
    installGeneration({
      passage1: ok(PASSAGE_1),
      passage2: ok(PASSAGE_2),
      lecture1: fail("llm down"),
      lecture2: fail("llm down"),
      conversation: fail("llm down"),
    });

    renderDashboard();
    await startExam();
    await screen.findByText("MOCK-READING passages:2");

    fireEvent.click(screen.getByText("reading-done"));
    await screen.findByText("MOCK-BREAK Listening");
    fireEvent.click(screen.getByText("break-start"));

    await screen.findByText(/Не удалось сгенерировать Listening-блоки/);

    // «Починили» LLM — кнопка «Повторить» догоняет блоки и открывает секцию.
    installGeneration({
      passage1: ok(PASSAGE_1),
      passage2: ok(PASSAGE_2),
      lecture1: ok(LECTURE_1),
      lecture2: ok(LECTURE_2),
      conversation: ok(CONVERSATION),
    });
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));

    await screen.findByText("MOCK-LISTENING blocks:3");
  });
});

/** Проходит Reading + Listening вплоть до скоринга секций. */
async function runThroughListening(blocks: { id: string; questions: unknown[] }[]) {
  installGeneration({
    passage1: ok(PASSAGE_1),
    passage2: ok(PASSAGE_2),
    lecture1: ok(blocks[0]),
    lecture2: ok(blocks[1]),
    conversation: ok(blocks[2]),
  });

  renderDashboard();
  await startExam();
  await screen.findByText("MOCK-READING passages:2");

  fireEvent.click(screen.getByText("reading-done"));
  await screen.findByText("MOCK-BREAK Listening");
  fireEvent.click(screen.getByText("break-start"));
  await screen.findByText("MOCK-LISTENING blocks:3");
  fireEvent.click(screen.getByText("listening-done"));
}

describe("ExamDashboard scoring", () => {
  it("persists the Reading score reported through onComplete instead of a zero score", async () => {
    await runThroughListening([LECTURE_1, LECTURE_2, CONVERSATION]);

    // Ответы TOEFLTestScreen дошли до родителя: 2/2 Reading, 0/3 Listening.
    await waitFor(() =>
      expect(updateExamResults).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "sess-1",
          readingAnswers: { 0: "A", 1: "A" },
          readingScore: 2,
          readingTotal: 2,
          listeningScore: 0,
          listeningTotal: 3,
        }),
      ),
    );
  });

  it("refuses to persist section scores when a section has no questions", async () => {
    await runThroughListening([EMPTY_BLOCK, EMPTY_BLOCK, EMPTY_BLOCK]);

    await waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        "exam",
        expect.stringContaining("no questions"),
        expect.anything(),
      ),
    );
    expect(updateExamResults).not.toHaveBeenCalled();
  });

  it("never completes an exam with NaN when a section has no questions", async () => {
    await runThroughListening([EMPTY_BLOCK, EMPTY_BLOCK, EMPTY_BLOCK]);

    await screen.findByText("MOCK-BREAK Speaking");
    fireEvent.click(screen.getByText("break-start"));
    await screen.findByText("MOCK-SPEAKING");
    fireEvent.click(screen.getByText("speaking-done"));

    await screen.findByText("MOCK-BREAK Writing");
    fireEvent.click(screen.getByText("break-start"));
    await screen.findByText("MOCK-WRITING");
    fireEvent.click(screen.getByText("writing-done"));

    await screen.findByText("exam-done");
    fireEvent.click(screen.getByText("exam-done"));

    // Возврат на панель: экзамен не закрыт фиктивным результатом.
    await screen.findByText(/История тестов/);

    const calls = vi.mocked(updateExamResults).mock.calls;
    expect(calls.some((call) => call[0].status === "completed")).toBe(false);
    expect(JSON.stringify(calls)).not.toContain("NaN");
  });

  it("blocks the exam and offers regeneration when the second passage failed to generate", async () => {
    installGeneration({
      passage1: ok(PASSAGE_1),
      passage2: fail("llm down"),
      lecture1: ok(LECTURE_1),
      lecture2: ok(LECTURE_2),
      conversation: ok(CONVERSATION),
    });

    renderDashboard();
    await startExam();
    await screen.findByText("MOCK-READING passages:1");

    fireEvent.click(screen.getByText("reading-done"));

    // С одним пассажем дальше не идём: ретрай вместо скоринга за половину Reading.
    await screen.findByText(/Не удалось сгенерировать Reading-материал/);
    expect(screen.queryByText(/MOCK-BREAK Listening/)).not.toBeInTheDocument();
    expect(updateExamResults).not.toHaveBeenCalled();

    // «Починили» LLM — пассаж догенерился, ученик возвращается в секцию.
    installGeneration({
      passage1: ok(PASSAGE_1),
      passage2: ok(PASSAGE_2),
      lecture1: ok(LECTURE_1),
      lecture2: ok(LECTURE_2),
      conversation: ok(CONVERSATION),
    });
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));

    await screen.findByText("MOCK-READING passages:2");
    fireEvent.click(screen.getByText("reading-done"));
    await screen.findByText("MOCK-BREAK Listening");
  });
});
