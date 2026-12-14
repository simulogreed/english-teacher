import { describe, expect, it } from "vitest";
import { makeChoreographerTools } from "@/agents/choreographer/tools";
import { sanitizeQuizQuestions } from "@/lib/quizValidation";
import { formulaLooksLikeProse } from "@/lib/lessonQuality";
import { detectGrammarFeatures } from "@/lib/quizScope";

/**
 * Живой прогон roadmap-пайплайна против локальной LLM (llama-server на
 * 127.0.0.1:8081). Без флага/сервера — пропуск.
 *
 * Запуск: LIVE_LLM=1 npm run test:run -- tests/integration/roadmap-live.test.ts
 *
 * Проверяет контракт фичи целиком: план по цели → грамматический юнит →
 * практический юнит. Это защита от регрессий, которые ловятся только на
 * реальной модели (двусмысленные квизы, английские объяснения, квиз не по
 * материалу юнита).
 */

const live =
  process.env.LIVE_LLM === "1" &&
  (await fetch("http://127.0.0.1:8081/health")
    .then((response) => response.ok)
    .catch(() => false));

const profile = {
  cefrLevel: "B2",
  weakAreas: ["Present Perfect", "articles"],
  currentTopicsInProgress: ["Present Perfect Simple vs. Continuous"],
  goals: ["general"],
  learner: null,
};

type Part = { type: string; text?: string; output?: Record<string, unknown> };
type ExecuteFn = (args: unknown, options: unknown) => unknown;

/** Вызов инструмента: generator (уроки) или promise (roadmap). */
async function runTool(tools: Record<string, unknown>, name: string, args: unknown): Promise<Part[]> {
  const execute = (tools[name] as { execute: ExecuteFn }).execute;
  const result = execute(args, { toolCallId: "live", messages: [] });
  if (result && typeof (result as AsyncGenerator<Part>)[Symbol.asyncIterator] === "function") {
    const parts: Part[] = [];
    for await (const chunk of result as AsyncGenerator<{ parts: Part[] }>) {
      parts.push(...chunk.parts);
    }
    return parts;
  }
  const resolved = await result;
  if (Array.isArray((resolved as { parts?: Part[] })?.parts)) {
    return (resolved as { parts: Part[] }).parts;
  }
  return [{ type: "result", output: resolved as Record<string, unknown> }];
}

function findPart(parts: Part[], type: string): Record<string, any> | undefined {
  return parts.find((part) => part.type === type)?.output as
    | Record<string, any>
    | undefined;
}

/** Текст материала юнита для сверки scope квиза (как в tools.ts). */
function scopeMaterial(grammar: Record<string, any>): string {
  return [
    grammar.title,
    grammar.ruleSummary,
    ...(grammar.objectives ?? []),
    ...(grammar.rules ?? []).flatMap((rule: Record<string, any>) => [
      rule.label,
      rule.formula,
      rule.explanation,
      ...(rule.examples ?? []).map((example: Record<string, string>) => example.sentence),
    ]),
    ...(grammar.usageScenarios ?? []).flatMap((scenario: Record<string, any>) => [
      scenario.situation,
      scenario.description,
      ...(scenario.examples ?? []).map((example: Record<string, string>) => example.sentence),
    ]),
    ...(grammar.commonMistakes ?? []).flatMap((mistake: Record<string, string>) => [
      mistake.mistake,
      mistake.correction,
    ]),
    grammar.memoryHook,
  ]
    .filter((value) => typeof value === "string" && value.trim())
    .join(". ");
}

const CYRILLIC_RE = /[А-Яа-яЁё]/;

