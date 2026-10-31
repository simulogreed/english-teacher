import { describe, it, expect } from "vitest";
import { stripPseudoToolCalls } from "@/lib/llm/sanitizeHistory";

type Msg = { id: string; role: string; parts: Array<Record<string, unknown>> };

const user = (text: string): Msg => ({ id: "u", role: "user", parts: [{ type: "text", text }] });
const assistant = (...parts: Array<Record<string, unknown>>): Msg => ({
  id: "a",
  role: "assistant",
  parts,
});

describe("stripPseudoToolCalls", () => {
  it("убирает текст-имитацию tool call и опустевшее сообщение целиком", () => {
    const history = [
      user("Hello"),
      assistant({ type: "text", text: 'chat({ language: "english" })' }),
      user("How are you?"),
    ];
    const out = stripPseudoToolCalls(history);
    expect(out).toHaveLength(2);
    expect(out.map((m) => m.role)).toEqual(["user", "user"]);
  });

  it("не трогает обычный текст ассистента и пользовательские сообщения", () => {
    const history = [
      user('chat({ language: "english" })'),
      assistant({ type: "text", text: "Hi! I'm Emma, your tutor. How can I help?" }),
    ];
    expect(stripPseudoToolCalls(history)).toEqual(history);
  });

  it("вычищает имитацию, но сохраняет части инструментов в том же сообщении", () => {
    const poisoned = assistant(
      { type: "text", text: 'startLesson({ topic: "Past Simple" })' },
      {
        type: "tool-chat",
        state: "output-available",
        output: { parts: [{ type: "text", text: "Hello! How are you?" }] },
      },
    );
    const out = stripPseudoToolCalls([user("Hello"), poisoned]);
    expect(out).toHaveLength(2);
    expect(out[1].parts).toHaveLength(1);
    expect(out[1].parts[0].type).toBe("tool-chat");
  });

  it("разбирает многострочную имитацию и вызовы с точкой", () => {
    const history = [
      assistant({
        type: "text",
        text: 'startLesson({ topic: "Present Perfect" })\nchat({ language: "english" })',
      }),
      assistant({ type: "text", text: 'agents.run({ task: "x" })' }),
    ];
    expect(stripPseudoToolCalls(history)).toEqual([]);
  });

  it("не падает на сообщениях без parts и оставляет их как есть", () => {
    const broken = { id: "x", role: "assistant" } as unknown as Msg;
    expect(stripPseudoToolCalls([broken])).toEqual([broken]);
  });

  it("legacy-сообщение без parts не ломает очистку соседних сообщений", () => {
    const broken = { id: "x", role: "assistant" } as unknown as Msg;
    const history = [
      user("Hello"),
      broken,
      assistant({ type: "text", text: 'chat({ language: "english" })' }),
      user("How are you?"),
    ];
    const out = stripPseudoToolCalls(history);
    // parts-less сообщение уходит как есть, имитация вычищается:
    // остаются user, legacy-assistant и user.
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(out[1]).toBe(broken);
  });
});
