import { act, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Загрузка/сохранение профиля студента (контракт StudentProfileProvider):
 *
 * - persist в localStorage/SQLite не стартует, пока чтение из БД не завершилось:
 *   иначе демо-профиль (streakDays: 47, totalHours: 124) затирал реальную
 *   строку в БД до того, как её прочитали.
 * - повреждённый JSON в localStorage — не повод молча затирать сохранённые
 *   данные демо-профилем: ошибка видна через loadError, данные не трогаются.
 * - размонтирование до завершения загрузки не приводит к записям после unmount.
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { StudentProfileProvider, useStudentProfile } from "@/contexts/StudentProfileContext";
import type { StudentProfile } from "@/types/student-profile";

const STORAGE_KEY = "kaginari_student_profile";

/** db_all возвращает либо готовые строки, либо промис (отложенная загрузка БД). */
let dbProfileRows: unknown[][] | Promise<unknown[][]>;

type RunCall = [cmd: string, args: { sql: string; params: unknown[] }];

const dbRunCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === "db_run") as RunCall[];

function makeStoredProfile(overrides: Partial<StudentProfile> = {}): StudentProfile {
  return {
    name: "Real Student",
    initials: "RS",
    sinceDate: "March 2026",
    lessonsPerWeek: 3,
    streakDays: 3,
    streakRecord: 4,
    cefr: {
      current: "B2",
      target: "C1",
      progress: 10,
      completedTopics: 1,
      totalTopics: 10,
    },
    stats: {
      totalHours: 5,
      vocabularySize: 12,
      accuracy: 61,
      levelGrowth: "",
      growthPeriod: "",
    },
    weeklyActivity: [],
    weeklyDone: 0,
    weeklyTotal: 7,
    goals: [],
    recommendations: [],
    grammarPath: [],
    onboardingCompleted: true,
    ...overrides,
  };
}

/** Строка profiles в порядке колонок: profile_data — индекс 7 (json). */
function makeDbRow(profile: StudentProfile): unknown[] {
  return [
    "local",
    profile.name,
    null,
    null,
    null,
    null,
    null,
    JSON.stringify(profile),
    true,
    "2026-01-01T00:00:00.000Z",
    "2026-01-01T00:00:00.000Z",
  ];
}

function Probe() {
  const { profile, loadError } = useStudentProfile();
  return (
    <div>
      <span data-testid="streak">{profile.streakDays}</span>
      <span data-testid="name">{profile.name}</span>
      <span data-testid="load-error">{loadError ?? ""}</span>
    </div>
  );
}

/**
 * Мемоизация контекстного значения: раньше value создавался заново на каждом
 * рендере провайдера — все потребители перерендеривались без причины.
 */
interface ValueProbeHandle {
  /** Идентичность контекстного значения на последнем рендере. */
  value: unknown;
  renders: number;
}

function ValueProbe({ handle }: { handle: ValueProbeHandle }) {
  const ctx = useStudentProfile();
  handle.value = ctx;
  handle.renders++;
  return null;
}

function ValueHarness({ handle }: { handle: ValueProbeHandle }) {
  const [, setTick] = useState(0);
  return (
    <div>
      <button type="button" onClick={() => setTick((t) => t + 1)}>
        tick
      </button>
      <StudentProfileProvider>
        <ValueProbe handle={handle} />
      </StudentProfileProvider>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: { sql?: string; params?: unknown[] }) => {
    void args;
    if (cmd === "db_run") return { rowsAffected: 1, lastInsertId: 0 };
    if (cmd === "db_all") return dbProfileRows;
    return undefined;
  });
});

