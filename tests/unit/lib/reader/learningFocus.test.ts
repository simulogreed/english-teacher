import { describe, expect, it } from "vitest";
import {
  MAX_ACTIVE_TARGETS,
  MAX_CURRENT_TOPICS,
  MAX_MASTERED_TOPICS,
  selectReaderLearningFocus,
} from "@/lib/reader/learningFocus";

/**
 * Учебный фокус книги: приоритизация тем в работе, ограничение промпта,
 * дедупликация и краевые случаи (нет профиля, нет тем, много тем, все освоены).
 */

describe("selectReaderLearningFocus", () => {
  it("без профиля возвращает пустой фокус и hasProfile=false", () => {
    const focus = selectReaderLearningFocus(null);
    expect(focus.hasProfile).toBe(false);
    expect(focus).toMatchObject({
      currentTopics: [],
      masteredTopics: [],
      activeTargets: [],
      omittedCurrentTopics: 0,
    });
  });

  it("темы, связанные со слабыми местами, идут первыми; активных целей ≤2", () => {
    const focus = selectReaderLearningFocus({
      cefrLevel: "B1",
      currentTopicsInProgress: ["Past Simple", "Present Perfect", "Conditionals"],
      weakAreas: ["Present Perfect"],
      completedTopics: [],
      goals: [],
    });
    expect(focus.currentTopics[0]).toBe("Present Perfect");
    expect(focus.activeTargets).toEqual(["Present Perfect", "Past Simple"]);
    expect(focus.activeTargets).toHaveLength(MAX_ACTIVE_TARGETS);
  });

  it("при избытке тем в работе промпт ограничивается, лишнее считается", () => {
    const topics = Array.from({ length: 9 }, (_, index) => `Topic ${index + 1}`);
    const focus = selectReaderLearningFocus({
      cefrLevel: "B2",
      currentTopicsInProgress: topics,
      completedTopics: [],
      weakAreas: [],
      goals: [],
    });
    expect(focus.currentTopics).toHaveLength(MAX_CURRENT_TOPICS);
    expect(focus.currentTopics).toEqual(["Topic 1", "Topic 2", "Topic 3"]);
    expect(focus.omittedCurrentTopics).toBe(6);
  });

  it("освоенные ограничиваются 8 и не дублируют темы в работе", () => {
    const completed = Array.from({ length: 12 }, (_, index) => `Done ${index + 1}`);
    const focus = selectReaderLearningFocus({
      cefrLevel: "B2",
      currentTopicsInProgress: ["Done 2"],
      completedTopics: completed,
      weakAreas: [],
      goals: [],
    });
    expect(focus.masteredTopics).toHaveLength(MAX_MASTERED_TOPICS);
    expect(focus.masteredTopics).not.toContain("Done 2");
    expect(focus.omittedMasteredTopics).toBeGreaterThan(0);
  });

  it("нет тем в работе → активные цели из слабых мест", () => {
    const focus = selectReaderLearningFocus({
      cefrLevel: "A2",
      currentTopicsInProgress: [],
      completedTopics: ["Present Simple"],
      weakAreas: ["articles", "word order", "prepositions", "articles"],
      goals: ["travel", "work"],
    });
    expect(focus.activeTargets).toEqual(["articles", "word order"]);
    expect(focus.masteredTopics).toEqual(["Present Simple"]);
    expect(focus.weakAreas).toEqual(["articles", "word order", "prepositions"]);
    expect(focus.goals).toEqual(["travel", "work"]);
  });

  it("все темы освоены → activeTargets пуст (книга идёт по уровню)", () => {
    const focus = selectReaderLearningFocus({
      cefrLevel: "C1",
      currentTopicsInProgress: [],
      completedTopics: ["Inversion", "Participle clauses"],
      weakAreas: [],
      goals: [],
    });
    expect(focus.activeTargets).toEqual([]);
    expect(focus.masteredTopics).toEqual(["Inversion", "Participle clauses"]);
    expect(focus.hasProfile).toBe(true);
  });

  it("чистит пробелы, пустые, короткие и дубликаты без учёта регистра", () => {
    const focus = selectReaderLearningFocus({
      cefrLevel: "B1",
      currentTopicsInProgress: ["  Present   Perfect ", "present perfect", "", "x", "Articles"],
      completedTopics: ["ARTICLES"],
      weakAreas: ["  present perfect ", ""],
      goals: ["travel", "Travel"],
    });
    expect(focus.currentTopics).toEqual(["Present Perfect", "Articles"]);
    expect(focus.masteredTopics).toEqual([]);
    expect(focus.weakAreas).toEqual(["present perfect"]);
    expect(focus.goals).toEqual(["travel"]);
  });

  it("минимальный профиль без тем валиден", () => {
    const focus = selectReaderLearningFocus({ cefrLevel: "A1" });
    expect(focus).toMatchObject({
      hasProfile: true,
      currentTopics: [],
      masteredTopics: [],
      weakAreas: [],
      goals: [],
      activeTargets: [],
    });
  });
});
