import { describe, it, expect, vi, beforeEach } from "vitest";
import { createChoreographerAgent } from "@/agents/choreographer/agent";

// Mock the model provider (реальный модуль нужен заодно для
// LOCAL_LLM_TEMPERATURE — агент берёт температуру из общей константы).
vi.mock("@/agents/shared/model", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/agents/shared/model")>();
  return {
    ...actual,
    createModel: vi.fn((modelId) => ({
      modelId,
      specification: "mock-model",
    })),
  };
});

// Mock AI SDK
vi.mock("ai", async () => {
  const actual = await vi.importActual("ai");
  const MockAgent = class {
    constructor(config: any) {
      Object.assign(this, config);
      this.type = "ToolLoopAgent";
    }
  };
  return {
    ...(actual as object),
    ToolLoopAgent: MockAgent,
    stepCountIs: vi.fn((n) => n),
  };
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe("Choreographer Agent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("createChoreographerAgent", () => {
    it("should create agent with basic configuration", () => {
      const agent = createChoreographerAgent("test-model");

      expect(agent).toBeDefined();
      expect(agent.type).toBe("ToolLoopAgent");
    });

    it("should include choreographer prompt in instructions", () => {
      const agent = createChoreographerAgent("test-model");

      expect(agent.instructions).toContain("CHOREOGRAPHER");
    });

    it("should add roadmap context when provided", () => {
      const roadmapContext = "Unit 1: Present Simple - completed";
      const agent = createChoreographerAgent("test-model", undefined, roadmapContext);

      expect(agent.instructions).toContain("ТЕКУЩИЙ УЧЕБНЫЙ ПЛАН");
      expect(agent.instructions).toContain(roadmapContext);
    });

    it("should NOT leak custom prompt into router instructions", () => {
      const customPrompt = "Focus on speaking practice";
      const agent = createChoreographerAgent("test-model", customPrompt);

      // Промт папки влияет на ответ (инструменты), а не на маршрутизацию:
      // в инструкциях хореографа его быть не должно.
      expect(agent.instructions).not.toContain("ДОПОЛНИТЕЛЬНЫЕ ИНСТРУКЦИИ ПОЛЬЗОВАТЕЛЯ");
      expect(agent.instructions).not.toContain(customPrompt);
    });

    it("should combine roadmap context and custom prompt", () => {
      const roadmapContext = "Unit 1: Past Simple";
      const customPrompt = "Use British English";
      const agent = createChoreographerAgent("test-model", customPrompt, roadmapContext);

      expect(agent.instructions).toContain("ТЕКУЩИЙ УЧЕБНЫЙ ПЛАН");
      expect(agent.instructions).toContain(roadmapContext);
      expect(agent.instructions).not.toContain(customPrompt);
    });

    it("should use provided model ID", () => {
      const modelId = "anthropic/claude-sonnet-4-20250514";
      const agent = createChoreographerAgent(modelId);

      expect(agent.model.modelId).toBe(modelId);
    });

    it("should configure stopWhen to stepCountIs(1)", () => {
      const agent = createChoreographerAgent("test-model");

      // Verify stopWhen is configured (value should be 1 from stepCountIs)
      expect(agent.stopWhen).toBe(1);
    });

    it("should fix temperature at the shared LOCAL_LLM_TEMPERATURE (0.2)", () => {
      const agent = createChoreographerAgent("test-model");

      expect(agent.temperature).toBe(0.2);
    });

    it("should include prepareStep function for message filtering", () => {
      const agent = createChoreographerAgent("test-model");

      expect(typeof agent.prepareStep).toBe("function");
    });

    describe("prepareStep message filtering", () => {
      it("should not filter when messages are under limit", async () => {
        const agent = createChoreographerAgent("test-model");
        const messages = [
          { role: "user" as const, content: "Hello" },
          { role: "assistant" as const, content: "Hi" },
        ];

        const result = await agent.prepareStep({ messages });

        expect(result.messages).toEqual(messages);
      });

      it("should filter messages when exceeding MAX_CHOREOGRAPHER_MESSAGES", async () => {
        const agent = createChoreographerAgent("test-model");
        const manyMessages = Array.from({ length: 15 }, (_, i) => ({
          role: "user" as const,
          content: `Message ${i}`,
        }));

        const result = await agent.prepareStep({ messages: manyMessages });

        // Should only keep last 10 messages
        expect(result.messages.length).toBeLessThanOrEqual(10);
      });

      it("should handle tool messages with hidden-summary", async () => {
        const agent = createChoreographerAgent("test-model");
        const messages = [
          {
            role: "tool" as const,
            content: [
              {
                type: "tool-result",
                toolName: "startLesson",
                result: {
                  parts: [
                    {
                      type: "hidden-summary",
                      text: "[LESSON: topic=grammar]",
                    },
                  ],
                },
              },
            ],
          },
        ];

        const result = await agent.prepareStep({ messages });

        // Под лимитом сообщений история проходит без изменений — сворачивается
        // только длинная история (> MAX_CHOREOGRAPHER_MESSAGES).
        expect(result.messages).toEqual(messages);
      });
    });

    describe("SUMMARY_TOOLS filtering", () => {
      it("should summarize startLesson tool results", async () => {
        const agent = createChoreographerAgent("test-model");
        const messages = [
          {
            role: "user" as const,
            content: "filler 0",
          },
          {
            role: "user" as const,
            content: "filler 1",
          },
          {
            role: "user" as const,
            content: "filler 2",
          },
          {
            role: "user" as const,
            content: "filler 3",
          },
          {
            role: "user" as const,
            content: "filler 4",
          },
          {
            role: "user" as const,
            content: "filler 5",
          },
          {
            role: "user" as const,
            content: "filler 6",
          },
          {
            role: "user" as const,
            content: "filler 7",
          },
          {
            role: "user" as const,
            content: "filler 8",
          },
          {
            role: "user" as const,
            content: "filler 9",
          },
          {
            role: "tool" as const,
            content: [
              {
                type: "tool-result",
                toolName: "startLesson",
                result: {
                  parts: [
                    {
                      type: "hidden-summary",
                      text: "Summary text",
                    },
                  ],
                },
              },
            ],
          },
        ];

        const result = await agent.prepareStep({ messages });

        const toolMsg = result.messages[result.messages.length - 1] as any;
        expect(toolMsg.content[0].result).toContain("[SUMMARY]");
      });

      it("should summarize startQuiz tool results", async () => {
        const agent = createChoreographerAgent("test-model");
        const messages = [
          {
            role: "user" as const,
            content: "filler 0",
          },
          {
            role: "user" as const,
            content: "filler 1",
          },
          {
            role: "user" as const,
            content: "filler 2",
          },
          {
            role: "user" as const,
            content: "filler 3",
          },
          {
            role: "user" as const,
            content: "filler 4",
          },
          {
            role: "user" as const,
            content: "filler 5",
          },
          {
            role: "user" as const,
            content: "filler 6",
          },
          {
            role: "user" as const,
            content: "filler 7",
          },
          {
            role: "user" as const,
            content: "filler 8",
          },
          {
            role: "user" as const,
            content: "filler 9",
          },
          {
            role: "tool" as const,
            content: [
              {
                type: "tool-result",
                toolName: "startQuiz",
                result: {
                  parts: [
                    {
                      type: "hidden-summary",
                      text: "Quiz summary",
                    },
                  ],
                },
              },
            ],
          },
        ];

        const result = await agent.prepareStep({ messages });

        const toolMsg = result.messages[result.messages.length - 1] as any;
        expect(toolMsg.content[0].result).toContain("[SUMMARY]");
      });

      it("should handle non-summary tool results", async () => {
        const agent = createChoreographerAgent("test-model");
        const messages = [
          {
            role: "tool" as const,
            content: [
              {
                type: "tool-result",
                toolName: "chat",
                result: { text: "Regular response" },
              },
            ],
          },
        ];

        const result = await agent.prepareStep({ messages });

        // Should not modify non-summary tools
        expect(result.messages[0].content[0].result.text).toBe("Regular response");
      });
    });
  });

  describe("tools configuration", () => {
    /** Прогоняет инструмент chat с пустой историей: фолбэк без вызова модели. */
    async function runChatTool(agent: ReturnType<typeof createChoreographerAgent>) {
      const chatTool = (agent.tools as Record<string, unknown>).chat as {
        execute: (input: unknown, options: unknown) => AsyncGenerator<unknown>;
      };
      const gen = chatTool.execute(
        { language: "english" },
        { toolCallId: "t1", messages: [], abortSignal: undefined },
      );
      const first = await gen.next();
      expect(first.done).toBeFalsy();
      return first.value;
    }

    it("should include makeChoreographerTools", () => {
      const agent = createChoreographerAgent("test-model");

      expect(agent.tools).toBeDefined();
      expect(Object.keys(agent.tools as object)).toContain("chat");
    });

    it("should pass chatCallbacks to tools", async () => {
      const getRecentMessages = vi.fn(() => []);
      const agent = createChoreographerAgent("test-model", undefined, undefined, undefined, {
        getRecentMessages,
      });

      const output = await runChatTool(agent);

      // Колбэк реально дошёл до инструмента: chat читает историю через него.
      expect(getRecentMessages).toHaveBeenCalledTimes(1);
      // Пустая история → валидный фолбэк-ответ частями, без падения.
      const parts = (output as { parts: Array<{ type: string; text?: string }> }).parts;
      expect(parts.some((p) => p.type === "text" && (p.text ?? "").length > 0)).toBe(true);
    });

    it("should pass profileContextFn to tools", async () => {
      const profileContextFn = vi.fn(() => ({
        cefrLevel: "B1",
        weakAreas: ["grammar"],
        currentTopicsInProgress: [],
        goals: ["fluency"],
      }));
      const agent = createChoreographerAgent("test-model", undefined, undefined, profileContextFn);

      await runChatTool(agent);

      // Профиль запрашивается при построении промпта инструмента chat.
      expect(profileContextFn).toHaveBeenCalled();
    });
  });

  describe("onFinish callback", () => {
    it("should accept onFinish callback", () => {
      const onFinish = vi.fn();

      const agent = createChoreographerAgent(
        "test-model",
        undefined,
        undefined,
        undefined,
        undefined,
        onFinish,
      );

      expect(agent.onFinish).toBeDefined();
    });
  });
});
