import { beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// ─────────────────────────────────────────────────────────────────────────────
// Переключение представлений ChatCard должно вести себя как смена окон в
// десктопном приложении: выбор чата / новый чат закрывают настройки, словарь,
// экзамен и профиль — оверлей не остаётся наслаиваться на чат (баг: после
// настроек клик по чату в сайдбаре не убирал SettingsPage).
// ─────────────────────────────────────────────────────────────────────────────

// Офлайн-баннер ChatCard — второй вход в перезапуск модели (AC-8): он живёт
// в карточке чата, а не в настройках, и должен работать независимо от них.
const model = vi.hoisted(() => ({
  ready: true as boolean | null,
  busyRestarting: false,
  restartMessage: null as string | null,
  restartLlm: vi.fn(async () => {}),
}));

vi.mock("@/contexts/ModelContext", () => ({
  useModelContext: () => ({
    selectedModelId: "local",
    health: {
      ready: model.ready,
      busyRestarting: model.busyRestarting,
      restartMessage: model.restartMessage,
    },
    restartLlm: model.restartLlm,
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

vi.mock("@/hooks/useChats", async () => {
  const { useSyncExternalStore } = await import("react");

  const chats = [
    {
      id: "chat-roadmap",
      title: "Roadmap plan",
      createdAt: new Date(),
      updatedAt: new Date(),
      projectId: null,
      messages: [{ id: "m1", role: "assistant" }],
      quizState: null,
    },
    {
      id: "chat-other",
      title: "Другой чат",
      createdAt: new Date(),
      updatedAt: new Date(),
      projectId: null,
      messages: [],
      quizState: null,
    },
  ];

  const state = { activeChatId: "chat-other" as string | null, loaded: false };
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };
  const snapshot = () =>
    `${state.activeChatId}|${state.loaded}|${chats.map((c) => c.messages.length).join(",")}`;

  // Асинхронная загрузка хранилища, как у настоящего useChats (isLoaded)
  setTimeout(() => {
    state.loaded = true;
    emit();
  }, 0);

  return {
    useChats: () => {
      useSyncExternalStore(subscribe, snapshot);
      return {
        chats,
        activeChatId: state.activeChatId,
        setActiveChatId: (id: string) => {
          state.activeChatId = id;
          emit();
        },
        createChat: (projectId: string | null) => {
          const id = `chat-new-${chats.length + 1}`;
          chats.push({
            id,
            title: "Новый чат",
            createdAt: new Date(),
            updatedAt: new Date(),
            projectId,
            messages: [],
            quizState: null,
          });
          state.activeChatId = id;
          emit();
          return id;
        },
        updateChatMessages: (id: string, messages: unknown[]) => {
          const chat = chats.find((c) => c.id === id);
          if (chat) {
            chat.messages = messages;
            emit();
          }
        },
        renameChat: () => {},
        deleteChat: async () => {},
        isLoaded: state.loaded,
        getDraft: () => "",
        setDraft: () => {},
        setProjectForChat: () => {},
        waitForChatDb: async () => {},
      };
    },
  };
});

/**
 * Связка F7/AC-12: чат получает `onRecallWord` от профиля. Если этот параметр
 * исчезнет, все юнит-тесты детектора и БД останутся зелёными, а слово в живом
 * приложении перестанет возвращаться в речь — фича умрёт молча.
 */
const chat = vi.hoisted(() => ({ options: null as null | Record<string, unknown> }));
const profileSync = vi.hoisted(() => ({ touchRecall: vi.fn() }));

vi.mock("@/hooks/useTeacherChat", async () => {
  const { useSyncExternalStore } = await import("react");

  const state = { messages: [] as unknown[], input: "" };
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };
  const snapshot = () => `${state.messages.length}|${state.input}`;

  return {
    useTeacherChat: (options: Record<string, unknown>) => {
      chat.options = options;
      useSyncExternalStore(subscribe, snapshot);
      return {
        messages: state.messages,
        input: state.input,
        setInput: (v: string) => {
          state.input = v;
          emit();
        },
        sendMessage: () => {},
        sendDirectMessage: () => {},
        attachments: [],
        attachmentError: null,
        attachmentsBusy: false,
        addAttachments: () => {},
        removeLastAttachment: () => {},
        clearAttachments: () => {},
        isLoading: false,
        stop: () => {},
        clear: () => {
          state.messages = [];
          emit();
        },
        setMessages: (m: unknown[]) => {
          state.messages = m;
          emit();
        },
        activeQuiz: null,
        completedQuizStates: [],
        handleQuizComplete: () => {},
        discardQuiz: () => {},
        submitQuizAnswer: () => {},
        advanceQuizQuestion: () => {},
        restartQuiz: () => {},
        isInputBlocked: false,
        flushQuizState: () => {},
      };
    },
  };
});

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

vi.mock("@/hooks/useRoadmap", () => ({
  useRoadmap: () => ({
    getRoadmapForChat: () => null,
    createRoadmap: vi.fn(),
    getActiveUnit: () => null,
    advanceToNextUnit: vi.fn(() => null),
    advanceIntroUnit: vi.fn(() => null),
    deleteRoadmap: vi.fn(),
    getRoadmapContext: () => null,
  }),
}));

vi.mock("@/hooks/useProfileSync", () => ({
  useProfileSync: () => ({
    markTopicStarted: vi.fn(),
    markQuizResult: vi.fn(async () => {}),
    markTopicCompletedFromRoadmap: vi.fn(async () => {}),
    markDayActive: vi.fn(),
    getProfileContext: vi.fn(async () => ""),
    touchRecall: profileSync.touchRecall,
  }),
}));

vi.mock("@/lib/llm/client", () => ({
  llmGenerateObject: vi.fn(async () => ({})),
}));

vi.mock("@/lib/db", () => ({
  updateQuizStateDb: vi.fn(async () => {}),
}));

// Тяжёлые дочерние представления заменяем маркерами — тестируем переключение,
// а не их внутренности (для них есть собственные тесты).
vi.mock("@/components/settings/SettingsPage", () => ({
  SettingsPage: () => <div data-testid="settings-view">Настройки</div>,
}));
vi.mock("@/components/vocabulary/VocabularyDashboard", () => ({
  VocabularyDashboard: () => <div data-testid="vocab-view">Словарь</div>,
}));
vi.mock("@/components/exam/ExamDashboard", () => ({
  ExamDashboard: () => <div data-testid="exam-view">Экзамен</div>,
}));
vi.mock("@/components/profile/StudentProfileView", () => ({
  StudentProfileView: () => <div data-testid="profile-view">Профиль</div>,
}));
vi.mock("@/components/roleplay/RoleplayChat", () => ({
  RoleplayChat: () => <div data-testid="roleplay-view" />,
}));
vi.mock("@/components/ChatHeader", () => ({
  ChatHeader: () => <div data-testid="chat-header" />,
}));
vi.mock("@/components/ChatMessages", () => ({
  ChatMessages: ({
    messages,
    onOpenReader,
  }: {
    messages: unknown[];
    onOpenReader?: (readerId: string) => void;
  }) => (
    <div data-testid="chat-messages">
      {messages.length}
      <button type="button" data-reader-trigger="r1" onClick={() => onOpenReader?.("r1")}>
        Open reader
      </button>
    </div>
  ),
}));
vi.mock("@/components/reader/ReaderView", () => ({
  ReaderView: ({ readerId, onClose }: { readerId: string; onClose: () => void }) => (
    <div data-testid="reader-view">
      <span>{readerId}</span>
      <button type="button" onClick={onClose}>
        Назад
      </button>
    </div>
  ),
}));
vi.mock("@/components/ChatInput", () => ({
  ChatInput: () => <div data-testid="chat-input" />,
}));
vi.mock("@/components/PersonalizedEmptyState", () => ({
  PersonalizedEmptyState: () => <div data-testid="empty-state" />,
}));

import { ChatCard } from "@/components/ChatCard";

describe("ChatCard: переключение представлений как окон десктоп-приложения", () => {
  it("выбор чата в сайдбаре закрывает открытые настройки и показывает чат", async () => {
    const user = userEvent.setup();
    render(<ChatCard />);

    // Ждём загрузки хранилища чатов
    await waitFor(() => {
      expect(screen.getByTestId("chat-messages")).toBeInTheDocument();
    });

    // Открываем настройки — чат скрывается
    await user.click(screen.getByTestId("sidebar-settings"));
    expect(screen.getByTestId("settings-view")).toBeInTheDocument();
    expect(screen.queryByTestId("chat-messages")).not.toBeInTheDocument();

    // Выбираем чат — настройки закрываются, чат отображается (регрессия бага)
    await user.click(screen.getByText("Roadmap plan"));
    expect(screen.queryByTestId("settings-view")).not.toBeInTheDocument();
    expect(screen.getByTestId("chat-messages")).toBeInTheDocument();
    expect(screen.getByTestId("chat-messages")).toHaveTextContent("1");
  });

  it("кнопка нового чата закрывает открытые настройки", async () => {
    const user = userEvent.setup();
    render(<ChatCard />);

    await waitFor(() => {
      expect(screen.getByTestId("chat-messages")).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("sidebar-settings"));
    expect(screen.getByTestId("settings-view")).toBeInTheDocument();

    await user.click(screen.getByTitle("Новый чат"));
    expect(screen.queryByTestId("settings-view")).not.toBeInTheDocument();
    expect(screen.getByTestId("chat-header")).toBeInTheDocument();
  });

  it("открытие словаря заменяет экзамен, а не наслаивается на него", async () => {
    const user = userEvent.setup();
    render(<ChatCard />);

    await waitFor(() => {
      expect(screen.getByTestId("chat-messages")).toBeInTheDocument();
    });

    await user.click(screen.getByText("Экзамен"));
    expect(screen.getByTestId("exam-view")).toBeInTheDocument();

    await user.click(screen.getByText("Vocabulary"));
    expect(screen.queryByTestId("exam-view")).not.toBeInTheDocument();
    expect(screen.getByTestId("vocab-view")).toBeInTheDocument();
  });
});

/**
 * Офлайн-баннер ChatCard (AC-8): второй вход в запуск модели. Живёт над
 * содержимым карточки, а не внутри SettingsPage, поэтому перенос блока
 * состояния модели в настройки (F1) не должен был его тронуть.
 */
describe("ChatCard: офлайн-баннер модели", () => {
  beforeEach(() => {
    model.ready = true;
    model.busyRestarting = false;
    model.restartMessage = null;
    model.restartLlm.mockClear();
  });

  it("при ready=false баннер отрисован, а чат остаётся рабочим", async () => {
    model.ready = false;
    render(<ChatCard />);
    await waitFor(() => expect(screen.getByTestId("chat-messages")).toBeInTheDocument());

    const banner = screen.getByTestId("model-offline-banner");
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveAttribute("role", "status");
    expect(banner).toHaveTextContent("Локальная модель недоступна");
    // Баннер не блокирует чат: сообщения и ввод на месте.
    expect(screen.getByTestId("chat-input")).toBeInTheDocument();
  });

  it("баннер не рисуется, когда модель отвечает", async () => {
    render(<ChatCard />);
    await waitFor(() => expect(screen.getByTestId("chat-messages")).toBeInTheDocument());

    expect(screen.queryByTestId("model-offline-banner")).toBeNull();
  });

  it("клик по «Запустить модель» вызывает restartLlm", async () => {
    model.ready = false;
    const user = userEvent.setup();
    render(<ChatCard />);
    await waitFor(() => expect(screen.getByTestId("model-offline-banner")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Запустить модель" }));

    expect(model.restartLlm).toHaveBeenCalledTimes(1);
  });

  it("во время перезапуска кнопка баннера заблокирована и показывает прогресс", async () => {
    model.ready = false;
    model.busyRestarting = true;
    model.restartMessage = "Загружаем модель…";
    render(<ChatCard />);
    await waitFor(() => expect(screen.getByTestId("model-offline-banner")).toBeInTheDocument());

    const button = screen.getByRole("button", { name: /Загружаем модель/ });
    expect(button).toBeDisabled();
    // Второй клик во время перезапуска не запускает новый запрос.
    fireEvent.click(button);
    expect(model.restartLlm).not.toHaveBeenCalled();
  });

  it("баннер работает независимо от открытого экрана настроек", async () => {
    model.ready = false;
    const user = userEvent.setup();
    render(<ChatCard />);
    await waitFor(() => expect(screen.getByTestId("chat-messages")).toBeInTheDocument());

    await user.click(screen.getByTestId("sidebar-settings"));
    expect(screen.getByTestId("settings-view")).toBeInTheDocument();

    // Баннер — не часть экрана настроек: переезд статуса в настройки (F1)
    // не должен был унести второй вход в перезапуск.
    const banner = screen.getByTestId("model-offline-banner");
    expect(screen.getByTestId("settings-view")).not.toContainElement(banner);

    await user.click(screen.getByRole("button", { name: "Запустить модель" }));
    expect(model.restartLlm).toHaveBeenCalledTimes(1);
  });
});

/**
 * Связка F7 (AC-12, первая половина) на экране чата: `onRecallWord`, который
 * чат отдаёт детектору возвращённого слова, — это `touchRecall` профиля.
 * Без этой строки весь остальной набор тестов остаётся зелёным, а слово в
 * живом приложении не доезжает до прогресса повторения.
 */
describe("ChatCard: возвращённое в речь слово доходит до прогресса", () => {
  beforeEach(() => {
    chat.options = null;
    profileSync.touchRecall.mockClear();
  });

  it("onRecallWord чата — это touchRecall профиля: удар доходит до SM-2", async () => {
    render(<ChatCard />);
    await waitFor(() => expect(screen.getByTestId("chat-messages")).toBeInTheDocument());

    const onRecallWord = chat.options?.onRecallWord as
      ((hit: { word: string; cefrLevel: string; rating: string }) => void) | undefined;
    expect(typeof onRecallWord).toBe("function");

    onRecallWord?.({ word: "commit", cefrLevel: "B1", rating: "good" });

    expect(profileSync.touchRecall).toHaveBeenCalledWith({
      word: "commit",
      cefrLevel: "B1",
      rating: "good",
    });
  });
});

/**
 * F5 / AC-F5-1: CTA карточки книги открывает полноэкранную ReaderView через
 * view-swap (чат скрыт), а закрытие возвращает фокус на тот же триггер.
 */
describe("ChatCard: ReaderView через view-swap", () => {
  it("CTA открывает читалку, back возвращает фокус на триггер", async () => {
    const user = userEvent.setup();
    render(<ChatCard />);
    await waitFor(() => expect(screen.getByTestId("chat-messages")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Open reader" }));

    expect(screen.getByTestId("reader-view")).toHaveTextContent("r1");
    expect(screen.queryByTestId("chat-messages")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Назад" }));

    expect(screen.queryByTestId("reader-view")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Open reader" })).toHaveFocus());
  });
});

/**
 * Регресс двойного скролла: корень чата не задаёт высоту сам (h-full берёт её
 * у #root) и обрезает overflow. С `h-screen` документ получал собственную
 * высоту и поверх него появлялся второй вертикальный скролл.
 */
describe("ChatCard: один скролл на приложение", () => {
  it("корень занимает высоту #root и обрезает overflow", () => {
    const { container } = render(<ChatCard />);

    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveClass("h-full", "w-full", "overflow-hidden");
    expect(root).not.toHaveClass("h-screen");
  });
});
