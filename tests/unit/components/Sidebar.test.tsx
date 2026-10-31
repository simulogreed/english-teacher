import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Sidebar } from "@/components/Sidebar";
import type { ChatMeta, Project } from "@/types/chat";

/**
 * Регрессия: удаление чата/проекта вешалось на нативный window.confirm(),
 * который в Tauri на macOS не показывается. Теперь подтверждение — внутренний
 * ConfirmDialog: удаление выполняется только после явного нажатия «Удалить».
 */

vi.mock("@/contexts/StudentProfileContext", () => ({
  useStudentProfile: () => ({
    profile: { initials: "AK", name: "Alex", cefr: { current: "B1" } },
  }),
}));

// Футер читает health модели (6px-точка на строке «Настройки»).
const modelHealth = vi.hoisted(() => ({
  ready: true as boolean | null,
  busyRestarting: false,
}));

vi.mock("@/contexts/ModelContext", () => ({
  useModelContext: () => ({
    selectedModelId: "qwen3-4b",
    health: {
      ready: modelHealth.ready,
      busyRestarting: modelHealth.busyRestarting,
      restartMessage: null,
    },
    restartLlm: vi.fn(),
  }),
}));

const iso = new Date().toISOString();

function chat(overrides: Partial<ChatMeta> = {}): ChatMeta {
  return {
    id: "c1",
    title: "Мой чат",
    createdAt: new Date(iso),
    updatedAt: new Date(iso),
    projectId: null,
    ...overrides,
  };
}

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: "p1",
    name: "Проект A",
    customPrompt: "",
    createdAt: new Date(iso),
    updatedAt: new Date(iso),
    ...overrides,
  };
}

function renderSidebar(props: {
  chats: ChatMeta[];
  projects?: Project[];
  onDeleteChat?: (id: string) => void;
  onDeleteProject?: (id: string) => void;
  onShowLibrary?: () => void;
}) {
  const onDeleteChat = props.onDeleteChat ?? vi.fn();
  const onDeleteProject = props.onDeleteProject ?? vi.fn();
  render(
    <Sidebar
      chats={props.chats}
      activeChatId={null}
      projects={props.projects ?? []}
      onChatSelect={vi.fn()}
      onNewChat={vi.fn()}
      onRenameChat={vi.fn()}
      onDeleteChat={onDeleteChat}
      onMoveChatToProject={vi.fn()}
      onCreateProject={vi.fn()}
      onRenameProject={vi.fn()}
      onDeleteProject={onDeleteProject}
      onUpdateProjectPrompt={vi.fn()}
      onShowLibrary={props.onShowLibrary}
    />,
  );
  return { onDeleteChat, onDeleteProject };
}

describe("Sidebar: подтверждение удаления", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("удаление чата спрашивает подтверждение и не удаляет до него", () => {
    const { onDeleteChat } = renderSidebar({ chats: [chat()] });

    // Открываем меню чата (кнопка с иконкой-карандашом) и жмём «Удалить».
    const menuButton = screen
      .getAllByRole("button")
      .find((b) => b.innerHTML.includes("M12 20h9") && !b.getAttribute("title"));
    expect(menuButton).toBeTruthy();
    fireEvent.click(menuButton!);
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));

    // Появился диалог, но удаление ещё не произошло.
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onDeleteChat).not.toHaveBeenCalled();

    // Подтверждаем — только теперь вызывается удаление с верным id.
    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Удалить")!,
    );
    expect(onDeleteChat).toHaveBeenCalledWith("c1");
  });

  it("отмена в диалоге не удаляет чат", () => {
    const { onDeleteChat } = renderSidebar({ chats: [chat()] });

    const menuButton = screen
      .getAllByRole("button")
      .find((b) => b.innerHTML.includes("M12 20h9") && !b.getAttribute("title"));
    fireEvent.click(menuButton!);
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));

    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Отмена")!,
    );

    expect(onDeleteChat).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("удаление проекта спрашивает подтверждение и удаляет после него", () => {
    const { onDeleteProject } = renderSidebar({
      chats: [],
      projects: [project()],
    });

    fireEvent.click(screen.getByTitle("Удалить проект"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Проект A");
    expect(onDeleteProject).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Удалить")!,
    );
    expect(onDeleteProject).toHaveBeenCalledWith("p1");
  });
});

/**
 * Компактный футер (F2): одна строка на пункт, без подложки под иконкой;
 * блок состояния модели уехал в настройки (F1); «Настройки» несёт 6px-точку
 * health; строка профиля — реальный <button>.
 */

