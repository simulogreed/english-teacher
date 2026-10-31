/**
 * Дедлайн запроса к локальной модели — idle-based (простой, а не общая
 * длительность).
 *
 * Прежний механизм — один таймер на ВЕСЬ запрос (первая попытка + nudge-повтор
 * + выполнение инструмента + хвост стрима) — убивал живую генерацию: медленный
 * ответ (маршрутизатор + до 3× generateObject внутри инструмента) на локальной
 * 4B-модели легко превышал 300s и оставлял в чате мёртвое сообщение с красным
 * fallback-пузырём (см. useTeacherChat onFinish).
 *
 * Теперь дедлайн следит за простое:
 *
 *  - первичный таймер армируется на LLM_REQUEST_TIMEOUT_MS — молчание до
 *    первого чанка. Он же целиком покрывает нестриминговые вызовы
 *    (generateRoleplayResponse в client.ts): там touch() не вызывается,
 *    поведение то же, что раньше (один дедлайн на весь generateText);
 *  - touch(): приход чанка перезаряжает таймер на LLM_STREAM_STALL_MS —
 *    живой стрим живёт сколько нужно, суммарная длительность > 300s больше
 *    не ошибка сама по себе;
 *  - touch(LLM_TOOL_SILENCE_MS): чанк tool-input-available — последняя
 *    точка сигнала жизни (см. streamFromAttempt/runAgentAttempt), дальше
 *    идёт молчание выполнения инструмента (внутри 1–3 последовательных
 *    generateObject, до ~5 мин на медленной машине). На этот простой
 *    дедлайн продлевается целиком;
 *  - LLM_REQUEST_CAP_MS — абсолютный cap всего запроса, НЕ сбрасывается
 *    активностью: вечных запросов не бывает даже при постоянных чанках.
 *
 * Инварианты (проверяются tests/unit/lib/agentStream.test.ts и
 * tests/unit/lib/llm/requestTimeout.test.ts):
 *
 *  - Stop пользователя НЕ считается таймаутом (`timedOut()` остаётся false);
 *  - сработавший дедлайн не стреляет после завершения запроса — `dispose()`
 *    (и снимает оба таймера) вызывается на каждом пути завершения;
 *  - touch() после сработки дедлайн не воскрешает;
 *  - зависшая операция ловится не только abort'ом сигнала (стрим может не
 *    отреагировать), но и гонкой `race()` — тогда падает с
 *    LlmRequestTimeoutError.
 *
 * Пользователю показывается СУЩЕСТВУЮЩЕЕ сообщение из failureMessage.ts
 * (kind "timeout") — вторая классификация сбоев здесь не изобретается.
 */

/**
 * Первичный дедлайн запроса к модели, мс: молчание до первого чанка.
 *
 * Для нестриминговых вызовов (roleplay) — один дедлайн на весь запрос, как
 * раньше. Щедрое значение: локальная 4B-модель на инструменте может идти
 * минуту и больше, а запрос целиком — первая попытка + nudge-повтор +
 * выполнение инструмента + остаток стрима. Агрессивные 60s ломали бы живые
 * медленные ответы; вечное ожидание (без дедлайна) — тоже баг.
 */
export const LLM_REQUEST_TIMEOUT_MS = 300_000;

/**
 * Допустимый простой живого потока, мс: таймер перезаряжается на это
 * значение на каждый потреблённый чанк (см. touch() в agentStream.ts).
 * Между чанками стрима пауз больше нет — модель отдаёт дельты непрерывно.
 */
export const LLM_STREAM_STALL_MS = 120_000;

/**
 * Простой на время выполнения инструмента, мс. После tool-input-available
 * чанков нет: инструмент сам делает 1–3 последовательных generateObject на
 * 4B-модели (startLesson: грамматика → лексика → квиз; createRoadmap — с
 * внутренними повторами). Вызов модели внутри живого инструмента не
 * считается «молчанием» llama-server, но внешнего сигнала у нас нет —
 * поэтому grant длиннее worst-case выполнения инструмента.
 */
export const LLM_TOOL_SILENCE_MS = 600_000;

