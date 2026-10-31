import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Проактивная инициация (F5) на монтировании ChatCard: AC-5 (не чаще раза в
 * календарный день), AC-6 (спящая LLM — детерминированный текст и НОЛЬ запросов
 * к 127.0.0.1:8081), AC-7 («Не сейчас» на 3 дня, quiet-hours, выключатель
 * профиля). Один запуск приложения = один маунт decision-хука.
 */

import { useProactiveInitiation } from "@/hooks/useProactiveInitiation";
import { LAST_PROACTIVE_KEY, SNOOZE_KEY, markProactiveShown } from "@/lib/proactive";
import type { StudentProfile } from "@/types/student-profile";

const queries = vi.hoisted(() => ({
  getRecentErrorCategoryStats: vi.fn(),
  getDueVocabWords: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => queries);
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const llm = vi.hoisted(() => ({
  status: vi.fn(),
  ensure: vi.fn(),
  models: vi.fn(),
  download: vi.fn(),
}));
vi.mock("@/lib/llmRuntime", () => ({
  llmStatus: llm.status,
  llmEnsure: llm.ensure,
  llmModels: llm.models,
  llmModelDownload: llm.download,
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

/** Трек пуст: ни темы в процессе, ни ошибок, ни due-слова. */
const EMPTY_PROFILE: StudentProfile = {
  ...PROFILE,
  grammarPath: [
    {
      ...PROFILE.grammarPath[0],
      topics: [{ ...PROFILE.grammarPath[0].topics[0], status: "done" }],
    },
  ],
};

/** Стенд решения: ровно то, что ChatCard делает на монтировании. */
function Harness({
  sendDirectMessage,
  profile = PROFILE,
}: {
  sendDirectMessage: (text: string) => void;
  profile?: StudentProfile;
}) {
  const { nudge, accept, decline } = useProactiveInitiation({
    profile,
    sendDirectMessage,
  });
  return (
    <div>
      <p data-testid="nudge">{nudge?.text ?? ""}</p>
      <p data-testid="nudge-status">{nudge?.status ?? "none"}</p>
      {nudge?.canAccept ? (
        <button type="button" onClick={accept}>
          Да
        </button>
      ) : null}
      <button type="button" onClick={decline}>
        Не сейчас
      </button>
    </div>
  );
}

/** Один запуск приложения: маунт → дать промиссам разойтись → размонтировать. */
async function runApp(sendDirectMessage: (text: string) => void, profile?: StudentProfile) {
  const view = render(<Harness sendDirectMessage={sendDirectMessage} profile={profile} />);
  await flushAsync();
  const text = screen.getByTestId("nudge").textContent ?? "";
  const status = screen.getByTestId("nudge-status").textContent ?? "";
  view.unmount();
  return { text, status };
}

async function flushAsync() {
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });
}

function dateKey(offsetDays: number, from: Date = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offsetDays);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

let fetchSpy: ReturnType<typeof vi.spyOn>;
let xhrOpenSpy: ReturnType<typeof vi.spyOn>;

/** Любой сетевой вызов приложения к локальной модели — провал AC-6. */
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
  for (const fn of [llm.ensure, llm.models, llm.download]) fn.mockReset();
  queries.getRecentErrorCategoryStats.mockReset();
  queries.getDueVocabWords.mockReset();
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

describe("AC-5: не чаще одного раза в календарный день", () => {
  it("первый запуск приглашает, второй в тот же день — нет", async () => {
    const sendDirectMessage = vi.fn();

    const first = await runApp(sendDirectMessage);
    expect(first.status).toBe("ready");
    expect(first.text).toContain("Past Simple");
    const markedToday = localStorage.getItem(LAST_PROACTIVE_KEY);
    expect(markedToday).toBe(dateKey(0));

    const second = await runApp(sendDirectMessage);
    expect(second.text).toBe("");
    expect(second.status).toBe("none");
    // Счётчик не увеличивается: та же дата, запись не переписывается.
    expect(localStorage.getItem(LAST_PROACTIVE_KEY)).toBe(markedToday);
    expect(sendDirectMessage).not.toHaveBeenCalled();
  });

  it("после суток тишины инициация возвращается и «Да» шлёт ровно одну реплику", async () => {
    markProactiveShown(new Date(2026, 2, 2, 12, 0, 0));
    const sendDirectMessage = vi.fn();

    const view = render(<Harness sendDirectMessage={sendDirectMessage} />);
    await flushAsync();
    expect(screen.getByTestId("nudge").textContent).toContain("Past Simple");
    fireEvent.click(screen.getByRole("button", { name: "Да" }));
    expect(sendDirectMessage).toHaveBeenCalledTimes(1);
    expect(sendDirectMessage.mock.calls[0][0]).toContain("Past Simple");
    expect(sendDirectMessage.mock.calls[0][0]).toContain("although");
    expect(screen.getByTestId("nudge").textContent).toBe("");
    view.unmount();
  });
});

describe("AC-6: спящая LLM — детерминированный текст и ноль запросов к :8081", () => {
  it("плашка появляется, сети нет, «Да» не предлагается", async () => {
    llm.status.mockResolvedValue({ ready: false, running: false, modelExists: true, busy: false });
    const sendDirectMessage = vi.fn();

    const run = await runApp(sendDirectMessage);
    expect(run.status).toBe("error");
    expect(run.text.length).toBeGreaterThan(20);
    expect(run.text).toContain("модель");
    expect(networkCalls()).toEqual([]);
    expect(sendDirectMessage).not.toHaveBeenCalled();
    // День не засчитан: спящая модель — транзиентно, поэтому плашка (и ноль
    // сетевых вызовов) повторяется при следующем запуске сегодня.
    expect(localStorage.getItem(LAST_PROACTIVE_KEY)).toBeNull();
    expect((await runApp(sendDirectMessage)).status).toBe("error");
    expect(networkCalls()).toEqual([]);
    expect(sendDirectMessage).not.toHaveBeenCalled();
    // IPC-поверхность: за два запуска — только чтение статуса. Ни llm_ensure
    // (будит модель), ни каталога/загрузки — иначе к :8081 ушёл бы запрос.
    expect(llm.status).toHaveBeenCalledTimes(2);
    expect(llm.ensure).not.toHaveBeenCalled();
    expect(llm.models).not.toHaveBeenCalled();
    expect(llm.download).not.toHaveBeenCalled();
  });

  it("день инициативы сгорает только на боевом (ready), не на error и не на empty", async () => {
    llm.status.mockResolvedValue({ ready: false, running: false, modelExists: true, busy: false });
    const sendDirectMessage = vi.fn();

    // error: спящая модель — день остаётся свободным.
    expect((await runApp(sendDirectMessage)).status).toBe("error");
    expect(localStorage.getItem(LAST_PROACTIVE_KEY)).toBeNull();

    // empty: пустой трек — тоже не «показанная инициатива».
    queries.getRecentErrorCategoryStats.mockResolvedValue([]);
    queries.getDueVocabWords.mockResolvedValue([]);
    expect((await runApp(sendDirectMessage, EMPTY_PROFILE)).status).toBe("empty");
    expect(localStorage.getItem(LAST_PROACTIVE_KEY)).toBeNull();

    // ready: боевая плашка — день засчитан, повторный запуск сегодня молчит.
    llm.status.mockResolvedValue({ ready: true, running: true, modelExists: true, busy: false });
    expect((await runApp(sendDirectMessage)).status).toBe("ready");
    const marked = localStorage.getItem(LAST_PROACTIVE_KEY);
    expect(marked).toBe(dateKey(0));
    expect((await runApp(sendDirectMessage)).status).toBe("none");
    expect(localStorage.getItem(LAST_PROACTIVE_KEY)).toBe(marked);
  });

  it("недоступный статус LLM — тот же путь, без сети", async () => {
    llm.status.mockRejectedValue(new Error("invoke failed"));
    const sendDirectMessage = vi.fn();
    const run = await runApp(sendDirectMessage);
    expect(run.status).toBe("error");
    expect(networkCalls()).toEqual([]);
    expect(sendDirectMessage).not.toHaveBeenCalled();
  });

  it("при готовой LLM до «Да» сети тоже нет — инициатор детерминированный", async () => {
    const sendDirectMessage = vi.fn();
    await runApp(sendDirectMessage);
    expect(sendDirectMessage).not.toHaveBeenCalled();
    expect(networkCalls()).toEqual([]);
  });
});

describe("AC-7: «Не сейчас», тихие часы, выключатель профиля", () => {
  it("«Не сейчас» даёт тишину на 3 дня, на четвёртый день приглашение возвращается", async () => {
    const sendDirectMessage = vi.fn();
    const view = render(<Harness sendDirectMessage={sendDirectMessage} />);
    await flushAsync();
    fireEvent.click(screen.getByRole("button", { name: "Не сейчас" }));
    expect(localStorage.getItem(SNOOZE_KEY)).toBe(dateKey(0));
    expect(screen.getByTestId("nudge").textContent).toBe("");
    view.unmount();

    vi.setSystemTime(new Date(2026, 2, 4, 12, 0, 0));
    expect((await runApp(sendDirectMessage)).status).toBe("none");

    vi.setSystemTime(new Date(2026, 2, 6, 12, 0, 0));
    expect((await runApp(sendDirectMessage)).status).toBe("ready");
    expect(sendDirectMessage).not.toHaveBeenCalled();
  });

  it("в тихие часы приглашения нет", async () => {
    vi.setSystemTime(new Date(2026, 2, 3, 2, 30, 0));
    const sendDirectMessage = vi.fn();
    const run = await runApp(sendDirectMessage);
    expect(run.status).toBe("none");
    expect(run.text).toBe("");
    expect(sendDirectMessage).not.toHaveBeenCalled();
  });

  it("proactiveEnabled=false выключает инициативу, а legacy-профиль работает", async () => {
    const sendDirectMessage = vi.fn();
    // Пересоздаём стенд с выключенным профилем.
    const Disabled = () => {
      const { nudge } = useProactiveInitiation({
        profile: { ...PROFILE, proactiveEnabled: false },
        sendDirectMessage,
      });
      return <p data-testid="nudge">{nudge?.text ?? ""}</p>;
    };
    const view = render(<Disabled />);
    await flushAsync();
    expect(screen.getByTestId("nudge").textContent).toBe("");
    view.unmount();

    // Тот же запуск без флага (legacy-профиль) — инициатива работает.
    expect((await runApp(sendDirectMessage)).status).toBe("ready");
  });

  it("ученик только что вводил — 10-минутный буфер", async () => {
    localStorage.setItem("kaginari_last_student_input", String(Date.now() - 60_000));
    const sendDirectMessage = vi.fn();
    expect((await runApp(sendDirectMessage)).status).toBe("none");

    localStorage.setItem("kaginari_last_student_input", String(Date.now() - 11 * 60 * 1000));
    expect((await runApp(sendDirectMessage)).status).toBe("ready");
  });
});
