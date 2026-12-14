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

describe("TOEFLTestScreen: продолжение со второго пассажа (регресс B1)", () => {
  const passage2: TOEFLPassage = {
    ...passage,
    id: 2,
    title: "Second Passage",
    questions: [
      {
        type: "basic",
        questionNumber: 1,
        question: "What is the second passage about?",
        options: ["Second topic", "Other", "Third", "Fourth"],
        correctIndex: 0,
      },
    ],
  };

  it("открывается на пассаже, указанном в startAt (а не на первом)", () => {
    render(
      <TOEFLTestScreen
        test={{ passages: [passage, passage2] }}
        startAt={1}
        onExit={vi.fn()}
        onComplete={vi.fn()}
      />,
    );

    // Заголовок показывает второй текст из двух.
    expect(screen.getByText("Текст 2 из 2")).toBeInTheDocument();
    expect(screen.getByText("Second Passage")).toBeInTheDocument();
    // Вопрос — из ВТОРОГО пассажа, а не из первого.
    expect(screen.getByText("What is the second passage about?")).toBeInTheDocument();
    expect(screen.queryByText("What is the main topic?")).not.toBeInTheDocument();
  });

  it("сообщает индекс последнего пройденного пассажа в onComplete", () => {
    const onComplete = vi.fn();
    render(
      <TOEFLTestScreen
        test={{ passages: [passage, passage2] }}
        startAt={1}
        onExit={vi.fn()}
        onComplete={onComplete}
      />,
    );

    fireEvent.click(screen.getByText("Second topic"));
    fireEvent.click(screen.getByRole("button", { name: "Завершить" }));

    // Ключ ответа — по смещению пассажей (второй пассаж начинается с 1),
    // и индекс пассажа — 1, чтобы родитель продолжил с третьего.
    expect(onComplete).toHaveBeenCalledWith({ 1: "A" }, 1);
  });

  it("кнопка «Назад» открывает последний вопрос ПРЕДЫДУЩЕГО пассажа (регресс B3)", () => {
    const longPassage: TOEFLPassage = {
      ...passage,
      questions: [
        {
          type: "basic",
          questionNumber: 1,
          question: "First question?",
          options: ["A1", "B1", "C1", "D1"],
          correctIndex: 0,
        },
        {
          type: "basic",
          questionNumber: 2,
          question: "Second question?",
          options: ["A2", "B2", "C2", "D2"],
          correctIndex: 0,
        },
        {
          type: "basic",
          questionNumber: 3,
          question: "Third question?",
          options: ["A3", "B3", "C3", "D3"],
          correctIndex: 0,
        },
      ],
    };

    render(
      <TOEFLTestScreen
        test={{ passages: [longPassage, passage2] }}
        startAt={1}
        onExit={vi.fn()}
        onComplete={vi.fn()}
      />,
    );

    // С пассажа 2 идём назад — должен открыться вопрос 3 (индекс 2)
    // первого пассажа, а не константа 9.
    fireEvent.click(screen.getByRole("button", { name: "← Назад" }));

    expect(screen.getByText("Текст 1 из 2")).toBeInTheDocument();
    // Последний вопрос первого пассажа — «Third question?» (индекс 2),
    // а не несуществующий вопрос 9.
    expect(screen.getByText("Third question?")).toBeInTheDocument();
  });
});

describe("TOEFLTestScreen Reading completion", () => {
  it("hands the selected Reading answers to onComplete", () => {
    const onComplete = vi.fn();

    render(<TOEFLTestScreen test={test} onExit={vi.fn()} onComplete={onComplete} />);

    fireEvent.click(screen.getByText("Public transport"));
    fireEvent.click(screen.getByRole("button", { name: "Завершить" }));

    // Родитель получает ответы, а не click-событие — иначе скоринг всегда 0.
    // Второй аргумент — индекс последнего пройденного пассажа: без него
    // родитель не знает, с какого пассажа продолжать (регресс: ученик
    // проходил пассаж 1 дважды, а пассаж 2 не видел никогда).
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ 0: "A" }, 0);
  });

  it("reports an unanswered section instead of a bogus selection", () => {
    const onComplete = vi.fn();

    render(<TOEFLTestScreen test={test} onExit={vi.fn()} onComplete={onComplete} />);

    fireEvent.click(screen.getByRole("button", { name: "Завершить" }));

    expect(onComplete).toHaveBeenCalledWith({}, 0);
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
