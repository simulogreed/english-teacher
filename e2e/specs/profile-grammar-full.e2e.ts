/**
 * profile-grammar-full — полный e2e по теме из профиля:
 * профиль → «Изучить» → roadmap → все юниты → все квизы → итоговый аудит чата.
 *
 * Ключевой принцип: тест не останавливается на первом уроке. Он читает число
 * юнитов из roadmap, проходит каждый активный юнит, а после последнего —
 * собирает чат, структуру roadmap и все tool-output'ы в JSON/Markdown для
 * анализа расхождений и пробелов в обучении.
 */
import fs from "node:fs";
import path from "node:path";
import { browser, expect } from "@wdio/globals";
import * as ui from "../lib/ui";
import { cleanupTestChats, ensureProfile, snapshotStorage, restoreStorage } from "../lib/profile";

const REPORT_DIR = path.resolve(
  process.cwd(),
  "e2e/reports",
  `profile-grammar-full-${new Date().toISOString().replace(/[:.]/g, "-")}`,
);
const SHOT_DIR = path.join(REPORT_DIR, "screenshots");
const TOPIC = "Глагол to be (Present Simple)";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

interface RoadmapState {
  text: string;
  completed: number | null;
  total: number | null;
  activeButton: string | null;
}

interface LessonRecord {
  order: number;
  unitTitle: string;
  unitDescription: string;
  requestedTopic: string;
  cardTitle: string | null;
  subtitle: string | null;
  rules: string[];
  formulas: string[];
  usageSituations: string[];
  mistakeCount: number;
  vocabWords: string[];
  quizQuestions: string[];
  quizTotal: number;
  quizCorrect: number;
  quizScore: string | null;
  degraded: boolean;
  qualityNotes: string[];
  questionTypes: {
    questionForm: number;
    negative: number;
    correction: number;
    translation: number;
    gapFill: number;
  };
}

async function fullWindow(): Promise<void> {
  try {
    await browser.maximizeWindow();
    return;
  } catch {
    /* fallback */
  }
  try {
    const screen = await browser.execute(() => ({
      width: window.screen.availWidth,
      height: window.screen.availHeight,
    }));
    await browser.setWindowRect(0, 0, screen.width, screen.height);
  } catch {
    /* оставляем как есть */
  }
}

async function shot(name: string): Promise<void> {
  await browser.pause(400);
  await browser.saveScreenshot(path.join(SHOT_DIR, `${name}.png`));
}

async function scrollToGrammarCard(): Promise<void> {
  await browser.execute(() => {
    const label = Array.from(document.querySelectorAll<HTMLElement>('[class*="uppercase"]')).find(
      (el) => (el.textContent ?? "").trim() === "Грамматика",
    );
    label?.scrollIntoView({ block: "start" });
  });
  await browser.pause(250);
}

async function scrollChatToBottom(): Promise<void> {
  await browser.execute(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('[class*="overflow-y-auto"]'),
    ).sort((a, b) => b.scrollHeight - a.scrollHeight);
    if (candidates[0]) candidates[0].scrollTop = candidates[0].scrollHeight;
  });
  await browser.pause(250);
}

async function clickButtonExact(text: string): Promise<boolean> {
  return browser.execute((label: string) => {
    const btn = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => (b.textContent ?? "").trim() === label,
    );
    if (!btn) return false;
    btn.click();
    return true;
  }, text);
}

