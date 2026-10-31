import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F5, часть 2 в бою: реальный useProactiveInitiation + реальный ChatInput.
 * «Да» → одна реплика тьютора в тот же чат и плашка исчезает мгновенно;
 * «Не сейчас» → сноуз 3 дня без тоста; подавленные условия → плашки в DOM нет.
 */

import { ChatInput } from "@/components/ChatInput";
import { useProactiveInitiation } from "@/hooks/useProactiveInitiation";
import { SNOOZE_KEY, LAST_PROACTIVE_KEY } from "@/lib/proactive";
import type { StudentProfile } from "@/types/student-profile";

const queries = vi.hoisted(() => ({
  getRecentErrorCategoryStats: vi.fn(),
  getDueVocabWords: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => queries);
vi.mock("@/lib/stt", () => ({ transcribeBlob: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const llm = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock("@/lib/llmRuntime", () => ({
  llmStatus: llm.status,
  llmEnsure: vi.fn(),
  llmModels: vi.fn(),
  llmModelDownload: vi.fn(),
  llmModelDelete: vi.fn(),
  onLlmProgress: vi.fn(),
  DEFAULT_MODEL_ID: "qwen3-4b",
  MODEL_PREFS_KEY: "selected_model_id",
  getStoredModelId: vi.fn(),
}));

const PROFILE: StudentProfile = {
  name: "Иван",
  initials: "И",
  sinceDate: "2026-01-01",
  lessonsPerWeek: 3,
  streakDays: 4,
  streakRecord: 4,
  cefr: { current: "A2", target: "B2", progress: 20, completedTopics: 1, totalTopics: 10 },
  stats: {
    totalHours: 3,
    vocabularySize: 100,
    accuracy: 80,
    levelGrowth: "+0",
    growthPeriod: "мес",
  },
  weeklyActivity: [],
  weeklyDone: 0,
  weeklyTotal: 7,
  goals: [],
  recommendations: [],
  grammarPath: [
    {
      id: "l1",
      code: "A2",
      name: "Elementary",
      tagBg: "#eee",
      tagColor: "#111",
      state: "current",
      done: 1,
      total: 2,
      topics: [
        { name: "Present Simple", status: "done", comment: "", strong: [], weak: [], tip: [] },
        { name: "Past Simple", status: "prog", comment: "", strong: [], weak: [], tip: [] },
      ],
    },
  ],
};

/** Ровно то, что делает ChatCard: хук решения в ChatInput, реплика — в тот же чат. */
function Harness({
  sendDirectMessage,
  disabled,
  inputVisible = true,
}: {
  sendDirectMessage: (text: string) => void;
  /** Тот же гейт, что у composer'а в бою: недоступная LLM. */
  disabled?: boolean;
  /** Уход в профиль/настройки размонтирует ChatInput, но не хук. */
  inputVisible?: boolean;
}) {
  const proactive = useProactiveInitiation({ profile: PROFILE, sendDirectMessage });
  return (
    inputVisible && (
      <ChatInput
        value=""
        onChange={vi.fn()}
        onSend={vi.fn()}
        isLoading={false}
        onStop={vi.fn()}
        disabled={disabled}
        proactive={proactive}
      />
    )
  );
}

async function flushAsync() {
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });
}

function dateKey(from: Date = new Date()): string {
  const month = String(from.getMonth() + 1).padStart(2, "0");
  const day = String(from.getDate()).padStart(2, "0");
  return `${from.getFullYear()}-${month}-${day}`;
}

const banner = () => screen.queryByRole("group", { name: "Приглашение тьютора" });

let fetchSpy: ReturnType<typeof vi.spyOn>;
let xhrOpenSpy: ReturnType<typeof vi.spyOn>;

function networkCalls(): string[] {
  return [
    ...fetchSpy.mock.calls.map((call) => String(call[0])),
    ...xhrOpenSpy.mock.calls.map((call) => String(call[0])),
  ];
}

beforeEach(() => {
  localStorage.clear();
  llm.status.mockReset();
  llm.status.mockResolvedValue({ ready: true, running: true, modelExists: true, busy: false });
  queries.getRecentErrorCategoryStats.mockResolvedValue([
    { category: "Irregular verbs", count: 3, latestCorrect: "I went" },
  ]);
  queries.getDueVocabWords.mockResolvedValue([{ word: "although" }]);
  // 03.03.2026, 12:00 — день, не тихие часы.
  vi.useFakeTimers({ now: new Date(2026, 2, 3, 12, 0, 0) });
  fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
  xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("F5 плашка: «Да»", () => {
  it("добавляет одну реплику тьютора в тот же чат и исчезает мгновенно", async () => {
    const sendDirectMessage = vi.fn();
    const view = render(<Harness sendDirectMessage={sendDirectMessage} />);
    await flushAsync();

    expect(banner()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Да, продолжить тему" }));

    expect(sendDirectMessage).toHaveBeenCalledTimes(1);
    expect(sendDirectMessage.mock.calls[0][0]).toContain("Past Simple");
    expect(sendDirectMessage.mock.calls[0][0]).toContain("although");
    expect(banner()).toBeNull();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    view.unmount();
  });
});

describe("F5 плашка: «Не сейчас»", () => {
  it("даёт тишину 3 дня и не показывает тост", async () => {
    const sendDirectMessage = vi.fn();
    const view = render(<Harness sendDirectMessage={sendDirectMessage} />);
    await flushAsync();

    fireEvent.click(screen.getByRole("button", { name: "Не сейчас, не напоминать 3 дня" }));

    expect(localStorage.getItem(SNOOZE_KEY)).toBe(dateKey());
    expect(sendDirectMessage).not.toHaveBeenCalled();
    expect(banner()).toBeNull();
    // Никакого тоста: тишина 3 дня, а не сообщение об отказе.
    expect(screen.queryByText(/отлож|не напомин/i)).toBeNull();
    view.unmount();
  });

  it("Esc внутри плашки — тот же отказ, сноуз без тоста", async () => {
    const sendDirectMessage = vi.fn();
    const view = render(<Harness sendDirectMessage={sendDirectMessage} />);
    await flushAsync();

    fireEvent.keyDown(screen.getByRole("button", { name: "Не сейчас, не напоминать 3 дня" }), {
      key: "Escape",
    });

    expect(localStorage.getItem(SNOOZE_KEY)).toBe(dateKey());
    expect(banner()).toBeNull();
    view.unmount();
  });
});

describe("F5 плашка: подавление и LLM", () => {
  it("в тихие часы плашки в DOM нет вообще", async () => {
    vi.setSystemTime(new Date(2026, 2, 3, 2, 30, 0));
    const view = render(<Harness sendDirectMessage={vi.fn()} />);
    await flushAsync();

    expect(banner()).toBeNull();
    expect(document.querySelector('[class*="border-l-2"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Хочу вернуться");
    view.unmount();
  });

  it("спящая LLM: та же плашка, ноль запросов к :8081, «Да» не предлагается", async () => {
    llm.status.mockResolvedValue({ ready: false, running: false, modelExists: true, busy: false });
    const sendDirectMessage = vi.fn();
    const view = render(<Harness sendDirectMessage={sendDirectMessage} />);
    await flushAsync();

    expect(banner()).not.toBeNull();
    expect(screen.getByRole("status").textContent).toContain("модель");
    expect(screen.queryByRole("button", { name: "Да, продолжить тему" })).toBeNull();
    expect(screen.getByRole("button", { name: "Не сейчас, не напоминать 3 дня" })).toBeEnabled();
    expect(networkCalls()).toEqual([]);
    // День не сгорает на транзиентной недоступности: плашка вернётся при следующем запуске.
    expect(localStorage.getItem(LAST_PROACTIVE_KEY)).toBeNull();
    view.unmount();

    expect(banner()).toBeNull();
    const second = render(<Harness sendDirectMessage={sendDirectMessage} />);
    await flushAsync();
    expect(banner()).not.toBeNull();
    expect(networkCalls()).toEqual([]);
    second.unmount();
  });

  it("заблокированный composer (недоступная LLM): «Да» мёртв, реплика не уходит", async () => {
    llm.status.mockResolvedValue({ ready: false, running: false, modelExists: true, busy: false });
    const sendDirectMessage = vi.fn();
    const view = render(<Harness sendDirectMessage={sendDirectMessage} disabled />);
    await flushAsync();

    const yes = screen.queryByRole("button", { name: "Да, продолжить тему" });
    // В error-состоянии «Да» не предлагается вовсе (canAccept: false) —
    // принять приглашение без модели нельзя.
    if (yes) {
      expect(yes).toBeDisabled();
      expect(yes).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(yes);
    }
    expect(sendDirectMessage).not.toHaveBeenCalled();
    expect(localStorage.getItem(SNOOZE_KEY)).toBeNull();
    expect(banner()).not.toBeNull();
    view.unmount();
  });

  it("спящая LLM без квиза: «Не сейчас» работает и даёт сноуз 3 дня", async () => {
    llm.status.mockResolvedValue({ ready: false, running: false, modelExists: true, busy: false });
    const sendDirectMessage = vi.fn();
    // disabled ровно как в ChatCard при health.ready === false, квиза нет.
    const view = render(<Harness sendDirectMessage={sendDirectMessage} disabled />);
    await flushAsync();

    expect(banner()).not.toBeNull();
    const no = screen.getByRole("button", { name: "Не сейчас, не напоминать 3 дня" });
    expect(no).toBeEnabled();
    fireEvent.click(no);

    expect(localStorage.getItem(SNOOZE_KEY)).toBe(dateKey());
    expect(sendDirectMessage).not.toHaveBeenCalled();
    expect(banner()).toBeNull();
    expect(networkCalls()).toEqual([]);
    view.unmount();
  });

  it("Esc в error-состоянии тоже даёт сноуз — плашка никогда не бездействует", async () => {
    llm.status.mockResolvedValue({ ready: false, running: false, modelExists: true, busy: false });
    const view = render(<Harness sendDirectMessage={vi.fn()} disabled />);
    await flushAsync();

    fireEvent.keyDown(screen.getByRole("button", { name: "Не сейчас, не напоминать 3 дня" }), {
      key: "Escape",
    });

    expect(localStorage.getItem(SNOOZE_KEY)).toBe(dateKey());
    expect(banner()).toBeNull();
    view.unmount();
  });

  it("fadeUp отрабатывает один раз: ремонт ChatInput не переигрывает анимацию", async () => {
    const view = render(<Harness sendDirectMessage={vi.fn()} />);
    // Появление — первый рендер плашки (loading); дальше класс снимается.
    expect(banner()?.className).toContain("animate-[fadeUp_0.2s_ease-out]");
    await flushAsync();
    expect(banner()?.className).not.toContain("fadeUp");

    view.rerender(<Harness sendDirectMessage={vi.fn()} inputVisible={false} />);
    expect(banner()).toBeNull();
    view.rerender(<Harness sendDirectMessage={vi.fn()} />);

    expect(banner()).not.toBeNull();
    expect(banner()?.className).not.toContain("fadeUp");
    expect(banner()?.className).toContain("motion-reduce:animate-none");
    view.unmount();
  });

  it("loading достижим: плашка монтируется сразу, aria-busy и фокус в поле ввода", () => {
    // Статус LLM не резолвится — плашка навсегда остаётся в loading.
    llm.status.mockImplementation(() => new Promise(() => {}));
    const view = render(<Harness sendDirectMessage={vi.fn()} />);

    expect(banner()).not.toBeNull();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status").textContent?.length).toBeGreaterThan(20);
    expect(screen.getByRole("button", { name: "Не сейчас, не напоминать 3 дня" })).toBeDisabled();
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
    view.unmount();
  });
});
