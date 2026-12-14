import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import { StudentProfileProvider, useStudentProfile } from "@/contexts/StudentProfileContext";
import { ProfileHeader } from "@/components/profile/ProfileHeader";
import type { StudentProfile } from "@/types/student-profile";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

/**
 * Регрессии профиля ученика:
 *  - демо-профиль нового пользователя не должен попадать в БД/localStorage;
 *  - слияние БД и localStorage не должно терять дни активности;
 *  - личный рекорд серии должен показываться реальный, а не зашитый текст.
 */

function dbProfileRow(profileData: unknown) {
  return [
    "local",
    "Иван",
    "B1",
    "B2",
    null,
    null,
    null,
    JSON.stringify(profileData),
    1,
    "2026-01-01T00:00:00.000Z",
    "2026-01-01T00:00:00.000Z",
  ];
}

const STORED: StudentProfile = {
  name: "Иван",
  initials: "И",
  cefr: { current: "B1", target: "B2", progress: 0, completedTopics: 0, totalTopics: 17 },
  stats: { totalHours: 1, vocabularySize: 0, accuracy: 70, levelGrowth: "", growthPeriod: "" },
  weeklyActivity: [{ date: "2026-12-01", label: "Mon", status: "done" }],
  weeklyDone: 1,
  weeklyTotal: 7,
  goals: [],
  recommendations: [],
  grammarPath: [],
  streakDays: 5,
  streakRecord: 9,
  lessonsPerWeek: 3,
  sinceDate: "December 2026",
  onboardingCompleted: true,
};

describe("новый пользователь: демо-профиль не сохраняется", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("пустой профиль и НЕТ записи демо-данных в БД", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_all") return []; // профиля в БД нет
      return { rowsAffected: 0, lastInsertId: 0 };
    });

    let ctx: ReturnType<typeof useStudentProfile> | null = null;
    function Probe() {
      ctx = useStudentProfile();
      return null;
    }
    render(
      <StudentProfileProvider>
        <Probe />
      </StudentProfileProvider>,
    );
    await waitFor(() => expect(ctx).not.toBeNull());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Профиль нового пользователя — пустой, без чужих данных.
    expect(ctx!.profile.name).toBe("");
    expect(ctx!.profile.streakDays).toBe(0);
    expect(ctx!.profile.stats.totalHours).toBe(0);
    expect(ctx!.profile.stats.vocabularySize).toBe(0);
    expect(ctx!.profile.goals).toEqual([]);

    // В БД демо-профиль не записан.
    const writes = invoke.mock.calls.filter(
      ([cmd, args]) =>
        cmd === "db_run" &&
        /update "profiles"|insert into "profiles"/i.test((args as { sql?: string }).sql ?? ""),
    );
    for (const [, args] of writes as Array<[string, { sql: string; params: unknown[] }]>) {
      for (const param of args.params) {
        if (typeof param === "string") {
          expect(param).not.toContain("Alex Kim");
        }
      }
    }
  });

  it("демо-профиль не попадает и в localStorage", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_all") return [];
      return { rowsAffected: 0, lastInsertId: 0 };
    });

    let ctx: ReturnType<typeof useStudentProfile> | null = null;
    function Probe() {
      ctx = useStudentProfile();
      return null;
    }
    render(
      <StudentProfileProvider>
        <Probe />
      </StudentProfileProvider>,
    );
    await waitFor(() => expect(ctx).not.toBeNull());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const raw = localStorage.getItem("kaginari_student_profile");
    expect(raw).toBeNull();
  });
});

