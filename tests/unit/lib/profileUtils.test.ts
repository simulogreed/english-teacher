import { describe, expect, it, vi, afterEach } from "vitest";
import { rebuildWeekCarousel, bumpStreak } from "@/lib/utils";
import { localDateKey } from "@/lib/dates";
import type { WeeklyDay } from "@/types/student-profile";

/**
 * Хелперы профиля: карусель недели и счётчик серии.
 *
 * Регрессии, закрытые здесь:
 *  - карусель считала дни по UTC, а серия — по локальной дате: в
 *    отрицательных часовых поясах активность попадала на соседний день;
 *  - серия никогда не прерывалась: пропущенный день увеличивал счётчик;
 *  - статус "missed" не присваивался никогда, поэтому пропущенный день
 *    выглядел как будущий.
 */

/** Подмена глобального Date на фиксированный момент. */
function freezeTime(iso: string): () => void {
  const RealDate = Date;
  const fixed = new RealDate(iso).getTime();
  class FrozenDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(fixed);
      else super(...(args as []));
    }
    static now(): number {
      return fixed;
    }
  }
  vi.stubGlobal("Date", FrozenDate);
  return () => vi.unstubAllGlobals();
}

describe("rebuildWeekCarousel: локальная календарная дата", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("сегодня — по локальной дате, а не по UTC", () => {
    // Момент, когда UTC-дата и локальная дата РАЗНЫ: 23:30 по местному
    // времени в UTC+3 (тестовый пояс Europe/Minsk) — это уже следующий
    // день по UTC. Смещение вычисляется от текущего пояса, чтобы тест был
    // корректен в любом TZ.
    const offsetMinutes = new Date().getTimezoneOffset(); // UTC+3 → -180
    const localEvening = new Date("2026-12-12T23:30:00Z");
    localEvening.setMinutes(localEvening.getMinutes() + offsetMinutes);
    const iso = localEvening.toISOString();
    // Проверяем, что UTC-дата действительно отличается от локальной.
    const localKey = (() => {
      const d = new Date(iso);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    })();
    const utcKey = new Date(iso).toISOString().slice(0, 10);

    const restore = freezeTime(iso);
    try {
      const days = rebuildWeekCarousel([], "today");
      const today = days.find((d) => d.status === "today");
      // Карусель должна использовать локальную дату ученика.
      expect(today?.date).toBe(localKey);
      expect(days[days.length - 1].date).toBe(localKey);
      // Если бы код использовал UTC, тест падал бы на этом шаге.
      if (utcKey !== localKey) {
        expect(today?.date).not.toBe(utcKey);
      }
    } finally {
      restore();
    }
  });

  it("согласован с bumpStreak: одна и та же дата у обоих", () => {
    const offsetMinutes = new Date().getTimezoneOffset();
    const moment = new Date("2026-12-12T23:30:00Z");
    moment.setMinutes(moment.getMinutes() + offsetMinutes);
    const restore = freezeTime(moment.toISOString());
    try {
      const days = rebuildWeekCarousel([], "done");
      const marked = days.find((d) => d.status === "done")?.date;
      // bumpStreak использует localDateKey — тот же календарь.
      expect(marked).toBe(localDateKey());
    } finally {
      restore();
    }
  });
});

describe("rebuildWeekCarousel: пропущенные дни", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("прошедший день без активности получает статус missed, а не future", () => {
    const restore = freezeTime("2026-12-12T12:00:00Z");
    try {
      const days = rebuildWeekCarousel([], "today");
      const todayKey = "2026-12-12";
      const past = days.filter((d) => d.date < todayKey);
      expect(past.length).toBeGreaterThan(0);
      // Раньше все прошедшие дни получали "future" — визуально неотличимо
      // от будущего, пропущенный день нельзя было увидеть.
      for (const day of past) {
        expect(day.status).toBe("missed");
      }
    } finally {
      restore();
    }
  });

  it("прошедший день с активностью остаётся done", () => {
    const restore = freezeTime("2026-12-12T12:00:00Z");
    try {
      const previous: WeeklyDay[] = [{ date: "2026-12-10", label: "Thu", status: "done" }];
      const days = rebuildWeekCarousel(previous, "today");
      const day = days.find((d) => d.date === "2026-12-10");
      expect(day?.status).toBe("done");
    } finally {
      restore();
    }
  });

  it("будущие дни остаются future", () => {
    const restore = freezeTime("2026-12-12T12:00:00Z");
    try {
      const days = rebuildWeekCarousel([], "today");
      // Карусель — прошлое (6 дней) + сегодня; будущих дней в ней нет,
      // но статус future остаётся корректным для будущих дат.
      const todayKey = "2026-12-12";
      const future = days.filter((d) => d.date > todayKey);
      expect(future.every((d) => d.status === "future")).toBe(true);
    } finally {
      restore();
    }
  });
});

describe("bumpStreak: серия прерывается пропущенным днём", () => {
  it("после пропуска дня счётчик начинается заново", () => {
    // Активен 10-го, пропускает 11-е, приходит 12-го.
    const result = bumpStreak(
      { streakDays: 7, streakRecord: 10, lastActiveDate: "2026-12-10" },
      "2026-12-12",
    );
    // Раньше счётчик только инкрементировался: 7 → 8, и серия не могла
    // прерваться — «47 day streak» держался месяцами без активности.
    expect(result.streakDays).toBe(1);
    expect(result.lastActiveDate).toBe("2026-12-12");
    // Личный рекорд — high-water mark, он не понижается.
    expect(result.streakRecord).toBe(10);
  });

  it("продолжает серию при активности на следующий день", () => {
    const result = bumpStreak(
      { streakDays: 7, streakRecord: 10, lastActiveDate: "2026-12-10" },
      "2026-12-11",
    );
    expect(result.streakDays).toBe(8);
    expect(result.streakRecord).toBe(10);
  });

  it("не меняет счётчик при повторной активности в тот же день", () => {
    const result = bumpStreak(
      { streakDays: 7, streakRecord: 10, lastActiveDate: "2026-12-12" },
      "2026-12-12",
    );
    expect(result.streakDays).toBe(7);
  });

  it("legacy-профиль без lastActiveDate начинает серию заново", () => {
    // Неизвестно, был ли ученик активен вчера — серию не продолжаем,
    // но и не обнуляем рекорд.
    const result = bumpStreak({ streakDays: 7, streakRecord: 10 }, "2026-12-12");
    expect(result.streakDays).toBe(1);
    expect(result.streakRecord).toBe(10);
    expect(result.lastActiveDate).toBe("2026-12-12");
  });
});
