import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import {
  RoleplayProvider,
  loadSessionsFromStorage,
  saveSessionsToStorage,
  useRoleplay,
} from "@/contexts/RoleplayContext";
import type { RoleplayScene, RoleplaySession } from "@/types/roleplay";

/**
 * Регрессия «m.timestamp.toISOString is not a function».
 *
 * Сессии приходят в state из двух источников, где timestamp на момент чтения
 * уже не Date: localStorage (JSON.parse) и БД (drizzle mode:"json" делает
 * JSON.parse колонки messages). Если коэрция не выполняется ни при чтении,
 * ни при записи, useEffect-сохранение падает типовой TypeError, ловится
 * catch-ем — и в хранилище остаётся устаревший payload.
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const STORAGE_KEY = "kaginari_roleplay_sessions";

interface StoredMessage {
  timestamp: unknown;
}
interface StoredSession {
  sceneId: string;
  messages: StoredMessage[];
}

const scene: RoleplayScene = {
  id: "scene-1",
  title: "At the Café",
  subtitle: "Ordering coffee",
  location: "Café",
  goal: "Order a drink and pay",
  level: "A2",
  character: {
    name: "Barista",
    role: "character",
    initials: "B",
    personality: "friendly",
  },
  openingMessage: "Hi! What can I get you?",
  initialTip: "Use polite forms: «Could I have…»",
};

/** Сессия ровно в том виде, в каком её отдаёт JSON.parse / drizzle json-колонка. */
function dirtySession(timestamps: unknown[]): RoleplaySession {
  return {
    sceneId: scene.id,
    scene,
    messages: timestamps.map((timestamp, i) => ({
      id: `m${i}`,
      role: i % 2 === 0 ? "character" : "user",
      text: `message ${i}`,
      timestamp,
    })),
    isCompleted: false,
    score: 0,
  } as unknown as RoleplaySession;
}

function readStored(): StoredSession[] {
  const raw = localStorage.getItem(STORAGE_KEY);
  expect(raw).not.toBeNull();
  return JSON.parse(raw as string) as StoredSession[];
}

describe("RoleplayContext: timestamp как строка/число после JSON", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    invoke.mockReset();
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("save: строковые и числовые timestamp пишутся как валидные ISO-строки", () => {
    const iso = "2026-03-01T10:20:30.000Z";
    const epoch = 1772347253000;

    saveSessionsToStorage(new Map([["scene-1", dirtySession([iso, epoch])]]));

    expect(consoleError).not.toHaveBeenCalled();
    const stored = readStored();
    expect(stored).toHaveLength(1);
    expect(stored[0].messages.map((m) => m.timestamp)).toEqual([
      iso,
      new Date(epoch).toISOString(),
    ]);
  });

  it("save: timestamp уже Date — формат хранения не меняется", () => {
    const date = new Date("2026-03-01T10:20:30.000Z");

    saveSessionsToStorage(new Map([["scene-1", dirtySession([date])]]));

    expect(consoleError).not.toHaveBeenCalled();
    const stored = readStored();
    expect(stored[0].messages[0].timestamp).toBe(date.toISOString());
  });

  it("save: невалидный timestamp (null, мусор, undefined) не роняет запись", () => {
    saveSessionsToStorage(new Map([["scene-1", dirtySession([null, "not-a-date", undefined])]]));

    expect(consoleError).not.toHaveBeenCalled();
    const stored = readStored();
    expect(stored[0].messages).toHaveLength(3);
    for (const m of stored[0].messages) {
      expect(Number.isNaN(Date.parse(m.timestamp as string))).toBe(false);
    }
  });

  it("load: грязное хранилище нормализует timestamp в валидные Date", () => {
    const iso = "2026-03-01T10:20:30.000Z";
    const epoch = 1772347253000;
    const dirty = [
      {
        sceneId: scene.id,
        scene,
        messages: [
          { id: "m0", role: "character", text: "hi", timestamp: iso },
          { id: "m1", role: "user", text: "hello", timestamp: epoch },
          { id: "m2", role: "character", text: "oops", timestamp: "not-a-date" },
          { id: "m3", role: "user", text: "no timestamp key" },
        ],
        isCompleted: false,
        score: 0,
      },
    ];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(dirty));

    const loaded = loadSessionsFromStorage();
    const messages = loaded.get(scene.id)?.messages;
    expect(messages).toHaveLength(4);
    for (const m of messages ?? []) {
      expect(m.timestamp).toBeInstanceOf(Date);
      expect(Number.isNaN(m.timestamp.getTime())).toBe(false);
    }
    expect(messages?.[0].timestamp.getTime()).toBe(Date.parse(iso));
    expect(messages?.[1].timestamp.getTime()).toBe(epoch);
  });

  it("round-trip: load → save сохраняет момент времени", () => {
    const iso = "2026-03-01T10:20:30.000Z";
    const dirty = [
      {
        sceneId: scene.id,
        scene,
        messages: [{ id: "m0", role: "character", text: "hi", timestamp: iso }],
        isCompleted: false,
        score: 0,
      },
    ];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(dirty));

    saveSessionsToStorage(loadSessionsFromStorage());

    expect(consoleError).not.toHaveBeenCalled();
    const stored = readStored();
    expect(stored[0].messages[0].timestamp).toBe(iso);
  });
});

describe("RoleplayContext: провайдер читает «грязные» сессии из БД", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    invoke.mockReset();
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("mount-save переживает строки из json-колонки messages (строковый timestamp)", async () => {
    const iso = "2026-03-01T10:20:30.000Z";
    // Порядок колонок — как в schema.ts (drizzle маппит позиционно).
    const row = [
      "rp-1",
      "local",
      scene.id,
      JSON.stringify(scene),
      JSON.stringify(scene.character),
      JSON.stringify([{ id: "m1", role: "character", text: "Hi!", timestamp: iso }]),
      null,
      "active",
      5,
      iso,
      iso,
    ];
    invoke.mockImplementation(async (cmd: string, args?: { sql?: string }) => {
      if (cmd === "db_run") return { rowsAffected: 0, lastInsertId: 0 };
      if (cmd === "db_all" && args?.sql?.includes("roleplay_sessions")) {
        return [row];
      }
      return [];
    });

    const probe: { sessions: Map<string, RoleplaySession> | null } = { sessions: null };
    function Probe() {
      probe.sessions = useRoleplay().sessions;
      return null;
    }
    render(
      <RoleplayProvider>
        <Probe />
      </RoleplayProvider>,
    );

    // Сессия из БД должна прийти в state с Date, а не со строкой.
    await waitFor(() => {
      expect(probe.sessions?.get(scene.id)?.messages[0]?.timestamp).toBeInstanceOf(Date);
    });

    // И mount-save должен дозаписать её в localStorage валидными ISO-строками.
    const stored = readStored();
    expect(stored[0]?.sceneId).toBe(scene.id);
    expect(stored[0]?.messages[0]?.timestamp).toBe(iso);
  });
});
