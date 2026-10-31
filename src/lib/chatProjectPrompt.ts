import type { Chat, Project } from "@/types/chat";

/**
 * Промт папки (проекта), который должен уйти в генерацию ответа для чата.
 *
 * Берётся из чата-владельца стрима (`ownerChatId`), а не из просматриваемого
 * чата: во время фоновой генерации пользователь может открыть другой чат, и
 * промт чужой папки попал бы в ответ. Пустая или пробельная строка не имеет
 * смысла как инструкция — возвращаем `undefined`, чтобы её не подставлять.
 */
export function resolveChatProjectPrompt(
  chats: Chat[],
  ownerChatId: string | null,
  getProject: (projectId: string) => Project | undefined | null,
): string | undefined {
  const owner = chats.find((c) => c.id === ownerChatId);
  const projectId = owner?.projectId;
  if (!projectId) return undefined;
  const prompt = getProject(projectId)?.customPrompt;
  return prompt && prompt.trim().length > 0 ? prompt : undefined;
}
