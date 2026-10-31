import type { GrammarLevel, GrammarTopic, Recommendation } from "../types/student-profile";

export interface TopicMatch {
  level: GrammarLevel;
  topic: GrammarTopic;
  levelIndex: number;
  topicIndex: number;
}

function normalize(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ");
}

function tokenize(str: string): string[] {
  const stopWords = new Set(["the", "a", "an", "of", "in", "for", "and", "or", "vs", "to"]);
  return normalize(str)
    .split(" ")
    .filter((w) => w.length > 0 && !stopWords.has(w));
}

function jaccardScore(a: string, b: string): number {
  const tokensA = new Set(tokenize(a));
  const tokensB = new Set(tokenize(b));
  const intersection = [...tokensA].filter((t) => tokensB.has(t)).length;
  const union = new Set([...tokensA, ...tokensB]).size;
  return union === 0 ? 0 : intersection / union;
}

export function findGrammarTopic(
  topicName: string,
  grammarPath: GrammarLevel[],
): TopicMatch | null {
  const inputNorm = normalize(topicName);
  let bestMatch: TopicMatch | null = null;
  let bestScore = 0;

  for (let li = 0; li < grammarPath.length; li++) {
    const level = grammarPath[li];
    for (let ti = 0; ti < level.topics.length; ti++) {
      const topic = level.topics[ti];
      const topicNorm = normalize(topic.name);

      // Exact match
      if (inputNorm === topicNorm) {
        return { level, topic, levelIndex: li, topicIndex: ti };
      }

      // Substring match
      if (inputNorm.includes(topicNorm) || topicNorm.includes(inputNorm)) {
        const score = 0.8 + (level.state === "current" ? 0.1 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestMatch = { level, topic, levelIndex: li, topicIndex: ti };
        }
        continue;
      }

      // Token overlap
      const score = jaccardScore(topicName, topic.name);
      const adjustedScore = score + (level.state === "current" ? 0.05 : 0);
      if (adjustedScore >= 0.6 && adjustedScore > bestScore) {
        bestScore = adjustedScore;
        bestMatch = { level, topic, levelIndex: li, topicIndex: ti };
      }
    }
  }

  return bestMatch;
}

export function generateRecommendations(grammarPath: GrammarLevel[]): Recommendation[] {
  const recs: Recommendation[] = [];

  for (const level of grammarPath) {
    if (level.state === "upcoming") continue;

    for (const topic of level.topics) {
      if (topic.status === "none") {
        recs.push({
          label: topic.name,
          promptText: `Дай упражнения на ${topic.name} для ${level.code} level`,
          icon: "arrow-right",
        });
        if (recs.length >= 4) return recs;
      }
    }

    // Fill remaining slots with "prog" topics
    if (recs.length < 4) {
      for (const topic of level.topics) {
        if (topic.status === "prog") {
          recs.push({
            label: `${topic.name} — повторить`,
            promptText: `Повтори тему ${topic.name} для ${level.code} level`,
            icon: "refresh",
          });
          if (recs.length >= 4) return recs;
        }
      }
    }
  }

  return recs;
}
