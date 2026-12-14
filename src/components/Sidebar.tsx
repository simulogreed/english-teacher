import { useState, useCallback, useEffect, useRef } from "react";
import { getChatGroup, getGroupLabel, type ChatGroup } from "@/types/chat";
import type { ChatMeta, Project } from "@/types/chat";
import { useStudentProfile } from "@/contexts/StudentProfileContext";
import { useModelContext } from "@/contexts/ModelContext";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { cn } from "@/lib/utils";

interface SidebarProps {
  chats: ChatMeta[];
  activeChatId: string | null;
  projects: Project[];
  onChatSelect: (id: string) => void;
  onNewChat: (projectId: string | null) => void;
  onRenameChat: (id: string, title: string) => void;
  onDeleteChat: (id: string) => void;
  onMoveChatToProject: (chatId: string, projectId: string | null) => void;
  onCreateProject: (name: string) => void;
  onRenameProject: (id: string, name: string) => void;
  onDeleteProject: (id: string) => void;
  onUpdateProjectPrompt: (id: string, prompt: string) => void;
  onShowVocabulary?: () => void;
  onShowExam?: () => void;
  onShowProfile?: () => void;
  onShowSettings?: () => void;
  /** Открывает библиотеку книг (F7) — фокус возвращается на этот триггер. */
  onShowLibrary?: () => void;
  collapsed?: boolean;
}

function ChatItemMenu({
  chat,
  projects,
  onRename,
  onDelete,
  onMoveToProject,
  onClose,
}: {
  chat: ChatMeta;
  projects: Project[];
  onRename: () => void;
  onDelete: () => void;
  onMoveToProject: (projectId: string | null) => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      className="absolute right-0 top-full mt-1 z-50 min-w-[180px] bg-white border border-[#e8e8e8] rounded-lg shadow-lg py-1"
    >
      <button
        onClick={(e) => {
          e.stopPropagation();
          onClose();
          onRename();
        }}
        className="w-full px-3 py-1.5 text-left text-[12px] text-[#1a1a18] hover:bg-[#f5f5f5] flex items-center gap-2"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#a0a09b"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
        Переименовать
      </button>

      <div className="border-t border-[#f0f0f0] my-1" />

      {projects.length > 0 ? (
        <>
          <div className="px-3 py-1 text-[10px] text-[#a0a09b] font-medium uppercase tracking-wider">
            Переместить в папку
          </div>
          {projects.map((project) => (
            <button
              key={project.id}
              onClick={(e) => {
                e.stopPropagation();
                onMoveToProject(project.id);
                onClose();
              }}
              className={`w-full px-3 py-1.5 text-left text-[12px] hover:bg-[#f5f5f5] flex items-center gap-2 ${
                chat.projectId === project.id ? "text-[#1a1a18] font-medium" : "text-[#6b6b67]"
              }`}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke={chat.projectId === project.id ? "#1a1a18" : "#a0a09b"}
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
              {project.name}
              {chat.projectId === project.id && (
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#1a1a18"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  className="ml-auto"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
          ))}
          {chat.projectId && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onMoveToProject(null);
                onClose();
              }}
              className="w-full px-3 py-1.5 text-left text-[12px] text-[#6b6b67] hover:bg-[#f5f5f5] flex items-center gap-2"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#a0a09b"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
              Убрать из папки
            </button>
          )}
        </>
      ) : (
        <div className="px-3 py-2 text-[11px] text-[#a0a09b]">Нет созданных папок</div>
      )}

      <div className="border-t border-[#f0f0f0] my-1" />

      <button
        onClick={(e) => {
          e.stopPropagation();
          onClose();
          onDelete();
        }}
        className="w-full px-3 py-1.5 text-left text-[12px] text-[#c0392b] hover:bg-[#fef5f4] flex items-center gap-2"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#c0392b"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </svg>
        Удалить
      </button>
    </div>
  );
}

