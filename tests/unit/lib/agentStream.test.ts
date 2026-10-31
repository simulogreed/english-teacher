import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  runAgentAttempt,
  streamFromAttempt,
  runWithToolCallRetry,
  type AttemptResult,
  RETRY_NUDGE,
  UNUSABLE_REPLY_TEXT,
} from "@/lib/llm/agentStream";
import {
  createRequestTimeout,
  LLM_REQUEST_TIMEOUT_MS,
  LLM_STREAM_STALL_MS,
  LLM_TOOL_SILENCE_MS,
  LlmRequestTimeoutError,
} from "@/lib/llm/requestTimeout";
import { classifyLlmFailure, describeLlmFailure } from "@/lib/llm/failureMessage";

type Chunk = { type: string; delta?: string; [k: string]: unknown };

async function* fromArray(chunks: Chunk[]): AsyncGenerator<Chunk> {
  for (const c of chunks) yield c;
}

function makeCreate(chunksPerAttempt: Chunk[][]) {
  let call = 0;
  return vi.fn((_nudge: string | null) => {
    const chunks = chunksPerAttempt[Math.min(call, chunksPerAttempt.length - 1)];
    call += 1;
    return (signal: AbortSignal) => {
      void signal;
      return Promise.resolve(fromArray(chunks));
    };
  });
}

async function collect(stream: ReadableStream<Chunk>): Promise<Chunk[]> {
  const out: Chunk[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    out.push(value);
  }
  return out;
}

describe("agentStream: runAgentAttempt", () => {
  it("commit при первом tool-входе: rest лениво доступен", async () => {
    const chunks: Chunk[] = [
      { type: "start" },
      { type: "tool-input-start" },
      { type: "tool-input-available" },
      { type: "tool-output-available" },
      { type: "finish" },
    ];
    const attempt = await runAgentAttempt(() => Promise.resolve(fromArray(chunks)));
    expect(attempt.committed).toBe(true);
    const out = await collect(streamFromAttempt(attempt));
    expect(out.map((c) => c.type)).toEqual(chunks.map((c) => c.type));
  });

  it("streamFromAttempt отдаёт ReadableStream (контракт useChat: pipeThrough)", async () => {
    const chunks: Chunk[] = [
      { type: "start" },
      { type: "tool-input-start" },
      { type: "tool-output-available" },
      { type: "finish" },
    ];
    const attempt = await runAgentAttempt(() => Promise.resolve(fromArray(chunks)));
    const stream = streamFromAttempt(attempt);

    // AI SDK читает поток через pipeThrough — без него useChat падает с
    // "stream.pipeThrough is not a function" и откатывает чат.
    expect(typeof (stream as { pipeThrough?: unknown }).pipeThrough).toBe("function");

    const reader = stream.pipeThrough(new TransformStream<Chunk, Chunk>()).getReader();
    const seen: string[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      seen.push(value.type);
    }
    expect(seen).toEqual(chunks.map((c) => c.type));
  });

  it("fail при завершении без tool call (псевдо-вызов текстом)", async () => {
    const chunks: Chunk[] = [
      { type: "start" },
      { type: "text-delta", delta: 'chat({ language: "english" })' },
      { type: "finish-step" },
      { type: "finish" },
    ];
    const attempt = await runAgentAttempt(() => Promise.resolve(fromArray(chunks)));
    expect(attempt.committed).toBe(false);
    // решение принимается на finish-step — finish не дочитывается
    expect(attempt.prefix.map((c) => c.type)).toEqual(["start", "text-delta", "finish-step"]);
    expect(attempt.rest).toBeNull();
  });

  it("fail и ранний обрыв при дегенеративном переполнении текста", async () => {
    const long = "x".repeat(700);
    const chunks: Chunk[] = [
      { type: "start" },
      { type: "text-delta", delta: long },
      { type: "finish" },
    ];
    const attempt = await runAgentAttempt(() => Promise.resolve(fromArray(chunks)));
    expect(attempt.committed).toBe(false);
    // решено на первом чанке с переполнением — finish не дочитан
    expect(attempt.prefix.some((c) => c.type === "finish")).toBe(false);
  });

  it("commit при ошибке потока (ошибка уходит клиенту)", async () => {
    const chunks: Chunk[] = [
      { type: "start" },
      { type: "error", errorText: "server down" },
      { type: "finish" },
    ];
    const attempt = await runAgentAttempt(() => Promise.resolve(fromArray(chunks)));
    expect(attempt.committed).toBe(true);
  });

  it("пользовательский abort не провоцирует повтор", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const attempt = await runAgentAttempt(
      () => Promise.resolve(fromArray([{ type: "start" }])),
      ctrl.signal,
    );
    expect(attempt.committed).toBe(false);
    expect(attempt.abortedByUser).toBe(true);
  });
});