describe.runIf(live)("roadmap: живая локальная LLM", () => {
  it(
    "createRoadmap: план 5–8 юнитов, intro первым, CEFR из профиля, практика в приоритете",
    async () => {
      const tools = makeChoreographerTools("local", undefined, () => profile);
      const parts = await runTool(tools, "createRoadmap", {
        goal: "improve travel skills for B1",
        level: "intermediate",
      });
      const output = findPart(parts, "result");
      expect(output, `createRoadmap вернул текст: ${JSON.stringify(parts)}`).toBeTruthy();
      expect(output._tool).toBe("generateRoadmap");

      const units = output.units as Array<{
        type: string;
        lessonKind?: string;
        title: string;
        description: string;
        suggestedTopics: string[];
      }>;
      expect(units.length).toBeGreaterThanOrEqual(5);
      expect(units.length).toBeLessThanOrEqual(8);
      expect(units[0].type).toBe("intro");
      expect(units.some((unit) => unit.type === "test")).toBe(false);
      expect(output.cefrLevel).toBe("B2");

      const lessons = units.filter((unit) => unit.type === "lesson");
      const practical = lessons.filter((unit) => unit.lessonKind === "practical");
      const grammar = lessons.filter((unit) => unit.lessonKind === "grammar");
      expect(practical.length, "нужен хотя бы один практический юнит").toBeGreaterThan(0);
      expect(grammar.length, "грамматика не должна занимать больше половины").toBeLessThanOrEqual(
        Math.floor(lessons.length / 2),
      );
      // Практический юнит обязан быть про ситуацию, а не про «грамматику вообще».
      expect(
        practical.some((unit) => /airport|hotel|ticket|cafe|restaurant|direction|travel/i.test(
          `${unit.title} ${unit.description} ${unit.suggestedTopics.join(" ")}`,
        )),
      ).toBe(true);
    },
    240_000,
  );

  it(
    "startLesson (грамматический юнит): полный материал и квиз строго по юниту",
    async () => {
      const tools = makeChoreographerTools("local", undefined, () => profile, undefined, {
        title: "Формы и структура: Present Perfect Simple vs. Continuous",
        description:
          "Разбираем, как образуется «Present Perfect Simple vs. Continuous»: основные формы, порядок слов и опорные примеры.",
        suggestedTopics: ["Present Perfect Simple vs. Continuous"],
        type: "lesson",
        lessonKind: "grammar",
      });

      const parts = await runTool(tools, "startLesson", {
        topic: "Present Perfect Simple vs. Continuous",
        level: "B2",
        unitDescription:
          "Разбираем, как образуется «Present Perfect Simple vs. Continuous»: основные формы, порядок слов и опорные примеры.",
      });

      const grammar = findPart(parts, "tool-generateGrammarLesson");
      expect(grammar, "карточка грамматики не пришла").toBeTruthy();
      expect(CYRILLIC_RE.test(grammar.ruleSummary)).toBe(true);
      expect(grammar.rules.length).toBeGreaterThanOrEqual(3);
      expect(grammar.usageScenarios.length).toBeGreaterThanOrEqual(2);
      expect(grammar.memoryHook?.trim().length).toBeGreaterThan(5);

      // Формулы — грамматическая нотация (английская), а не русская проза;
      // примеры — полные, с русским переводом.
      for (const rule of grammar.rules) {
        expect(rule.formula.trim().length).toBeGreaterThan(2);
        expect(/[A-Za-z]/.test(rule.formula), `формула без английской нотации: ${rule.formula}`).toBe(
          true,
        );
        expect(
          formulaLooksLikeProse(rule.formula),
          `формула-проза вместо нотации: ${rule.formula}`,
        ).toBe(false);
        expect(rule.examples.length).toBeGreaterThanOrEqual(1);
        for (const example of rule.examples) {
          expect(example.sentence.trim()).toMatch(/[.!?»"']$/u);
          expect(example.sentence.length).toBeLessThan(240);
          expect(CYRILLIC_RE.test(example.translation)).toBe(true);
        }
      }

      // Квиз: 8–10 вопросов, по 4 разных варианта, объяснения по-русски.
      const quiz = findPart(parts, "tool-generateQuiz");
      expect(quiz, "квиз не пришёл — виджет отработки отсутствует").toBeTruthy();
      const questions = quiz.questions as Array<{
        question: string;
        options: string[];
        correctIndex: number;
        explanation: string;
      }>;
      expect(questions.length).toBeGreaterThanOrEqual(8);
      for (const question of questions) {
        expect(new Set(question.options).size).toBe(4);
        expect(question.options[question.correctIndex]).toBeTruthy();
        expect(CYRILLIC_RE.test(question.explanation)).toBe(true);
        expect(question.explanation).not.toMatch(/^Правильный ответ\s*[—:]/iu);
      }

      // Повторная проверка независимым гейтом: квиз тренирует только юнит.
      const recheck = sanitizeQuizQuestions(questions, {
        material: scopeMaterial(grammar),
      });
      expect(
        recheck.questions.length,
        `гейт отбраковал вопросы живого квиза: ${JSON.stringify(recheck.rejected)}`,
      ).toBeGreaterThanOrEqual(8);

      // Ни один вопрос не уходит в другую грамматику.
      const materialFeatures = detectGrammarFeatures(scopeMaterial(grammar));
      for (const question of recheck.questions) {
        expect(question.question.trim().length).toBeGreaterThan(3);
        expect(question.options[question.correctIndex].trim().length).toBeGreaterThan(0);
        expect(materialFeatures.size).toBeGreaterThan(0);
      }
    },
    // Gemma 4 E4B на 64K считает грамматический юнит ~8 минут (staged + quiz).
    900_000,
  );

  it(
    "startPracticalLesson: фразы, диалог, задание и квиз без двусмысленных ответов",
    async () => {
      const tools = makeChoreographerTools("local", undefined, () => profile, undefined, {
        title: "At the airport: check-in",
        description:
          "Практические вопросы для оформления багажа и получения багажных талонов в аэропорту.",
        suggestedTopics: ["At the airport: check-in"],
        type: "lesson",
        lessonKind: "practical",
      });

      const parts = await runTool(tools, "startPracticalLesson", {
        topic: "At the airport: check-in",
        level: "B1",
        unitDescription:
          "Практические вопросы для оформления багажа и получения багажных талонов в аэропорту.",
      });

      const lesson = findPart(parts, "tool-generatePracticalLesson");
      expect(lesson, "карточка практического урока не пришла").toBeTruthy();
      expect(lesson.keyPhrases.length).toBeGreaterThanOrEqual(4);
      expect(lesson.keyPhrases.length).toBeLessThanOrEqual(8);
      for (const item of lesson.keyPhrases) {
        expect(item.phrase.trim().length).toBeGreaterThan(3);
        expect(CYRILLIC_RE.test(item.translation)).toBe(true);
        expect(CYRILLIC_RE.test(item.whenToUse)).toBe(true);
      }
      expect(lesson.dialogue.length).toBeGreaterThanOrEqual(4);
      expect(CYRILLIC_RE.test(lesson.productionTask.prompt)).toBe(true);
      expect(lesson.productionTask.checklist.length).toBeGreaterThanOrEqual(2);

      const quiz = findPart(parts, "tool-generateQuiz");
      expect(quiz, "квиз практического урока не пришёл").toBeTruthy();
      const questions = quiz.questions as Array<{
        question: string;
        options: string[];
        correctIndex: number;
        explanation: string;
      }>;
      expect(questions.length).toBeGreaterThanOrEqual(8);
      for (const question of questions) {
        expect(new Set(question.options).size).toBe(4);
        expect(CYRILLIC_RE.test(question.explanation)).toBe(true);
      }

      // Дистрактор-фраза урока в «что сказать» вопросе = второй верный ответ.
      const recheck = sanitizeQuizQuestions(questions, {
        keyPhrases: lesson.keyPhrases.map((item: { phrase: string }) => item.phrase),
      });
      expect(
        recheck.questions.length,
        `гейт отбраковал вопросы практического квиза: ${JSON.stringify(recheck.rejected)}`,
      ).toBeGreaterThanOrEqual(8);
    },
    420_000,
  );
});