async function openProfile(): Promise<boolean> {
  const opened = await browser.execute(() => {
    const btn = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      /Level\s+[ABC][12]/u.test(b.innerText ?? ""),
    );
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (!opened) return false;
  await browser.waitUntil(
    async () => (await browser.execute(() => document.body.innerText)).includes("GRAMMAR PATH"),
    { timeout: 20_000, timeoutMsg: "профиль не открылся" },
  );
  return true;
}

async function clickStudyTopic(topic: string): Promise<boolean> {
  return browser.execute((topicName: string) => {
    const cards = Array.from(document.querySelectorAll<HTMLElement>("div")).filter((el) =>
      (el.innerText ?? "").includes(topicName),
    );
    for (const card of cards) {
      const button = Array.from(card.querySelectorAll<HTMLButtonElement>("button")).find(
        (b) => (b.innerText ?? "").trim() === "Изучить",
      );
      if (button) {
        button.click();
        return true;
      }
    }
    return false;
  }, topic);
}

async function readRoadmapState(): Promise<RoadmapState> {
  return browser.execute(() => {
    const aside = Array.from(document.querySelectorAll<HTMLElement>("aside")).find((a) => {
      const text = a.innerText ?? "";
      return text.includes("Учебный план") && /завершено/u.test(text);
    });
    const text = (aside?.innerText ?? "").replace(/\s+/g, " ").trim();
    const progress = /(\d+)\s*\/\s*(\d+)\s*завершено/u.exec(text);
    const activeUnit = aside
      ? Array.from(aside.querySelectorAll<HTMLElement>("div.mx-2.my-1")).find((item) =>
          (item.className ?? "").includes("bg-[#f0eeff]"),
        )
      : null;
    const activeButton =
      activeUnit?.querySelector<HTMLButtonElement>("button")?.textContent?.trim() ?? null;
    return {
      text,
      completed: progress ? Number(progress[1]) : null,
      total: progress ? Number(progress[2]) : null,
      activeButton,
    };
  });
}

async function waitRoadmapProgress(
  expected: number,
  total: number,
  timeoutMs = 30_000,
): Promise<void> {
  await browser.waitUntil(
    async () => {
      const state = await readRoadmapState();
      return state.completed === expected && state.total === total;
    },
    { timeout: timeoutMs, timeoutMsg: `roadmap не достиг прогресса ${expected}/${total}` },
  );
}

async function readGrammarCardText(): Promise<string> {
  return browser.execute(() => {
    const labels = Array.from(
      document.querySelectorAll<HTMLElement>('[class*="uppercase"]'),
    ).filter((el) => (el.textContent ?? "").trim() === "Грамматика");
    const label = labels[labels.length - 1] ?? null;
    const card = label?.closest<HTMLElement>('div[class*="bg-[#fafafa]"]') ?? null;
    return (card?.innerText ?? "").replace(/\s+/g, " ").trim();
  });
}

async function readQuizCorrectIndexes(): Promise<number[]> {
  return browser.execute(() => {
    const activeId = localStorage.getItem("kaginari_active_chat");
    const raw = localStorage.getItem("kaginari_chats");
    if (!activeId || !raw) return [];
    const chats = JSON.parse(raw) as Array<{
      id: string;
      messages?: Array<{ parts?: Array<Record<string, unknown>> }>;
    }>;
    const chat = chats.find((item) => item.id === activeId);
    for (const message of [...(chat?.messages ?? [])].reverse()) {
      for (const part of message.parts ?? []) {
        const output = part.output as { parts?: Array<Record<string, unknown>> } | undefined;
        for (const sub of output?.parts ?? []) {
          if (String(sub.type ?? "") !== "tool-generateQuiz") continue;
          const data = sub.output as { questions?: Array<{ correctIndex?: number }> } | undefined;
          if (Array.isArray(data?.questions) && data.questions.length > 0) {
            return data.questions.map((q) => Number(q.correctIndex ?? -1));
          }
        }
      }
    }
    return [];
  });
}

async function waitQuizAnswers(timeoutMs = 60_000): Promise<number[]> {
  const deadline = Date.now() + timeoutMs;
  let indexes: number[] = [];
  while (Date.now() < deadline) {
    indexes = await readQuizCorrectIndexes();
    if (indexes.length > 0 && indexes.every((n) => n >= 0 && n <= 3)) return indexes;
    await browser.pause(300);
  }
  return indexes;
}

async function readQuizUi(): Promise<{
  visible: boolean;
  progress: string | null;
  total: number | null;
  options: number;
}> {
  return browser.execute(() => {
    const span = Array.from(document.querySelectorAll<HTMLElement>("span")).find((el) =>
      /^\d+\s*\/\s*\d+$/u.test((el.textContent ?? "").trim()),
    );
    const progress = span ? (span.textContent ?? "").trim() : null;
    const match = progress?.match(/^(\d+)\s*\/\s*(\d+)$/u) ?? null;
    const options = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).filter(
      (button) => {
        const cls = button.getAttribute("class") ?? "";
        return cls.includes("rounded-[10px]") && button.offsetParent !== null;
      },
    ).length;
    return {
      visible: !!progress && options >= 2,
      progress,
      total: match ? Number(match[2]) : null,
      options,
    };
  });
}

