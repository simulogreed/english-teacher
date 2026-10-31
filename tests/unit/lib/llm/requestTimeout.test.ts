import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createRequestTimeout,
  LLM_REQUEST_TIMEOUT_MS,
  LLM_STREAM_STALL_MS,
  LLM_TOOL_SILENCE_MS,
  LLM_REQUEST_CAP_MS,
  LlmRequestTimeoutError,
} from "@/lib/llm/requestTimeout";
import { classifyLlmFailure, describeLlmFailure } from "@/lib/llm/failureMessage";

/**
 * Контракт idle-дедлайна (requestTimeout.ts): дедлайн следит за ПРОСТОЕМ,
 * а не за общей длительностью запроса. Живой llama-server (чанки приходят)
 * не обрывается по суммарному лимиту; молчание всегда приводит к ошибке
 * LlmRequestTimeoutError, которая классифицируется как "timeout"
 * (failureMessage). Stop пользователя таймаутом не считается.
 */

describe("createRequestTimeout: idle-дедлайн (stall + cap)", () => {
  beforeEach(() => {
    // Фейкаем только таймеры, которыми владеем: queueMicrotask/nextTick
    // фейкать нельзя — ломаются промисы гонки (см. agentStream.test.ts).
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Прокачивает микрозадачи, чтобы rejection гонки дошёл до обработчика. */
  async function flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }

  /** Вечный «зависший» await: гонка обязана снять его ошибкой дедлайна. */
  function hang(): Promise<never> {
    return new Promise(() => {});
  }

  /** Наблюдение за гонкой: settled=true и error — после срабатывания дедлайна. */
  function watch(timeout: ReturnType<typeof createRequestTimeout>) {
    let settled = false;
    let error: unknown = null;
    void timeout.race(hang()).then(
      () => {
        settled = true;
      },
      (err: unknown) => {
        error = err;
        settled = true;
      },
    );
    return {
      get settled() {
        return settled;
      },
      get error() {
        return error;
      },
    };
  }

  it("молчание от старта рвётся дедлайном: kind timeout, name НЕ AbortError", async () => {
    const timeout = createRequestTimeout();
    const race = watch(timeout);

    await vi.advanceTimersByTimeAsync(LLM_REQUEST_TIMEOUT_MS + 1000);
    await flushMicrotasks();

    expect(race.settled).toBe(true);
    expect(race.error).toBeInstanceOf(LlmRequestTimeoutError);
    expect((race.error as Error).name).not.toBe("AbortError");
    // Существующая классификация failureMessage.ts, без второго классификатора.
    expect(classifyLlmFailure(race.error)).toBe("timeout");
    expect(describeLlmFailure(race.error)).toMatch(/не ответила вовремя/);
    expect(timeout.timedOut()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("активность продлевает дедлайн: живой стрим живёт дольше суммарного лимита", async () => {
    const timeout = createRequestTimeout();
    const race = watch(timeout);

    // Чанки каждые 60s; без touch() первичный дедлайн убил бы запрос на 300s.
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(60_000);
      timeout.touch(); // чанк пришёл — llama-server жив
    }
    // Прошло 600s (> 300s) — запрос всё ещё жив.
    expect(race.settled).toBe(false);

    // Молчание после последнего чанка: дедлайн срабатывает на stall.
    await vi.advanceTimersByTimeAsync(LLM_STREAM_STALL_MS - 1000);
    await flushMicrotasks();
    expect(race.settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1_100);
    await flushMicrotasks();
    expect(race.settled).toBe(true);
    expect(race.error).toBeInstanceOf(LlmRequestTimeoutError);
    expect(timeout.timedOut()).toBe(true);
  });

  it("touch с запасом на инструмент: дольше stall молчание живёт, потом рвётся", async () => {
    const timeout = createRequestTimeout();
    const race = watch(timeout);

    timeout.touch(LLM_TOOL_SILENCE_MS); // tool-input-available, начинается инструмент

    // Простое дольше обычного stall — инструмент «работает», не рвём.
    await vi.advanceTimersByTimeAsync(LLM_STREAM_STALL_MS + 2000);
    await flushMicrotasks();
    expect(race.settled).toBe(false);

    await vi.advanceTimersByTimeAsync(LLM_TOOL_SILENCE_MS - LLM_STREAM_STALL_MS);
    await flushMicrotasks();
    expect(race.settled).toBe(true);
    expect(race.error).toBeInstanceOf(LlmRequestTimeoutError);
  });

  it("непрерывная активность всё же ограничена абсолютным cap", async () => {
    const timeout = createRequestTimeout();
    const race = watch(timeout);

    // Чанки каждые 60s в течение всего cap: cap не сбрасывается активностью.
    let elapsed = 0;
    while (elapsed + 60_000 <= LLM_REQUEST_CAP_MS) {
      await vi.advanceTimersByTimeAsync(60_000);
      elapsed += 60_000;
      timeout.touch();
    }
    await flushMicrotasks();

    expect(race.settled).toBe(true);
    expect(race.error).toBeInstanceOf(LlmRequestTimeoutError);
    expect(timeout.timedOut()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("Stop пользователя — не таймаут: timedOut() false, dispose снимает таймеры", async () => {
    const userCtrl = new AbortController();
    const timeout = createRequestTimeout(userCtrl.signal);
    const race = watch(timeout);

    userCtrl.abort();
    timeout.dispose();

    await vi.advanceTimersByTimeAsync(LLM_REQUEST_CAP_MS * 2);
    await flushMicrotasks();

    expect(race.settled).toBe(false); // гонке нечего отдавать — Stop не ошибка
    expect(timeout.timedOut()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("touch после сработки дедлайн не воскрешает", async () => {
    const timeout = createRequestTimeout();
    const race = watch(timeout);

    await vi.advanceTimersByTimeAsync(LLM_REQUEST_TIMEOUT_MS + 1000);
    await flushMicrotasks();
    expect(race.settled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    timeout.touch(); // опоздавший touch не перевооружает ничего
    await vi.advanceTimersByTimeAsync(LLM_REQUEST_CAP_MS);

    expect(race.settled).toBe(true);
    expect(timeout.timedOut()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
