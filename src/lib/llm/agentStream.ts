/**
 * Транспортный слой над потоком агента: ловит «текст вместо tool call».
 *
 * Модель (Qwen3-4B) на части входов печатает псевдо-вызов текстом
 * («chat({ language: "english" })») вместо настоящего tool call.
 * Первая попытка мониторится до первого tool-входа; если поток
 * завершился без tool call (или пошёл в дегенеративный цикл) —
 * повторяем с nudge-сообщением о нарушении формата.
 */

import { logger } from "@/lib/logger";
import { isContextOverflowError } from "@/lib/llm/failureMessage";
import {
  createRequestTimeout,
  LLM_TOOL_SILENCE_MS,
  LlmRequestTimeoutError,
  type RequestTimeout,
} from "@/lib/llm/requestTimeout";

/**
 * Потреблённый чанк — признак жизни llama-server: idle-дедлайн перезаряжается.
 * tool-input-available — последний чанк перед молчанием выполнения
 * инструмента (внутри 1–3 generateObject без внешних сигналов), поэтому
 * дедлайн продлевается сразу на LLM_TOOL_SILENCE_MS, а не на обычный stall.
 */
function feedTimeout(timeout: RequestTimeout, chunkType: string): void {
  timeout.touch(chunkType === "tool-input-available" ? LLM_TOOL_SILENCE_MS : undefined);
}

export const RETRY_NUDGE =
  "[СИСТЕМА] Нарушен формат: предыдущий ответ должен быть вызовом инструмента, а не текстом. СЕЙЧАС вызови ровно один tool из списка (для обычного разговора — chat), аргументы строго по описанию. Никакого текста.";

/**
 * Обе попытки провалились (модель напечатала имитацию вызова текстом).
 * Такой текст нельзя отдавать клиенту: он оседает в истории чата, и модель
 * на следующих сообщениях начинает копировать псевдо-вызов вместо tool call —
 * разговор ломается полностью. Вместо текста отдаём error: useChat вызовет
 * onError, приложение откатит сообщение и вернёт ввод пользователю.
 */
export const UNUSABLE_REPLY_TEXT =
  "Локальная модель ответила без вызова инструмента — ответ скрыт. Отправьте сообщение ещё раз.";

/** Суммарная длина текста без tool call, после которой считаем дегенерацией. */
const TEXT_OVERFLOW_LIMIT = 600;

type AnyRecord = Record<string, unknown>;

export interface AttemptResult<C> {
  /** true — поток можно отдавать клиенту как есть (tool call виден). */
  committed: boolean;
  /** Накопленные чанки до решения (или весь поток при failed). */
  prefix: C[];
  /** Остаток потока при committed (лениво читается в стриме). */
  rest: AsyncIterator<C> | null;
  /** Пользователь сам прервал запрос — повтор не делаем. */
  abortedByUser: boolean;
}

function chunkType(c: unknown): string {
  return (c as AnyRecord)?.type as string;
}

function deltaLength(c: unknown): number {
  const d = (c as AnyRecord)?.delta;
  return typeof d === "string" ? d.length : 0;
}

/**
 * Читает поток агента до решения: commit (первый tool-вход / ошибка /
 * abort) или fail (финал без tool call, переполнение текста).
 *
 * `timeout` (если передан) — дедлайн всего запроса: он рвёт зависшую попытку
 * (и через `race`, и abort'ом `ctrl` в модель) и превращает тихое завершение
 * потока по дедлайну в LlmRequestTimeoutError. Stop пользователя при этом
 * таймаутом НЕ считается: приоритет всегда у `userSignal`.
 */
