import { describe, expect, it } from "vitest";
import {
  DEFAULT_EASE_FACTOR,
  MAX_EASE_FACTOR,
  MIN_EASE_FACTOR,
  clampEase,
  isDue,
  reviewCard,
  toSrsState,
  type SrsState,
} from "@/lib/srs";

/**
 * SM-2 (4 градации) — чистая логика без IO. `now` фиксируется, поэтому
 * dueAt-значения проверяются точно, до миллисекунды.
 */

const NOW = new Date("2026-10-03T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const dayAfter = (days: number) => new Date(NOW.getTime() + days * DAY_MS).toISOString();

/** Карточка, ни разу не расписанная (новое слово из словаря). */
const newCard = (): SrsState => ({
  easeFactor: DEFAULT_EASE_FACTOR,
  intervalDays: 0,
  repetitions: 0,
  dueAt: null,
  mastery: 0,
});

/** Несколько успешных «good» подряд — ход по классической лесенке. */
function afterGoods(count: number): SrsState {
  let state = newCard();
  for (let i = 0; i < count; i++) state = reviewCard(state, "good", NOW);
  return state;
}

describe("reviewCard: лесенка good", () => {
  it("первое good: 1 день, серия 1, mastery 1, ease не меняется", () => {
    const next = reviewCard(newCard(), "good", NOW);
    expect(next).toEqual({
      easeFactor: 2.5,
      intervalDays: 1,
      repetitions: 1,
      dueAt: dayAfter(1),
      mastery: 1,
    });
  });

  it("второе good: 6 дней (классический SM-2)", () => {
    const next = reviewCard(afterGoods(1), "good", NOW);
    expect(next.intervalDays).toBe(6);
    expect(next.repetitions).toBe(2);
    expect(next.dueAt).toBe(dayAfter(6));
  });

  it("третье и дальше: интервал × ease (6 → 15 → 38 → 95)", () => {
    expect(reviewCard(afterGoods(2), "good", NOW).intervalDays).toBe(15);
    expect(reviewCard(afterGoods(3), "good", NOW).intervalDays).toBe(38);
    expect(reviewCard(afterGoods(4), "good", NOW).intervalDays).toBe(95);
  });

  it("mastery = min(5, repetitions), выше не растёт", () => {
    expect(reviewCard(afterGoods(4), "good", NOW).mastery).toBe(5);
    expect(reviewCard(afterGoods(5), "good", NOW).mastery).toBe(5);
  });
});

describe("reviewCard: градации ответа", () => {
  it("again — провал: серия в 0, интервал 1 день, ease −0.2, mastery 0", () => {
    const next = reviewCard(afterGoods(3), "again", NOW);
    expect(next).toEqual({
      easeFactor: 2.3,
      intervalDays: 1,
      repetitions: 0,
      dueAt: dayAfter(1),
      mastery: 0,
    });
  });

  it("hard — интервал × 1.2, ease −0.05", () => {
    const prev = afterGoods(3); // interval 15, ease 2.5
    const next = reviewCard(prev, "hard", NOW);
    expect(next.intervalDays).toBe(18); // round(15 × 1.2)
    expect(next.easeFactor).toBe(2.45);
    expect(next.repetitions).toBe(4);
  });

  it("hard на новой карточке — минимум 1 день", () => {
    const next = reviewCard(newCard(), "hard", NOW);
    expect(next.intervalDays).toBe(1);
    expect(next.easeFactor).toBe(2.45);
  });

  it("easy — интервал good × 1.3 (с уже повышенным ease), ease +0.15", () => {
    const prev = afterGoods(3); // interval 15, ease 2.5
    const next = reviewCard(prev, "easy", NOW);
    // good-база с новым ease: round(15 × 2.65) = 40, бонус: ceil(40 × 1.3) = 52
    expect(next.intervalDays).toBe(52);
    expect(next.easeFactor).toBe(2.65);
  });

  it("easy на новой карточке — 2 дня (ceil(1 × 1.3)), не хуже good", () => {
    const next = reviewCard(newCard(), "easy", NOW);
    expect(next.intervalDays).toBe(2);
  });
});

describe("reviewCard: границы ease", () => {
  it("серия провалов не опускает ease ниже 1.3", () => {
    let state = afterGoods(3);
    for (let i = 0; i < 10; i++) state = reviewCard(state, "again", NOW);
    expect(state.easeFactor).toBe(MIN_EASE_FACTOR);
  });

  it("серия easy не поднимает ease выше 2.8", () => {
    let state = newCard();
    for (let i = 0; i < 10; i++) state = reviewCard(state, "easy", NOW);
    expect(state.easeFactor).toBe(MAX_EASE_FACTOR);
  });

  it("clampEase зажимает произвольные значения", () => {
    expect(clampEase(0.5)).toBe(1.3);
    expect(clampEase(9)).toBe(2.8);
    expect(clampEase(2.1)).toBe(2.1);
  });
});

describe("reviewCard: порядок интервалов и детерминизм", () => {
  it("на каждой ступени hard ≤ good ≤ easy", () => {
    for (let rung = 0; rung <= 4; rung++) {
      const prev = afterGoods(rung);
      const hard = reviewCard(prev, "hard", NOW).intervalDays;
      const good = reviewCard(prev, "good", NOW).intervalDays;
      const easy = reviewCard(prev, "easy", NOW).intervalDays;
      expect(hard).toBeLessThanOrEqual(good);
      expect(good).toBeLessThanOrEqual(easy);
    }
  });

  it("одинаковый вход — одинаковый выход (нет скрытого Date.now())", () => {
    const prev = afterGoods(2);
    expect(reviewCard(prev, "good", NOW)).toEqual(reviewCard(prev, "good", NOW));
  });

  it("dueAt — ISO-timestamp ровно через intervalDays дней", () => {
    const next = reviewCard(afterGoods(2), "good", NOW); // 3-е good: 15 дней
    expect(next.intervalDays).toBe(15);
    expect(next.dueAt).toBe(new Date("2026-10-18T12:00:00.000Z").toISOString());
    expect(Date.parse(next.dueAt ?? "")).not.toBeNaN();
  });
});

describe("toSrsState: строки без SRS-полей", () => {
  it("нулевая строка (новое слово из чата) — чистая карточка", () => {
    expect(
      toSrsState({
        easeFactor: null,
        intervalDays: null,
        repetitions: null,
        dueAt: null,
        mastery: 0,
      }),
    ).toEqual({
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
      dueAt: null,
      mastery: 0,
    });
  });

  it("legacy-строка: накопленный mastery переносится в repetitions", () => {
    const state = toSrsState({
      easeFactor: null,
      intervalDays: null,
      repetitions: null,
      dueAt: null,
      mastery: 3,
    });
    expect(state.repetitions).toBe(3);
    expect(state.mastery).toBe(3);
    // первый «good» после переноса: серия 4, mastery 4 — прогресс не обнулён
    expect(reviewCard(state, "good", NOW).mastery).toBe(4);
  });

  it("расписанная строка читается как есть (с клампами)", () => {
    expect(
      toSrsState({
        easeFactor: 2.2,
        intervalDays: 8,
        repetitions: 3,
        dueAt: "2026-10-01T00:00:00.000Z",
        mastery: 3,
      }),
    ).toEqual({
      easeFactor: 2.2,
      intervalDays: 8,
      repetitions: 3,
      dueAt: "2026-10-01T00:00:00.000Z",
      mastery: 3,
    });
  });

  it("мусорные значения приводятся к диапазонам", () => {
    const state = toSrsState({
      easeFactor: 0.1,
      intervalDays: -5,
      repetitions: -2,
      dueAt: null,
      mastery: 9,
    });
    // отрицательные repetitions ≠ «полей не было» → путь расписанной строки
    // с клампами: ease в [1.3, 2.8], интервал/серия ≥ 0, mastery ≤ 5
    expect(state).toEqual({
      easeFactor: 1.3,
      intervalDays: 0,
      repetitions: 0,
      dueAt: null,
      mastery: 5,
    });
  });
});

describe("isDue", () => {
  it("null — не due (новая или нерасписанная карточка)", () => {
    expect(isDue(null, NOW)).toBe(false);
  });

  it("прошедший dueAt — due, будущий — не due, ровно сейчас — due", () => {
    expect(isDue("2026-10-01T00:00:00.000Z", NOW)).toBe(true);
    expect(isDue(dayAfter(1), NOW)).toBe(false);
    expect(isDue(NOW.toISOString(), NOW)).toBe(true);
  });

  it("мусорная строка — не due, а не throw", () => {
    expect(isDue("not-a-date", NOW)).toBe(false);
  });
});
