import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { WeeklyDay, DayStatus } from "@/types/student-profile";
import { localDateKey } from "@/lib/dates";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function rebuildWeekCarousel(previous: WeeklyDay[], todayStatus: DayStatus): WeeklyDay[] {
  const today = new Date();
  const todayDate = today.toISOString().slice(0, 10);

  const doneDates = new Set<string>();
  for (const day of previous) {
    if (day.date && day.status === "done") {
      doneDates.add(day.date);
    }
  }

  const result: WeeklyDay[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().slice(0, 10);
    const label = DAY_NAMES[d.getDay()];

    let status: DayStatus;
    if (dateStr === todayDate) {
      status = todayStatus;
    } else if (doneDates.has(dateStr)) {
      status = "done";
    } else {
      status = "future";
    }

    result.push({ date: dateStr, label, status });
  }

  return result;
}

export interface StreakState {
  streakDays: number;
  streakRecord: number;
  /** Локальная дата последнего активного дня (YYYY-MM-DD); undefined у legacy-профилей. */
  lastActiveDate?: string;
}

/**
 * Начисляет streak за активный день.
 *
 * Счётчик растёт ТОЛЬКО когда последний активный день строго раньше `today`
 * (локальная дата): повторный вызов в тот же календарный день — no-op для
 * счётчика, иначе разговор в 20 сообщений дал бы streakDays: 20.
 * `streakRecord` — high-water mark и никогда не понижается.
 */
export function bumpStreak(state: StreakState, today: string = localDateKey()): StreakState {
  // Возвращает ТОЛЬКО поля streak — никогда сам объект-аргумент. Вызывающие
  // делают `updateProfile({ ..., ...bumpStreak(p) })`, где `p` — весь профиль:
  // при возврате `state` распыление затёрло бы stats/grammarPath устаревшей
  // копией (StreakState — structural, StudentProfile проходит по типу).
  if (state.lastActiveDate !== undefined && state.lastActiveDate >= today) {
    return {
      streakDays: state.streakDays,
      streakRecord: state.streakRecord,
      lastActiveDate: state.lastActiveDate,
    };
  }
  const streakDays = state.streakDays + 1;
  return {
    streakDays,
    streakRecord: Math.max(state.streakRecord, streakDays),
    lastActiveDate: today,
  };
}
