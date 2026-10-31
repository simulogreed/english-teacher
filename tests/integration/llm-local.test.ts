import { describe, it, expect } from "vitest";
import { createAgentUIStream } from "ai";
import { createChoreographerAgent } from "@/agents/choreographer/agent";
import { llmGenerateObject, generateRoleplayResponse } from "@/lib/llm/client";
import { runWithToolCallRetry, RETRY_NUDGE } from "@/lib/llm/agentStream";

/**
 * Интеграция с живой локальной LLM (llama-server на 127.0.0.1:8081).
 * Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/llm-local.test.ts
 * Без сервера/флага — тесты пропускаются.
 */

const live =
  process.env.LIVE_LLM === "1" &&
  (await fetch("http://127.0.0.1:8081/health")
    .then((r) => r.ok)
    .catch(() => false));

describe.runIf(live)("локальная LLM (llama-server)", () => {
  it("generateText + Output.object (рольплей-схема)", async () => {
    const result = await generateRoleplayResponse(
      "local",
      [{ role: "user", content: "Hi! I'd like a coffee, please." }],
      "Ты — бариста в кафе. Отвечай по-английски, кратко. Формат: JSON со статусом continue, characterMessage, tip {text, phrases}, score.",
    );
    expect(typeof result.text).toBe("string");
    expect(result.output).not.toBeNull();
    const out = result.output as { status?: string; score?: number };
    expect(["continue", "completed"]).toContain(out.status);
    expect(typeof out.score).toBe("number");
  }, 120_000);

  it("llmGenerateObject: Zod-схема (generateObject)", async () => {
    const resp = await llmGenerateObject<{ status: string; score: number }>(
      "local",
      "roleplayResponseSchema",
      "Студент заказал кофе в кафе. Дай ответ персонажа по формату: status=continue, characterMessage (по-английски), tip {text по-русски, phrases: 1-2 английские фразы}, score 0-100.",
      "Ты — NPC в ролевой игре. Отвечай ТОЛЬКО валидным JSON.",
    );
    expect(["continue", "completed"]).toContain(resp.status);
    expect(typeof resp.score).toBe("number");
  }, 120_000);

  it("llmGenerateObject: JSON-текстовой путь (writingBlockSchema)", async () => {
    const block = await llmGenerateObject<{ writing_prompt: string }>(
      "local",
      "writingBlockSchema",
      'Сгенерируй задание на письмо для уровня B1. Ответ ТОЛЬКО JSON вида {"writing_prompt": "..."} — подробное ситуативное задание на английском (3-4 предложения).',
      "Ты составитель экзаменационных заданий.",
    );
    expect(typeof block.writing_prompt).toBe("string");
    expect(block.writing_prompt.length).toBeGreaterThan(20);
  }, 120_000);

  it("llmGenerateObject: listening-блок приходит с audio.transcript (нативный путь)", async () => {
    // Регресс: раньше схема была в TEXT_JSON_SCHEMAS, промпт обещал поля,
    // которых модель не видела, и она возвращала плоский {block_type,
    // transcript, questions} → "LLM response missing audio.transcript array".
    type Utterance = { speaker_id: string; text: string; timestamp_s: number };
    const block = await llmGenerateObject<{
      block_type: string;
      audio: { speakers: unknown[]; transcript: Utterance[] };
      questions: unknown[];
    }>(
      "local",
      "toeflListeningBlockSchema",
      'Generate a TOEFL iBT Listening lecture block for CEFR B1 level on the topic "the history of photography". Include exactly 6 questions. Transcript must be 8-15 utterances of natural spoken English.',
      "You are a TOEFL iBT test generator. Generate a single TOEFL iBT Listening lecture block with 6 questions for CEFR B1 level.\n\nYou MUST output ONLY valid JSON. No markdown, no code blocks, no text before or after.",
    );

    expect(block.block_type).toBe("lecture");
    expect(Array.isArray(block.audio.transcript)).toBe(true);
    expect(block.audio.transcript.length).toBeGreaterThanOrEqual(8);
    for (const u of block.audio.transcript) {
      expect(typeof u.speaker_id).toBe("string");
      expect(typeof u.text).toBe("string");
      expect(typeof u.timestamp_s).toBe("number");
    }
    expect(Array.isArray(block.audio.speakers)).toBe(true);
    expect(block.audio.speakers.length).toBeGreaterThan(0);
    expect(Array.isArray(block.questions)).toBe(true);
    expect(block.questions.length).toBe(6);
  }, 300_000);

  it("агент проходит полный цикл: инструменты + стрим UIMessage", async () => {
    const agent = createChoreographerAgent("local", undefined, undefined, undefined, {
      getRecentMessages: () => [],
    });

    const stream = await createAgentUIStream({
      agent,
      uiMessages: [
        {
          id: "m1",
          role: "user",
          parts: [{ type: "text", text: "Начни урок по теме Present Simple" }],
        },
      ],
    });

    const types: string[] = [];
    const tools: string[] = [];
    let errorText: string | null = null;

    for await (const chunk of stream as AsyncIterable<any>) {
      if (chunk?.type) types.push(chunk.type);
      if (chunk?.type === "tool-input-available" && chunk.toolName) {
        tools.push(chunk.toolName);
      }
      if (chunk?.type === "error") {
        errorText = chunk.errorText ?? JSON.stringify(chunk.error ?? chunk);
      }
    }

    expect(errorText).toBeNull();
    expect(tools.length > 0 || types.some((t) => t.startsWith("text"))).toBe(true);
  }, 240_000);

  it("конвейер с nudge-повтором: на любые входы клиент получает tool call", async () => {
    // Регресс: Qwen3-4B на английских входах (например "Help me please")
    // печатает псевдо-вызов 'chat({ language: "english" })' текстом вместо
    // tool call. Транспорт ловит это и повторяет с nudge-сообщением.
    const inputs = [
      "Help me please",
      "Help me please",
      "I want to learn English",
      "Привет!",
      "Как сказать 'у меня болит голова'?",
      "Спасибо!",
    ];

    for (const text of inputs) {
      const messages = [{ id: "m1", role: "user", parts: [{ type: "text", text }] }];
      const create = (nudge: string | null) => {
        const agent = createChoreographerAgent("local", undefined, undefined, undefined, {
          getRecentMessages: () => messages as never,
        });
        const uiMessages = nudge
          ? [
              ...messages,
              { id: "tool-retry-nudge", role: "user", parts: [{ type: "text", text: nudge }] },
            ]
          : messages;
        return (signal: AbortSignal) =>
          createAgentUIStream({ agent, uiMessages: uiMessages as never, abortSignal: signal });
      };

      const stream = await runWithToolCallRetry(create);

      let sawTool = false;
      let textOut = "";

      for await (const c of stream as AsyncIterable<any>) {
        if (c.type === "tool-input-available") sawTool = true;
        if (c.type === "text-delta") textOut += c.delta ?? c.text ?? "";
      }
      expect(
        sawTool,
        `input="${text}": ожидали tool call, получили текст "${textOut.slice(0, 120)}"`,
      ).toBe(true);
      void RETRY_NUDGE;
    }
  }, 600_000);
});
