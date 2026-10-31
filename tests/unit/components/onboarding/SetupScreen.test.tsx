import { describe, it, expect, vi, beforeEach, act, act } from "vitest";
import { render, screen, fireEvent, act, act } from "@testing-library/react";
import { SetupScreen } from "@/components/onboarding/SetupScreen";

describe("SetupScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("рендерит поля имени, пол, цели и уроки в неделю", () => {
    render(<SetupScreen onComplete={vi.fn()} />);

    expect(screen.getByPlaceholderText("Ваше имя")).toBeInTheDocument();
    expect(screen.getByText(/ВАШ ПОЛ/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Мужской" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Женский" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Другое" })).toBeInTheDocument();
    expect(screen.getByText(/ЦЕЛЬ ОБУЧЕНИЯ/)).toBeInTheDocument();
    expect(screen.getByText(/УРОКОВ В НЕДЕЛЮ/)).toBeInTheDocument();
  });

  it("ввод имени обновляет состояние", () => {
    render(<SetupScreen onComplete={vi.fn()} />);

    const input = screen.getByPlaceholderText("Ваше имя");
    act(() => fireEvent.change(input, { target: { value: "Anna" } }));
    expect(input).toHaveValue("Anna");
  });

  it("клик по цели переключает выбор (максимум 3)", () => {
    render(<SetupScreen onComplete={vi.fn()} />);

    const goals = screen.getAllByRole("button", {
      name: /IELTS|Business|Travel|General|Movies|Conversation|Pronunciation|Academic|Grammar|Job|Daily/,
    });
    // Первые три
    act(() => fireEvent.click(goals[0]));
    act(() => fireEvent.click(goals[1]));
    act(() => fireEvent.click(goals[2]));
    expect(goals[0]).toHaveClass("bg-[#1a1a1a]");
    expect(goals[1]).toHaveClass("bg-[#1a1a1a]");
    expect(goals[2]).toHaveClass("bg-[#1a1a1a]");

    // Четвёртая цель не должна добавиться (лимит 3)
    act(() => fireEvent.click(goals[3]));
    expect(goals[3]).not.toHaveClass("bg-[#1a1a1a]");
  });

  it("клик по числу уроков в неделю меняет выбор", () => {
    render(<SetupScreen onComplete={vi.fn()} />);

    const buttons = screen.getAllByRole("button", { name: /^[1-7]$/ });
    // По умолчанию 3
    expect(buttons[2]).toHaveClass("bg-[#1a1a1a]");

    act(() => fireEvent.click(buttons[4])); // 5
    expect(buttons[4]).toHaveClass("bg-[#1a1a1a]");
    expect(buttons[2]).not.toHaveClass("bg-[#1a1a1a]");
  });

  it("кнопка отправки неактивна без имени", () => {
    render(<SetupScreen onComplete={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Начать обучение/ })).toBeDisabled();
  });

  it("кнопка отправки неактивна без выбора пола", () => {
    render(<SetupScreen onComplete={vi.fn()} />);

    const input = screen.getByPlaceholderText("Ваше имя");
    act(() => fireEvent.change(input, { target: { value: "Test User" } }));

    expect(screen.getByRole("button", { name: /Начать обучение/ })).toBeDisabled();
  });

  it("клик по варианту пола переключает выбор", () => {
    render(<SetupScreen onComplete={vi.fn()} />);

    const maleBtn = screen.getByRole("button", { name: "Мужской" });
    const femaleBtn = screen.getByRole("button", { name: "Женский" });

    act(() => fireEvent.click(maleBtn));
    expect(maleBtn).toHaveClass("bg-[#1a1a1a]");
    expect(femaleBtn).not.toHaveClass("bg-[#1a1a1a]");

    act(() => fireEvent.click(femaleBtn));
    expect(femaleBtn).toHaveClass("bg-[#1a1a1a]");
    expect(maleBtn).not.toHaveClass("bg-[#1a1a1a]");
  });

  it("заполненное имя и пол активируют кнопку и вызывают onComplete с правильными данными", () => {
    const onComplete = vi.fn();
    render(<SetupScreen onComplete={onComplete} />);

    const input = screen.getByPlaceholderText("Ваше имя");
    act(() => fireEvent.change(input, { target: { value: "Test User" } }));

    // Выбираем пол
    act(() => fireEvent.click(screen.getByRole("button", { name: "Мужской" })));

    // Выбираем цель
    const goalBtn = screen.getByRole("button", { name: /IELTS/ });
    act(() => fireEvent.click(goalBtn));

    // Выбираем уроков в неделю
    const lessonBtn = screen.getByRole("button", { name: "4" });
    act(() => fireEvent.click(lessonBtn));

    const submitBtn = screen.getByRole("button", { name: /Начать обучение/ });
    expect(submitBtn).not.toBeDisabled();

    act(() => fireEvent.click(submitBtn));

    expect(onComplete).toHaveBeenCalledTimes(1);
    const [arg] = onComplete.mock.calls[0];
    expect(arg).toMatchObject({
      name: "Test User",
      gender: "male",
      goals: ["ielts"],
      lessonsPerWeek: 4,
    });
  });

  it("пустое имя не вызывает onComplete", () => {
    const onComplete = vi.fn();
    render(<SetupScreen onComplete={onComplete} />);

    const submitBtn = screen.getByRole("button", { name: /Начать обучение/ });
    act(() => fireEvent.click(submitBtn));

    expect(onComplete).not.toHaveBeenCalled();
  });

  it("отсутствие выбора пола не вызывает onComplete", () => {
    const onComplete = vi.fn();
    render(<SetupScreen onComplete={onComplete} />);

    const input = screen.getByPlaceholderText("Ваше имя");
    act(() => fireEvent.change(input, { target: { value: "Test User" } }));

    const submitBtn = screen.getByRole("button", { name: /Начать обучение/ });
    act(() => fireEvent.click(submitBtn));

    expect(onComplete).not.toHaveBeenCalled();
  });
});
