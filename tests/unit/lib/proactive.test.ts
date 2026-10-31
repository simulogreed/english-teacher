import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Проактивная инициация (F5), чистая часть: правила подавления (не чаще раза
 * в день, тихие часы, буфер после ввода, «Не сейчас», выключатель профиля) и
 * детерминированная сборка трека — тема в процессе + топ-категория ошибок +
 * due-слово SM-2. Ни одного вызова модели.
 */

import {
  LAST_INPUT_KEY,
  LAST_PROACTIVE_KEY,
  MIN_INPUT_GAP_MS,
  QUIET_HOURS,
  SNOOZE_DAYS,
  SNOOZE_KEY,
  buildProactiveBadgeText,
  buildProactiveDraft,
  buildProactivePrompt,
  evaluateProactive,
  isQuietHour,
  markProactiveShown,
  markStudentInput,
  pickTopicInProgress,
  readProactiveState,
  snoozeProactive,
} from "@/lib/proactive";
import type { StudentProfile } from "@/types/student-profile";
import type { ErrorCategoryStat } from "@/lib/db/queries";

const queries = vi.hoisted(() => ({
  getRecentErrorCategoryStats: vi.fn(),
  getDueVocabWords: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => queries);
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const NOON = new Date(2026, 2, 3, 12, 0, 0); // 2026-03-03, 12:00

function dateKey(offsetDays: number, from: Date = NOON): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offsetDays);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function makeProfile(overrides: Partial<StudentProfile> = {}): StudentProfile {
  return {
    name: "Иван",
    initials: "И",
    sinceDate: "2026-01-01",
    lessonsPerWeek: 3,
    streakDays: 1,
    streakRecord: 1,
    cefr: { current: "A2", target: "B2", progress: 20, completedTopics: 1, totalTopics: 10 },
    stats: {
      totalHours: 1,
      vocabularySize: 100,
      accuracy: 80,
      levelGrowth: "+0",
      growthPeriod: "мес",
    },
    weeklyActivity: [],
    weeklyDone: 0,
    weeklyTotal: 7,
    goals: [],
    recommendations: [],
    grammarPath: [
      {
        id: "l1",
        code: "A2",
        name: "Elementary",
        tagBg: "#eee",
        tagColor: "#111",
        state: "current",
        done: 1,
        total: 3,
        topics: [
          { name: "Present Simple", status: "done", comment: "", strong: [], weak: [], tip: [] },
          {
            name: "Past Simple",
            status: "prog",
            comment: "",
            strong: [],
            weak: [],
            tip: [],
          },
        ],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  queries.getRecentErrorCategoryStats.mockReset();
  queries.getDueVocabWords.mockReset();
  queries.getRecentErrorCategoryStats.mockResolvedValue([]);
  queries.getDueVocabWords.mockResolvedValue([]);
});

describe("evaluateProactive: подавление", () => {
  it("чистое состояние (legacy-профиль, без флага) — инициатива разрешена", () => {
    expect(evaluateProactive({}, NOON)).toBe("ok");
  });

  it("proactiveEnabled=false выключает инициативу полностью", () => {
    expect(evaluateProactive({ enabled: false }, NOON)).toBe("disabled");
  });

  it("уже сегодня — повторный запуск молчит", () => {
    expect(evaluateProactive({ lastProactive: dateKey(0) }, NOON)).toBe("already-today");
  });

  it("вчерашняя инициатива уже не подавляет", () => {
    expect(evaluateProactive({ lastProactive: dateKey(-1) }, NOON)).toBe("ok");
  });

  it("«Не сейчас» даёт тишину 3 дня, на четвёртый день инициатива возвращается", () => {
    expect(evaluateProactive({ snoozedAt: dateKey(0) }, NOON)).toBe("snoozed");
    expect(evaluateProactive({ snoozedAt: dateKey(-1) }, NOON)).toBe("snoozed");
    expect(evaluateProactive({ snoozedAt: dateKey(-(SNOOZE_DAYS - 1)) }, NOON)).toBe("snoozed");
    expect(evaluateProactive({ snoozedAt: dateKey(-SNOOZE_DAYS) }, NOON)).toBe("ok");
  });

  it("мусор в дате отсрочки не замалчивает инициативу навсегда", () => {
    expect(evaluateProactive({ snoozedAt: "не-дата" }, NOON)).toBe("ok");
  });

  it("тихие часы: ночь и раннее утро — тишина, день и вечер — можно", () => {
    expect(isQuietHour(new Date(2026, 2, 3, QUIET_HOURS.from, 30))).toBe(true);
    expect(isQuietHour(new Date(2026, 2, 3, 3, 0))).toBe(true);
    expect(isQuietHour(new Date(2026, 2, 3, QUIET_HOURS.to, 0))).toBe(false);
    expect(isQuietHour(new Date(2026, 2, 3, 20, 0))).toBe(false);
    expect(evaluateProactive({}, new Date(2026, 2, 3, 2, 0))).toBe("quiet-hours");
  });

  it("10-минутный буфер после последнего ввода ученика", () => {
    const justTyped = NOON.getTime() - MIN_INPUT_GAP_MS + 60_000;
    expect(evaluateProactive({ lastInputAt: justTyped }, NOON)).toBe("recent-input");
    const longAgo = NOON.getTime() - MIN_INPUT_GAP_MS - 60_000;
    expect(evaluateProactive({ lastInputAt: longAgo }, NOON)).toBe("ok");
  });
});

describe("хранилище подавления", () => {
  it("отметка показа пишет локальную календарную дату, «Не сейчас» — свою", () => {
    markProactiveShown(NOON);
    expect(localStorage.getItem(LAST_PROACTIVE_KEY)).toBe(dateKey(0));
    snoozeProactive(NOON);
    expect(localStorage.getItem(SNOOZE_KEY)).toBe(dateKey(0));
  });

  it("состояние читается из localStorage и переживает повторный запуск", () => {
    markProactiveShown(NOON);
    markStudentInput(new Date(NOON.getTime() - 1000));
    const state = readProactiveState(true);
    expect(state).toEqual({
      enabled: true,
      lastProactive: dateKey(0),
      snoozedAt: null,
      lastInputAt: NOON.getTime() - 1000,
    });
    expect(evaluateProactive(state, NOON)).toBe("already-today");
  });

  it("ввод ученика записывается отдельным ключом", () => {
    markStudentInput(NOON);
    expect(localStorage.getItem(LAST_INPUT_KEY)).toBe(String(NOON.getTime()));
    expect(readProactiveState().lastInputAt).toBe(NOON.getTime());
  });

  it("битое значение не превращается в «только что вводил»", () => {
    localStorage.setItem(LAST_INPUT_KEY, "мусор");
    expect(readProactiveState().lastInputAt).toBeNull();
  });
});

describe("сборка трека", () => {
  it("тема в процессе + топ-категория ошибок + due-слово", async () => {
    queries.getRecentErrorCategoryStats.mockResolvedValue([
      { category: "Irregular verbs", count: 4, latestCorrect: "I went" },
      { category: "Articles", count: 2, latestCorrect: "a" },
    ] satisfies ErrorCategoryStat[]);
    queries.getDueVocabWords.mockResolvedValue([{ word: "although" }]);

    const draft = await buildProactiveDraft(makeProfile(), NOON);
    expect(draft).toEqual({
      topic: "Past Simple",
      errorCategory: "Irregular verbs",
      recallWord: "although",
    });
  });

  it("пустой трек: ни темы, ни ошибок, ни due-слова", async () => {
    const profile = makeProfile({
      grammarPath: [
        {
          id: "l1",
          code: "A2",
          name: "Elementary",
          tagBg: "#eee",
          tagColor: "#111",
          state: "current",
          done: 1,
          total: 3,
          topics: [
            { name: "Present Simple", status: "done", comment: "", strong: [], weak: [], tip: [] },
          ],
        },
      ],
    });
    expect(pickTopicInProgress(profile)).toBeNull();
    expect(await buildProactiveDraft(profile, NOON)).toEqual({
      topic: null,
      errorCategory: null,
      recallWord: null,
    });
  });

  it("тема берётся первой в процессе", () => {
    expect(pickTopicInProgress(makeProfile())).toBe("Past Simple");
  });

  it("сбой БД не роняет сборку — трек пустой", async () => {
    queries.getRecentErrorCategoryStats.mockRejectedValue(new Error("db down"));
    queries.getDueVocabWords.mockRejectedValue(new Error("db down"));
    const draft = await buildProactiveDraft(makeProfile(), NOON);
    expect(draft.errorCategory).toBeNull();
    expect(draft.recallWord).toBeNull();
    expect(draft.topic).toBe("Past Simple");
  });
});

describe("тексты инициативы", () => {
  const draft = { topic: "Past Simple", errorCategory: "Irregular verbs", recallWord: "although" };

  it("реплика тьютора опирается на трек и просит ровно один вопрос-задание", () => {
    const prompt = buildProactivePrompt(draft);
    expect(prompt).toContain("Past Simple");
    expect(prompt).toContain("Irregular verbs");
    expect(prompt).toContain("although");
    expect(prompt).toContain("ОДНИМ вопросом-заданием");
    expect(prompt).not.toMatch(/Good job|Now let's practice/i);
  });

  it("реплика не выдумывает зацепку, которой нет в треке", () => {
    const prompt = buildProactivePrompt({ topic: null, errorCategory: null, recallWord: null });
    expect(prompt).not.toContain("«");
    expect(prompt).toContain("ОДНИМ вопросом-заданием");
  });

  it("текст плашки перечисляет то же, что и реплика", () => {
    const text = buildProactiveBadgeText(draft);
    expect(text).toContain("Past Simple");
    expect(text).toContain("although");
    expect(text.endsWith("Начнём?")).toBe(true);
  });
});
