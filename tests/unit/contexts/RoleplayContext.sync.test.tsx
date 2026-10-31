import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { RoleplayProvider, useRoleplay } from "@/contexts/RoleplayContext";
import { upsertRoleplaySessionDb } from "@/lib/db";
import type { RoleplaySession } from "@/types/roleplay";

/**
 * Синхронизация ролевых сессий в БД.
 *
 * Регрессия: syncSession отбрасывал запись, если предыдущая ещё в полёте
 * (`if (syncingRef.current) return`) — прогресс ролевой игры терялся.
 * Плюс addMessage/completeSession/updateScore считали сохранённую сессию из
 * замыкания апдейтера setSessions (React выполняет апдейтер позже) — запись
 * в БД молча пропускалась. Контракт: хвостовая запись не теряется, а
 * подменяет ожидающую; DB-синк получает актуальную сессию.
 */

vi.mock("@/lib/db", () => ({
  fetchRoleplaySessions: vi.fn().mockResolvedValue([]),
  upsertRoleplaySessionDb: vi.fn(),
  LOCAL_USER_ID: "local",
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

interface ProbeHandle {
  enterScene: ReturnType<typeof useRoleplay>["enterScene"];
  addMessage: ReturnType<typeof useRoleplay>["addMessage"];
  updateScore: ReturnType<typeof useRoleplay>["updateScore"];
  getSession: ReturnType<typeof useRoleplay>["getSession"];
}

function Probe({ handle }: { handle: ProbeHandle }) {
  const ctx = useRoleplay();
  handle.enterScene = ctx.enterScene;
  handle.addMessage = ctx.addMessage;
  handle.updateScore = ctx.updateScore;
  handle.getSession = ctx.getSession;
  return null;
}

const scene = {
  id: "scene-sync",
  title: "At the Café",
  subtitle: "Ordering coffee",
  location: "Café",
  goal: "Order a drink and pay",
  level: "A2",
  character: { name: "Barista", role: "character", initials: "B", personality: "friendly" },
  openingMessage: "Hi! What can I get you?",
  initialTip: "Use polite forms",
} as unknown as Parameters<ProbeHandle["enterScene"]>[0];

function userMessage(id: string) {
  return { id, role: "user" as const, text: id, timestamp: new Date() };
}

/** id сообщений после opening-сообщения сценария (оно с генерируемым UUID). */
function bodyIds(session: RoleplaySession): string[] {
  return session.messages.slice(1).map((m) => m.id);
}

/** Отложенный промис записи в БД — держим запись «в полёте», пока не решим. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("RoleplayContext: очередь синхронизации с БД", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.mocked(upsertRoleplaySessionDb).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function mountProvider() {
    const handle: ProbeHandle = {
      enterScene: () => {},
      addMessage: () => {},
      updateScore: () => {},
      getSession: () => undefined,
    };
    render(
      <RoleplayProvider>
        <Probe handle={handle} />
      </RoleplayProvider>,
    );
    await act(async () => {});
    return handle;
  }

  it("addMessage пишет в БД сессию с добавленным сообщением (не отбрасывает запись)", async () => {
    const handle = await mountProvider();
    act(() => {
      handle.enterScene(scene);
    });

    act(() => {
      handle.addMessage(scene.id, userMessage("m1"));
    });
    await waitFor(() => {
      expect(upsertRoleplaySessionDb).toHaveBeenCalledTimes(1);
    });

    const written: RoleplaySession = vi.mocked(upsertRoleplaySessionDb).mock.calls[0][0];
    // openingMessage сценария + добавленное сообщение.
    expect(bodyIds(written)).toEqual(["m1"]);
    expect(written.sceneId).toBe(scene.id);
  });

  it("вторая запись, пришедшая пока первая в полёте, не отбрасывается", async () => {
    // Первая запись висит, пока её явно не разрешат.
    const first = deferred<void>();
    vi.mocked(upsertRoleplaySessionDb)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(undefined);

    const handle = await mountProvider();
    act(() => {
      handle.enterScene(scene);
    });
    act(() => {
      handle.addMessage(scene.id, userMessage("m1"));
    });
    expect(upsertRoleplaySessionDb).toHaveBeenCalledTimes(1);

    // Второе сообщение, пока первая запись ещё не завершилась.
    act(() => {
      handle.addMessage(scene.id, userMessage("m2"));
    });
    // Хвостовая запись ждёт завершения первой — не ушла и не отброшена.
    expect(upsertRoleplaySessionDb).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve();
    });

    await waitFor(() => {
      expect(upsertRoleplaySessionDb).toHaveBeenCalledTimes(2);
    });
    // Последняя запись содержит ОБА сообщения (хвост coalesce, не оригинал).
    const queued: RoleplaySession = vi.mocked(upsertRoleplaySessionDb).mock.calls[1][0];
    expect(bodyIds(queued)).toEqual(["m1", "m2"]);
  });

  it("три записи подряд: в полёте уходит хвост, промежуточные coalesce'ятся", async () => {
    const first = deferred<void>();
    vi.mocked(upsertRoleplaySessionDb)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(undefined);

    const handle = await mountProvider();
    act(() => {
      handle.enterScene(scene);
    });
    act(() => {
      handle.addMessage(scene.id, userMessage("m1"));
    });
    act(() => {
      handle.addMessage(scene.id, userMessage("m2"));
    });
    act(() => {
      handle.addMessage(scene.id, userMessage("m3"));
    });

    await act(async () => {
      first.resolve();
    });

    // Всего 2 записи: первая + хвост с m3 (m2 затёрт более новой).
    await waitFor(() => {
      expect(upsertRoleplaySessionDb).toHaveBeenCalledTimes(2);
    });
    const tail: RoleplaySession = vi.mocked(upsertRoleplaySessionDb).mock.calls[1][0];
    expect(bodyIds(tail)).toEqual(["m1", "m2", "m3"]);
    // Цикл остановился: хвостов больше нет.
    expect(upsertRoleplaySessionDb).toHaveBeenCalledTimes(2);
  });

  it("после ошибки записи очередь разблокируется и следующая запись уходит", async () => {
    vi.mocked(upsertRoleplaySessionDb).mockRejectedValueOnce(new Error("db locked"));
    const handle = await mountProvider();
    act(() => {
      handle.enterScene(scene);
    });

    await act(async () => {
      handle.addMessage(scene.id, userMessage("m1"));
    });
    await waitFor(() => {
      expect(upsertRoleplaySessionDb).toHaveBeenCalledTimes(1);
    });

    act(() => {
      handle.addMessage(scene.id, userMessage("m2"));
    });
    await waitFor(() => {
      expect(upsertRoleplaySessionDb).toHaveBeenCalledTimes(2);
    });
    const written: RoleplaySession = vi.mocked(upsertRoleplaySessionDb).mock.calls[1][0];
    expect(bodyIds(written)).toEqual(["m1", "m2"]);
  });

  it("updateScore пишет в БД сессию с новым счётом", async () => {
    const handle = await mountProvider();
    act(() => {
      handle.enterScene(scene);
    });

    act(() => {
      handle.updateScore(scene.id, 42);
    });
    await waitFor(() => {
      expect(upsertRoleplaySessionDb).toHaveBeenCalledTimes(1);
    });

    const written: RoleplaySession = vi.mocked(upsertRoleplaySessionDb).mock.calls[0][0];
    expect(written.score).toBe(42);
    expect(handle.getSession(scene.id)?.score).toBe(42);
  });
});