describe("agentStream: runWithToolCallRetry", () => {
  it("первая попытка успешна — повтор не вызывается", async () => {
    const create = makeCreate([
      [{ type: "start" }, { type: "tool-input-start" }, { type: "finish" }],
    ]);
    const out = await collect(await runWithToolCallRetry(create));
    expect(create).toHaveBeenCalledTimes(1);
    expect(out.some((c) => c.type === "tool-input-start")).toBe(true);
  });

  it("провал первой попытки → повтор с nudge-сообщением", async () => {
    const create = makeCreate([
      [
        { type: "start" },
        { type: "text-delta", delta: 'chat({ language: "english" })' },
        { type: "finish" },
      ],
      [
        { type: "start" },
        { type: "tool-input-start" },
        { type: "tool-output-available" },
        { type: "finish" },
      ],
    ]);
    const out = await collect(await runWithToolCallRetry(create));
    expect(create).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenNthCalledWith(1, null);
    expect(create).toHaveBeenNthCalledWith(2, RETRY_NUDGE);
    expect(out.some((c) => c.type === "tool-input-start")).toBe(true);
    // мусор первой попытки не утёк клиенту
    expect(out.some((c) => c.type === "text-delta")).toBe(false);
  });

  it("обе попытки без tool call → error вместо текста модели", async () => {
    const create = makeCreate([
      [
        { type: "start" },
        { type: "text-delta", delta: 'chat({ language: "english" })' },
        { type: "finish" },
      ],
      [
        { type: "start" },
        { type: "text-delta", delta: 'chat({ language: "english" })' },
        { type: "finish" },
      ],
    ]);
    const out = await collect(await runWithToolCallRetry(create));
    expect(create).toHaveBeenCalledTimes(2);
    // Текст модели не должен дойти до чата: он отравил бы историю,
    // и модель начала бы отвечать псевдо-вызовом на каждое сообщение.
    expect(out.map((c) => c.type)).not.toContain("text-delta");
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe("error");
    expect(out[0].errorText).toBe(UNUSABLE_REPLY_TEXT);
  });

  it("ошибка в первой попытке не дублируется повтором", async () => {
    const create = makeCreate([[{ type: "error", errorText: "boom" }, { type: "finish" }]]);
    const out = await collect(await runWithToolCallRetry(create));
    expect(create).toHaveBeenCalledTimes(1);
    expect(out.map((c) => c.type)).toContain("error");
  });

  it("переполнение контекста → одна попытка, nudge-повтор не шлётся (F1 rework)", async () => {
    // Nudge-сообщение делает запрос ещё больше — вместо повтора ошибка уходит
    // наверх сразу (наблюдались 3 одинаковых задачи за 7 секунд).
    const overflow = new Error("request (18209 tokens) exceeds the available context size");
    const create = vi.fn(
      (_nudge: string | null) => (_signal: AbortSignal) => Promise.reject(overflow),
    );

    await expect(runWithToolCallRetry(create)).rejects.toBe(overflow);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(null);
  });

  it("обёрнутое переполнение (cause → responseBody) тоже без повторов", async () => {
    const wrapped = new Error("Bad Request", {
      cause: { responseBody: '{"error":{"message":"exceeds the available context size"}}' },
    });
    const create = vi.fn(
      (_nudge: string | null) => (_signal: AbortSignal) => Promise.reject(wrapped),
    );

    await expect(runWithToolCallRetry(create)).rejects.toBe(wrapped);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

/**
 * Дедлайн запроса (LLM_REQUEST_TIMEOUT_MS): зависший llama-server (жив, но
 * молчит) раньше оставлял useChat навсегда в статусе «submitted» с вечным
 * индикатором набора. Здесь проверяется, что дедлайн (1) рвёт зависшую
 * попытку и остаток стрима с ошибкой kind "timeout", (2) НЕ считает
 * остановку пользователя таймаутом и (3) снимается на каждом пути
 * завершения — по завершённому запросу он ничего не стреляет.
 */
describe("agentStream: дедлайн запроса", () => {
  beforeEach(() => {
    // Fakes только таймеры, которыми владеем: фейк queueMicrotask/nextTick
    // ломает промисы SDK, а дедлайну нужен ровно setTimeout/clearTimeout.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Прокачивает микрозадачи, чтобы finally/dispose доиграли до конца. */
  async function flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }

  /** Попытка, которая висит вечно: не отдаёт чанков и не реагирует на abort. */
  function stalledAttempt() {
    return (_nudge: string | null) => (_signal: AbortSignal) =>
      new Promise<AsyncIterable<Chunk>>(() => {});
  }

  /** Поток, который сразу отдаёт tool-part (commit), а затем виснет. */
  function commitThenStall(): AsyncIterable<Chunk> {
    const chunks: Chunk[] = [
      { type: "start" },
      { type: "tool-input-start" },
      { type: "tool-output-available" },
    ];
    return {
      [Symbol.asyncIterator]: () => {
        let i = 0;
        return {
          next: (): Promise<IteratorResult<Chunk>> => {
            if (i < chunks.length) {
              return Promise.resolve({ value: chunks[i++], done: false });
            }
            return new Promise<never>(() => {});
          },
        };
      },
    };
  }

  it("зависшая попытка рвётся дедлайном и классифицируется как timeout", async () => {
    const create = vi.fn(stalledAttempt());
    // Обработчик вешается ДО продвижения таймера — иначе rejection станет
    // unhandled и обрушит прогон.
    const pending = runWithToolCallRetry(create).then(
      () => ({ ok: true as const, error: null }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    await vi.advanceTimersByTimeAsync(LLM_REQUEST_TIMEOUT_MS + 1000);

    const { error } = await pending;
    expect(error).toBeInstanceOf(LlmRequestTimeoutError);
    // Существующая классификация (failureMessage.ts), без второго классификатора.
    expect(classifyLlmFailure(error)).toBe("timeout");
    expect(describeLlmFailure(error)).toMatch(/не ответила/i);
    // Таймер снят в catch — работа не остаётся с вечным ожиданием.
    expect(vi.getTimerCount()).toBe(0);
  });

  it("Stop пользователя — не таймаут: таймер снят, поздний дедлайн молчит", async () => {
    const create = vi.fn(
      (_nudge: string | null) => (signal: AbortSignal) =>
        new Promise<AsyncIterable<Chunk>>((resolve) => {
          const finish = () => resolve(fromArray([]));
          if (signal.aborted) finish();
          else signal.addEventListener("abort", finish, { once: true });
        }),
    );
    const ctrl = new AbortController();
    const pending = runWithToolCallRetry(create, ctrl.signal).then(
      (stream) => ({ ok: true as const, stream }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    ctrl.abort();
    const result = await pending;

    if (!result.ok) throw result.error;
    expect(vi.getTimerCount()).toBe(0);
    // Снятый дедлайн не стреляет после Stop: поток остаётся читаемым.
    await vi.advanceTimersByTimeAsync(LLM_REQUEST_TIMEOUT_MS * 2);
    await expect(collect(result.stream)).resolves.toEqual([]);
  });

  it("зависший остаток после commit рвёт поток клиента ошибкой таймаута", async () => {
    const create = vi.fn(
      (_nudge: string | null) => (_signal: AbortSignal) => Promise.resolve(commitThenStall()),
    );
    const stream = await runWithToolCallRetry(create);
    const pending = collect(stream).then(
      () => ({ ok: true as const, error: null }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    await vi.advanceTimersByTimeAsync(LLM_REQUEST_TIMEOUT_MS + 1000);
    await flushMicrotasks();

    const result = await pending;
    if (result.ok) throw new Error("ожидалась ошибка дедлайна по остатку стрима");
    expect(result.error).toBeInstanceOf(LlmRequestTimeoutError);
    expect(classifyLlmFailure(result.error)).toBe("timeout");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("успешный поток снимает дедлайн — поздний таймер ничего не ломает", async () => {
    const create = makeCreate([[{ type: "start" }, { type: "tool-input-start" }]]);
    const stream = await runWithToolCallRetry(create);
    const reader = stream.getReader();

    const seen: Chunk[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      seen.push(value);
    }
    expect(seen.map((c) => c.type)).toEqual(["start", "tool-input-start"]);
    // Дедлайн снят по close — по завершённому запросу он не может стрельнуть.
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(LLM_REQUEST_TIMEOUT_MS * 2);
    await expect(reader.read()).resolves.toEqual({ done: true, value: undefined });
  });
});

/**
 * Дедлайн idle-based (см. requestTimeout.ts): потреблённый чанк перезаряжает
 * таймер, а не «самозапускается» на всю суммарную длительность запроса. Живой
 * стрим (llama-server отдаёт чанки) не обрывается суммарным лимитом 300s; после
 * tool-input-available идёт молчание выполнения инструмента, и дедлайн
 * продлевается на LLM_TOOL_SILENCE_MS; вечное молчание всё равно рвётся.
 */
describe("agentStream: дедлайн по простою, а не по общей длительности", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Прокачивает микрозадачи, чтобы разрешившиеся гонки доложились. */
  async function flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }

  /**
   * Поток, отдающий по чанку через заданную паузу (fake timers), а по исчерпании
   * пауз — молчащий вечно (имитация зависшего llama-сервера или инструмента).
   */
  function timedStream(gapsMs: number[], chunkTypes: string[]): AsyncIterable<Chunk> {
    let i = 0;
    return {
      [Symbol.asyncIterator]: () => ({
        next: (): Promise<IteratorResult<Chunk>> => {
          if (i >= chunkTypes.length) return new Promise(() => {}) as Promise<never>;
          const gap = gapsMs[i];
          const type = chunkTypes[i];
          i += 1;
          return new Promise<IteratorResult<Chunk>>((resolve) => {
            setTimeout(() => resolve({ value: { type }, done: false }), gap);
          });
        },
      }),
    };
  }

  it("runAgentAttempt: чанки реже 300s суммарно, но живее stall — попытка живёт", async () => {
    // Дельты идут с паузами 150/90/60s; чанк #3 приходит РОВНО на 300s —
    // прежний суммарный дедлайн уже сработал бы, idle-таймер сбрасывается
    // каждым чанком.
    const timeout = createRequestTimeout();
    const pending = runAgentAttempt(
      () =>
        Promise.resolve(
          timedStream([150_000, 90_000, 60_000], ["start", "text-delta", "text-delta"]),
        ),
      undefined,
      timeout,
    ).then(
      (attempt) => ({ ok: true as const, attempt }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    // Третий чанк приходит на 300s и снова перезаряжает дедлайн: попытка ещё
    // жива — оба таймера (idle + cap) на месте.
    await vi.advanceTimersByTimeAsync(300_000);
    await flushMicrotasks();
    expect(vi.getTimerCount()).toBe(2);

    // Молчание после последнего чанка: почти до конца stall — живо…
    await vi.advanceTimersByTimeAsync(LLM_STREAM_STALL_MS - 1_000);
    await flushMicrotasks();
    expect(vi.getTimerCount()).toBe(2);

    // …после — рвётся на stall (не на суммарный лимит).
    await vi.advanceTimersByTimeAsync(1_100);
    await flushMicrotasks();
    expect(timeout.timedOut()).toBe(true);
    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(LlmRequestTimeoutError);
      expect(classifyLlmFailure(result.error)).toBe("timeout");
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it("streamFromAttempt: выполнение инструмента (молчание) живёт на своём grant", async () => {
    const attempt: AttemptResult<Chunk> = {
      committed: true,
      prefix: [],
      rest: timedStream([60_000, 60_000, 60_000], ["start", "text-delta", "tool-input-available"])[
        Symbol.asyncIterator
      ](),
      abortedByUser: false,
    };
    const timeout = createRequestTimeout();
    const stream = streamFromAttempt(attempt, timeout);
    const reader = stream.getReader();

    // Три чанка по паузам, каждый перезаряжает дедлайн.
    for (const expected of ["start", "text-delta", "tool-input-available"]) {
      const read = reader.read();
      await vi.advanceTimersByTimeAsync(60_000);
      await flushMicrotasks();
      await expect(read).resolves.toEqual({ done: false, value: { type: expected } });
      // Суммарная длительность давно бы вышла за общий лимит — а мы живы.
      expect(timeout.timedOut()).toBe(false);
    }

    // Дальше — инструмент: grant молчания, а не обычный stall.
    let settled = false;
    const pending = reader.read().then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await vi.advanceTimersByTimeAsync(LLM_TOOL_SILENCE_MS - 1_000);
    await flushMicrotasks();
    expect(settled).toBe(false); // grant ещё жив — молчание инструмента допустимо

    await vi.advanceTimersByTimeAsync(2_000);
    await flushMicrotasks();
    expect(settled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(timeout.timedOut()).toBe(true);
    // Ошибка дедлайна видна на сигнале (abort reason) — это и есть то,
    // что ловит существующий failureMessage (kind "timeout").
    expect(timeout.signal.reason).toBeInstanceOf(LlmRequestTimeoutError);
  });
});
