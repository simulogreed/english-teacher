import { useState, useCallback, useRef, useEffect } from "react";
import { buildCharacterPrompt } from "@/agents/choreographer/prompts/roleplay-character";
import { useRoleplay } from "@/contexts/RoleplayContext";
import { generateRoleplayResponse } from "@/lib/llm/client";
import { describeLlmFailure } from "@/lib/llm/failureMessage";
import { logger } from "@/lib/logger";
import type {
  RoleplayMessage,
  RoleplayContinueResponse,
  RoleplayCompletedResponse,
} from "@/types/roleplay";

function generateId(): string {
  return Math.random().toString(36).substring(2, 15);
}

const MAX_HISTORY = 20;

const LOG_SCOPE = "useRoleplayChat";

export function useRoleplayChat(modelId: string) {
  const { activeSceneId, sessions, addMessage, completeSession, updateScore } = useRoleplay();

  const [isLoading, setIsLoading] = useState(false);
  /**
   * Понятное сообщение о сбое последнего запроса (null — ошибки нет).
   * Компонент рендерит его и восстанавливает ввод, поймав reject sendMessage.
   */
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const session = activeSceneId ? sessions.get(activeSceneId) : undefined;
  const messages = session?.messages ?? [];
  const isCompleted = session?.isCompleted ?? false;
  const completionData = session?.completionData;
  const scene = session?.scene;

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const sendMessage = useCallback(
    async (text: string) => {
      if (!scene || !activeSceneId || isCompleted) return;

      const userMsg: RoleplayMessage = {
        id: generateId(),
        role: "user",
        text,
        timestamp: new Date(),
      };
      addMessage(activeSceneId, userMsg);

      // Начался новый запрос — предыдущий (если ещё летит) отменяем,
      // иначе два ответа дописываются в чат не по порядку.
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setError(null);
      setIsLoading(true);

      try {
        const history = messages.slice(-MAX_HISTORY).map((m) => ({
          role: (m.role === "user" ? "user" : "assistant") as "user" | "assistant",
          content: m.text,
        }));

        history.push({ role: "user" as const, content: text });

        const result = await generateRoleplayResponse(
          modelId,
          history,
          buildCharacterPrompt(scene),
          controller.signal,
        );

        const response = result.output as
          RoleplayContinueResponse | RoleplayCompletedResponse | null;
        if (!response) throw new Error("Empty LLM response");

        if (response.status === "continue") {
          const cont = response as RoleplayContinueResponse;
          const charMsg: RoleplayMessage = {
            id: generateId(),
            role: "character",
            text: cont.characterMessage,
            tip: cont.tip,
            timestamp: new Date(),
          };
          addMessage(activeSceneId, charMsg);
          updateScore(activeSceneId, cont.score);
        } else {
          const comp = response as RoleplayCompletedResponse;
          const closingMsg: RoleplayMessage = {
            id: generateId(),
            role: "character",
            text: comp.closingMessage,
            timestamp: new Date(),
          };
          addMessage(activeSceneId, closingMsg);
          completeSession(activeSceneId, comp);
        }
      } catch (error: unknown) {
        // Отмена «своим» новым запросом — не ошибка, молча выходим.
        if (error instanceof Error && error.name === "AbortError") return;
        logger.error(LOG_SCOPE, "roleplay request failed", error);
        const message = describeLlmFailure(error);
        setError(message);
        // Отклоняем промис, чтобы вызывающая сторона (RoleplayChat) могла
        // вернуть текст пользователя в поле ввода.
        throw error instanceof Error ? error : new Error(String(error));
      } finally {
        // Свой контроллер — сбрасываем состояние; чужой (новый запрос) не трогаем.
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsLoading(false);
        }
      }
    },
    [
      scene,
      activeSceneId,
      isCompleted,
      messages,
      modelId,
      addMessage,
      completeSession,
      updateScore,
    ],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  return {
    scene,
    messages,
    isLoading,
    error,
    isCompleted,
    completionData,
    sendMessage,
    stop,
    score: session?.score ?? 0,
  };
}
