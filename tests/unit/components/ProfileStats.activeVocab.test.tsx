import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ProfileStats } from "@/components/profile/ProfileStats";
import type { ProfileStats as ProfileStatsType } from "@/types/student-profile";

/** F6 / AC-11j: метрика «слов в активном запасе» — пятая плитка col-span-4. */

const stats: ProfileStatsType = {
  totalHours: 12,
  vocabularySize: 2847,
  accuracy: 78,
  levelGrowth: "+1",
  growthPeriod: "за месяц",
};

const getActiveVocabCount = vi.fn();
vi.mock("@/lib/db/queries", () => ({
  getActiveVocabCount: (...a: unknown[]) => getActiveVocabCount(...a),
  // трек обучения в этом файле всегда падает — блок локален для секции
  getRecentErrorCategoryStats: () => Promise.reject(new Error("db down")),
  getDueVocabWords: () => Promise.reject(new Error("db down")),
  getDueVocabCount: () => Promise.reject(new Error("db down")),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const useStudentProfile = vi.fn();
vi.mock("@/contexts/StudentProfileContext", () => ({ useStudentProfile }));

beforeEach(() => getActiveVocabCount.mockReset());

describe("ProfileStats — плитка активного запаса", () => {
  it("пятая плитка col-span-4 с числом в формате toLocaleString", () => {
    const { container } = render(<ProfileStats stats={stats} activeVocabCount={1234} />);
    const tiles = container.querySelectorAll(".grid > div");
    expect(tiles).toHaveLength(5);
    expect(tiles[4].className).toContain("col-span-4");
    expect(container.firstElementChild?.className).toContain("grid-cols-4");
    expect(screen.getByText("1,234")).toBeTruthy();
    expect(screen.getByText(/Words in active vocabulary/)).toBeTruthy();
  });

  it("при 0 плитка не скрывается: 0 + пояснение", () => {
    render(<ProfileStats stats={stats} activeVocabCount={0} />);
    expect(screen.getByText("0")).toBeTruthy();
    expect(screen.getByText(/Words in active vocabulary — none yet/)).toBeTruthy();
  });

  it("пока считается — прочерк, а не выдуманный 0", () => {
    render(<ProfileStats stats={stats} />);
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByText("Words in active vocabulary — none yet")).toBeNull();
    // «считается» не выглядит как «упало» — у сбоя своя подпись
    expect(screen.queryByText(/failed to load/)).toBeNull();
  });

  it("сбой подсчёта отличим от загрузки: тот же прочерк, но с пометкой", () => {
    render(<ProfileStats stats={stats} activeVocabCount="error" />);
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText(/failed to load/)).toBeTruthy();
    expect(screen.queryByText(/none yet/)).toBeNull();
  });

  it("в разметке плиток нет hex и запрещённых текстовых токенов", () => {
    const { container } = render(<ProfileStats stats={stats} activeVocabCount={7} />);
    const html = container.innerHTML;
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(html).not.toMatch(/stroke="(?!currentColor)[^"]*"/);
    expect(html).not.toContain("muted-foreground");
    expect(html).not.toContain("secondary-foreground");
  });
});

describe("StudentProfileView — метрика из локальной БД", () => {
  beforeEach(() => {
    useStudentProfile.mockReset();
    useStudentProfile.mockReturnValue({
      profile: {
        name: "Emma",
        initials: "E",
        sinceDate: "October 2026",
        lessonsPerWeek: 3,
        streakDays: 2,
        cefr: { current: "B1", target: "B2", progress: 0, completedTopics: 0, totalTopics: 7 },
        stats,
        weeklyActivity: [],
        weeklyDone: 0,
        weeklyTotal: 7,
        goals: [],
        grammarPath: [],
      },
      updateProfile: vi.fn(),
    });
  });

  it("пришедшее число попадает в плитку, экран не падает на ошибке трека", async () => {
    getActiveVocabCount.mockResolvedValue(42);
    const { StudentProfileView } = await import("@/components/profile/StudentProfileView");

    render(<StudentProfileView onBack={vi.fn()} onRecommendationClick={vi.fn()} />);
    expect(await screen.findByText("42")).toBeTruthy();
    // трек обучения не может прочитать БД — сбой локален для секции
    expect(await screen.findByText(/Не удалось загрузить трек обучения/)).toBeTruthy();
  });
});