describe("StudentProfileContext: гонка загрузки и сохранения", () => {
  it("до загрузки из БД профиль пуст и ничего не сохраняется", async () => {
    let resolveDb!: (rows: unknown[][]) => void;
    dbProfileRows = new Promise((resolve) => {
      resolveDb = resolve;
    });

    render(
      <StudentProfileProvider>
        <Probe />
      </StudentProfileProvider>,
    );

    // БД ещё не ответила: профиль ПУСТОЙ. Раньше здесь показывался
    // демо-профиль («Alex Kim», 47 дней серии) — новый пользователь видел
    // чужие данные, и они затем записывались в БД и localStorage.
    expect(screen.getByTestId("streak").textContent).toBe("0");
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(dbRunCalls()).toHaveLength(0);

    // БД ответила реальным профилем
    await act(async () => {
      resolveDb([makeDbRow(makeStoredProfile())]);
    });

    await waitFor(() => expect(screen.getByTestId("streak").textContent).toBe("3"));
    // после завершения загрузки сохраняются реальные данные
    await waitFor(() => {
      const saved = localStorage.getItem(STORAGE_KEY);
      expect(saved).toContain('"streakDays":3');
    });
  });

  it("повреждённый JSON в localStorage не затирается демо-профилем", async () => {
    localStorage.setItem(STORAGE_KEY, "{corrupt json");
    dbProfileRows = [];

    render(
      <StudentProfileProvider>
        <Probe />
      </StudentProfileProvider>,
    );

    // сбой разбора виден через loadError, а не замалчивается
    await waitFor(() => expect(screen.getByTestId("load-error").textContent).not.toBe(""));

    // сохранённые данные не тронуты ни в localStorage, ни в БД
    expect(localStorage.getItem(STORAGE_KEY)).toBe("{corrupt json");
    expect(dbRunCalls()).toHaveLength(0);
  });

  it("размонтирование до завершения загрузки не даёт записей после unmount", async () => {
    let resolveDb!: (rows: unknown[][]) => void;
    dbProfileRows = new Promise((resolve) => {
      resolveDb = resolve;
    });

    const { unmount } = render(
      <StudentProfileProvider>
        <Probe />
      </StudentProfileProvider>,
    );
    unmount();

    await act(async () => {
      resolveDb([makeDbRow(makeStoredProfile())]);
    });

    expect(dbRunCalls()).toHaveLength(0);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe("StudentProfileContext: мемоизация контекстного значения", () => {
  beforeEach(() => {
    dbProfileRows = [];
  });

  it("перерендер провайдера без изменений не меняет идентичность значения", async () => {
    const handle: ValueProbeHandle = { value: null, renders: 0 };
    render(<ValueHarness handle={handle} />);
    // Дожидаемся завершения загрузки из БД (isLoaded → стабильный контекст).
    await waitFor(() => {
      expect(handle.value).not.toBeNull();
    });
    const valueBefore = handle.value;
    const rendersBefore = handle.renders;

    await act(async () => {});

    expect(handle.value).toBe(valueBefore);
    expect(handle.renders).toBe(rendersBefore);
  });

  it("перерендер провайдера без изменений не меняет идентичность значения", async () => {
    const user = userEvent.setup();
    const handle: ValueProbeHandle = { value: null, renders: 0 };
    render(<ValueHarness handle={handle} />);
    await waitFor(() => {
      expect(handle.value).not.toBeNull();
    });
    const valueBefore = handle.value;

    // Кнопка перерендеривает Harness → провайдер рендерится заново, но мемоизированное
    // значение сохраняет идентичность: без useMemo тут был бы новый объект.
    await user.click(screen.getByRole("button", { name: "tick" }));

    expect(handle.value).toBe(valueBefore);
  });

  it("обновление профиля создаёт новое значение контекста", async () => {
    const handle: ValueProbeHandle = { value: null, renders: 0 };
    render(<ValueHarness handle={handle} />);
    await waitFor(() => {
      expect(handle.value).not.toBeNull();
    });
    const valueBefore = handle.value;

    act(() => {
      (handle.value as ReturnType<typeof useStudentProfile>).updateProfile({
        streakDays: 99,
      });
    });

    expect(handle.value).not.toBe(valueBefore);
    expect((handle.value as ReturnType<typeof useStudentProfile>).profile.streakDays).toBe(99);
  });
});
