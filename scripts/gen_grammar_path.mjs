/**
 * Генерирует контент для всех юнитов Grammar Path roadmap.
 * F6: использует исправленные промпты + programmatic shuffle + tautology/language checks.
 * Usage: node scripts/gen_grammar_path.mjs <unit_index> [run_id]
 */
import { generateObject } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";
import fs from "fs";

const idx = parseInt(process.argv[2]);
const runId = process.argv[3] || "run1";
if (isNaN(idx)) {
  console.error("Usage: node gen_grammar_path.mjs <index> [run_id]");
  process.exit(1);
}

const provider = createOpenAICompatible({
  name: "local",
  baseURL: "http://127.0.0.1:8081/v1",
  apiKey: "local",
  supportsStructuredOutputs: true,
});
const model = provider.languageModel("local");

const SOURCE_TOPIC = "Present Perfect Simple vs. Continuous: углублённо";
const LEVEL = "B2";

const units = [
  {
    title: `Введение: ${SOURCE_TOPIC}`,
    description: `Зачем нужна тема «${SOURCE_TOPIC}» и как она поможет в реальной речи.`,
    type: "intro",
    lessonKind: "grammar",
    suggestedTopics: [],
    focus: "",
  },
  {
    title: `Формы и структура: ${SOURCE_TOPIC}`,
    description: `Разбираем, как образуется «${SOURCE_TOPIC}»: основные формы, порядок слов и опорные примеры.`,
    type: "lesson",
    lessonKind: "grammar",
    suggestedTopics: [SOURCE_TOPIC, "формы и структура"],
    focus: "формы и структура",
  },
  {
    title: `Когда использовать: ${SOURCE_TOPIC}`,
    description: `Учимся выбирать «${SOURCE_TOPIC}» в повседневных ситуациях и отличать её от похожих конструкций.`,
    type: "lesson",
    lessonKind: "grammar",
    suggestedTopics: [SOURCE_TOPIC, "употребление и примеры"],
    focus: "употребление",
  },
  {
    title: `Вопросы, отрицания и нюансы: ${SOURCE_TOPIC}`,
    description: `Тренируем вопросительные и отрицательные формы, краткие ответы и типичные исключения.`,
    type: "lesson",
    lessonKind: "grammar",
    suggestedTopics: [SOURCE_TOPIC, "вопросы и отрицания"],
    focus: "вопросы и отрицания",
  },
  {
    title: `Типичные ошибки: ${SOURCE_TOPIC}`,
    description: `Разбираем ошибки русскоязычных учеников и учимся их исправлять.`,
    type: "lesson",
    lessonKind: "grammar",
    suggestedTopics: [SOURCE_TOPIC, "типичные ошибки"],
    focus: "типичные ошибки",
  },
  {
    title: `Практика и повторение: ${SOURCE_TOPIC}`,
    description: `Смешанная практика по всей теме: узнавание, выбор формы и собственные примеры.`,
    type: "lesson",
    lessonKind: "review",
    suggestedTopics: [SOURCE_TOPIC, "смешанная практика"],
    focus: "смешанная практика",
  },
];

const unit = units[idx];
if (!unit) {
  console.error(`Unit ${idx} not found (0-${units.length - 1})`);
  process.exit(1);
}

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

// ─── F6: Updated prompts with anti-template, language enforcement, option format ───
function buildGrammarPrompt(topic, level, scope, focus) {
  return `You are a warm, patient English tutor writing a grammar lesson for a ${level}-level Russian-speaking student.

TOPIC: "${topic}"
${scope ? `TOPIC SCOPE: ${scope}\nFollow this scope strictly. Cover ONLY the aspects mentioned above.\n` : ""}
SCOPE RESTRICTION: Do NOT cover related but unmentioned grammar structures. When in doubt, generate LESS content rather than more. Depth over breadth.

## YOUR VOICE
- Explain things like you're talking to a smart friend who is just starting English.
- Use simple, everyday Russian for all explanations and translations.
- Avoid academic jargon.

## LEVEL ADAPTATION (${level})
- Include all main forms: affirmative, negative, interrogative, short answers.
- Include comparison between Present Perfect Simple and Present Perfect Continuous.
- Medium-complexity examples from work, travel, hobbies.

## STRUCTURE REQUIREMENTS

### 1. TITLE — Clear lesson title in English.

### 2. SUBTITLE — 2-4 warm sentences in Russian introducing this topic. What this grammar does, when they'll encounter it, why it's worth learning.

### 3. RULE SUMMARY — 1-2 sentences functional summary. Like a cheat sheet.

### 4. RULES (3-8 entries)
- formula: clear grammar formula IN ENGLISH (e.g. "Subject + have/has + past participle")
  IMPORTANT: All formulas must use English grammar notation. Never write formulas in Russian.
  BAD: "Где [субъект] [предлог] [объект]?"
  GOOD: "Subject + preposition + place"
- explanation: HOW TO CONSTRUCT this form in Russian
- examples: 2-4 COMPLETE sentences with Russian translations. NEVER truncate.
  BAD: "I have been working on this proj"
  GOOD: "I have been working on this project for three hours." — "Я работаю над этим проектом уже три часа."

### 5. USAGE SCENARIOS (2-4 entries)
- Real-life situations. This is a COMPARATIVE topic — include CONTRASTIVE examples.

Generate valid JSON matching the schema.`;
}