async function waitQuizVisible(timeoutMs = 300_000): Promise<{
  visible: boolean;
  progress: string | null;
  total: number | null;
  options: number;
}> {
  const deadline = Date.now() + timeoutMs;
  let last: {
    visible: boolean;
    progress: string | null;
    total: number | null;
    options: number;
  } = { visible: false, progress: null, total: null, options: 0 };
  while (Date.now() < deadline) {
    last = await readQuizUi();
    if (last.visible && (last.total ?? 0) >= 8) return last;
    await browser.pause(500);
  }
  return last;
}

async function answerCurrentQuestion(correctIndex: number): Promise<boolean> {
  return browser.execute((idx: number) => {
    const options = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).filter(
      (button) => {
        const cls = button.getAttribute("class") ?? "";
        return cls.includes("rounded-[10px]") && button.offsetParent !== null;
      },
    );
    if (!options[idx]) return false;
    options[idx].click();
    return true;
  }, correctIndex);
}

async function advanceQuiz(): Promise<boolean> {
  await browser.pause(250);
  return clickButtonExact("Дальше →");
}

async function collectChatState(): Promise<{
  chatId: string | null;
  chat: unknown;
  roadmap: unknown;
  allChats: unknown;
}> {
  return browser.execute(() => {
    const activeId = localStorage.getItem("kaginari_active_chat");
    const chatsRaw = localStorage.getItem("kaginari_chats");
    const roadmapsRaw = localStorage.getItem("kaginari_roadmaps");
    const chats = chatsRaw ? JSON.parse(chatsRaw) : [];
    const roadmaps = roadmapsRaw ? JSON.parse(roadmapsRaw) : [];
    const chat = Array.isArray(chats)
      ? chats.find((item: { id?: string }) => item.id === activeId)
      : null;
    const roadmap = Array.isArray(roadmaps)
      ? roadmaps.find((item: { chatId?: string }) => item.chatId === activeId)
      : null;
    return { chatId: activeId, chat, roadmap, allChats: chats };
  });
}