/**
 * Абсолютный cap всего запроса, мс. Не сбрасывается активностью: служит
 * последней защитой от вечного запроса и от безграничного продления
 * tool-silence (touch(x) ближе к cap просто не доживёт до срабатывания).
 */
export const LLM_REQUEST_CAP_MS = 900_000;

/**
 * Ошибка дедлайна. `message` содержит «timed out», поэтому её ловит
 * СУЩЕСТВУЮЩИЙ TIMEOUT_RE в failureMessage.ts → kind "timeout".
 * `name` намеренно НЕ «AbortError»: useChat отличает abort пользователя
 * по имени ошибки, и таймаут не должен притворяться остановкой.
 */
export class LlmRequestTimeoutError extends Error {
  constructor(timeoutMs: number = LLM_REQUEST_TIMEOUT_MS) {
    super(`Local LLM request timed out after ${timeoutMs}ms`);
    this.name = "LlmRequestTimeoutError";
  }
}

export interface RequestTimeout {
  /** Аборт по дедлайну (и по Stop, если передан userSignal) — в модель. */
  readonly signal: AbortSignal;
  /** true, если дедлайн уже сработал (для классификации ошибки). */
  timedOut(): boolean;
  /**
   * Перезарядить idle-таймер: чанк пришёл, llama-server жив.
   * Без аргумента — обычная пауза между чанками; с grantMs — запас на
   * «немую» фазу (выполнение инструмента). После сработки дедлайна
   * не работает (таймер не воскрешается).
   */
  touch(grantMs?: number): void;
  /**
   * Гонка операции с дедлайном: зависшая операция получает
   * LlmRequestTimeoutError, не дожидаясь реакции стрима на abort.
   */
  race<T>(operation: Promise<T>): Promise<T>;
  /** Снять оба таймера, когда запрос уже завершён (успех / ошибка / Stop). */
  dispose(): void;
}

export function createRequestTimeout(
  userSignal?: AbortSignal,
  timeoutMs: number = LLM_REQUEST_TIMEOUT_MS,
): RequestTimeout {
  const controller = new AbortController();
  let timedOut = false;
  let fired = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let capTimer: ReturnType<typeof setTimeout> | undefined;
  let fireRejection: (error: LlmRequestTimeoutError) => void = () => {};

  const rejection = new Promise<never>((_, reject) => {
    fireRejection = reject;
  });
  // Гонка может быть неактивна в момент срабатывания (таймер живёт дольше
  // операции) — без обработчика rejection стал бы unhandled.
  rejection.catch(() => {});

  const onUserAbort = () => controller.abort(userSignal?.reason);
  if (userSignal) {
    if (userSignal.aborted) controller.abort(userSignal.reason);
    else userSignal.addEventListener("abort", onUserAbort, { once: true });
  }

  /** Срабатывание дедлайна: идемпотентно, снимает оба таймера. */
  const fire = (ms: number) => {
    if (fired) return;
    fired = true;
    timedOut = true;
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    if (capTimer !== undefined) {
      clearTimeout(capTimer);
      capTimer = undefined;
    }
    const error = new LlmRequestTimeoutError(ms);
    // Сначала abort (стрим/fetch должны перехватить), затем rejection гонки.
    controller.abort(error);
    fireRejection(error);
  };

  const armIdle = (grantMs: number) => {
    if (fired) return;
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => fire(grantMs), grantMs);
  };

  // Молчание до первого чанка (для roleplay — весь запрос, touch не приходит).
  armIdle(timeoutMs);
  // Абсолютный cap против вечных запросов: не зависит от активности.
  capTimer = setTimeout(() => fire(LLM_REQUEST_CAP_MS), LLM_REQUEST_CAP_MS);

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    touch: (grantMs = LLM_STREAM_STALL_MS) => armIdle(grantMs),
    race: (operation) => Promise.race([operation, rejection]),
    dispose: () => {
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
      if (capTimer !== undefined) {
        clearTimeout(capTimer);
        capTimer = undefined;
      }
      userSignal?.removeEventListener("abort", onUserAbort);
    },
  };
}
