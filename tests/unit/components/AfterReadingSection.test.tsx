import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AfterReadingSection } from "@/components/reader/AfterReadingSection";
import type { ReaderExercise } from "@/types/reader";

/**
 * F6 / AC-F6-2, AC-F6-4, AC-F6-5: секция after-reading — состояния
 * generating / error / ready / completed, три группы упражнений, ответы
 * скрыты до reveal (aria-expanded/aria-controls), повторное нажатие скрывает,
 * завершение доступно после reveal всех групп.
 */

const EXERCISES: ReaderExercise[] = [
  {
    id: "e1",
    readerId: "r1",
    chapterId: null,
    type: "gap-fill",
    payload: {
      items: [
        { sentence: "Anna read the ___." },
        { sentence: "She ___ at Marta." },
        { sentence: "Marta worked in the ___." },
        { sentence: "The old ___ was under the stone." },
      ],
    },
    answerKey: {
      items: [
        { answer: "letter", acceptIf: ["note"], evidence: "Anna read the letter" },
        { answer: "smiled", evidence: "She smiled at Marta" },
        { answer: "garden", evidence: "worked in the garden" },
        { answer: "key", evidence: "The old key was under the stone" },
      ],
    },
    createdAt: "2026-10-24T00:00:00.000Z",
  },
  {
    id: "e2",
    readerId: "r1",
    chapterId: null,
    type: "matching",
    payload: {
      left: ["Anna", "Marta", "key", "kitchen"],
      right: ["room", "stone", "librarian", "retired teacher"],
    },
    answerKey: {
      pairs: [
        { left: "Anna", right: "retired teacher", evidence: "Anna read" },
        { left: "Marta", right: "librarian", evidence: "worked in the garden" },
        { left: "key", right: "stone", evidence: "key was under the stone" },
        { left: "kitchen", right: "room", evidence: "in the kitchen" },
      ],
    },
    createdAt: "2026-10-24T00:00:00.000Z",
  },
  {
    id: "e3",
    readerId: "r1",
    chapterId: null,
    type: "discussion",
    payload: {
      prompts: [
        { question: "Why did Anna read the letter twice?" },
        { question: "What does the key open?" },
      ],
    },
    answerKey: {
      samples: [
        { answer: "She was surprised.", evidence: "Anna read the letter" },
        { answer: "The old door.", evidence: "The old key" },
      ],
    },
    createdAt: "2026-10-24T00:00:00.000Z",
  },
];

function renderSection(overrides: Partial<Parameters<typeof AfterReadingSection>[0]> = {}) {
  const props = {
    exercises: EXERCISES,
    generating: false,
    error: null,
    completed: false,
    onGenerate: vi.fn(),
    onComplete: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<AfterReadingSection {...props} />);
  return props;
}