function extractLessonsFromChat(chat: unknown): LessonRecord[] {
  const messages =
    (chat as { messages?: Array<{ parts?: Array<Record<string, unknown>> }> })?.messages ?? [];
  const records: LessonRecord[] = [];

  for (const message of messages) {
    for (const part of message.parts ?? []) {
      if (String(part.type ?? "") !== "tool-startLesson") continue;
      const input = (part.input ?? {}) as {
        topic?: string;
        unitDescription?: string;
      };
      const output = part.output as { parts?: Array<Record<string, unknown>> } | undefined;
      let grammar: Record<string, unknown> | null = null;
      let vocab: Array<{ word?: string }> = [];
      let quiz: Array<{ question?: string }> = [];
      for (const sub of output?.parts ?? []) {
        const type = String(sub.type ?? "");
        const data = (sub.output ?? {}) as Record<string, unknown>;
        if (type === "tool-generateGrammarLesson") grammar = data;
        if (type === "tool-generateVocabulary") {
          vocab = Array.isArray(data.words) ? (data.words as Array<{ word?: string }>) : [];
        }
        if (type === "tool-generateQuiz") {
          quiz = Array.isArray(data.questions)
            ? (data.questions as Array<{ question?: string }>)
            : [];
        }
      }
      if (!grammar) continue;
      const rules = Array.isArray(grammar.rules)
        ? (grammar.rules as Array<{ label?: string; formula?: string }>)
        : [];
      const scenarios = Array.isArray(grammar.usageScenarios)
        ? (grammar.usageScenarios as Array<{ situation?: string }>)
        : [];
      const mistakes = Array.isArray(grammar.commonMistakes) ? grammar.commonMistakes : [];
      const questions = quiz.map((item) => String(item.question ?? ""));
      const joined = questions.join(" \n ").toLowerCase();
      records.push({
        order: records.length + 1,
        unitTitle: "",
        unitDescription: input.unitDescription ?? "",
        requestedTopic: input.topic ?? "",
        cardTitle: typeof grammar.title === "string" ? grammar.title : null,
        subtitle: typeof grammar.subtitle === "string" ? grammar.subtitle : null,
        rules: rules.map((rule) => String(rule.label ?? "")),
        formulas: rules.map((rule) => String(rule.formula ?? "")),
        usageSituations: scenarios.map((scenario) => String(scenario.situation ?? "")),
        mistakeCount: mistakes.length,
        vocabWords: vocab.map((item) => String(item.word ?? "")),
        quizQuestions: questions,
        quizTotal: questions.length,
        quizCorrect: questions.length,
        quizScore: null,
        degraded: grammar.degraded === true,
        qualityNotes: Array.isArray(grammar.qualityNotes)
          ? (grammar.qualityNotes as unknown[]).map(String)
          : [],
        questionTypes: {
          questionForm: questions.filter((question) =>
            /(^|[^a-z])(am|is|are)\s+(i|you|he|she|it|we|they)([^a-z]|$)|(?:_{2,}|___)\s+(i|you|he|she|it|we|they)\b.*\?|выбери\w*\s+вопрос/iu.test(
              question,
            ),
          ).length,
          negative: (joined.match(/(^|[^a-z])(not|n't|isn't|aren't|am not)([^a-z]|$)/gu) ?? [])
            .length,
          correction: (joined.match(/ошиб|исправ|правильн|correct|mistake|неправильн/gu) ?? [])
            .length,
          translation: questions.filter((question) =>
            /переводится|означает|translate|translation/iu.test(question),
          ).length,
          gapFill: questions.filter((question) => /_{2,}|___/u.test(question)).length,
        },
      });
    }
  }
  return records;
}

function buildAudit(params: {
  topic: string;
  roadmap: unknown;
  lessons: LessonRecord[];
}): Record<string, unknown> {
  const roadmapUnits =
    (
      params.roadmap as {
        units?: Array<{
          title?: string;
          description?: string;
          lessonKind?: string;
          order?: number;
        }>;
      }
    )?.units ?? [];
  const issues: string[] = [];
  if (roadmapUnits.length !== params.lessons.length + 1) {
    issues.push(
      `Ожидалось ${roadmapUnits.length - 1} уроков после intro, собрано ${params.lessons.length}`,
    );
  }

  const titles = params.lessons.map((lesson) => lesson.cardTitle ?? "").filter(Boolean);
  const duplicateTitles = [
    ...new Set(titles.filter((title, index) => titles.indexOf(title) !== index)),
  ];
  if (duplicateTitles.length > 0) {
    issues.push(`Повторяющиеся названия карточек: ${duplicateTitles.join(" | ")}`);
  }

  const ruleSets = params.lessons.map((lesson) => lesson.rules.join(" | ")).filter(Boolean);
  const duplicateRuleSets = [
    ...new Set(ruleSets.filter((set, index) => ruleSets.indexOf(set) !== index)),
  ];
  if (duplicateRuleSets.length > 0) {
    issues.push("Наборы правил повторяются между юнитами — нет прогрессии содержания");
  }

  const allQuestions = params.lessons.flatMap((lesson) => lesson.quizQuestions);
  const duplicateQuestions = [
    ...new Set(allQuestions.filter((question, index) => allQuestions.indexOf(question) !== index)),
  ];
  if (duplicateQuestions.length > 0) {
    issues.push(`Повторяющиеся вопросы квизов: ${duplicateQuestions.length}`);
  }

  const vocabSets = params.lessons.map((lesson) => lesson.vocabWords.join(" | ")).filter(Boolean);
  const duplicateVocab = [
    ...new Set(vocabSets.filter((set, index) => vocabSets.indexOf(set) !== index)),
  ];
  if (duplicateVocab.length > 0) {
    issues.push("Одинаковые наборы лексики во всех юнитах — нет тематического расширения");
  }

  for (const lesson of params.lessons) {
    const unit = roadmapUnits.find((candidate) => candidate.order === lesson.order);
    lesson.unitTitle = unit?.title ?? lesson.requestedTopic;
    const focusText = `${unit?.title ?? ""} ${lesson.unitDescription}`.toLowerCase();
    if (lesson.degraded) {
      issues.push(`Юнит ${lesson.order + 1}: degraded-карточка`);
    }
    if (lesson.quizTotal < 10) {
      issues.push(`Юнит ${lesson.order + 1}: ${lesson.quizTotal} вопросов вместо 10`);
    }
    if (!/(^|[^a-z])(am|is|are)([^a-z]|$)/iu.test(lesson.formulas.join(" "))) {
      issues.push(`Юнит ${lesson.order + 1}: в формулах нет am/is/are`);
    }
    if (/форм|структур|form|образу/u.test(focusText)) {
      if (lesson.questionTypes.gapFill < 4) {
        issues.push(
          `Юнит ${lesson.order + 1}: фокус «формы», но gap-fill вопросов ${lesson.questionTypes.gapFill}/10`,
        );
      }
    }
    if (/вопрос|отриц|question|negative/u.test(focusText)) {
      const target = lesson.questionTypes.questionForm + lesson.questionTypes.negative;
      if (target < 4) {
        issues.push(
          `Юнит ${lesson.order + 1}: фокус «вопросы/отрицания», но таких вопросов ${target}/10`,
        );
      }
    }
    if (/ошиб|ловуш|mistake/u.test(focusText)) {
      if (lesson.questionTypes.correction < 2) {
        issues.push(
          `Юнит ${lesson.order + 1}: фокус «ошибки», но correction-вопросов ${lesson.questionTypes.correction}/10`,
        );
      }
    }
    if (/практик|повтор|review/u.test(focusText)) {
      const types = Object.values(lesson.questionTypes).filter((value) => value > 0).length;
      if (types < 3) {
        issues.push(`Юнит ${lesson.order + 1}: повторение, но типов заданий только ${types}`);
      }
    }
    const title = (lesson.cardTitle ?? "").toLowerCase();
    if (/вопрос|отриц/u.test(focusText) && !/вопрос|отриц/u.test(title)) {
      issues.push(`Юнит ${lesson.order + 1}: карточка не отражает фокус «вопросы и отрицания»`);
    }
    if (/ошиб/u.test(focusText) && !/ошиб/u.test(title)) {
      issues.push(`Юнит ${lesson.order + 1}: карточка не отражает фокус «типичные ошибки»`);
    }
    if (/форм|структур/u.test(focusText) && !/форм|структур/u.test(title)) {
      issues.push(`Юнит ${lesson.order + 1}: карточка не отражает фокус «формы и структура»`);
    }
    if (
      /употреб|когда использовать/u.test(focusText) &&
      !/употреб|когда использовать/u.test(title)
    ) {
      issues.push(`Юнит ${lesson.order + 1}: карточка не отражает фокус «употребление»`);
    }
  }

  const unitCoverage = roadmapUnits.map((unit) => {
    const lesson = params.lessons.find((candidate) => candidate.order === unit.order);
    return {
      order: unit.order ?? 0,
      unitTitle: unit.title ?? "",
      lessonDescription: unit.description ?? "",
      generatedCardTitle: lesson?.cardTitle ?? null,
      rules: lesson?.rules ?? [],
      formulas: lesson?.formulas ?? [],
      vocabCount: lesson?.vocabWords.length ?? 0,
      quizTotal: lesson?.quizTotal ?? 0,
      questionTypes: lesson?.questionTypes ?? null,
      quizScore: lesson?.quizScore ?? null,
      degraded: lesson?.degraded ?? false,
    };
  });

  return {
    topic: params.topic,
    generatedAt: new Date().toISOString(),
    roadmapUnitCount: roadmapUnits.length,
    completedLessonCount: params.lessons.length,
    criticalIssueCount: issues.length,
    issues,
    unitCoverage,
    lessons: params.lessons,
  };
}

function auditMarkdown(audit: Record<string, unknown>): string {
  const issues = (audit.issues as string[]) ?? [];
  const coverage = (audit.unitCoverage as Array<Record<string, unknown>>) ?? [];
  return [
    `# Аудит полного прохождения темы`,
    "",
    `Тема: **${String(audit.topic)}**`,
    `Юнитов в roadmap: **${String(audit.roadmapUnitCount)}**`,
    `Пройдено уроков: **${String(audit.completedLessonCount)}**`,
    "",
    "## Расхождения и замечания",
    ...(issues.length > 0
      ? issues.map((issue) => `- ${issue}`)
      : ["- Критичных расхождений не найдено"]),
    "",
    "## Покрытие юнитов",
    ...coverage.map((unit) => {
      const types = unit.questionTypes as Record<string, number> | null;
      return `- ${String(unit.order)}. ${String(unit.unitTitle)} → «${String(unit.generatedCardTitle)}»; правил: ${(unit.rules as unknown[]).length}; лексики: ${String(unit.vocabCount)}; квиз: ${String(unit.quizTotal)}; типы: ${
        types
          ? Object.entries(types)
              .map(([key, value]) => `${key}=${value}`)
              .join(", ")
          : "—"
      }`;
    }),
    "",
  ].join("\n");
}

describe("Профиль → вся грамматическая тема до конца", () => {
  let storageSnap: Record<string, string> | null = null;
  const checks: Check[] = [];
  const lessonScores: Array<{ order: number; quizScore: string }> = [];

  before(async () => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const ready = await ui.waitForAppReady(300_000);
    if (!ready.ok) throw new Error(`приложение не готово: ${ready.error}`);
    const prof = await ensureProfile();
    if (prof.error) throw new Error(prof.error);
    if (prof.source === "seeded") {
      const ready2 = await ui.waitForAppReady(180_000);
      if (!ready2.ok) throw new Error(`после профиля приложение не готово: ${ready2.error}`);
    }
    await cleanupTestChats([], []);
    storageSnap = await snapshotStorage();
    await fullWindow();
    await shot("00-start");
  });

  after(async () => {
    fs.writeFileSync(
      path.join(REPORT_DIR, "checks.json"),
      JSON.stringify({ checks, lessonScores, topic: TOPIC, at: new Date().toISOString() }, null, 2),
    );
    if (storageSnap) await restoreStorage(storageSnap).catch(() => {});
  });

  it("проходит все юниты и собирает аудит", async function () {
    this.timeout(4 * 60 * 60 * 1000); // до 4 часов: зависит от числа юнитов и модели

    expect(await openProfile()).toBe(true);
    await shot("01-profile-grammar-path");
    expect(await clickStudyTopic(TOPIC)).toBe(true);

    await browser.waitUntil(async () => (await ui.isBusy()) || (await ui.readState()).replies > 0, {
      timeout: 120_000,
      timeoutMsg: "чат после «Изучить» не начал генерацию",
    });
    await ui.waitIdle(3000, 1_200_000);
    await browser.waitUntil(
      async () => {
        const panel = await readRoadmapState();
        return panel.total !== null && panel.total > 1;
      },
      { timeout: 120_000, timeoutMsg: "roadmap не появился" },
    );

    const initial = await readRoadmapState();
    const totalUnits = initial.total ?? 0;
    checks.push({
      name: "roadmap построен и содержит все юниты",
      ok: totalUnits > 1,
      detail: initial.text.slice(0, 900),
    });
    await shot("02-roadmap-created");

    const introAdvanced = await clickButtonExact("Далее →");
    checks.push({
      name: "intro завершён",
      ok: introAdvanced,
      detail: introAdvanced ? "клик «Далее →»" : "кнопка не найдена",
    });
    expect(introAdvanced).toBe(true);

    for (let lessonIndex = 0; lessonIndex < totalUnits - 1; lessonIndex++) {
      const before = await ui.readState();
      await browser.waitUntil(
        async () => (await ui.isBusy()) || (await ui.readState()).replies > before.replies,
        { timeout: 120_000, timeoutMsg: `генерация юнита ${lessonIndex + 2} не началась` },
      );
      await ui.waitIdle(3000, 1_200_000);

      const grammarCardText = await readGrammarCardText();
      const quiz = await waitQuizVisible(300_000);
      const answers = await waitQuizAnswers();
      checks.push({
        name: `юнит ${lessonIndex + 2}/${totalUnits}: карточка и квиз отрисованы`,
        ok: grammarCardText.length > 0 && quiz.visible,
        detail: `${grammarCardText.slice(0, 120)}… quiz=${quiz.total}`,
      });
      expect(grammarCardText.length).toBeGreaterThan(0);
      expect(quiz.visible).toBe(true);

      await scrollToGrammarCard();
      await shot(`03a-lesson-${lessonIndex + 2}-grammar`);
      await scrollChatToBottom();
      await shot(`03b-lesson-${lessonIndex + 2}-quiz`);

      for (let answerIndex = 0; answerIndex < answers.length; answerIndex++) {
        expect(await answerCurrentQuestion(answers[answerIndex])).toBe(true);
        if (answerIndex < answers.length - 1) {
          expect(await advanceQuiz()).toBe(true);
        }
      }
      expect(await advanceQuiz()).toBe(true);

      await browser.waitUntil(async () => (await ui.bodyText()).includes("Правильных ответов"), {
        timeout: 30_000,
        timeoutMsg: `результат квиза юнита ${lessonIndex + 2} не появился`,
      });
      const resultText = await browser.execute(() => {
        const card = Array.from(document.querySelectorAll<HTMLElement>("div")).find((el) =>
          (el.innerText ?? "").includes("Правильных ответов"),
        );
        return (card?.innerText ?? "").replace(/\s+/g, " ").trim();
      });
      const score = /Правильных ответов:\s*(\d+)\s*из\s*(\d+)/u.exec(resultText);
      const correct = score ? Number(score[1]) : 0;
      const quizTotal = score ? Number(score[2]) : (quiz.total ?? 0);
      lessonScores.push({ order: lessonIndex + 1, quizScore: `${correct} из ${quizTotal}` });
      checks.push({
        name: `юнит ${lessonIndex + 2}/${totalUnits}: квиз сдан`,
        ok: quizTotal > 0 && correct >= Math.ceil(quizTotal * 0.8),
        detail: resultText.slice(0, 200),
      });

      await shot(`04-lesson-${lessonIndex + 2}-result`);

      // Переход к следующему юниту — только явным кликом. После клика
      // текущий юнит закрывается, следующий становится активным.
      expect(await clickButtonExact("Следующий юнит →")).toBe(true);
      await waitRoadmapProgress(lessonIndex + 2, totalUnits, 30_000);
    }

    await browser.waitUntil(
      async () => {
        const panel = await readRoadmapState();
        return panel.completed === totalUnits && panel.total === totalUnits;
      },
      { timeout: 30_000, timeoutMsg: "не все юниты завершены" },
    );

    const finalPanel = await readRoadmapState();
    checks.push({
      name: "все юниты roadmap завершены",
      ok: finalPanel.completed === totalUnits,
      detail: finalPanel.text.slice(0, 1200),
    });
    await shot("05-all-units-complete");

    const { chat, roadmap, chatId, allChats } = await collectChatState();
    fs.writeFileSync(path.join(REPORT_DIR, "chat.json"), JSON.stringify(chat, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, "roadmap.json"), JSON.stringify(roadmap, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, "all-chats.json"), JSON.stringify(allChats, null, 2));

    const auditLessons = extractLessonsFromChat(chat);
    for (const lesson of auditLessons) {
      lesson.quizScore =
        lessonScores.find((score) => score.order === lesson.order)?.quizScore ?? null;
    }
    const audit = buildAudit({ topic: TOPIC, roadmap, lessons: auditLessons });
    fs.writeFileSync(path.join(REPORT_DIR, "learning-audit.json"), JSON.stringify(audit, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, "learning-audit.md"), auditMarkdown(audit));
    fs.writeFileSync(
      path.join(REPORT_DIR, "checks.json"),
      JSON.stringify({ checks, lessonScores, audit, at: new Date().toISOString() }, null, 2),
    );
    fs.writeFileSync(path.join(REPORT_DIR, "final-dom.txt"), await ui.bodyText());

    const failed = checks.filter((check) => !check.ok);
    expect(failed.map((check) => `${check.name}: ${check.detail}`)).toEqual([]);
    expect(chatId).toBeTruthy();
  });
});