function buildQuizPrompt(topic, level, ruleSummary, scope, focus) {
  let focusInstruction = "";
  const f = focus.toLowerCase();
  if (/вопрос|отриц|question|negative/.test(f)) {
    focusInstruction =
      "FOCUS: at least 5 of 10 questions must test question forms, negatives or short answers.";
  } else if (/ошиб|mistake/.test(f)) {
    focusInstruction = "FOCUS: at least 3 questions must ask to find/correct a typical mistake.";
  } else if (/форм|структур|form/.test(f)) {
    focusInstruction =
      "FOCUS: at least 5 questions must test choosing the correct form (Simple vs Continuous).";
  } else if (/употреб|usage/.test(f)) {
    focusInstruction =
      "FOCUS: at least 4 questions must test choosing Simple vs Continuous in a real-life situation.";
  } else if (/практик|повтор|review/.test(f)) {
    focusInstruction =
      "FOCUS: mix at least 4 task types: gap-fill, question/negative, correction and translation.";
  }

  return `Generate a 10-question multiple-choice quiz on "${topic}" for ${level}-level Russian-speaking English learners.
${ruleSummary ? `LESSON RULE: ${ruleSummary}` : ""}
${scope ? `LESSON SCOPE: ${scope}` : ""}
${focusInstruction}

RULES:
- Exactly 10 questions, each with exactly 4 options.
- Test ONLY the lesson rule and material.
- correctIndex is 0-based (0=a, 1=b, 2=c, 3=d).
- Each question has exactly ONE correct answer.
- Distractors must be plausible but clearly wrong.

OPTION FORMAT (CRITICAL):
- Options must contain ONLY the answer text. Do NOT prefix with "a)", "b)" etc.
  BAD: "a) has worked" → GOOD: "has worked"
- No duplicate options. NEVER use "all/none of the above".
- At most 2 yes/no questions.

LANGUAGE RULE (CRITICAL):
- Questions MUST be in ENGLISH. Options MUST be in ENGLISH.
- ONLY explanations are in Russian.
  BAD: "Что нужно сделать?" → GOOD: "What should you do?"

EXPLANATION DIVERSITY (CRITICAL):
- Rotate among approaches: reference the grammar rule; why distractors are wrong;
  a real-life mini-example; a typical Russian-speaker mistake.
- NEVER print internal style names (Style A/B/C/D). NEVER start an explanation with
  "Правильный ответ —". Do NOT start more than 3 explanations with the tense name.
- No two explanations may share the same opening words.

VERIFICATION:
1. Does the correct option actually answer the question?
2. Explanation explains WHY, not just restates the answer.
3. NEVER make the correct answer a restatement of the question (tautology).

Format: questions in English, explanations in Russian.`;
}

// ─── F6: Post-processing (same as quizValidation.ts) ───
function stripLeadingLetter(option) {
  return option.replace(/^\s*[a-dA-D]\)\s*/i, "").trim();
}

