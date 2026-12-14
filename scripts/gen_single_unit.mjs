/**
 * Генерирует ОДИН юнит по индексу. Сохраняет в /tmp/unit_<index>.json
 * Usage: node scripts/gen_single_unit.mjs <index>
 */
import { generateObject, generateText } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";
import fs from "fs";

const idx = parseInt(process.argv[2]);
if (isNaN(idx)) {
  console.error("Usage: node gen_single_unit.mjs <index>");
  process.exit(1);
}

const provider = createOpenAICompatible({
  name: "local",
  baseURL: "http://127.0.0.1:8081/v1",
  apiKey: "local",
  supportsStructuredOutputs: true,
});
const model = provider.languageModel("local");

const quizSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string(),
        options: z.array(z.string()).min(4).max(4),
        correctIndex: z.number().min(0).max(3),
        explanation: z.string(),
      }),
    )
    .min(10)
    .max(10),
});

const grammarSchema = z.object({
  title: z.string().min(1).max(160),
  subtitle: z.string().min(1).max(1200),
  ruleSummary: z.string().min(1).max(800),
  rules: z
    .array(
      z.object({
        label: z.string(),
        formula: z.string(),
        explanation: z.string(),
        examples: z
          .array(z.object({ sentence: z.string(), translation: z.string() }))
          .min(1)
          .max(4),
      }),
    )
    .min(1)
    .max(8),
  usageScenarios: z
    .array(
      z.object({
        label: z.string(),
        description: z.string(),
        examples: z
          .array(z.object({ sentence: z.string(), translation: z.string() }))
          .min(1)
          .max(3),
      }),
    )
    .min(1)
    .max(4),
});

const units = [
  {
    title: "Introduction to Travel",
    description: "Представление о путешествиях и основных ситуациях в поездках.",
    type: "intro",
    lessonKind: "practical",
    suggestedTopics: [],
  },
  {
    title: "Airport Basics",
    description: "Как найти терминал, получить багаж, понять правила прибытия.",
    type: "lesson",
    lessonKind: "practical",
    suggestedTopics: ["ask for directions at airport", "check-in process", "baggage claim"],
  },
  {
    title: "Hotel Check-In",
    description: "Как зарегистрироваться в отеле, узнать номер и условия проживания.",
    type: "lesson",
    lessonKind: "practical",
    suggestedTopics: ["ask for room key", "confirm check-in time", "understand hotel rules"],
  },
  {
    title: "Understanding Directions",
    description: "Как просить и понимать маршруты в городе.",
    type: "lesson",
    lessonKind: "practical",
    suggestedTopics: ["ask for directions to a place", "use landmarks", "follow street signs"],
  },
  {
    title: "Buying Tickets",
    description: "Как купить билеты на транспорт: автобус, поезд, самолёт.",
    type: "lesson",
    lessonKind: "practical",
    suggestedTopics: [
      "ask for ticket prices",
      "choose departure and arrival",
      "pay with card or cash",
    ],
  },
  {
    title: "Cafe & Food in Travel",
    description: "Как заказать еду в кафе и понять меню.",
    type: "lesson",
    lessonKind: "practical",
    suggestedTopics: ["order food in a cafe", "ask for water or drinks", "understand menu terms"],
  },
  {
    title: "Travel Vocabulary Review",
    description: "Обобщение ключевых слов и фраз для путешествий.",
    type: "lesson",
    lessonKind: "grammar",
    suggestedTopics: [
      "common travel phrases",
      "prepositions of place",
      "present simple for routines",
    ],
  },
  {
    title: "Travel Review",
    description: "Повторение всех навыков: аэропорт, отель, маршруты, билеты, кафе.",
    type: "lesson",
    lessonKind: "review",
    suggestedTopics: [
      "ask for directions",
      "check-in at hotel",
      "buy a ticket online or in person",
    ],
  },
];

const unit = units[idx];
if (!unit) {
  console.error(`Unit ${idx} not found (0-${units.length - 1})`);
  process.exit(1);
}

console.log(`🎯 Generating unit ${idx}: "${unit.title}" (${unit.type}, ${unit.lessonKind})`);
const result = { index: idx, ...unit, content: null, quiz: null, errors: [], timings: {} };

