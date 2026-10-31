import { describe, it, expect } from "vitest";
import { resolveChatProjectPrompt } from "@/lib/chatProjectPrompt";
import type { Chat, Project } from "@/types/chat";

function chat(id: string, projectId: string | null): Chat {
  return {
    id,
    title: id,
    createdAt: new Date(),
    updatedAt: new Date(),
    projectId,
    messages: [],
  };
}

function project(id: string, customPrompt: string): Project {
  return {
    id,
    name: id,
    customPrompt,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const projects = [project("p1", "Use British English"), project("p2", "Focus on speaking")];
const getProject = (id: string) => projects.find((p) => p.id === id);

/**
 * Промт папки для ответа берётся из чата-владельца стрима, а не из
 * просматриваемого: иначе фоновая генерация в чате папки A уходила бы с
 * промтом папки B, которую пользователь открыл в момент генерации.
 */
describe("resolveChatProjectPrompt: промт из чата-владельца", () => {
  const chats = [chat("a", "p1"), chat("b", "p2"), chat("c", null)];

  it("возвращает промт папки владельца, а не другого чата", () => {
    expect(resolveChatProjectPrompt(chats, "a", getProject)).toBe("Use British English");
    expect(resolveChatProjectPrompt(chats, "b", getProject)).toBe("Focus on speaking");
  });

  it("чат без папки → undefined", () => {
    expect(resolveChatProjectPrompt(chats, "c", getProject)).toBeUndefined();
  });

  it("нет владельца (нет стрима) → undefined", () => {
    expect(resolveChatProjectPrompt(chats, null, getProject)).toBeUndefined();
  });

  it("владелец не найден в списке → undefined", () => {
    expect(resolveChatProjectPrompt(chats, "missing", getProject)).toBeUndefined();
  });

  it("пустой или пробельный промт не подставляется", () => {
    const withBlank = [chat("a", "p1"), chat("d", "p3")];
    const projectsWithBlank = [...projects, project("p3", "   ")];
    const lookup = (id: string) => projectsWithBlank.find((p) => p.id === id);

    expect(resolveChatProjectPrompt(withBlank, "d", lookup)).toBeUndefined();
  });

  it("папка владельца отсутствует в хранилище → undefined", () => {
    expect(resolveChatProjectPrompt([chat("a", "gone")], "a", getProject)).toBeUndefined();
  });
});