function normalizeText(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isTautology(question, correctOption) {
  const oNorm = normalizeText(correctOption);
  if (!question || !oNorm || oNorm.length < 5) return false;
  // F6.1: correction/translation tasks — overlap is by design
  if (/\b(correct|fix|find the mistake|translate|перевед|исправ)\b/i.test(question)) return false;
  // Compare answer against quoted spans in the question
  const quotes = [...question.matchAll(/['"«“‘]([^'"\u00BB\u201D\u2019]{4,})['"»”’]/g)].map((m) =>
    normalizeText(m[1]),
  );
  if (quotes.some((q) => q === oNorm || q.includes(oNorm) || oNorm.includes(q))) return true;
  // Loose overlap only for meaning-questions
  const isMeaningQuestion =
    /(what does|what is the meaning|choose the meaning|что означает|что значит)/i.test(question);
  if (!isMeaningQuestion) return false;
  const qNorm = normalizeText(question);
  if (qNorm.includes(oNorm)) return true;
  const qWords = new Set(qNorm.split(/\s+/).filter((w) => w.length > 2));
  const oWords = oNorm.split(/\s+/).filter((w) => w.length > 2);
  if (oWords.length === 0) return false;
  return oWords.filter((w) => qWords.has(w)).length / oWords.length > 0.9;
}

function isQuestionInRussian(text) {
  // F6.1: ignore quoted spans (translation source text)
  const stripped = text
    .replace(/['"«“‘][^'"\u00BB\u201D\u2019]*['"»”’]/g, " ")
    .replace(/"[^"]*"/g, " ");
  const ruChars = (stripped.match(/[А-Яа-яЁё]/g) || []).length;
  const enChars = (stripped.match(/[A-Za-z]/g) || []).length;
  return ruChars > enChars && ruChars > 5;
}

function shuffleOptions(questions) {
  return questions.map((q) => {
    const indices = [0, 1, 2, 3];
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    return {
      ...q,
      options: indices.map((i) => q.options[i]),
      correctIndex: indices.indexOf(q.correctIndex),
    };
  });
}

function sanitizeQuiz(questions) {
  const accepted = [];
  const rejected = [];
  const seen = new Set();

  for (const q of questions) {
    const cleanedOpts = q.options.map((o) => stripLeadingLetter(o));
    const normOpts = cleanedOpts.map((o) => normalizeText(o));
    const reasons = [];

    if (normOpts.some((o) => !o)) reasons.push("пустой вариант");
    if (new Set(normOpts).size !== 4) reasons.push("дубль варианта");
    if (isQuestionInRussian(q.question)) reasons.push("вопрос на русском");

    const correctOpt = cleanedOpts[q.correctIndex] || "";
    if (isTautology(q.question, correctOpt)) reasons.push("тавтология");

    const normQ = normalizeText(q.question);
    if (seen.has(normQ)) reasons.push("дубль вопроса");
    seen.add(normQ);

    if (reasons.length > 0) {
      rejected.push({
        question: q.question,
        options: cleanedOpts,
        correctIndex: q.correctIndex,
        reasons,
      });
    } else {
      accepted.push({ ...q, options: cleanedOpts });
    }
  }

  return { questions: shuffleOptions(accepted), rejected };
}

async function main() {
  console.log(
    `🎯 [${runId}] Unit ${idx}: "${unit.title}" (${unit.lessonKind}, focus=${unit.focus || "none"})`,
  );
  const result = {
    index: idx,
    runId,
    ...unit,
    content: null,
    quiz: null,
    errors: [],
    timings: {},
    quizSanitize: null,
  };

  if (unit.type === "intro") {
    result.content = { note: "Intro unit" };
    fs.writeFileSync(
      `/tmp/grammar_path_${runId}_unit_${idx}.json`,
      JSON.stringify(result, null, 2),
    );
    console.log(`💾 Saved (intro)`);
    return;
  }

  // Grammar content
  const t0 = Date.now();
  try {
    console.log("  📝 Grammar lesson...");
    const r = await generateObject({
      model,
      schema: grammarSchema,
      temperature: 0.2,
      prompt: buildGrammarPrompt(unit.title, LEVEL, unit.description, unit.focus),
    });
    result.content = r.object;
    result.timings.grammarSec = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(
      `  ✅ Grammar: ${r.object.rules.length} rules, ${r.object.usageScenarios.length} scenarios (${result.timings.grammarSec}s)`,
    );
  } catch (e) {
    console.error(`  ❌ Grammar FAILED: ${e.message}`);
    result.errors.push({ type: "grammar", error: e.message });
    result.timings.grammarSec = ((Date.now() - t0) / 1000).toFixed(1);
  }

  // Quiz
  const t1 = Date.now();
  try {
    console.log("  📝 Quiz...");
    const rs = result.content?.ruleSummary || unit.description;
    const r = await generateObject({
      model,
      schema: quizSchema,
      temperature: 0.2,
      prompt: buildQuizPrompt(unit.title, LEVEL, rs, unit.description, unit.focus),
    });

    // F6: Apply sanitization + shuffle
    const sanitized = sanitizeQuiz(r.object.questions);
    result.quiz = { questions: sanitized.questions };
    result.quizSanitize = {
      accepted: sanitized.questions.length,
      rejected: sanitized.rejected.length,
      rejections: sanitized.rejected,
    };

    result.timings.quizSec = ((Date.now() - t1) / 1000).toFixed(1);
    console.log(
      `  ✅ Quiz: ${sanitized.questions.length} accepted, ${sanitized.rejected.length} rejected (${result.timings.quizSec}s)`,
    );
    if (sanitized.rejected.length > 0) {
      for (const rej of sanitized.rejected) {
        console.log(
          `    ⚠️  Rejected: "${rej.question.substring(0, 60)}..." — ${rej.reasons.join(", ")}`,
        );
      }
    }
  } catch (e) {
    console.error(`  ❌ Quiz FAILED: ${e.message}`);
    result.errors.push({ type: "quiz", error: e.message });
    result.timings.quizSec = ((Date.now() - t1) / 1000).toFixed(1);
  }

  fs.writeFileSync(`/tmp/grammar_path_${runId}_unit_${idx}.json`, JSON.stringify(result, null, 2));
  console.log(`💾 Saved`);
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
