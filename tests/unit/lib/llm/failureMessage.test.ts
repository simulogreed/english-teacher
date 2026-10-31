import { describe, it, expect } from "vitest";
import {
  classifyLlmFailure,
  describeLlmFailure,
  isContextOverflowError,
} from "@/lib/llm/failureMessage";
import { LessonQualityError } from "@/lib/lessonQuality";

/**
 * Пользовательские сообщения о сбоях: причина переводится на понятную фразу,
 * сырые строки транспорта («fetch failed», «TypeError: ...») пользователю
 * не показываются. Поиск «429»/«402» удалён — это бессмысленно для
 * локального llama-server.
 */

describe("failureMessage: классификация сбоев", () => {
  it("сетевые сбои классифицируются как unreachable", () => {
    expect(classifyLlmFailure(new TypeError("fetch failed"))).toBe("unreachable");
    expect(classifyLlmFailure(new Error("connect ECONNREFUSED 127.0.0.1:8081"))).toBe(
      "unreachable",
    );
    expect(classifyLlmFailure(new Error("NetworkError when attempting to fetch resource."))).toBe(
      "unreachable",
    );
  });

  it("таймауты классифицируются как timeout", () => {
    expect(classifyLlmFailure(new Error("Request timed out."))).toBe("timeout");
    expect(classifyLlmFailure(new Error("ETIMEDOUT"))).toBe("timeout");
  });

  it("нечитаемый ответ модели классифицируется как unusable-reply", () => {
    expect(classifyLlmFailure(new Error("LLM response is not valid JSON. Raw start: {"))).toBe(
      "unusable-reply",
    );
    expect(classifyLlmFailure(new Error("Empty LLM response"))).toBe("unusable-reply");
    expect(classifyLlmFailure(new Error("LLM response missing 'characterMessage' field"))).toBe(
      "unusable-reply",
    );
  });

  it("прочее — unknown, не-Error-объекты тоже", () => {
    expect(classifyLlmFailure(new Error("something odd"))).toBe("unknown");
    expect(classifyLlmFailure("plain string")).toBe("unknown");
    expect(classifyLlmFailure(null)).toBe("unknown");
    expect(classifyLlmFailure(undefined)).toBe("unknown");
  });
});

describe("failureMessage: переполнение контекста (F1 rework)", () => {
  it("узнаёт строки llama-server, при которых повтор бесполезен", () => {
    expect(
      isContextOverflowError(
        new Error("request (18209 tokens) exceeds the available context size, try increasing it"),
      ),
    ).toBe(true);
    expect(isContextOverflowError(new Error("prompt is too long: 20000 tokens"))).toBe(true);
    expect(isContextOverflowError(new Error("too many tokens in the prompt"))).toBe(true);
  });

  it("смотрит в responseBody и cause, не только в message", () => {
    expect(isContextOverflowError({ responseBody: "prompt is too long" })).toBe(true);
    expect(
      isContextOverflowError(new Error("failed", { cause: new Error("too many tokens") })),
    ).toBe(true);
  });

  it("находит переполнение в обёрнутой ошибке SDK: cause → responseBody/errors", () => {
    // AI SDK кладёт тело 400 в responseBody, провайдер может завернуть его в
    // не-Error объект; нераспознанное переполнение = лишний POST (fallback/retry).
    expect(
      isContextOverflowError(
        new Error("Bad Request", {
          cause: {
            responseBody: '{"error":{"message":"the request exceeds the available context size"}}',
          },
        }),
      ),
    ).toBe(true);
    expect(
      isContextOverflowError({
        message: "AI_APICallError",
        cause: { error: { message: "prompt is too long" } },
      }),
    ).toBe(true);
    expect(isContextOverflowError({ errors: [new Error("too many tokens")] })).toBe(true);
  });

  it("обычные сбои не считает переполнением", () => {
    expect(isContextOverflowError(new Error("fetch failed"))).toBe(false);
    expect(isContextOverflowError(new Error("Request timed out."))).toBe(false);
    expect(isContextOverflowError(null)).toBe(false);
    expect(isContextOverflowError(undefined)).toBe(false);
  });
});

describe("failureMessage: урок с фактическими ошибками (F6)", () => {
  it("LessonQualityError классифицируется как lesson-quality с советом повторить", () => {
    const error = new LessonQualityError("после проверки осталось 2 правил (нужно ≥3)");

    expect(classifyLlmFailure(error)).toBe("lesson-quality");
    expect(classifyLlmFailure(new Error("lesson quality: inconsistent examples"))).toBe(
      "lesson-quality",
    );

    const message = describeLlmFailure(error);
    expect(message).toMatch(/фактическими ошибками/i);
    expect(message).toMatch(/Повторить/);
  });

  it("не перебивает существующие классы сбоев", () => {
    expect(classifyLlmFailure(new TypeError("fetch failed"))).toBe("unreachable");
    expect(classifyLlmFailure(new Error("Empty LLM response"))).toBe("unusable-reply");
    expect(classifyLlmFailure(new Error("prompt is too long"))).toBe("context-overflow");
    expect(classifyLlmFailure(new Error("something odd"))).toBe("unknown");
  });
});

describe("failureMessage: пользовательский текст", () => {
  it("каждый класс отдаёт понятное русское сообщение без сырых деталей", () => {
    const network = new TypeError("fetch failed");
    const message = describeLlmFailure(network);

    expect(message).toMatch(/моделью/i);
    expect(message).not.toContain("fetch failed");

    expect(describeLlmFailure(new Error("Request timed out."))).toMatch(/не ответила/i);
    expect(describeLlmFailure(new Error("Empty LLM response"))).toMatch(/нечитаемый ответ/i);
    expect(describeLlmFailure(new Error("???"))).toMatch(/Не удалось получить ответ/i);
  });
});
