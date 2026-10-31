import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useRoleplayChat } from "@/hooks/useRoleplayChat";
import type { RoleplaySession } from "@/types/roleplay";
import type { RoleplayScene } from "@/types/roleplay";

/**
 * Контракт useRoleplayChat при сбое:
 * - ошибка запроса больше не глотается: хук отдаёт понятное `error`-состояние
 *   и отклоняет промис sendMessage (компонент возвращает текст во ввод);
 * - новый sendMessage отменяет предыдущий незавершённый запрос, иначе два
 *   ответа дописываются в чат не по порядку;
 * - abort чужого запроса не сбрасывает isLoading текущего.
 */

const llm = vi.hoisted(() => ({
  generateRoleplayResponse: vi.fn(),
}));

vi.mock("@/lib/llm/client", () => ({
  generateRoleplayResponse: llm.generateRoleplayResponse,
}));

const ctx = vi.hoisted(() => ({
  addMessage: vi.fn(),
  completeSession: vi.fn(),
  updateScore: vi.fn(),
}));

const scene: RoleplayScene = {
  id: "scene-1",
  title: "At the Café",
  subtitle: "Ordering coffee",
  location: "Café",
  goal: "Order a drink",
  level: "A2",
  character: { name: "Barista", role: "barista", initials: "B", personality: "friendly" },
  openingMessage: "Hi!",
};

const session: RoleplaySession = {
  sceneId: "scene-1",
  scene,
  messages: [{ id: "m1", role: "character", text: "Hi!", timestamp: new Date() }],
  isCompleted: false,
  score: 0,
};

vi.mock("@/contexts/RoleplayContext", () => ({
  useRoleplay: () => ({
    activeSceneId: "scene-1",
    sessions: new Map([["scene-1", session]]),
    addMessage: ctx.addMessage,
    completeSession: ctx.completeSession,
    updateScore: ctx.updateScore,
  }),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe("useRoleplayChat: ошибки и отмена запросов", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("отклоняющийся запрос выставляет error и отклоняет промис sendMessage", async () => {
    llm.generateRoleplayResponse.mockRejectedValue(new TypeError("fetch failed"));

    const { result } = renderHook(() => useRoleplayChat("local"));
    expect(result.current.error).toBeNull();

    await act(async () => {
      await expect(result.current.sendMessage("Hello")).rejects.toThrow();
    });

    // Понятное сообщение, а не сырая «fetch failed».
    expect(result.current.error).toMatch(/моделью/i);
    expect(result.current.error).not.toContain("fetch failed");
    expect(result.current.isLoading).toBe(false);
  });

  it("новый sendMessage отменяет предыдущий незавершённый запрос", async () => {
    const signals: AbortSignal[] = [];
    llm.generateRoleplayResponse.mockImplementation(
      (_modelId: string, _history: unknown, _system: string, signal: AbortSignal) =>
        new Promise((resolve, reject) => {
          signals.push(signal);
          signal.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
          if (signals.length > 1) {
            resolve({
              text: "",
              output: { status: "continue", characterMessage: "Ok", score: 10 },
            });
          }
        }),
    );

    const { result } = renderHook(() => useRoleplayChat("local"));

    let first!: Promise<void>;
    await act(async () => {
      first = result.current.sendMessage("one");
      await Promise.resolve();
    });
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    await act(async () => {
      await result.current.sendMessage("two");
    });

    // Первый запрос отменён вторым, а не продолжил лететь в фоне.
    expect(signals[0].aborted).toBe(true);
    // Отменённый запрос завершился молча (без ошибки в состоянии).
    await expect(first).resolves.toBeUndefined();
    expect(result.current.error).toBeNull();
  });

  it("abort чужого запроса не сбрасывает isLoading текущего", async () => {
    const signals: AbortSignal[] = [];
    let resolveSecond: (() => void) | null = null;
    llm.generateRoleplayResponse.mockImplementation(
      (_modelId: string, _history: unknown, _system: string, signal: AbortSignal) =>
        new Promise((resolve, reject) => {
          signals.push(signal);
          signal.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
          if (signals.length > 1) {
            resolveSecond = () =>
              resolve({
                text: "",
                output: { status: "continue", characterMessage: "Ok", score: 10 },
              });
          }
        }),
    );

    const { result } = renderHook(() => useRoleplayChat("local"));

    await act(async () => {
      void result.current.sendMessage("one");
      await Promise.resolve();
    });
    await act(async () => {
      void result.current.sendMessage("two");
      await Promise.resolve();
    });

    // Первый (отменённый) запрос не должен сбросить isLoading второго.
    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      resolveSecond?.();
    });
    expect(result.current.isLoading).toBe(false);
    expect(ctx.addMessage).toHaveBeenCalledWith(
      "scene-1",
      expect.objectContaining({ role: "character", text: "Ok" }),
    );
  });

  it("успешный ответ очищает предыдущую ошибку", async () => {
    llm.generateRoleplayResponse
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce({
        text: "",
        output: { status: "continue", characterMessage: "Sure!", score: 20 },
      });

    const { result } = renderHook(() => useRoleplayChat("local"));

    await act(async () => {
      await expect(result.current.sendMessage("first")).rejects.toThrow();
    });
    expect(result.current.error).not.toBeNull();

    await act(async () => {
      await result.current.sendMessage("second");
    });
    expect(result.current.error).toBeNull();
  });
});
