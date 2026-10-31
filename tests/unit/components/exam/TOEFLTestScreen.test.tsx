import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TOEFLTestScreen } from "@/components/exam/TOEFLTestScreen";
import type { TOEFLListeningBlock, TOEFLPassage, TOEFLReadingTest } from "@/types/toefl";

const passage: TOEFLPassage = {
  id: 1,
  title: "Urban Transport",
  paragraphs: ["Paragraph one.", "Paragraph two.", "Paragraph three."],
  vocabularyWord: "commute",
  vocabularyContext: "People commute by bus.",
  insertSentence: "This trend accelerated after 1990.",
  questions: [
    {
      type: "basic",
      questionNumber: 1,
      question: "What is the main topic?",
      options: ["Public transport", "Urban planning", "Weather patterns", "Modern music"],
      correctIndex: 0,
    },
  ],
};

const test: TOEFLReadingTest = { passages: [passage] };

const LISTENING_BLOCK: TOEFLListeningBlock = {
  block_id: "b1",
  block_type: "lecture",
  level: "B1",
  topic: "topic",
  subject_area: "science",
  audio: {
    title: "Lecture",
    duration_sec: 300,
    speakers: [{ id: "s1", name: "Professor", voice_hint: "male" }],
    transcript: [{ speaker_id: "s1", text: "Hello.", timestamp_s: 0 }],
  },
  questions: [
    {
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
    },
  ],
};

describe("TOEFLTestScreen Reading completion", () => {
  it("hands the selected Reading answers to onComplete", () => {
    const onComplete = vi.fn();

    render(<TOEFLTestScreen test={test} onExit={vi.fn()} onComplete={onComplete} />);

    fireEvent.click(screen.getByText("Public transport"));
    fireEvent.click(screen.getByRole("button", { name: "Завершить" }));

    // Родитель получает ответы, а не click-событие — иначе скоринг всегда 0.
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ 0: "A" });
  });

  it("reports an unanswered section instead of a bogus selection", () => {
    const onComplete = vi.fn();

    render(<TOEFLTestScreen test={test} onExit={vi.fn()} onComplete={onComplete} />);

    fireEvent.click(screen.getByRole("button", { name: "Завершить" }));

    expect(onComplete).toHaveBeenCalledWith({});
  });
});

describe("TOEFLTestScreen results", () => {
  it("renders the Reading score from the answers prop instead of an empty result", () => {
    const listeningAnswers: Record<string, Record<number, string | string[]>> = { 0: { 0: "A" } };

    render(
      <TOEFLTestScreen
        test={test}
        readingAnswers={{ 0: "A" }}
        listeningBlocks={[LISTENING_BLOCK]}
        listeningAnswers={listeningAnswers}
        onExit={vi.fn()}
      />,
    );

    // 1/1 Reading и 1/1 Listening; итог 30 + 30 = 60, NaN в scoreboards невозможен.
    expect(screen.getAllByText("1/1")).toHaveLength(2);
    expect(screen.getByText("60")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("NaN");
  });

  it("shows a failed-to-load state instead of a score when a section has no questions", () => {
    const onExit = vi.fn();

    render(
      <TOEFLTestScreen
        test={test}
        readingAnswers={{ 0: "A" }}
        listeningBlocks={[]}
        listeningAnswers={{}}
        onExit={onExit}
      />,
    );

    expect(screen.getByText(/Не удалось загрузить материалы экзамена/)).toBeInTheDocument();
    expect(screen.queryByText("из 120 баллов TOEFL iBT")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("NaN");

    fireEvent.click(screen.getByRole("button", { name: "К панели" }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