async function main() {
  if (unit.type === "intro") {
    console.log("⏭️  Intro — skipping content generation");
    result.content = { note: "Intro unit — overview only" };
    fs.writeFileSync(`/tmp/unit_${idx}.json`, JSON.stringify(result, null, 2));
    console.log(`💾 Saved /tmp/unit_${idx}.json`);
    return;
  }

  // Generate content
  if (unit.lessonKind === "grammar" || unit.lessonKind === "review") {
    const t0 = Date.now();
    try {
      console.log("  📝 Grammar lesson...");
      const r = await generateObject({
        model,
        schema: grammarSchema,
        temperature: 0.2,
        prompt: `Generate a grammar lesson for A2-B1 Russian-speaking student.
TOPIC: "${unit.title}"
SCOPE: ${unit.description}
Suggested topics: ${unit.suggestedTopics.join(", ")}

Structure: title (English), subtitle (2-4 warm sentences in Russian), ruleSummary (1-2 sentences functional summary), rules (3-6 entries with formula/explanation/examples with Russian translations), usageScenarios (2-4 real-life situations with examples).
Use simple everyday Russian. Avoid jargon. JSON only.`,
      });
      result.content = r.object;
      result.timings.grammarSec = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`  ✅ Grammar: ${r.object.rules.length} rules (${result.timings.grammarSec}s)`);
    } catch (e) {
      console.error(`  ❌ Grammar FAILED: ${e.message}`);
      result.errors.push({ type: "grammar", error: e.message });
      result.timings.grammarSec = ((Date.now() - t0) / 1000).toFixed(1);
    }
  } else {
    // Practical content
    const t0 = Date.now();
    try {
      console.log("  📝 Practical content...");
      const r = await generateText({
        model,
        temperature: 0.2,
        prompt: `Generate a practical English lesson for A2-B1 Russian speaker on "${unit.title}".
Scope: ${unit.description}
Key phrases to teach: ${unit.suggestedTopics.join(", ")}

Include:
1. 5-8 key phrases with Russian translations
2. A short dialogue example (3-4 exchanges)
3. Common mistakes to avoid (2-3)
4. Mini practice task suggestion

Format as structured text with clear sections.`,
      });
      result.content = { text: r.text, charCount: r.text.length };
      result.timings.practicalSec = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`  ✅ Practical: ${r.text.length} chars (${result.timings.practicalSec}s)`);
    } catch (e) {
      console.error(`  ❌ Practical FAILED: ${e.message}`);
      result.errors.push({ type: "practical", error: e.message });
    }
  }

  // Generate quiz
  const t1 = Date.now();
  try {
    console.log("  📝 Quiz...");
    const isPractical = unit.lessonKind === "practical";
    const ruleCtx = result.content?.ruleSummary || unit.description;

    const prompt = isPractical
      ? `Generate 10-question MCQ quiz for practical lesson "${unit.title}" for A2-B1 Russian learner.
SCOPE: ${unit.description}
KEY PHRASES: ${unit.suggestedTopics.join(" | ")}
Test communicative choices: choose best phrase, complete dialogue, polite request, identify right reply.
Use key phrases in questions/options. Do NOT ask grammar formulas.
10 questions, 4 options each, correctIndex 0-3, ONE correct answer, no duplicate options, no "all/none of above".
Explanations in Russian explaining WHY correct option is best.`
      : `Generate 10-question MCQ quiz on "${unit.title}" for A2-B1 Russian learner.
LESSON RULE: ${ruleCtx}
SCOPE: ${unit.description}
Test ONLY the lesson material. 10 questions, 4 options each, correctIndex 0-3.
ONE correct answer, plausible distractors, no duplicates, no "all/none of above".
At most 2 yes/no questions. Prefer gap-fill, choice, word-order.
Explanations in Russian stating WHY correct. Verify each: does correct option actually answer the question?`;

    const r = await generateObject({ model, schema: quizSchema, temperature: 0.2, prompt });
    result.quiz = r.object;
    result.timings.quizSec = ((Date.now() - t1) / 1000).toFixed(1);
    console.log(`  ✅ Quiz: ${r.object.questions.length} questions (${result.timings.quizSec}s)`);
  } catch (e) {
    console.error(`  ❌ Quiz FAILED: ${e.message}`);
    result.errors.push({ type: "quiz", error: e.message });
    result.timings.quizSec = ((Date.now() - t1) / 1000).toFixed(1);
  }

  fs.writeFileSync(`/tmp/unit_${idx}.json`, JSON.stringify(result, null, 2));
  console.log(`💾 Saved /tmp/unit_${idx}.json`);
  console.log(
    `⏱️  Total: ${((Date.now() - t1 + parseFloat(result.timings.grammarSec || result.timings.practicalSec || 0) * 1000) / 1000).toFixed(1)}s`,
  );
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
