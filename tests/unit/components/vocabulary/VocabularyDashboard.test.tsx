import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * Дашборд вокабуляра: в режиме тренировки остаётся ОДНА кнопка «назад» —
 * хедер дашборда скрыт, виден только хедер PracticeSession с подзаголовком
 * сессии. Слой БД замокан.
 */

vi.mock("@/lib/db", () => ({
  LOCAL_USER_ID: "local",
  getVocabOverview: vi.fn(),
  fetchVocabGroups: vi.fn(),
  getVocabLevelWords: vi.fn(),
  getDueVocabWords: vi.fn(),
  applyVocabReview: vi.fn().mockResolvedValue(undefined),
}));

import { VocabularyDashboard } from "@/components/vocabulary/VocabularyDashboard";
import { getDueVocabWords, getVocabOverview, fetchVocabGroups } from "@/lib/db";
import type { VocabEntryWithProgress } from "@/types/vocabulary";

const overviewMock = vi.mocked(getVocabOverview);
const groupsMock = vi.mocked(fetchVocabGroups);
const dueMock = vi.mocked(getDueVocabWords);

function entry(overrides: Partial<VocabEntryWithProgress> = {}): VocabEntryWithProgress {
  return {
    id: "entry-due",
    word: "banana",
    pos: "noun",
    translation: "банан",
    phonetic: "/bəˈnɑːnə/",
    definition: "a long curved fruit",
    examples: [{ en: "I eat a banana.", ru: "Я ем банан." }],
    synonyms: [],
    cefrLevel: "A1",
    groupName: "Food",
    createdAt: "2026-01-01T00:00:00.000Z",
    mastery: 0,
    isFavorite: false,
    lastReviewedAt: null,
    ...overrides,
  };
}

const overview = {
  levelProgress: Object.fromEntries(
    ["A1", "A2", "B1", "B2", "C1", "C2"].map((l) => [l, { total: 10, studied: 1 }]),
  ),
  posCounts: {},
  groupProgress: {},
  userStats: {
    total: 10,
    mastered: 0,
    inProgress: 10,
    toReview: 0,
    addedThisWeek: 1,
    dueToday: 9,
  },
};

beforeEach(() => {
  overviewMock.mockReset().mockResolvedValue(overview);
  groupsMock.mockReset().mockResolvedValue([]);
  dueMock.mockReset();
});

describe("VocabularyDashboard: одна кнопка назад в тренировке", () => {
  it("в due-тренировке хедер дашборда скрыт, виден только хедер PracticeSession", async () => {
    const user = userEvent.setup();
    dueMock.mockResolvedValue([entry()]);
    render(<VocabularyDashboard onClose={() => {}} />);

    // дашборд загрузился, хедер дашборда виден вне тренировки
    await waitFor(() => expect(screen.getByText("Vocabulary")).toBeTruthy());

    await user.click(await screen.findByRole("button", { name: /Повторить/ }));
    await screen.findByText("Practice — К повторению");

    // хедер дашборда скрыт — «назад» ровно одна (кнопка PracticeSession)
    expect(screen.queryByText("Vocabulary")).toBeNull();
    expect(screen.queryByText("Manage and explore your word collections")).toBeNull();
    const backButtons = screen.getAllByRole("button", { name: /Назад|Back/i });
    expect(backButtons).toHaveLength(1);
  });

  it("после выхода из тренировки хедер дашборда возвращается", async () => {
    const user = userEvent.setup();
    dueMock.mockResolvedValue([entry()]);
    render(<VocabularyDashboard onClose={() => {}} />);

    await user.click(await screen.findByRole("button", { name: /Повторить/ }));
    await screen.findByText("Practice — К повторению");

    await user.click(screen.getByRole("button", { name: /Назад|Back/i }));

    expect(await screen.findByText("Vocabulary")).toBeTruthy();
  });
});