describe("AfterReadingSection: состояния", () => {
  it("generating — PracticeLoading со статусом", () => {
    renderSection({ exercises: [], generating: true });

    expect(screen.getByRole("status")).toHaveTextContent("Готовим упражнения…");
  });

  it("error без упражнений — role=alert и единственный retry", async () => {
    const user = userEvent.setup();
    const props = renderSection({ exercises: [], error: "Модель недоступна." });

    expect(screen.getByRole("alert")).toHaveTextContent("Модель недоступна.");
    expect(screen.getAllByRole("button", { name: "Повторить" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Сгенерировать упражнения" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(props.onGenerate).toHaveBeenCalledTimes(1);
  });

  it("битый payload — alert и Назад в чат, без кнопки генерации", async () => {
    const user = userEvent.setup();
    const props = renderSection({
      exercises: [{ ...EXERCISES[0], payload: {}, answerKey: {} }],
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось прочитать упражнения.");
    expect(screen.queryByRole("button", { name: "Сгенерировать упражнения" })).toBeNull();
    expect(props.onGenerate).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Назад в чат" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("пусто без ошибки — intro и кнопка генерации", async () => {
    const user = userEvent.setup();
    const props = renderSection({ exercises: [] });

    await user.click(screen.getByRole("button", { name: "Сгенерировать упражнения" }));
    expect(props.onGenerate).toHaveBeenCalledTimes(1);
  });

  it("completed — Книга прочитана и Назад в чат", async () => {
    const user = userEvent.setup();
    const props = renderSection({ completed: true });

    expect(screen.getByRole("status")).toHaveTextContent("Книга прочитана");
    await user.click(screen.getByRole("button", { name: "Назад в чат" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("completed — фокус на success-блоке при монтировании и при переходе false → true", () => {
    const props = {
      exercises: EXERCISES,
      generating: false,
      error: null,
      onGenerate: vi.fn(),
      onComplete: vi.fn(),
      onClose: vi.fn(),
    };
    const { rerender } = render(<AfterReadingSection {...props} completed />);

    expect(screen.getByRole("status")).toHaveFocus();

    rerender(<AfterReadingSection {...props} completed={false} />);
    expect(screen.queryByText("Книга прочитана")).toBeNull();

    rerender(<AfterReadingSection {...props} completed />);
    expect(screen.getByRole("status")).toHaveFocus();
  });
});

describe("AfterReadingSection: упражнения и reveal", () => {
  it("рисует три группы: пропуски, соответствия и обсуждение", () => {
    renderSection();

    expect(screen.getByRole("heading", { name: "Заполните пропуски" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Соответствия" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Обсуждение" })).toBeInTheDocument();

    // Каждая группа — карточка с кнопкой reveal в шапке рядом с заголовком.
    for (const title of ["Заполните пропуски", "Соответствия", "Обсуждение"]) {
      const heading = screen.getByRole("heading", { name: title });
      const headerRow = heading.parentElement;
      const card = headerRow?.parentElement;
      expect(card?.className).toContain("border-border");
      expect(card?.className).toContain("bg-card");
      // Кнопка reveal — в той же строке шапки, что и заголовок группы.
      const reveal = headerRow?.querySelector("button");
      expect(reveal).not.toBeNull();
      expect(reveal?.getAttribute("aria-label")).toMatch(/ответы/);
    }

    expect(screen.getAllByRole("textbox")).toHaveLength(6); // 4 gap-fill + 2 discussion
    expect(screen.getAllByRole("combobox")).toHaveLength(4);
  });

  it("ответы скрыты до reveal, aria-expanded переключается, повторное нажатие скрывает", async () => {
    const user = userEvent.setup();
    renderSection();

    const reveal = screen.getByRole("button", {
      name: "Показать ответы: заполните пропуски",
    });
    expect(reveal).toHaveAttribute("aria-expanded", "false");
    const panelId = reveal.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId as string) as HTMLElement;
    expect(panel).toHaveAttribute("hidden");
    expect(within(panel).queryByText("Anna read the letter")).not.toBeVisible();

    await user.click(reveal);

    expect(reveal).toHaveAttribute("aria-expanded", "true");
    expect(panel).not.toHaveAttribute("hidden");
    expect(within(panel).getByText("Anna read the letter")).toBeVisible();
    expect(within(panel).getByText("letter")).toBeVisible();
    expect(within(panel).getByText("note")).toBeVisible();

    await user.click(reveal);

    expect(reveal).toHaveAttribute("aria-expanded", "false");
    expect(panel).toHaveAttribute("hidden");
  });

  it("matching показывает правильную пару с evidence, discussion — пример ответа", async () => {
    const user = userEvent.setup();
    renderSection();

    const matchingReveal = screen.getByRole("button", {
      name: "Показать ответы: соответствия",
    });
    await user.click(matchingReveal);
    const matchingPanel = document.getElementById(
      matchingReveal.getAttribute("aria-controls") as string,
    ) as HTMLElement;
    expect(within(matchingPanel).getByText("retired teacher")).toBeVisible();
    expect(within(matchingPanel).getByText("key was under the stone")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Показать ответы: обсуждение" }));
    expect(screen.getByText("She was surprised.")).toBeVisible();
    expect(screen.getByText("The old door.")).toBeVisible();
  });

  it("matching self-check: верный выбор → «Верно.», остальные → «Сверьтесь с ответом.»", async () => {
    const user = userEvent.setup();
    renderSection();

    await user.selectOptions(screen.getByRole("combobox", { name: "Anna" }), "retired teacher");
    const reveal = screen.getByRole("button", { name: "Показать ответы: соответствия" });
    await user.click(reveal);
    const panel = document.getElementById(
      reveal.getAttribute("aria-controls") as string,
    ) as HTMLElement;

    expect(within(panel).getByText("Верно.")).toBeVisible();
    expect(within(panel).getAllByText("Сверьтесь с ответом.")).toHaveLength(3);
  });

  it("gap-fill: вердикт подписан номером пропуска, input связан с предложением", async () => {
    const user = userEvent.setup();
    renderSection();

    const input = screen.getByRole("textbox", { name: "Пропуск 1" });
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy as string)).toHaveTextContent("Anna read the ___.");

    const reveal = screen.getByRole("button", { name: "Показать ответы: заполните пропуски" });
    await user.click(reveal);
    const panel = document.getElementById(
      reveal.getAttribute("aria-controls") as string,
    ) as HTMLElement;
    expect(within(panel).getByText("Пропуск 1")).toBeVisible();
  });

  it("gap-fill self-check: верный ответ и acceptIf", async () => {
    const user = userEvent.setup();
    renderSection();

    const inputs = screen.getAllByRole("textbox");
    await user.type(inputs[0], "note");
    await user.click(screen.getByRole("button", { name: "Показать ответы: заполните пропуски" }));

    expect(screen.getByText("Верно.")).toBeVisible();
  });

  it("reveal работает с клавиатуры: Enter открывает, Space закрывает", async () => {
    const user = userEvent.setup();
    renderSection();

    const reveal = screen.getByRole("button", {
      name: "Показать ответы: заполните пропуски",
    });
    reveal.focus();
    await user.keyboard("{Enter}");
    expect(reveal).toHaveAttribute("aria-expanded", "true");

    await user.keyboard(" ");
    expect(reveal).toHaveAttribute("aria-expanded", "false");
  });

  it("завершение доступно только после reveal всех трёх групп", async () => {
    const user = userEvent.setup();
    const props = renderSection();

    const complete = screen.getByRole("button", { name: "Завершить книгу" });
    expect(complete).toBeDisabled();
    expect(complete).toHaveAttribute("aria-describedby");

    await user.click(screen.getByRole("button", { name: "Показать ответы: заполните пропуски" }));
    await user.click(screen.getByRole("button", { name: "Показать ответы: соответствия" }));
    expect(complete).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Показать ответы: обсуждение" }));
    expect(complete).toBeEnabled();

    await user.click(complete);
    expect(props.onComplete).toHaveBeenCalledTimes(1);
  });
});

describe("AfterReadingSection: a11y и токены", () => {
  it("английский текст помечен lang=en, заголовок получает фокус", () => {
    const { container } = render(
      <AfterReadingSection
        exercises={EXERCISES}
        generating={false}
        error={null}
        completed={false}
        onGenerate={vi.fn()}
        onComplete={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Задания по книге" })).toHaveFocus();
    expect(screen.getByText("Anna read the ___.")).toHaveAttribute("lang", "en");
    expect(screen.getByText("Why did Anna read the letter twice?")).toHaveAttribute("lang", "en");
    expect(screen.getByRole("combobox", { name: "Anna" })).toBeInTheDocument();

    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(container.innerHTML).toContain("motion-reduce:animate-none");
    expect(container.innerHTML).toContain("motion-reduce:transition-none");
    expect(container.querySelector("[hidden]")).not.toBeNull();
  });
});
