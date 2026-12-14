import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * F7 / AC-F7-1, AC-F7-2 (view-swap уровень): пункт «Библиотека» в Sidebar
 * открывает полноэкранную библиотеку; Escape возвращает в чат и восстанавливает
 * фокус на триггере; «Continue» открывает ReaderView, закрытие читалки
 * возвращает в библиотеку с фокусом на строке книги.
 *
 * Sidebar и ReaderView подменены минимальными стабами — проверяется связка
 * состояний ChatCard (view-swap, фокус), а не их внутренности (они покрыты
 * своими тестами).
 */

const { fetchReaderLibraryDb } = vi.hoisted(() => ({ fetchReaderLibraryDb: vi.fn() }));

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: [],
    input: "",
    setInput: vi.fn(),
    sendMessage: vi.fn(),
    setMessages: vi.fn(),
    status: "ready",
    stop: vi.fn(),
  }),
}));

vi.mock("@/contexts/ModelContext", () => ({
  useModelContext: () => ({
    selectedModelId: "local",
    health: { ready: true, busyRestarting: false, restartMessage: null },
    restartLlm: vi.fn(async () => {}),
  }),
}));

vi.mock("@/contexts/StudentProfileContext", () => ({
  useStudentProfile: () => ({
    profile: {
      name: "Тест Тестов",
      initials: "ТТ",
      cefr: { current: "B1" },
      onboardingCompleted: true,
      grammarPath: [],
    },
    isProfileVisible: false,
    showProfile: vi.fn(),
    hideProfile: vi.fn(),
    updateProfile: vi.fn(),
  }),
}));

vi.mock("@/contexts/RoleplayContext", () => ({
  RoleplayProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useRoleplay: () => ({ isRoleplayActive: false }),
}));

vi.mock("@/hooks/useChats", () => ({
  useChats: () => ({
    chats: [
      {
        id: "chat-1",
        title: "Reader chat",
        createdAt: new Date(),
        updatedAt: new Date(),
        projectId: null,
        messages: [],
        quizState: null,
      },
    ],
    activeChatId: "chat-1",
    setActiveChatId: vi.fn(),
    createChat: vi.fn(() => "chat-new"),
    updateChatMessages: vi.fn(),
    renameChat: vi.fn(),
    deleteChat: vi.fn(),
    isLoaded: true,
    getDraft: vi.fn(() => ""),
    setDraft: vi.fn(),
    setProjectForChat: vi.fn(),
    waitForChatDb: vi.fn(async () => {}),
  }),
}));

vi.mock("@/hooks/useRoadmap", () => ({
  useRoadmap: () => ({
    getRoadmapForChat: () => null,
    createRoadmap: vi.fn(),
    getActiveUnit: () => null,
    markUnitFailed: vi.fn(),
    resumeUnit: vi.fn(),
    advanceToNextUnit: vi.fn(() => null),
    advanceIntroUnit: vi.fn(() => null),
    deleteRoadmap: vi.fn(),
    getRoadmapContext: () => null,
  }),
}));

vi.mock("@/hooks/useProjects", () => ({
  useProjects: () => ({
    projects: [],
    createProject: vi.fn(),
    renameProject: vi.fn(),
    deleteProject: vi.fn(),
    updateProjectPrompt: vi.fn(),
    getProject: () => undefined,
  }),
}));

vi.mock("@/hooks/useProfileSync", () => ({
  useProfileSync: () => ({
    markTopicStarted: vi.fn(),
    markQuizResult: vi.fn(async () => {}),
    markTopicCompletedFromRoadmap: vi.fn(),
    markDayActive: vi.fn(),
    recordErrorTurn: vi.fn(),
    getProfileContext: vi.fn(async () => ""),
    touchRecall: vi.fn(),
  }),
}));

vi.mock("@/hooks/useProactiveInitiation", () => ({
  useProactiveInitiation: () => null,
}));

vi.mock("@/lib/db", () => ({
  updateQuizStateDb: vi.fn(async () => {}),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/db/queries", () => ({
  fetchReaderLibraryDb,
}));

// Sidebar-стаб: только триггер «Библиотека» с контрактом data-library-trigger.
vi.mock("@/components/Sidebar", () => ({
  Sidebar: ({ onShowLibrary }: { onShowLibrary?: () => void }) => (
    <aside>
      <button
        type="button"
        data-library-trigger
        data-testid="sidebar-library"
        onClick={onShowLibrary}
      >
        Библиотека
      </button>
    </aside>
  ),
}));

// ReaderView-стаб: полноэкранная читалка с кнопкой закрытия.
vi.mock("@/components/reader/ReaderView", () => ({
  ReaderView: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="reader-view">
      <button type="button" aria-label="Назад" onClick={onClose} />
    </div>
  ),
}));

vi.mock("@/components/ChatHeader", () => ({ ChatHeader: () => null }));
vi.mock("@/components/ChatMessages", () => ({ ChatMessages: () => null }));
vi.mock("@/components/ChatInput", () => ({ ChatInput: () => null }));

import { ChatCard } from "@/components/ChatCard";

import type { ReaderLibraryItem } from "@/types/reader";

function libraryItem(overrides: Partial<ReaderLibraryItem> = {}): ReaderLibraryItem {
  return {
    id: "r1",
    title: "The Missing Letter",
    level: "A2",
    currentChapter: 2,
    chapterCount: 8,
    status: "active",
    updatedAt: "2026-10-24T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  fetchReaderLibraryDb.mockReset();
});

describe("ChatCard: библиотека (F7 view-swap)", () => {
  it("AC-F7-1: триггер Sidebar открывает библиотеку, Escape возвращает фокус на триггер", async () => {
    fetchReaderLibraryDb.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<ChatCard />);

    await user.click(screen.getByTestId("sidebar-library"));
    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "empty"),
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("reader-library")).toBeNull());
    expect(screen.getByTestId("sidebar-library")).toHaveFocus();
  });

  it("AC-F7-2: Continue открывает ReaderView, закрытие возвращает в библиотеку на строку книги", async () => {
    fetchReaderLibraryDb.mockResolvedValue([libraryItem()]);
    const user = userEvent.setup();
    render(<ChatCard />);

    await user.click(screen.getByTestId("sidebar-library"));
    const continueButton = await screen.findByRole("button", {
      name: "Продолжить: The Missing Letter",
    });
    expect(screen.getByText("Глава 2 из 8")).toBeInTheDocument();

    await user.click(continueButton);
    await waitFor(() => expect(screen.getByTestId("reader-view")).toBeInTheDocument());
    expect(screen.queryByTestId("reader-library")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Назад" }));
    await waitFor(() =>
      expect(screen.getByTestId("reader-library")).toHaveAttribute("data-state", "ready"),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Продолжить: The Missing Letter" })).toHaveFocus(),
    );
  });
});
