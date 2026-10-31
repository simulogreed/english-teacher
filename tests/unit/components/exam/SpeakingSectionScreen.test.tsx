import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { SpeakingSectionScreen } from "@/components/exam/SpeakingSectionScreen";
import { llmGenerateObject } from "@/lib/llm/client";
import type { SpeakingBlock } from "@/types/toefl";

vi.mock("@/contexts/ModelContext", () => ({
  useModelContext: () => ({ selectedModelId: "local" }),
}));

vi.mock("@/lib/llm/client", () => ({
  llmGenerateObject: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const RAW_TASK: SpeakingBlock = {
  task_id: "",
  task_type: "independent",
  level: "",
  timing: { reading_sec: null, prep_sec: 15, response_sec: 45 },
  prompt: { stem: "Choose your preference.", instruction: "State your choice and give reasons." },
  reading_passage: null,
  lecture: null,
  speaking_question:
    "Some students prefer to study alone. Others prefer groups. Which do you prefer?",
  sample_answer: "I would rather study with friends.",
  key_points: ["choice", "reason", "example"],
  scoring_rubric: { delivery: "clear", language_use: "accurate", topic_dev: "developed" },
};

beforeEach(() => {
  vi.mocked(llmGenerateObject).mockReset();
});

function renderScreen() {
  return render(<SpeakingSectionScreen level="B2" onComplete={vi.fn()} onExit={vi.fn()} />);
}

describe("SpeakingSectionScreen", () => {
  it("generates 4 tasks and enters preparation of the first one", async () => {
    vi.mocked(llmGenerateObject).mockResolvedValue(RAW_TASK);

    renderScreen();
    expect(screen.getByText("Генерация заданий Speaking...")).toBeInTheDocument();

    // Генерация последовательная — дожидаемся всех четырёх вызовов,
    // затем метки и экрана подготовки.
    await waitFor(() => expect(llmGenerateObject).toHaveBeenCalledTimes(4));
    // taskLabel встречается и в шапке, и в бейдже — берём все вхождения.
    await waitFor(() => expect(screen.getAllByText(/Task 1 of 4/).length).toBeGreaterThan(0));
    expect(screen.getByText(/PREPARATION/)).toBeInTheDocument();
    expect(screen.getByText(RAW_TASK.speaking_question)).toBeInTheDocument();

    const calls = vi.mocked(llmGenerateObject).mock.calls;
    for (const call of calls) expect(call[1]).toBe("speakingBlockSchema");
    expect(calls[0][2]).toContain("CEFR B2");
    expect(calls[0][3]).toContain("Return ONLY valid JSON");
  });

  it("enters the first task while the remaining ones are still generating", async () => {
    // Первое задание резолвится сразу, остальные висят вечно: раньше
    // экран появлялся только после всех четырёх (Promise.allSettled),
    // теперь — сразу после первого.
    let call = 0;
    vi.mocked(llmGenerateObject).mockImplementation(() => {
      call += 1;
      return call === 1 ? Promise.resolve(RAW_TASK) : new Promise<SpeakingBlock>(() => {});
    });

    renderScreen();

    await waitFor(() => expect(screen.getAllByText(/Task 1 of 4/).length).toBeGreaterThan(0));
    expect(screen.getByText(/PREPARATION/)).toBeInTheDocument();
    expect(screen.getByText(RAW_TASK.speaking_question)).toBeInTheDocument();
    // Очередь ушла дальше, но все четыре не ждём: вторая генерация в полёте.
    expect(llmGenerateObject.mock.calls.length).toBeLessThan(4);
    expect(screen.queryByText(/Генерация заданий Speaking/)).not.toBeInTheDocument();
  });

  it("continues with the successful tasks when one generation fails", async () => {
    vi.mocked(llmGenerateObject)
      .mockResolvedValueOnce(RAW_TASK)
      .mockRejectedValueOnce(new Error("bad json"))
      .mockResolvedValue(RAW_TASK);

    renderScreen();

    await waitFor(() => expect(screen.getAllByText(/Task 1 of 3/).length).toBeGreaterThan(0));
    expect(screen.getByText(/PREPARATION/)).toBeInTheDocument();
  });

  it("shows an actionable error when every generation fails", async () => {
    vi.mocked(llmGenerateObject).mockRejectedValue(new Error("llm down"));

    renderScreen();

    await waitFor(() =>
      expect(screen.getByText(/Не удалось сгенерировать задания Speaking/)).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Вернуться" })).toBeInTheDocument();
  });
});