function renderFooter() {
  const onShowVocabulary = vi.fn();
  const onShowExam = vi.fn();
  const onShowSettings = vi.fn();
  const onShowProfile = vi.fn();
  const utils = render(
    <Sidebar
      chats={[]}
      activeChatId={null}
      projects={[]}
      onChatSelect={vi.fn()}
      onNewChat={vi.fn()}
      onRenameChat={vi.fn()}
      onDeleteChat={vi.fn()}
      onMoveChatToProject={vi.fn()}
      onCreateProject={vi.fn()}
      onRenameProject={vi.fn()}
      onDeleteProject={vi.fn()}
      onUpdateProjectPrompt={vi.fn()}
      onShowVocabulary={onShowVocabulary}
      onShowExam={onShowExam}
      onShowSettings={onShowSettings}
      onShowProfile={onShowProfile}
    />,
  );
  return { ...utils, onShowVocabulary, onShowExam, onShowSettings, onShowProfile };
}

describe("Sidebar: компактный футер", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modelHealth.ready = true;
    modelHealth.busyRestarting = false;
  });

  it("AC-2: в футере нет блока состояния модели, а строка «Настройки» кликабельна", () => {
    const { onShowSettings } = renderFooter();

    expect(screen.queryByTestId("llm-status-bar")).toBeNull();
    const settings = screen.getByTestId("sidebar-settings");
    expect(settings.tagName).toBe("BUTTON");

    fireEvent.click(settings);
    expect(onShowSettings).toHaveBeenCalledTimes(1);
  });

  it("AC-2: строка «Настройки» активируется с клавиатуры (Enter)", async () => {
    const user = userEvent.setup();
    const { onShowSettings } = renderFooter();

    screen.getByTestId("sidebar-settings").focus();
    await user.keyboard("{Enter}");

    expect(onShowSettings).toHaveBeenCalledTimes(1);
  });

  it("AC-5: все строки футера — настоящие <button>", () => {
    renderFooter();

    expect(screen.getByRole("button", { name: "Vocabulary" }).tagName).toBe("BUTTON");
    expect(screen.getByRole("button", { name: "Экзамен" }).tagName).toBe("BUTTON");
    expect(screen.getByTestId("sidebar-settings").tagName).toBe("BUTTON");

    const profileButton = screen.getByRole("button", { name: /Alex/ });
    expect(profileButton.tagName).toBe("BUTTON");
    expect(profileButton).toHaveAccessibleName(/Level B1/);
  });

  it("AC-1: в футере нет подписей-подзаголовков («Локальная модель» и т.п.)", () => {
    renderFooter();

    expect(screen.queryByText("Локальная модель")).toBeNull();
    expect(screen.queryByText("Word collections")).toBeNull();
    expect(screen.queryByText("История тестов")).toBeNull();
  });

  it("AC-6: точка состояния модели — цвет по health.ready", () => {
    const cases = [
      [true, "bg-emerald-500"],
      [false, "bg-red-500"],
      [null, "bg-amber-500"],
    ] as const;

    for (const [ready, expected] of cases) {
      modelHealth.ready = ready;
      const { container, unmount } = renderFooter();
      const dot = container.querySelector("[data-ready]");
      expect(dot).not.toBeNull();
      expect(dot!.className).toContain(expected);
      unmount();
    }
  });

  it("AC-6: во время перезапуска точка скрыта, но остаётся в макете", () => {
    modelHealth.ready = true;
    modelHealth.busyRestarting = true;
    const { container } = renderFooter();

    const dot = container.querySelector("[data-ready]");
    expect(dot).not.toBeNull();
    expect(dot!.className).toContain("opacity-0");
  });

  it("AC-6: точка неинтерактивна, без собственного имени; имя строки несёт состояние", () => {
    modelHealth.ready = false;
    const { container } = renderFooter();

    const dot = container.querySelector("[data-ready]")!;
    expect(dot.getAttribute("aria-hidden")).toBe("true");
    expect(dot).not.toHaveAttribute("role");
    expect(dot).not.toHaveAttribute("aria-label");
    expect(dot.getAttribute("onclick")).toBeNull();

    expect(screen.getByTestId("sidebar-settings")).toHaveAccessibleName(/Настройки/);
    expect(screen.getByTestId("sidebar-settings")).toHaveAccessibleName(/недоступна/);
  });
});

describe("Sidebar: пункт «Библиотека» (F7, AC-F7-1)", () => {
  it("кнопка «Библиотека» в футере зовёт onShowLibrary и несёт data-library-trigger", async () => {
    const onShowLibrary = vi.fn();
    renderSidebar({ chats: [chat()], onShowLibrary });

    const button = screen.getByTestId("sidebar-library");
    expect(button).toHaveTextContent("Библиотека");
    // Контракт возврата фокуса: ChatCard ищет триггер по этому атрибуту.
    expect(button).toHaveAttribute("data-library-trigger");

    await userEvent.click(button);
    expect(onShowLibrary).toHaveBeenCalledTimes(1);
  });

  it("без onShowLibrary кнопки нет — библиотека недоступна", () => {
    renderSidebar({ chats: [chat()] });
    expect(screen.queryByTestId("sidebar-library")).toBeNull();
  });
});