export async function runAgentAttempt<C>(
  createStream: (abortSignal: AbortSignal) => Promise<AsyncIterable<C>>,
  userSignal?: AbortSignal,
  timeout?: RequestTimeout,
): Promise<AttemptResult<C>> {
  const ctrl = new AbortController();
  const onUserAbort = () => ctrl.abort();
  if (userSignal) {
    if (userSignal.aborted) ctrl.abort();
    else userSignal.addEventListener("abort", onUserAbort, { once: true });
  }
  // Дедлайн рвёт не только попытку, но и остаток стрима после commit:
  // listener остаётся до dispose() таймера, а не до конца попытки.
  if (timeout) {
    const onTimeoutAbort = () => ctrl.abort();
    if (timeout.signal.aborted) ctrl.abort();
    else timeout.signal.addEventListener("abort", onTimeoutAbort, { once: true });
  }

  try {
    const created = createStream(ctrl.signal);
    const stream = timeout ? await timeout.race(created) : await created;
    if (timeout?.timedOut() && userSignal?.aborted !== true) {
      throw new LlmRequestTimeoutError();
    }
    const iter = stream[Symbol.asyncIterator]();

    const prefix: C[] = [];
    let textLen = 0;
    let abortedByUser = false;

    for (;;) {
      const next = iter.next();
      const step: IteratorResult<C> = timeout ? await timeout.race(next) : await next;
      // Дедлайн мог «догнать» поток молча (закрыть его или отдать чанк) —
      // это таймаут, а не штатное завершение. Остановка пользователя
      // приоритетнее: её нельзя выдать за таймаут.
      if (timeout?.timedOut() && userSignal?.aborted !== true) {
        throw new LlmRequestTimeoutError();
      }
      const { value, done } = step;
      if (done) {
        abortedByUser = userSignal?.aborted === true;
        return { committed: false, prefix, rest: null, abortedByUser };
      }
      prefix.push(value);
      const t = chunkType(value);
      if (timeout) feedTimeout(timeout, t);

      if (t === "tool-input-start" || t === "tool-input-available") {
        return { committed: true, prefix, rest: iter, abortedByUser: false };
      }
      if (t === "error" || t === "abort") {
        // Реальная ошибка/прерывание — отдаём клиенту без повтора.
        abortedByUser = t === "abort" && userSignal?.aborted === true;
        return { committed: true, prefix, rest: iter, abortedByUser };
      }
      if (t === "text-delta") {
        textLen += deltaLength(value);
        if (textLen > TEXT_OVERFLOW_LIMIT) {
          // Дегенеративный цикл: бросаем попытку, не дочитывая.
          ctrl.abort();
          abortedByUser = userSignal?.aborted === true;
          return { committed: false, prefix, rest: null, abortedByUser };
        }
      }
      if (t === "finish" || t === "finish-step") {
        // stopWhen: stepCountIs(1) — первый шаг и есть финал.
        abortedByUser = userSignal?.aborted === true;
        return { committed: false, prefix, rest: null, abortedByUser };
      }
    }
  } finally {
    userSignal?.removeEventListener("abort", onUserAbort);
  }
}

/**
 * Строит поток для клиента из прочитанного префикса и остатка попытки.
 *
 * Возвращается именно ReadableStream, а не «голый» async-iterable: дальше поток
 * уходит в useChat → processUIMessageStream, который делает
 * `stream.pipeThrough(...)`. Без pipeThrough каждый ответ ломался с TypeError
 * и useChat откатывал историю чата (см. tests/integration/app-chat-live.test.tsx).
 *
 * С `timeout` поток остаётся под дедлайном запроса: зависший остаток стрима
 * (модель ушла в молчание после первого tool-part) рвётся с
 * LlmRequestTimeoutError, и useChat показывает существующее сообщение о
 * таймауте вместо вечного «печатает…». Закрытие/отмена снимают таймер —
 * после завершения запроса дедлайн ничего не стреляет.
 */
export function streamFromAttempt<C>(
  attempt: AttemptResult<C>,
  timeout?: RequestTimeout,
): ReadableStream<C> {
  const prefix = attempt.prefix;
  const rest = attempt.rest;
  let i = 0;
  let settled = false;

  const settle = () => {
    settled = true;
    timeout?.dispose();
  };

  return new ReadableStream<C>({
    start(controller) {
      if (!timeout) return;
      const failOnDeadline = () => {
        // Закрытый/ошибший поток error() игнорирует — опоздавший дедлайн
        // после завершения запроса не может ничего сломать.
        if (!settled) controller.error(new LlmRequestTimeoutError());
      };
      if (timeout.signal.aborted) failOnDeadline();
      else timeout.signal.addEventListener("abort", failOnDeadline, { once: true });
    },
    async pull(controller) {
      try {
        if (i < prefix.length) {
          controller.enqueue(prefix[i++]);
          return;
        }
        if (!rest) {
          controller.close();
          settle();
          return;
        }
        const next = rest.next();
        const { value, done } = timeout ? await timeout.race(next) : await next;
        if (done) {
          controller.close();
          settle();
        } else {
          if (timeout) feedTimeout(timeout, chunkType(value));
          controller.enqueue(value);
        }
      } catch (err) {
        settle();
        controller.error(timeout?.timedOut() ? new LlmRequestTimeoutError() : err);
      }
    },
    async cancel(reason) {
      // Остановка клиентом (кнопка Stop): префикс больше не отдаём,
      // остаток попытки закрываем — генерация обрывается.
      settle();
      i = prefix.length;
      if (rest?.return) await rest.return(reason);
    },
  });
}

