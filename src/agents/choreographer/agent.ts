import {
  ToolLoopAgent,
  InferAgentUIMessage,
  stepCountIs,
  type ToolLoopAgentOnFinishCallback,
} from "ai";
import type { ModelMessage } from "@ai-sdk/provider-utils";
import { createModel, LOCAL_LLM_TEMPERATURE } from "../shared/model";
import { buildRouterPrompt } from "./prompts";
import type { StudentContext } from "./prompts";
import { makeChoreographerTools } from "./tools";
import type { ActiveRoadmapUnitContext, ChatCallbacks } from "./tools";

const MAX_CHOREOGRAPHER_MESSAGES = 10;

const SUMMARY_TOOLS = new Set([
  "startLesson",
  "startPracticalLesson",
  "startGrammar",
  "startVocabulary",
  "startQuiz",
  "startRoleplay",
  "startReader",
  "continueReader",
]);

/** База профиля: сборка learner-контекста (F2) живёт в хуке чата, не здесь. */
export type ProfileContextFn = () => Omit<StudentContext, "learner">;

export function createChoreographerAgent(
  modelId: string,
  customPrompt?: string,
  roadmapContext?: string,
  profileContextFn?: ProfileContextFn,
  chatCallbacks?: ChatCallbacks,
  onFinish?: ToolLoopAgentOnFinishCallback<any>,
  activeRoadmapUnit?: ActiveRoadmapUnitContext,
  sourceTopicProvider?: () => string | null,
  chatIdProvider?: () => string | null,
) {
  // Системный промпт роутера собирается из реестра инструментов (prompts/).
  // customPrompt (промт папки) НЕ попадает в инструкции роутера: он не должен
  // влиять на выбор инструмента, только на сам ответ. Уходит в инструменты —
  // в системные промпты генерации ответа/урока (см. makeChoreographerTools).
  const instructions = buildRouterPrompt(roadmapContext);
  return new ToolLoopAgent({
    model: createModel(modelId),
    instructions,
    tools: makeChoreographerTools(
      modelId,
      chatCallbacks,
      profileContextFn,
      customPrompt,
      activeRoadmapUnit,
      sourceTopicProvider,
      chatIdProvider,
    ),
    // Низкая температура: без неё Qwen3-4B на части входов «имитирует»
    // вызов инструмента текстом ("chat({ language: \"english\" })")
    // вместо настоящего tool call. toolChoice: required НЕ использовать:
    // llama-server ослабленно применяет forced choice → возможны
    // дегенеративные текстовые циклы до лимита токенов.
    temperature: LOCAL_LLM_TEMPERATURE,
    // SDK-ретраи по умолчанию (2) давали 3 одинаковых POST на переполнении
    // контекста за секунды. Локальный сервер ретраить бессмысленно: повтор
    // отправляет тот же большой запрос. Один запрос — один вызов.
    maxRetries: 0,
    stopWhen: stepCountIs(1),
    onFinish,
    prepareStep: async ({ messages }: { messages: ModelMessage[] }) => {
      if (messages.length <= MAX_CHOREOGRAPHER_MESSAGES) {
        return { messages };
      }

      const filtered = messages.slice(-MAX_CHOREOGRAPHER_MESSAGES).map((msg) => {
        if (msg.role !== "tool") return msg;

        const content = Array.isArray(msg.content)
          ? msg.content
          : [{ type: "tool-result" as const, toolName: "", result: msg.content }];

        const filteredContent = content.map((part: any) => {
          if (
            part.type === "tool-result" &&
            SUMMARY_TOOLS.has(part.toolName) &&
            typeof part.result === "object" &&
            part.result !== null
          ) {
            const result = part.result as Record<string, unknown>;
            if (result.parts && Array.isArray(result.parts)) {
              for (const sub of result.parts as Array<Record<string, unknown>>) {
                if (sub.type === "hidden-summary" && typeof sub.text === "string") {
                  return { ...part, result: `[SUMMARY] ${sub.text}` };
                }
              }
            }
          }
          return part;
        });

        return { ...msg, content: filteredContent };
      });

      return { messages: filtered };
    },
  });
}

export type ChoreographerMessage = InferAgentUIMessage<ReturnType<typeof createChoreographerAgent>>;
