import { describe, it, expect } from "vitest";
import {
  buildListeningSystemPrompt,
  buildListeningPrompt,
  pickTopic,
  LECTURE_TOPICS,
  CONVERSATION_TOPICS,
} from "@/agents/choreographer/prompts/toefl-listening";

const topicOf = (prompt: string): string => {
  const match = prompt.match(/on the topic "(.+?)"/);
  expect(match).not.toBeNull();
  return match![1];
};

describe("buildListeningSystemPrompt", () => {
  it("substitutes the real block type and question count instead of placeholders", () => {
    const prompt = buildListeningSystemPrompt("B2", "lecture");
    expect(prompt).toContain("Listening lecture");
    expect(prompt).toContain("6 questions");
    expect(prompt).toContain("CEFR B2");
    expect(prompt).not.toContain("{block_type}");
    expect(prompt).not.toContain("{qCount}");
    expect(prompt).not.toContain("{level}");
  });

  it("asks for 5 questions in a conversation block", () => {
    const prompt = buildListeningSystemPrompt("B1", "conversation");
    expect(prompt).toContain("Listening conversation");
    expect(prompt).toContain("5 questions");
    expect(prompt).not.toContain("{block_type}");
  });
});

describe("buildListeningPrompt", () => {
  it("names a concrete topic and the exact question count", () => {
    const prompt = buildListeningPrompt("B1", "lecture", []);
    expect(prompt).toMatch(/on the topic ".+"/);
    expect(prompt).toContain("exactly 6 questions");
    expect(prompt).toContain("CEFR B1");
  });

  it("gives the second lecture a different topic than the first", () => {
    const first = topicOf(buildListeningPrompt("B1", "lecture", []));
    const second = topicOf(buildListeningPrompt("B1", "lecture", [first]));
    expect(second).not.toBe(first);
  });

  it("conversation topics come from the conversation pool, lecture topics from the lecture pool", () => {
    const conversationTopic = topicOf(buildListeningPrompt("B1", "conversation", []));
    expect(CONVERSATION_TOPICS).toContain(conversationTopic);
    const lectureTopic = topicOf(buildListeningPrompt("B1", "lecture", []));
    expect(LECTURE_TOPICS).toContain(lectureTopic);
    expect(CONVERSATION_TOPICS).not.toContain(lectureTopic);
  });
});

describe("pickTopic", () => {
  it("never repeats a used topic while the pool has free ones", () => {
    const pool = ["a", "b", "c"];
    const first = pickTopic(pool, []);
    expect(pool).toContain(first);
    const second = pickTopic(pool, [first]);
    expect(second).not.toBe(first);
    const third = pickTopic(pool, [first, second]);
    expect(third).not.toBe(first);
    expect(third).not.toBe(second);
  });
});