function ChatItem({
  chat,
  isActive,
  onSelect,
  onRename,
  onDelete,
  projects,
  onMoveToProject,
}: {
  chat: ChatMeta;
  isActive: boolean;
  onSelect: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
  projects: Project[];
  onMoveToProject: (projectId: string | null) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(chat.title);
  const [showMenu, setShowMenu] = useState(false);

  const startRename = useCallback(() => {
    setEditTitle(chat.title);
    setIsEditing(true);
  }, [chat.title]);

  const saveEdit = useCallback(() => {
    if (editTitle.trim()) {
      onRename(editTitle.trim());
    }
    setIsEditing(false);
  }, [editTitle, onRename]);

  return (
    <div
      onClick={onSelect}
      className={`mx-1.5 my-[1px] px-3.5 py-1.5 rounded-lg cursor-pointer transition-colors group ${
        isActive ? "bg-[#f2f2f2]" : "hover:bg-[#f5f5f5]"
      }`}
    >
      {isEditing ? (
        <input
          type="text"
          value={editTitle}
          onChange={(e) => setEditTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") saveEdit();
            if (e.key === "Escape") setIsEditing(false);
          }}
          onBlur={saveEdit}
          autoFocus
          className="w-full bg-white border border-[#e8e8e8] rounded px-2 py-1 text-[13px] outline-none"
        />
      ) : (
        <div className="flex items-center gap-2">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#a0a09b"
            strokeWidth="2"
            strokeLinecap="round"
            className="shrink-0"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span
            className={`flex-1 text-[13px] truncate ${
              isActive ? "text-[#1a1a18] font-medium" : "text-[#6b6b67]"
            }`}
          >
            {chat.title}
          </span>
          <div className="relative">
            <button
              onClick={(e) => {
                e.stopPropagation();
                setShowMenu(!showMenu);
              }}
              className="opacity-0 group-hover:opacity-100 w-6 h-6 rounded hover:bg-[#ebebeb] flex items-center justify-center transition-opacity"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#a0a09b"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
            </button>
            {showMenu && (
              <ChatItemMenu
                chat={chat}
                projects={projects}
                onRename={startRename}
                onDelete={onDelete}
                onMoveToProject={onMoveToProject}
                onClose={() => setShowMenu(false)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectSection({
  project,
  chats,
  activeChatId,
  onChatSelect,
  onRenameChat,
  onDeleteChat,
  onMoveChatToProject,
  onRenameProject,
  onDeleteProject,
  onUpdateProjectPrompt,
  allProjects,
}: {
  project: Project;
  chats: ChatMeta[];
  activeChatId: string | null;
  onChatSelect: (id: string) => void;
  onRenameChat: (id: string, title: string) => void;
  onDeleteChat: (id: string) => void;
  onMoveChatToProject: (chatId: string, projectId: string | null) => void;
  onRenameProject: (id: string, name: string) => void;
  onDeleteProject: (id: string) => void;
  onUpdateProjectPrompt: (id: string, prompt: string) => void;
  allProjects: Project[];
}) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [editName, setEditName] = useState(project.name);
  const [isEditingPrompt, setIsEditingPrompt] = useState(false);
  const [editPrompt, setEditPrompt] = useState(project.customPrompt);

  const saveName = useCallback(() => {
    if (editName.trim()) {
      onRenameProject(project.id, editName.trim());
    }
    setIsEditingName(false);
  }, [editName, onRenameProject, project.id]);

  const savePrompt = useCallback(() => {
    onUpdateProjectPrompt(project.id, editPrompt);
    setIsEditingPrompt(false);
  }, [editPrompt, onUpdateProjectPrompt, project.id]);

  return (
    <div className="mb-1">
      <div className="mx-1.5 px-2 py-1.5 flex items-center gap-1.5 group/project">
        <button
          onClick={() => setIsCollapsed(!isCollapsed)}
          className="w-5 h-5 flex items-center justify-center text-[#a0a09b] hover:text-[#6b6b67] transition-colors"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            className={`transition-transform ${isCollapsed ? "" : "rotate-90"}`}
          >
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#6b6b67"
          strokeWidth="2"
          strokeLinecap="round"
          className="shrink-0"
        >
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
        {isEditingName ? (
          <input
            type="text"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveName();
              if (e.key === "Escape") setIsEditingName(false);
            }}
            onBlur={saveName}
            autoFocus
            className="flex-1 bg-white border border-[#e8e8e8] rounded px-1.5 py-0.5 text-[12px] outline-none"
          />
        ) : (
          <span className="flex-1 text-[12px] font-semibold text-[#1a1a18] truncate">
            {project.name}
          </span>
        )}
        <button
          onClick={() => {
            setEditPrompt(project.customPrompt);
            setIsEditingPrompt(true);
          }}
          className="opacity-0 group-hover/project:opacity-100 w-5 h-5 rounded hover:bg-[#ebebeb] flex items-center justify-center transition-opacity"
          title="Настроить промпт"
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#a0a09b"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            setEditName(project.name);
            setIsEditingName(true);
          }}
          className="opacity-0 group-hover/project:opacity-100 w-5 h-5 rounded hover:bg-[#ebebeb] flex items-center justify-center transition-opacity"
          title="Переименовать"
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#a0a09b"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
          </svg>
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onDeleteProject(project.id);
          }}
          className="opacity-0 group-hover/project:opacity-100 w-5 h-5 rounded hover:bg-[#fef5f4] flex items-center justify-center transition-opacity"
          title="Удалить проект"
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#c0392b"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          </svg>
        </button>
      </div>
      {project.customPrompt && !isEditingPrompt && !isCollapsed && (
        <div className="mx-4 mb-1 px-2 py-1 text-[10px] text-[#a0a09b] bg-[#fafafa] rounded border border-[#f0f0f0] line-clamp-2">
          {project.customPrompt}
        </div>
      )}
      {isEditingPrompt && (
        <div className="mx-4 mb-1.5 p-2 bg-[#fafafa] rounded-lg border border-[#e0e0e0]">
          <textarea
            value={editPrompt}
            onChange={(e) => setEditPrompt(e.target.value)}
            placeholder="Кастомный промпт для этого проекта..."
            rows={3}
            className="w-full bg-white border border-[#e8e8e8] rounded px-2 py-1.5 text-[11px] outline-none resize-none"
            autoFocus
          />
          <div className="flex justify-end gap-1.5 mt-1.5">
            <button
              onClick={() => setIsEditingPrompt(false)}
              className="px-2.5 py-1 text-[11px] text-[#6b6b67] hover:bg-[#f0f0f0] rounded"
            >
              Отмена
            </button>
            <button
              onClick={savePrompt}
              className="px-2.5 py-1 text-[11px] bg-[#1a1a1a] text-white rounded hover:bg-[#333]"
            >
              Сохранить
            </button>
          </div>
        </div>
      )}
      {!isCollapsed &&
        chats.map((chat) => (
          <ChatItem
            key={chat.id}
            chat={chat}
            isActive={activeChatId === chat.id}
            onSelect={() => onChatSelect(chat.id)}
            onRename={(title) => onRenameChat(chat.id, title)}
            onDelete={() => onDeleteChat(chat.id)}
            projects={allProjects}
            onMoveToProject={(projectId) => onMoveChatToProject(chat.id, projectId)}
          />
        ))}
    </div>
  );
}

