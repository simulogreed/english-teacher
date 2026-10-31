import { useState, useCallback, useEffect, useRef } from "react";
import type { Chat } from "@/types/chat";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";
import {
  fetchChats,
  createChatDb,
  updateChatMessagesDb,
  renameChatDb,
  deleteChatDb,
  setChatProjectDb,
  LOCAL_USER_ID,
} from "@/lib/db";
import { fetchRoadmaps, deleteRoadmapDb } from "@/lib/db";
import { logger } from "@/lib/logger";

const STORAGE_KEY = "kaginari_chats";
const ACTIVE_CHAT_KEY = "kaginari_active_chat";
const DELETED_CHATS_KEY = "kaginari_deleted_chats";
/** Ключ useRoadmap (дублируется здесь для разовой зачистки старых данных). */
const ROADMAPS_STORAGE_KEY = "kaginari_roadmaps";
/** Одноразовая зачистка старых чатов (запрос пользователя 2026-10-19). */
const LEGACY_WIPE_KEY = "kaginari_chats_wipe_v1";

function generateId(): string {
  return crypto.randomUUID();
}

function generateTitle(messages: ChoreographerMessage[]): string {
  if (messages.length === 0) return "Новый чат";

  const firstUserMessage = messages.find((m) => m.role === "user");
  if (!firstUserMessage) return "Новый чат";

  const textContent = firstUserMessage.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { type: "text"; text: string }).text)
    .join("");

  const text = textContent || "Новый чат";

  // Служебная команда приложения (metadata.source === "app") титулом не
  // становится: вместо «Напиши краткое введение по теме "…"» берём саму тему.
  const meta = firstUserMessage.metadata as { source?: string } | undefined;
  if (meta?.source === "app") {
    const topicMatch = text.match(/темы "([^"]+)"/);
    const topic = topicMatch?.[1].split(":")[0].trim();
    if (topic) return topic.length > 30 ? topic.substring(0, 30) + "..." : topic;
    return "Новый чат";
  }

  const words = text.trim().split(/\s+/);
  const title = words.slice(0, 5).join(" ");
  return title.length > 30 ? title.substring(0, 30) + "..." : title;
}

/** Отложенная запись сообщений одного чата, ждущая дебаунс-флаша в БД. */
type PendingDbUpdate = { messages: ChoreographerMessage[]; title: string };

function parseDate(dateStr: string): Date {
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? new Date() : d;
}

function formatDate(date: Date): string {
  if (!(date instanceof Date) || isNaN(date.getTime())) return new Date().toISOString();
  return date.toISOString();
}

const UNTITLED_TITLES = new Set(["Новый чат", "New Chat"]);

/** У чата ещё нет осмысленного названия — его можно перегенерировать/залечить. */
function isUntitled(title: string): boolean {
  return UNTITLED_TITLES.has(title);
}

function loadChatsFromStorage(): Chat[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];

    const data = JSON.parse(stored) as Chat[];
    return data.map((chat) => ({
      ...chat,
      projectId: chat.projectId ?? null,
      createdAt: parseDate(chat.createdAt as unknown as string),
      updatedAt: parseDate(chat.updatedAt as unknown as string),
    }));
  } catch {
    return [];
  }
}

