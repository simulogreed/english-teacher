import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import type {
  RoleplayScene,
  RoleplaySession,
  RoleplayMessage,
  RoleplayCompletedResponse,
} from "@/types/roleplay";
import { fetchRoleplaySessions, upsertRoleplaySessionDb, LOCAL_USER_ID } from "@/lib/db";
import { toValidDate } from "@/lib/dates";
import { logger } from "@/lib/logger";

const STORAGE_KEY = "kaginari_roleplay_sessions";

function generateId(): string {
  return crypto.randomUUID();
}

interface SerializedSession {
  sceneId: string;
  scene: RoleplayScene;
  messages: Array<{
    id: string;
    role: "user" | "character";
    text: string;
    tip?: { text: string; phrases: string[] };
    timestamp: string;
  }>;
  isCompleted: boolean;
  completionData?: RoleplayCompletedResponse;
  score: number;
}

export function loadSessionsFromStorage(): Map<string, RoleplaySession> {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return new Map();

    const data = JSON.parse(stored) as SerializedSession[];
    const map = new Map<string, RoleplaySession>();
    for (const s of data) {
      map.set(s.sceneId, {
        ...s,
        messages: s.messages.map((m) => ({
          ...m,
          timestamp: toValidDate(m.timestamp),
        })),
      });
    }
    return map;
  } catch {
    return new Map();
  }
}