/** Поток из одного error-чанка: useChat отдаёт его в onError и откатывает чат. */
function errorChunkStream<C>(errorText: string): ReadableStream<C> {
  return new ReadableStream<C>({
    start(controller) {
      controller.enqueue({ type: "error", errorText } as unknown as C);
      controller.close();
    },
  });
}

/**
 * Полный конвейер: попытка → (при провале) nudge-повтор → поток для клиента.
 *
 * Один вызов = один запрос = один дедлайн idle-based (см. requestTimeout.ts):
 * первичный таймер на молчание до первого чанка, touch() на каждый чанк,
 * grant на выполнение инструмента и абсолютный cap. Таймеры снимаются на
 * каждом пути завершения (успех, ошибка, Stop пользователя), поэтому
 * сработавший дедлайн не стреляет по уже завершённому запросу, а Stop
 * никогда не превращается в таймаут.
 */
export async function runWithToolCallRetry<C>(
  createAttempt: (
    extraNote: string | null,
  ) => (abortSignal: AbortSignal) => Promise<AsyncIterable<C>>,
  userSignal?: AbortSignal,
): Promise<ReadableStream<C>> {
  const timeout = createRequestTimeout();
  /**
   * Одна попытка. Переполнение контекста не лечится nudge-повтором: добавленное
   * сообщение делает запрос ещё больше, и он снова упирается в лимит
   * (наблюдались серии из 3 задач за 7 секунд). Ошибка уходит наверх сразу.
   */
  const attempt = async (extraNote: string | null) => {
    try {
      return await runAgentAttempt<C>(createAttempt(extraNote), userSignal, timeout);
    } catch (err) {
      if (isContextOverflowError(err)) {
        logger.error(
          "[agentStream] context overflow",
          `nudge retry skipped (extraNote=${extraNote ? "yes" : "no"})`,
        );
      }
      throw err;
    }
  };
  try {
    const first = await attempt(null);
    if (first.abortedByUser) {
      // Пользователь остановил запрос — дедлайн снимаем, ошибки не будет.
      timeout.dispose();
      return streamFromAttempt(first);
    }
    if (first.committed) {
      return streamFromAttempt(first, timeout);
    }

    const second = await attempt(RETRY_NUDGE);
    if (second.abortedByUser) {
      timeout.dispose();
      return streamFromAttempt(second);
    }
    if (second.committed) {
      return streamFromAttempt(second, timeout);
    }

    // Обе попытки сошлись в текст без tool call. Отдавать такой текст нельзя:
    // он остаётся в истории и травит последующие запросы (модель начинает
    // отвечать «chat({ language: \"english\" })» на каждое сообщение).
    logger.error(
      "[agentStream] no tool call after retry",
      "модель ответила текстом вместо вызова инструмента — клиенту отдан error",
    );
    timeout.dispose();
    return errorChunkStream<C>(UNUSABLE_REPLY_TEXT);
  } catch (err) {
    timeout.dispose();
    // Стрим мог отреагировать на abort дедлайна своей AbortError раньше
    // гонки — сообщаем о таймауте, если он действительно сработал и это
    // не остановка пользователя.
    if (
      timeout.timedOut() &&
      userSignal?.aborted !== true &&
      !(err instanceof LlmRequestTimeoutError)
    ) {
      throw new LlmRequestTimeoutError();
    }
    throw err;
  }
}