function saveChatsToStorage(chats: Chat[]): void {
  try {
    const toSave = chats.map((chat) => ({
      ...chat,
      createdAt: formatDate(chat.createdAt),
      updatedAt: formatDate(chat.updatedAt),
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
  } catch (err) {
    logger.error("useChats", "Failed to save chats to localStorage", String(err));
  }
}

/** Нужна ли одноразовая зачистка старых чатов (см. LEGACY_WIPE_KEY). */
function needsLegacyWipe(): boolean {
  try {
    return !localStorage.getItem(LEGACY_WIPE_KEY);
  } catch {
    return false;
  }
}

/**
 * Одноразовая зачистка старых чатов: localStorage + SQLite + планы этих
 * чатов. Флаг ставится синхронно до await'ов, чтобы двойной монтаж эффекта
 * (React StrictMode) не запустил зачистку дважды. Тумбстоуны в
 * DELETED_CHATS_KEY не дают удалённым строкам БД воскреснуть при merge,
 * даже если очистка SQLite задержалась или не удалась.
 */
function performLegacyWipe(dbChats: Chat[]): void {
  try {
    localStorage.setItem(LEGACY_WIPE_KEY, "1");
  } catch {
    // localStorage недоступен — зачистку не запускаем повторно на каждом старте.
  }
  const local = loadChatsFromStorage();
  const ids = new Set<string>([...dbChats.map((c) => c.id), ...local.map((c) => c.id)]);

  try {
    const deletedRaw = localStorage.getItem(DELETED_CHATS_KEY);
    const deleted = deletedRaw ? new Set<string>(JSON.parse(deletedRaw)) : new Set<string>();
    for (const id of ids) deleted.add(id);
    localStorage.setItem(DELETED_CHATS_KEY, JSON.stringify([...deleted]));
  } catch (err) {
    logger.warn("useChats", "wipe: не удалось записать маркеры удалённых чатов", String(err));
  }

  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(ACTIVE_CHAT_KEY);
    localStorage.removeItem(ROADMAPS_STORAGE_KEY);
  } catch (err) {
    logger.warn("useChats", "wipe: не удалось очистить localStorage", String(err));
  }

  void (async () => {
    try {
      await Promise.allSettled([...ids].map((id) => deleteChatDb(id)));
      const roadmaps = await fetchRoadmaps(LOCAL_USER_ID);
      await Promise.allSettled(roadmaps.map((r) => deleteRoadmapDb(r.id)));
    } catch (err) {
      logger.warn(
        "useChats",
        "wipe: очистка SQLite не удалась (тумбстоуны не дадут чатам вернуться)",
        String(err),
      );
    }
  })();

  logger.info("useChats", `Одноразовая зачистка: удалено старых чатов — ${ids.size}`);
}

export function useChats() {
  const userId = LOCAL_USER_ID;
  const [chats, setChats] = useState<Chat[]>([]);
  /**
   * Зеркало chats для синхронных вычислений: апдейтер setChats выполняется
   * React'ом после вызова, и данные, прочитанные из замыкания сразу после
   * setChats, ещё не обновлены (см. updateChatMessages).
   */
  const chatsRef = useRef<Chat[]>(chats);
  chatsRef.current = chats;
  const [activeChatId, setActiveChatId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_CHAT_KEY) || null;
    } catch {
      return null;
    }
  });
  const [isLoaded, setIsLoaded] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Очередь отложенных записей: по одной записи на чат. Раньше здесь был один
  // глобальный слот — сообщения чата B затирали неотфильтрованные сообщения
  // чата A, и история A пропадала из SQLite (при перезапуске строка БД
  // побеждает localStorage).
  const pendingDbUpdatesRef = useRef<Map<string, PendingDbUpdate>>(new Map());
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatDbReadyRef = useRef<Map<string, Promise<void>>>(new Map());

  /** Сбрасывает ВСЕ отложенные записи в БД: и по таймеру, и при unmount. */
  const flushPendingDbUpdates = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const pending = pendingDbUpdatesRef.current;
    if (pending.size === 0) return;

    // Текущие ID чатов — отсекаем записи для удалённых чатов
    const currentChatIds = new Set(chatsRef.current.map((c) => c.id));

    const entries = [...pending.entries()];
    pending.clear();
    for (const [chatId, { messages, title }] of entries) {
      if (!currentChatIds.has(chatId)) {
        logger.info("useChats", `Skipping DB update for deleted chat ${chatId}`);
        continue;
      }
      updateChatMessagesDb(chatId, messages, title).catch((err: unknown) => {
        logger.error("useChats", `updateChatMessagesDb failed for chat ${chatId}`, String(err));
      });
    }
  }, []);

  // Persist activeChatId to localStorage
  useEffect(() => {
    logger.info("useChats", `activeChatId changed: ${activeChatId}`);
    if (activeChatId) {
      try {
        localStorage.setItem(ACTIVE_CHAT_KEY, activeChatId);
      } catch {
        /* storage unavailable — non-fatal */
      }
    }
  }, [activeChatId]);

  // Initial load from Supabase, fallback to localStorage
  useEffect(() => {
    if (needsLegacyWipe()) {
      // Одноразовая зачистка старых чатов (см. performLegacyWipe): выполняется
      // до обычной загрузки и оставляет приложение с пустым списком. Для БД
      // строки зачитываются сначала — иначе их id нечем удалить в SQLite.
      const finishWipe = () => {
        setChats([]);
        setActiveChatId(null);
        setIsLoaded(true);
      };
      if (!userId) {
        performLegacyWipe([]);
        finishWipe();
        return;
      }
      fetchChats(userId)
        .then((data) => {
          performLegacyWipe(data);
          finishWipe();
        })
        .catch(() => {
          performLegacyWipe([]);
          finishWipe();
        });
      return;
    }

    if (!userId) {
      const loaded = loadChatsFromStorage();
      setChats(loaded);
      if (loaded.length > 0) {
        setActiveChatId((prev) => {
          if (prev && loaded.some((c) => c.id === prev)) return prev;
          return loaded[0].id;
        });
      }
      setIsLoaded(true);
      return;
    }

    fetchChats(userId)
      .then((data) => {
        logger.info("useChats", `fetchChats returned ${data.length} chats from DB`);
        // Merge DB chats with localStorage: DB chats win by id, local chats not in DB preserved
        // Исключаем чаты, помеченные как удалённые (DELETED_CHATS_KEY)
        const local = loadChatsFromStorage();
        const deletedRaw = localStorage.getItem(DELETED_CHATS_KEY);
        const deletedChats = deletedRaw
          ? new Set<string>(JSON.parse(deletedRaw))
          : new Set<string>();

        const merged = new Map<string, Chat>();
        // DB chats first, but skip if marked as deleted
        for (const c of data) {
          if (!deletedChats.has(c.id)) {
            merged.set(c.id, c);
          }
        }
        // Local chats not in DB, but skip if marked as deleted
        for (const c of local) {
          if (deletedChats.has(c.id)) continue;
          const fromDb = merged.get(c.id);
          if (!fromDb) {
            merged.set(c.id, c);
            continue;
          }
          // Строка БД с «сырым» названием не затирает живой титул из
          // localStorage: старые записи уходили с «Новый чат» (баг
          // в updateChatMessages), и перезапуск сбрасывал переименования.
          if (isUntitled(fromDb.title) && !isUntitled(c.title)) {
            merged.set(c.id, { ...fromDb, title: c.title });
          }
        }

        // Очистка маркеров удалённых чатов: если чата уже нет ни в БД, ни в localStorage — маркер можно удалить
        const allExisting = new Set([...merged.keys()]);
        let deletedChanged = false;
        for (const id of deletedChats) {
          if (!allExisting.has(id)) {
            deletedChats.delete(id);
            deletedChanged = true;
          }
        }
        if (deletedChanged) {
          try {
            localStorage.setItem(DELETED_CHATS_KEY, JSON.stringify([...deletedChats]));
          } catch (err) {
            logger.warn("useChats", "Failed to cleanup deleted chats markers", String(err));
          }
        }

        const mergedArr = [...merged.values()];
        logger.info(
          "useChats",
          `Merged ${data.length} DB + ${local.length} local = ${mergedArr.length} total chats (${deletedChats.size} deleted skipped)`,
        );
        setChats(mergedArr);
        setActiveChatId((prev) => {
          if (prev && mergedArr.some((c) => c.id === prev)) return prev;
          if (mergedArr.length > 0) return mergedArr[0].id;
          return null;
        });
        setIsLoaded(true);
      })
      .catch(() => {
        const loaded = loadChatsFromStorage();
        // При ошибке загрузки из БД тоже учитываем маркеры удалённых
        const deletedRaw = localStorage.getItem(DELETED_CHATS_KEY);
        const deletedChats = deletedRaw
          ? new Set<string>(JSON.parse(deletedRaw))
          : new Set<string>();
        const filtered = loaded.filter((c) => !deletedChats.has(c.id));
        setChats(filtered);
        if (filtered.length > 0) {
          setActiveChatId((prev) => {
            if (prev && filtered.some((c) => c.id === prev)) return prev;
            return filtered[0].id;
          });
        }
        setIsLoaded(true);
      });
  }, [userId]);

  // Persist to localStorage (Supabase writes happen inline)
  useEffect(() => {
    if (isLoaded) {
      saveChatsToStorage(chats);
    }
  }, [chats, isLoaded]);

  // Flush pending DB updates on unmount
  useEffect(() => {
    return () => {
      flushPendingDbUpdates();
    };
  }, [flushPendingDbUpdates]);

  const createChat = useCallback(
    (projectId: string | null = null) => {
      const newChat: Chat = {
        id: generateId(),
        title: "Новый чат",
        createdAt: new Date(),
        updatedAt: new Date(),
        messages: [],
        projectId,
      };
      setChats((prev) => [newChat, ...prev]);
      setActiveChatId(newChat.id);
      if (userId) {
        const promise = createChatDb(newChat, userId);
        // Store raw promise: resolves only if chat saved to DB, rejects if not
        chatDbReadyRef.current.set(newChat.id, promise);
        promise.catch((err) => {
          logger.warn("useChats", `createChatDb failed for chat ${newChat.id}`, String(err));
        });
      }
      return newChat.id;
    },
    [userId],
  );

  const updateChatMessages = useCallback(
    (chatId: string, messages: ChoreographerMessage[]) => {
      // Титул считаем синхронно из зеркала состояния. Раньше его вычисляли
      // внутри апдейтера setChats и читали из замыкания сразу после вызова —
      // React выполняет апдейтер позже, титул оставался пустым, и каждая
      // запись в БД уходила с «Новый чат». Перезапуск приложения (merge:
      // строка БД побеждает localStorage) затирал переименования чатов.
      const current = chatsRef.current.find((c) => c.id === chatId);
      if (!current) {
        logger.warn(
          "useChats",
          `updateChatMessages: чата ${chatId} нет в списке — запись в БД пропущена`,
        );
        return;
      }
      const title = isUntitled(current.title) ? generateTitle(messages) : current.title;
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === chatId ? { ...chat, messages, title, updatedAt: new Date() } : chat,
        ),
      );
      if (userId) {
        pendingDbUpdatesRef.current.set(chatId, { messages, title });
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
        }
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null;
          flushPendingDbUpdates();
        }, 2000);
      }
    },
    [userId, flushPendingDbUpdates],
  );

  const renameChat = useCallback(
    (chatId: string, newTitle: string) => {
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === chatId ? { ...chat, title: newTitle, updatedAt: new Date() } : chat,
        ),
      );
      if (userId) {
        // UPDATE не должен опередить INSERT строки нового чата — иначе титул
        // чата без последующих сообщений теряется в БД, а merge при загрузке
        // берёт название именно оттуда.
        const ready = chatDbReadyRef.current.get(chatId) ?? Promise.resolve();
        ready
          .then(() => renameChatDb(chatId, newTitle))
          .catch((err) =>
            logger.warn("useChats", `renameChatDb failed for ${chatId}`, String(err)),
          );
      }
    },
    [userId],
  );

  // Удаляет чат: await БД → состояние → localStorage → чистим рефы.
  // Возвращает nextActiveId или выбрасывает ошибку, если БД не удалила.
  const deleteChat = useCallback(
    async (chatId: string): Promise<string | null> => {
      const remaining = chatsRef.current.filter((chat) => chat.id !== chatId);
      const removingActive =
        chatsRef.current.some((c) => c.id === chatId) && activeChatId === chatId;
      const nextActiveId: string | null = removingActive
        ? (remaining[0]?.id ?? null)
        : activeChatId;

      // 1. СНАЧАЛА удаляем из SQLite (await) — если упадёт, localStorage не трогаем
      if (userId) {
        await deleteChatDb(chatId);
      }

      // 2. Обновляем React-состояние
      setChats((prev) => prev.filter((chat) => chat.id !== chatId));
      if (removingActive) {
        setActiveChatId(nextActiveId);
      }

      setDrafts((prev) => {
        const next = { ...prev };
        delete next[chatId];
        return next;
      });

      // 3. ПОТОМ чистим localStorage
      try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
          const parsed: Chat[] = JSON.parse(stored);
          const filtered = parsed.filter((c) => c.id !== chatId);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));
        }
      } catch (err) {
        logger.warn("useChats", `Failed to remove chat ${chatId} from localStorage`, String(err));
      }

      // 4. Чистим рефы: отменяем отложенные записи, убираем promise готовности
      pendingDbUpdatesRef.current.delete(chatId);
      chatDbReadyRef.current.delete(chatId);

      // 5. Запоминаем удалённый чат, чтобы merge при старте не воскресил его из БД
      try {
        const deletedRaw = localStorage.getItem(DELETED_CHATS_KEY);
        const deleted = deletedRaw ? new Set(JSON.parse(deletedRaw)) : new Set();
        deleted.add(chatId);
        localStorage.setItem(DELETED_CHATS_KEY, JSON.stringify([...deleted]));
      } catch (err) {
        logger.warn("useChats", `Failed to mark chat ${chatId} as deleted`, String(err));
      }

      return nextActiveId;
    },
    [activeChatId, userId],
  );

  const activeChat = chats.find((chat) => chat.id === activeChatId) ?? null;

  const getDraft = useCallback((chatId: string) => drafts[chatId] ?? "", [drafts]);

  const setDraft = useCallback((chatId: string, value: string) => {
    setDrafts((prev) => {
      if (prev[chatId] === value) return prev;
      return { ...prev, [chatId]: value };
    });
  }, []);

  const setProjectForChat = useCallback(
    (chatId: string, projectId: string | null) => {
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === chatId ? { ...chat, projectId, updatedAt: new Date() } : chat,
        ),
      );
      if (userId) {
        setChatProjectDb(chatId, projectId).catch((err: unknown) =>
          logger.error("useChats", `setChatProjectDb failed for chat ${chatId}`, err),
        );
      }
    },
    [userId],
  );

  const getChatsByProject = useCallback(
    (projectId: string | null) => chats.filter((chat) => chat.projectId === projectId),
    [chats],
  );

  const waitForChatDb = useCallback((chatId: string): Promise<void> => {
    return chatDbReadyRef.current.get(chatId) ?? Promise.resolve();
  }, []);

  return {
    chats,
    activeChat,
    activeChatId,
    setActiveChatId,
    createChat,
    updateChatMessages,
    renameChat,
    deleteChat,
    isLoaded,
    drafts,
    getDraft,
    setDraft,
    setProjectForChat,
    getChatsByProject,
    waitForChatDb,
  };
}