export function Sidebar({
  chats,
  activeChatId,
  projects,
  onChatSelect,
  onNewChat,
  onRenameChat,
  onDeleteChat,
  onMoveChatToProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onUpdateProjectPrompt,
  onShowVocabulary,
  onShowExam,
  onShowProfile,
  onShowSettings,
  onShowLibrary,
  collapsed = false,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  /**
   * Подтверждение удаления вместо нативного window.confirm() (в Tauri на macOS
   * он не показывается и молча возвращает false — удаление не срабатывало).
   */
  const [pendingDelete, setPendingDelete] = useState<{
    kind: "chat" | "project";
    id: string;
    label: string;
  } | null>(null);

  const { profile } = useStudentProfile();
  const { health } = useModelContext();
  const modelState =
    health.ready === true
      ? "модель активна"
      : health.ready === false
        ? "модель недоступна"
        : "проверяем модель";

  const requestDeleteChat = useCallback(
    (id: string) => {
      const chat = chats.find((c) => c.id === id);
      setPendingDelete({ kind: "chat", id, label: chat?.title ?? "этот чат" });
    },
    [chats],
  );

  const requestDeleteProject = useCallback(
    (id: string) => {
      const project = projects.find((p) => p.id === id);
      setPendingDelete({ kind: "project", id, label: project?.name ?? "этот проект" });
    },
    [projects],
  );

  const confirmPendingDelete = useCallback(() => {
    if (!pendingDelete) return;
    if (pendingDelete.kind === "chat") {
      onDeleteChat(pendingDelete.id);
    } else {
      onDeleteProject(pendingDelete.id);
    }
    setPendingDelete(null);
  }, [pendingDelete, onDeleteChat, onDeleteProject]);

  const filteredChats = chats.filter((chat) =>
    chat.title.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const projectChats = (projectId: string | null) =>
    filteredChats.filter((chat) => chat.projectId === projectId);

  const handleCreateProject = useCallback(() => {
    if (newProjectName.trim()) {
      onCreateProject(newProjectName.trim());
      setNewProjectName("");
      setIsCreatingProject(false);
    }
  }, [newProjectName, onCreateProject]);

  if (collapsed) {
    return null;
  }

  return (
    <aside className="w-[260px] bg-white border-r border-[#ebebeb] flex flex-col shrink-0 overflow-hidden">
      {/* Header */}
      <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb]">
        <div className="flex items-center gap-2">
          <div className="w-[22px] h-[22px] bg-[#1a1a1a] rounded-md flex items-center justify-center shrink-0">
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#fff"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <path d="M12 3L3 9v12h6v-6h6v6h6V9z" />
            </svg>
          </div>
          <span className="font-semibold text-[14px] tracking-[-0.01em]">Kaginari</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setIsCreatingProject(true)}
            className="w-[28px] h-[28px] bg-transparent border border-[#ebebeb] rounded-lg cursor-pointer flex items-center justify-center text-[#888] hover:bg-[#f5f5f5] hover:border-[#ccc] transition-colors shrink-0"
            title="Новый проект"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
            </svg>
          </button>
          <button
            onClick={() => onNewChat(null)}
            className="w-[28px] h-[28px] bg-transparent border border-[#ebebeb] rounded-lg cursor-pointer flex items-center justify-center text-[#888] hover:bg-[#f5f5f5] hover:border-[#ccc] transition-colors shrink-0"
            title="Новый чат"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
      </div>

      {/* New Project Form */}
      {isCreatingProject && (
        <div className="px-3 py-2 border-b border-[#ebebeb] shrink-0">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              placeholder="Название проекта..."
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreateProject();
                if (e.key === "Escape") {
                  setIsCreatingProject(false);
                  setNewProjectName("");
                }
              }}
              autoFocus
              className="flex-1 bg-[#f5f5f5] border border-[#ebebeb] rounded-lg px-2.5 py-1.5 text-[12.5px] outline-none"
            />
            <button
              onClick={handleCreateProject}
              className="px-2 py-1.5 bg-[#1a1a1a] text-white text-[11px] rounded-lg hover:bg-[#333]"
            >
              OK
            </button>
          </div>
        </div>
      )}

      {/* Search */}
      <div className="px-3 py-2.5 border-b border-[#ebebeb] shrink-0">
        <div className="flex items-center gap-[7px] bg-[#f5f5f5] border border-[#ebebeb] rounded-lg px-2.5 py-1.5">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#a0a09b"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>
          <input
            type="text"
            placeholder="Поиск чатов…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="flex-1 border-none bg-transparent outline-none text-[12.5px] text-[#1a1a18] placeholder:text-[#a0a09b]"
          />
        </div>
      </div>

      {/* Chat List */}
      <div className="flex-1 overflow-y-auto py-2">
        {/* Projects */}
        {projects.map((project) => {
          const pChats = projectChats(project.id);
          if (searchQuery && pChats.length === 0) return null;
          return (
            <ProjectSection
              key={project.id}
              project={project}
              chats={pChats}
              activeChatId={activeChatId}
              onChatSelect={onChatSelect}
              onRenameChat={onRenameChat}
              onDeleteChat={requestDeleteChat}
              onMoveChatToProject={onMoveChatToProject}
              onRenameProject={onRenameProject}
              onDeleteProject={requestDeleteProject}
              onUpdateProjectPrompt={onUpdateProjectPrompt}
              allProjects={projects}
            />
          );
        })}

        {/* Unaffiliated chats (no project) */}
        {(() => {
          const unaffiliated = projectChats(null);
          if (unaffiliated.length === 0 && !searchQuery) return null;

          const grouped = unaffiliated.reduce(
            (acc, chat) => {
              const group = getChatGroup(chat.createdAt);
              if (!acc[group]) acc[group] = [];
              acc[group].push(chat);
              return acc;
            },
            {} as Record<ChatGroup, ChatMeta[]>,
          );

          return Object.entries(grouped).map(([group, items]) => (
            <div key={group} className="mb-1">
              <div className="px-4 py-2 text-[11px] font-medium text-[#a0a09b] tracking-[0.06em] uppercase">
                {getGroupLabel(group as ChatGroup)}
              </div>
              {items.map((chat) => (
                <ChatItem
                  key={chat.id}
                  chat={chat}
                  isActive={activeChatId === chat.id}
                  onSelect={() => onChatSelect(chat.id)}
                  onRename={(title) => onRenameChat(chat.id, title)}
                  onDelete={() => requestDeleteChat(chat.id)}
                  projects={projects}
                  onMoveToProject={(projectId) => onMoveChatToProject(chat.id, projectId)}
                />
              ))}
            </div>
          ));
        })()}
      </div>

      {/* Footer */}
      <div className="px-3 py-2.5 border-t border-[#ebebeb] shrink-0">
        {onShowVocabulary && (
          <button
            type="button"
            onClick={onShowVocabulary}
            className="group flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-secondary transition-colors duration-150 w-full mb-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
              className="shrink-0 text-secondary-foreground transition-colors group-hover:text-foreground group-focus-visible:text-foreground"
            >
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            </svg>
            <span className="text-[13px] font-medium text-foreground truncate text-left">
              Vocabulary
            </span>
          </button>
        )}
        {onShowLibrary && (
          <button
            type="button"
            onClick={onShowLibrary}
            data-library-trigger
            data-testid="sidebar-library"
            className="group flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-secondary transition-colors duration-150 w-full mb-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0 text-secondary-foreground transition-colors group-hover:text-foreground group-focus-visible:text-foreground"
            >
              <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
              <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
            </svg>
            <span className="text-[13px] font-medium text-foreground truncate text-left">
              Библиотека
            </span>
          </button>
        )}
        {onShowExam && (
          <button
            type="button"
            onClick={onShowExam}
            data-testid="sidebar-exam"
            className="group flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-secondary transition-colors duration-150 w-full mb-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
              className="shrink-0 text-secondary-foreground transition-colors group-hover:text-foreground group-focus-visible:text-foreground"
            >
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
              <polyline points="22 4 12 14.01 9 11.01" />
            </svg>
            <span className="text-[13px] font-medium text-foreground truncate text-left">
              Экзамен
            </span>
          </button>
        )}
        {onShowSettings && (
          <button
            type="button"
            onClick={onShowSettings}
            data-testid="sidebar-settings"
            aria-label={`Настройки — ${modelState}`}
            className="group flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-secondary transition-colors duration-150 w-full mb-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0 text-secondary-foreground transition-colors group-hover:text-foreground group-focus-visible:text-foreground"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span className="text-[13px] font-medium text-foreground truncate text-left">
              Настройки
            </span>
            <span
              aria-hidden="true"
              data-ready={health.ready === null ? "unknown" : String(health.ready)}
              className={cn(
                "w-1.5 h-1.5 rounded-full shrink-0 ml-auto",
                health.busyRestarting
                  ? "opacity-0"
                  : health.ready === true
                    ? "bg-emerald-500"
                    : health.ready === false
                      ? "bg-red-500"
                      : "bg-amber-500",
              )}
            />
          </button>
        )}
        <button
          type="button"
          onClick={onShowProfile}
          className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-secondary transition-colors w-full text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
        >
          <div className="w-[28px] h-[28px] bg-[#1a1a1a] rounded-full flex items-center justify-center text-[11px] font-semibold text-white shrink-0">
            {profile.initials}
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-medium truncate">{profile.name}</div>
            <div className="text-[11px] text-[#a0a09b]">Level {profile.cefr.current}</div>
          </div>
        </button>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={
          pendingDelete?.kind === "project"
            ? `Удалить проект «${pendingDelete.label}»?`
            : "Удалить чат?"
        }
        message={
          pendingDelete?.kind === "project"
            ? "Все чаты проекта будут удалены вместе с ним."
            : `«${pendingDelete?.label ?? ""}» будет удалён вместе с историей сообщений.`
        }
        confirmLabel="Удалить"
        onConfirm={confirmPendingDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </aside>
  );
}