export function saveSessionsToStorage(sessions: Map<string, RoleplaySession>): void {
  try {
    const data: SerializedSession[] = [];
    for (const [, session] of sessions) {
      data.push({
        ...session,
        messages: session.messages.map((m) => ({
          ...m,
          timestamp: toValidDate(m.timestamp).toISOString(),
        })),
      });
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    logger.error("roleplay-storage", "Failed to save roleplay sessions to localStorage", err);
  }
}

interface RoleplayContextValue {
  sessions: Map<string, RoleplaySession>;
  activeSceneId: string | null;
  isRoleplayActive: boolean;
  enterScene: (scene: RoleplayScene) => void;
  exitScene: () => void;
  setActiveSceneId: (id: string | null) => void;
  addMessage: (sceneId: string, message: RoleplayMessage) => void;
  completeSession: (sceneId: string, data: RoleplayCompletedResponse) => void;
  updateScore: (sceneId: string, score: number) => void;
  getSession: (sceneId: string) => RoleplaySession | undefined;
}

const RoleplayContext = createContext<RoleplayContextValue | null>(null);

export function RoleplayProvider({ children }: { children: ReactNode }) {
  const userId = LOCAL_USER_ID;
  const [sessions, setSessions] = useState<Map<string, RoleplaySession>>(() =>
    loadSessionsFromStorage(),
  );
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  /**
   * Зеркало sessions для синхронных вычислений: апдейтер setSessions выполняется
   * React'ом позже, поэтому значение, прочитанное из замыкания сразу после
   * вызова setState, ещё не обновлено. Та же схема, что в useChats (chatsRef).
   */
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const syncingRef = useRef(false);
  /**
   * Хвостовая отложенная запись: пока одна синхронизация в полёте, новая
   * НЕ отбрасывается, а подменяет ожидающую (trailing-edge coalesce).
   * Раньше `if (syncingRef.current) return` молча терял запись — прогресс
   * ролевой игры пропадал из SQLite.
   */
  const pendingSyncRef = useRef<RoleplaySession | null>(null);

  useEffect(() => {
    setIsLoaded(true);
  }, []);

  // Load from Supabase on mount
  useEffect(() => {
    if (!userId) return;
    fetchRoleplaySessions(userId)
      .then((data) => {
        const map = new Map<string, RoleplaySession>();
        for (const s of data) {
          map.set(s.sceneId, s);
        }
        setSessions((prev) => {
          const merged = new Map(prev);
          for (const [k, v] of map) {
            merged.set(k, v);
          }
          return merged;
        });
      })
      .catch(() => {
        // keep localStorage fallback
      });
  }, [userId]);

  useEffect(() => {
    if (isLoaded) {
      saveSessionsToStorage(sessions);
    }
  }, [sessions, isLoaded]);

  const syncSession = useCallback(
    (session: RoleplaySession) => {
      if (!userId) return;
      // Хвостовая запись: заменяем ожидающую сессию и запускаем цикл записи.
      pendingSyncRef.current = session;
      if (syncingRef.current) return;
      syncingRef.current = true;
      void (async () => {
        try {
          // Пока запись в полёте, могла прийти более новая сессия — пишем её
          // следом, а не отбрасываем.
          while (pendingSyncRef.current) {
            const next = pendingSyncRef.current;
            pendingSyncRef.current = null;
            await upsertRoleplaySessionDb(next, userId);
          }
        } catch (err) {
          logger.error("roleplay-sync", "Не удалось сохранить сессию ролевой игры", err);
        } finally {
          syncingRef.current = false;
        }
      })();
    },
    [userId],
  );

  const enterScene = useCallback((scene: RoleplayScene) => {
    const id = scene.id || generateId();

    setSessions((prev) => {
      const existing = prev.get(id);
      if (existing) {
        return prev;
      }

      const session: RoleplaySession = {
        sceneId: id,
        scene: { ...scene, id },
        messages: [
          {
            id: generateId(),
            role: "character",
            text: scene.openingMessage,
            timestamp: new Date(),
          },
        ],
        isCompleted: false,
        score: 0,
      };

      const next = new Map(prev);
      next.set(id, session);
      return next;
    });

    setActiveSceneId(id);
  }, []);

  const exitScene = useCallback(() => {
    setActiveSceneId(null);
  }, []);

  const addMessage = useCallback(
    (sceneId: string, message: RoleplayMessage) => {
      // Сессию считаем синхронно из зеркала, а не из замыкания апдейтера:
      // React выполняет апдейтер позже, savedSession оставался undefined и
      // запись в БД молча пропускалась. Зеркало обновляем тут же, чтобы два
      // вызова подряд в одном тике не затирали сообщение друг друга.
      const session = sessionsRef.current.get(sceneId);
      if (!session) return;
      const updated = { ...session, messages: [...session.messages, message] };
      const next = new Map(sessionsRef.current);
      next.set(sceneId, updated);
      sessionsRef.current = next;
      setSessions(next);
      syncSession(updated);
    },
    [syncSession],
  );

  const completeSession = useCallback(
    (sceneId: string, data: RoleplayCompletedResponse) => {
      const session = sessionsRef.current.get(sceneId);
      if (!session) return;
      const updated = {
        ...session,
        isCompleted: true,
        completionData: data,
        score: data.score,
      };
      const next = new Map(sessionsRef.current);
      next.set(sceneId, updated);
      sessionsRef.current = next;
      setSessions(next);
      syncSession(updated);
    },
    [syncSession],
  );

  const updateScore = useCallback(
    (sceneId: string, score: number) => {
      const session = sessionsRef.current.get(sceneId);
      if (!session) return;
      const updated = { ...session, score };
      const next = new Map(sessionsRef.current);
      next.set(sceneId, updated);
      sessionsRef.current = next;
      setSessions(next);
      syncSession(updated);
    },
    [syncSession],
  );

  const getSession = useCallback(
    (sceneId: string) => {
      return sessions.get(sceneId);
    },
    [sessions],
  );

  return (
    <RoleplayContext.Provider
      value={{
        sessions,
        activeSceneId,
        isRoleplayActive: activeSceneId !== null,
        enterScene,
        exitScene,
        setActiveSceneId,
        addMessage,
        completeSession,
        updateScore,
        getSession,
      }}
    >
      {children}
    </RoleplayContext.Provider>
  );
}

export function useRoleplay() {
  const ctx = useContext(RoleplayContext);
  if (!ctx) throw new Error("useRoleplay must be used within RoleplayProvider");
  return ctx;
}