describe("слияние БД и localStorage: активность не теряется", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("дни активности объединяются, weeklyDone соответствует массиву", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_all") return [dbProfileRow(STORED)];
      return { rowsAffected: 0, lastInsertId: 0 };
    });

    // В localStorage — другой активный день.
    localStorage.setItem(
      "kaginari_student_profile",
      JSON.stringify({
        ...STORED,
        weeklyActivity: [{ date: "2026-12-03", label: "Wed", status: "done" }],
        weeklyDone: 3, // расходится с массивом из одной записи
      }),
    );

    let ctx: ReturnType<typeof useStudentProfile> | null = null;
    function Probe() {
      ctx = useStudentProfile();
      return null;
    }
    render(
      <StudentProfileProvider>
        <Probe />
      </StudentProfileProvider>,
    );
    await waitFor(() => expect(ctx).not.toBeNull());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const dates = ctx!.profile.weeklyActivity.map((d) => d.date);
    // День из БД (2026-12-01) НЕ потерян.
    expect(dates).toContain("2026-12-01");
    // День из localStorage (2026-12-03) тоже сохранён.
    expect(dates).toContain("2026-12-03");
    // weeklyDone соответствует числу отмеченных дней.
    const doneCount = ctx!.profile.weeklyActivity.filter((d) => d.status === "done").length;
    expect(ctx!.profile.weeklyDone).toBe(doneCount);
  });
});

describe("серия при загрузке профиля приводится в соответствие", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("прерванная перерывом серия обнуляется, личный рекорд сохраняется", async () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const key = `${tenDaysAgo.getFullYear()}-${String(tenDaysAgo.getMonth() + 1).padStart(2, "0")}-${String(tenDaysAgo.getDate()).padStart(2, "0")}`;
    const profile = { ...STORED, streakDays: 12, streakRecord: 20, lastActiveDate: key };

    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_all") return [dbProfileRow(profile)];
      return { rowsAffected: 0, lastInsertId: 0 };
    });

    let ctx: ReturnType<typeof useStudentProfile> | null = null;
    function Probe() {
      ctx = useStudentProfile();
      return null;
    }
    render(
      <StudentProfileProvider>
        <Probe />
      </StudentProfileProvider>,
    );
    await waitFor(() => expect(ctx).not.toBeNull());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Серия прервана перерывом: между активностями профиль хранил старое
    // значение, и в шапке показывалось «12 day streak» после 10 дней без
    // активности.
    expect(ctx!.profile.streakDays).toBe(0);
    // Личный рекорд не понижается.
    expect(ctx!.profile.streakRecord).toBe(20);
  });

  it("серия активности вчера сохраняется при загрузке", async () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const key = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
    const profile = { ...STORED, streakDays: 12, streakRecord: 20, lastActiveDate: key };

    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "db_all") return [dbProfileRow(profile)];
      return { rowsAffected: 0, lastInsertId: 0 };
    });

    let ctx: ReturnType<typeof useStudentProfile> | null = null;
    function Probe() {
      ctx = useStudentProfile();
      return null;
    }
    render(
      <StudentProfileProvider>
        <Probe />
      </StudentProfileProvider>,
    );
    await waitFor(() => expect(ctx).not.toBeNull());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ctx!.profile.streakDays).toBe(12);
  });
});

describe("ProfileHeader: личный рекорд показывается реальный", () => {
  const baseProps = {
    name: "Иван",
    initials: "И",
    sinceDate: "December 2026",
    lessonsPerWeek: 3,
    cefr: { current: "B1", target: "B2", progress: 0, completedTopics: 0, totalTopics: 17 },
  };

  it("при рекорде больше текущей серии показывает сам рекорд", () => {
    render(<ProfileHeader {...baseProps} streakDays={5} streakRecord={9} />);
    expect(screen.getByText(/Personal record: 9 days/)).toBeInTheDocument();
  });

  it("при рекорде равном серии — «Personal record!»", () => {
    render(<ProfileHeader {...baseProps} streakDays={9} streakRecord={9} />);
    expect(screen.getByText("Personal record!")).toBeInTheDocument();
  });

  it("не показывает рекорд, если он меньше текущей серии", () => {
    render(<ProfileHeader {...baseProps} streakDays={9} streakRecord={3} />);
    expect(screen.queryByText(/Personal record: \d+ days/)).not.toBeInTheDocument();
  });
});
