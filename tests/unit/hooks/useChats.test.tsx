import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useChats } from "@/hooks/useChats";
import type { ChoreographerMessage } from "@/agents/choreographer/agent";

/**
 * Персистентность чатов: титул должен доезжать до БД. Раньше updateChatMessages
 * вычислял титул внутри апдейтера setChats, а читал его из замыкания сразу
 * после вызова — React выполняет апдейтер позже, титул оставался пустым, и
 * каждая дебаунс-запись уходила с «Новый чат». Из-за этого merge при загрузке
 * (строка БД побеждает localStorage) затирал переименования после перезапуска.
 */

const db = vi.hoisted(() => ({
  fetchChats: vi.fn(),
  createChatDb: vi.fn(),
  updateChatMessagesDb: vi.fn(),
  renameChatDb: vi.fn(),
  deleteChatDb: vi.fn(),
  setChatProjectDb: vi.fn(),
  fetchRoadmaps: vi.fn(),
  deleteRoadmapDb: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  ...db,
  LOCAL_USER_ID: "local",
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function userMsg(text: string): ChoreographerMessage {
  return { id: `u-${text}`, role: "user", parts: [{ type: "text", text }] };
}

describe("useChats: титулы и БД", () => {
  beforeEach(() => {
    localStorage.clear();
    // Одноразовая зачистка старых чатов уже выполнена (см. отдельный describe).
    localStorage.setItem("kaginari_chats_wipe_v1", "1");
    vi.clearAllMocks();
    db.fetchRoadmaps.mockResolvedValue([]);
    db.deleteRoadmapDb.mockResolvedValue(undefined);
    db.fetchChats.mockResolvedValue([]);
    db.createChatDb.mockResolvedValue(undefined);
    db.updateChatMessagesDb.mockResolvedValue(undefined);
    db.renameChatDb.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("переименованный титул доезжает до БД (дебаунс-запись)", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useChats());
    await act(async () => {});

    let id = "";
    act(() => {
      id = result.current.createChat();
    });
    act(() => {
      result.current.renameChat(id, "Мой титул");
    });
    const messages = [userMsg("привет")];
    act(() => {
      result.current.updateChatMessages(id, messages);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(db.updateChatMessagesDb).toHaveBeenCalledWith(id, messages, "Мой титул");
  });

  it("renameChatDb ждёт создания строки чата в БД", async () => {
    vi.useFakeTimers();
    let resolveCreate!: () => void;
    db.createChatDb.mockImplementation(
      () =>
        new Promise<void>((res) => {
          resolveCreate = res;
        }),
    );
    const { result } = renderHook(() => useChats());
    await act(async () => {});

    let id = "";
    act(() => {
      id = result.current.createChat();
    });
    act(() => {
      result.current.renameChat(id, "Титул");
    });
    expect(db.renameChatDb).not.toHaveBeenCalled();

    await act(async () => {
      resolveCreate();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(db.renameChatDb).toHaveBeenCalledWith(id, "Титул");
  });

  it("merge при загрузке не затирает живой титул строкой «Новый чат» из БД", async () => {
    const iso = new Date().toISOString();
    localStorage.setItem(
      "kaginari_chats",
      JSON.stringify([
        {
          id: "c1",
          title: "Мой титул",
          createdAt: iso,
          updatedAt: iso,
          messages: [],
          projectId: null,
        },
      ]),
    );
    db.fetchChats.mockResolvedValue([
      {
        id: "c1",
        title: "Новый чат",
        createdAt: iso,
        updatedAt: iso,
        projectId: null,
        messages: [userMsg("hi")],
        quizState: null,
      },
    ]);

    const { result } = renderHook(() => useChats());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    const chat = result.current.chats.find((c) => c.id === "c1");
    expect(chat?.title).toBe("Мой титул");
    expect(chat?.messages).toHaveLength(1);
  });

  it("титул «Новый чат» перегенерируется из первого сообщения", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useChats());
    await act(async () => {});

    let id = "";
    act(() => {
      id = result.current.createChat();
    });
    const messages = [userMsg("здравствуйте я программист")];
    act(() => {
      result.current.updateChatMessages(id, messages);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(db.updateChatMessagesDb).toHaveBeenCalledWith(
      id,
      messages,
      "здравствуйте я программист",
    );
  });
});

/**
 * Регрессия: дебаунс-очередь была ОДНИМ глобальным слотом
 * (pendingDbUpdateRef.current = { chatId, ... }). Сообщения чата B внутри
 * окна дебаунса затирали запись чата A, и A никогда не попадал в SQLite —
 * после перезапуска строка БД побеждает localStorage, история A откатывалась.
 */
describe("useChats: дебаунс-очередь по чатам", () => {
  beforeEach(() => {
    localStorage.clear();
    // Одноразовая зачистка старых чатов уже выполнена (см. отдельный describe).
    localStorage.setItem("kaginari_chats_wipe_v1", "1");
    vi.clearAllMocks();
    db.fetchRoadmaps.mockResolvedValue([]);
    db.deleteRoadmapDb.mockResolvedValue(undefined);
    db.fetchChats.mockResolvedValue([]);
    db.createChatDb.mockResolvedValue(undefined);
    db.updateChatMessagesDb.mockResolvedValue(undefined);
    db.renameChatDb.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("два чата, обновлённых в одном дебаунс-окне: обе записи доходят до updateChatMessagesDb", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useChats());
    await act(async () => {});

    let idA = "";
    let idB = "";
    act(() => {
      idA = result.current.createChat();
    });
    act(() => {
      idB = result.current.createChat();
    });

    const messagesA = [userMsg("первый чат")];
    const messagesB = [userMsg("второй чат")];
    act(() => {
      result.current.updateChatMessages(idA, messagesA);
    });
    act(() => {
      result.current.updateChatMessages(idB, messagesB);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(db.updateChatMessagesDb).toHaveBeenCalledTimes(2);
    expect(db.updateChatMessagesDb).toHaveBeenCalledWith(idA, messagesA, "первый чат");
    expect(db.updateChatMessagesDb).toHaveBeenCalledWith(idB, messagesB, "второй чат");
  });

  it("unmount сбрасывает в БД каждую отложенную запись, а не только последнюю", async () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useChats());
    await act(async () => {});

    let idA = "";
    let idB = "";
    act(() => {
      idA = result.current.createChat();
    });
    act(() => {
      idB = result.current.createChat();
    });

    const messagesA = [userMsg("до размонтирования")];
    const messagesB = [userMsg("тоже до размонтирования")];
    act(() => {
      result.current.updateChatMessages(idA, messagesA);
    });
    act(() => {
      result.current.updateChatMessages(idB, messagesB);
    });

    // Таймер ещё не сработал — записи всё ещё отложены.
    expect(db.updateChatMessagesDb).not.toHaveBeenCalled();

    unmount();

    expect(db.updateChatMessagesDb).toHaveBeenCalledTimes(2);
    expect(db.updateChatMessagesDb).toHaveBeenCalledWith(idA, messagesA, "до размонтирования");
    expect(db.updateChatMessagesDb).toHaveBeenCalledWith(idB, messagesB, "тоже до размонтирования");
  });
});

/**
 * Регрессия: nextActiveId вычислялся ВНУТРИ апдейтера setChats и читался из
 * замыкания сразу после вызова — React выполняет апдейтер позже, поэтому
 * deleteChat возвращал stale activeChatId (только что удалённый чат), а
 * setActiveChatId внутри апдейтера был побочным эффектом в апдейтере.
 */
describe("useChats: deleteChat возвращает следующий активный чат", () => {
  beforeEach(() => {
    localStorage.clear();
    // Одноразовая зачистка старых чатов уже выполнена (см. отдельный describe).
    localStorage.setItem("kaginari_chats_wipe_v1", "1");
    vi.clearAllMocks();
    db.fetchRoadmaps.mockResolvedValue([]);
    db.deleteRoadmapDb.mockResolvedValue(undefined);
    db.fetchChats.mockResolvedValue([]);
    db.createChatDb.mockResolvedValue(undefined);
    db.updateChatMessagesDb.mockResolvedValue(undefined);
    db.renameChatDb.mockResolvedValue(undefined);
    db.deleteChatDb.mockResolvedValue(undefined);
  });

  it("удаление активного чата возвращает id первого оставшегося чата", async () => {
    const { result } = renderHook(() => useChats());
    await act(async () => {});

    let idA = "";
    let idB = "";
    act(() => {
      idA = result.current.createChat();
    });
    act(() => {
      idB = result.current.createChat();
    });
    // createChat делает новый чат активным → активен idB.
    expect(result.current.activeChatId).toBe(idB);

    let next: string | null = null;
    await act(async () => {
      next = await result.current.deleteChat(idB);
    });

    expect(next).toBe(idA);
    expect(result.current.activeChatId).toBe(idA);
    expect(result.current.chats.map((c) => c.id)).toEqual([idA]);
  });

  it("удаление последнего чата возвращает null", async () => {
    const { result } = renderHook(() => useChats());
    await act(async () => {});

    let id = "";
    act(() => {
      id = result.current.createChat();
    });

    let next: string | null = "не-вычислен";
    await act(async () => {
      next = await result.current.deleteChat(id);
    });

    expect(next).toBeNull();
    expect(result.current.activeChatId).toBeNull();
    expect(result.current.chats).toHaveLength(0);
  });

  it("удаление неактивного чата возвращает текущий активный чат", async () => {
    const { result } = renderHook(() => useChats());
    await act(async () => {});

    let idA = "";
    let idB = "";
    act(() => {
      idA = result.current.createChat();
    });
    act(() => {
      idB = result.current.createChat();
    });

    let next: string | null = null;
    await act(async () => {
      next = await result.current.deleteChat(idA);
    });

    expect(next).toBe(idB);
    expect(result.current.activeChatId).toBe(idB);
    expect(result.current.chats.map((c) => c.id)).toEqual([idB]);
  });

  it("удаление чата, которого нет в списке, не двигает активный чат", async () => {
    const { result } = renderHook(() => useChats());
    await act(async () => {});

    let id = "";
    act(() => {
      id = result.current.createChat();
    });

    let next: string | null = null;
    await act(async () => {
      next = await result.current.deleteChat("нет-такого-чата");
    });

    expect(next).toBe(id);
    expect(result.current.activeChatId).toBe(id);
  });
});

/**
 * Регрессия: удалённый чат возвращался после перезапуска. Строка БД побеждала
 * в merge, а localStorage-копия «сохранялась, если её нет в БД», поэтому один
 * из двух слоёв воскрешал чат. Теперь deleteChat чистит ОБА слоя и ставит
 * маркер удаления, который merge учитывает.
 */
describe("useChats: удаление чата (все слои)", () => {
  const iso = new Date().toISOString();

  beforeEach(() => {
    localStorage.clear();
    // Одноразовая зачистка старых чатов уже выполнена (см. отдельный describe).
    localStorage.setItem("kaginari_chats_wipe_v1", "1");
    vi.clearAllMocks();
    db.fetchRoadmaps.mockResolvedValue([]);
    db.deleteRoadmapDb.mockResolvedValue(undefined);
    db.fetchChats.mockResolvedValue([]);
    db.createChatDb.mockResolvedValue(undefined);
    db.updateChatMessagesDb.mockResolvedValue(undefined);
    db.renameChatDb.mockResolvedValue(undefined);
    db.deleteChatDb.mockResolvedValue(undefined);
  });

  function storedChats(): Array<{ id: string }> {
    const raw = localStorage.getItem("kaginari_chats");
    return raw ? JSON.parse(raw) : [];
  }

  it("после удаления чата нет ни в состоянии, ни в localStorage", async () => {
    localStorage.setItem(
      "kaginari_chats",
      JSON.stringify([
        {
          id: "c1",
          title: "Первый",
          createdAt: iso,
          updatedAt: iso,
          messages: [],
          projectId: null,
        },
        {
          id: "c2",
          title: "Второй",
          createdAt: iso,
          updatedAt: iso,
          messages: [],
          projectId: null,
        },
      ]),
    );

    const { result } = renderHook(() => useChats());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    await act(async () => {
      await result.current.deleteChat("c1");
    });

    expect(result.current.chats.map((c) => c.id)).not.toContain("c1");
    expect(storedChats().map((c) => c.id)).not.toContain("c1");
    expect(db.deleteChatDb).toHaveBeenCalledWith("c1");
  });

  it("удалённый чат не возвращается при следующем запуске, даже если строка осталась в БД", async () => {
    localStorage.setItem(
      "kaginari_chats",
      JSON.stringify([
        {
          id: "c1",
          title: "Первый",
          createdAt: iso,
          updatedAt: iso,
          messages: [],
          projectId: null,
        },
      ]),
    );

    const first = renderHook(() => useChats());
    await waitFor(() => expect(first.result.current.isLoaded).toBe(true));
    await act(async () => {
      await first.result.current.deleteChat("c1");
    });
    first.unmount();

    // «Перезапуск»: БД всё ещё отдаёт удалённый чат (deleted-строка не долетела),
    // localStorage пуст. Маркер удаления должен выиграть.
    db.fetchChats.mockResolvedValue([
      {
        id: "c1",
        title: "Первый",
        createdAt: iso,
        updatedAt: iso,
        projectId: null,
        messages: [userMsg("вернулся?")],
        quizState: null,
      },
    ]);

    const second = renderHook(() => useChats());
    await waitFor(() => expect(second.result.current.isLoaded).toBe(true));

    expect(second.result.current.chats.map((c) => c.id)).not.toContain("c1");
  });

  it("при ошибке удаления в БД чат не удаляется из состояния и localStorage", async () => {
    localStorage.setItem(
      "kaginari_chats",
      JSON.stringify([
        {
          id: "c1",
          title: "Первый",
          createdAt: iso,
          updatedAt: iso,
          messages: [],
          projectId: null,
        },
      ]),
    );
    db.deleteChatDb.mockRejectedValue(new Error("БД недоступна"));

    const { result } = renderHook(() => useChats());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    await act(async () => {
      await expect(result.current.deleteChat("c1")).rejects.toThrow("БД недоступна");
    });

    expect(result.current.chats.map((c) => c.id)).toContain("c1");
    expect(storedChats().map((c) => c.id)).toContain("c1");
  });
});

describe("useChats: одноразовая зачистка старых чатов", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    db.fetchChats.mockResolvedValue([]);
    db.createChatDb.mockResolvedValue(undefined);
    db.updateChatMessagesDb.mockResolvedValue(undefined);
    db.deleteChatDb.mockResolvedValue(undefined);
    db.fetchRoadmaps.mockResolvedValue([]);
    db.deleteRoadmapDb.mockResolvedValue(undefined);
  });

  it("первый запуск без флага: чаты, активный чат и планы стираются, ставятся тумбстоуны", async () => {
    const iso = new Date().toISOString();
    localStorage.setItem(
      "kaginari_chats",
      JSON.stringify([
        {
          id: "c1",
          title: "Старый",
          createdAt: iso,
          updatedAt: iso,
          messages: [],
          projectId: null,
        },
        {
          id: "c2",
          title: "Тоже старый",
          createdAt: iso,
          updatedAt: iso,
          messages: [],
          projectId: null,
        },
      ]),
    );
    localStorage.setItem("kaginari_active_chat", "c1");
    localStorage.setItem("kaginari_roadmaps", JSON.stringify([{ id: "r1" }]));
    db.fetchChats.mockResolvedValue([
      {
        id: "c1",
        title: "Старый",
        createdAt: iso,
        updatedAt: iso,
        projectId: null,
        messages: [],
        quizState: null,
      },
    ]);
    db.fetchRoadmaps.mockResolvedValue([{ id: "r1", chatId: "c1" } as never]);

    const { result } = renderHook(() => useChats());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    // Приложение стартует пустым.
    expect(result.current.chats).toEqual([]);
    expect(result.current.activeChatId).toBeNull();
    expect(JSON.parse(localStorage.getItem("kaginari_chats") ?? "[]")).toEqual([]);
    expect(localStorage.getItem("kaginari_active_chat")).toBeNull();
    expect(localStorage.getItem("kaginari_roadmaps")).toBeNull();

    // Тумбстоуны не дадут строкам БД воскреснуть при следующем merge.
    const tombstones = JSON.parse(localStorage.getItem("kaginari_deleted_chats") ?? "[]");
    expect(tombstones).toEqual(expect.arrayContaining(["c1", "c2"]));

    // Строки БД и планы этих чатов удаляются.
    await waitFor(() => {
      expect(db.deleteChatDb).toHaveBeenCalledWith("c1");
      expect(db.deleteChatDb).toHaveBeenCalledWith("c2");
      expect(db.deleteRoadmapDb).toHaveBeenCalledWith("r1");
    });
  });

  it("повторный запуск (флаг стоит) зачистку не повторяет", async () => {
    const iso = new Date().toISOString();
    localStorage.setItem("kaginari_chats_wipe_v1", "1");
    localStorage.setItem(
      "kaginari_chats",
      JSON.stringify([
        { id: "c1", title: "Живой", createdAt: iso, updatedAt: iso, messages: [], projectId: null },
      ]),
    );
    db.fetchChats.mockResolvedValue([]);

    const { result } = renderHook(() => useChats());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    expect(result.current.chats.map((c) => c.id)).toContain("c1");
    expect(db.deleteChatDb).not.toHaveBeenCalled();
    expect(db.deleteRoadmapDb).not.toHaveBeenCalled();
  });
});
