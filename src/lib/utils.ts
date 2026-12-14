import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { WeeklyDay, DayStatus } from "@/types/student-profile";
import { localDateKey } from "@/lib/dates";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Локальная дата в формате YYYY-MM-DD.
 *
 * Календарь ученика — ЛОКАЛЬНЫЙ, а не UTC: в 23:30 в Нью-Йорке UTC уже
 * следующий день, и активность уходила на «завтра». Тот же ключ использует
 * bumpStreak (localDateKey) — оба считают один и тот же календарный день.
 */
function localDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Карусель активности за последние 7 дней.
 *
 * Статусы:
 *  - сегодня — `todayStatus` (обычно "done" или "today");
 *  - прошедший день с активностью — "done";
 *  - прошедший день БЕЗ активности — "missed";
 *  - будущий день — "future".
 *
 * Раньше прошедшие дни без активности получали "future": статус "missed"
 * был объявлен в типе и имел стиль, но не присваивался НИКОГДА, и пропущенный
 * день выглядел в UI как будущий (тусклый квадрат). Теперь пропуск виден.
 */
export function rebuildWeekCarousel(previous: WeeklyDay[], todayStatus: DayStatus): WeeklyDay[] {
  const today = new Date();
  const todayDate = localDayKey(today);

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
    const dateStr = localDayKey(d);
    const label = DAY_NAMES[d.getDay()];

    let status: DayStatus;
    if (dateStr === todayDate) {
      status = todayStatus;
    } else if (doneDates.has(dateStr)) {
      status = "done";
    } else if (dateStr < todayDate) {
      // Прошедший день без активности — пропуск.
      status = "missed";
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
 * Счётчик растёт ТОЛЬКО когда последний активный день был ВЧЕРА:
 *  - тот же календарный день — no-op для счётчика (разговор в 20 сообщений
 *    не должен давать streakDays: 20);
 *  - более ранняя дата — серия ПРЕРЫВАНА: пропущенный день обнуляет счётчик,
 *    новая активность начинает серию заново (streakDays = 1).
 *
 * Раньше счётчик только инкрементировался: пропущенный день давал
 * streakDays 7 → 8 вместо 1, и серия «47 дней» держалась месяцами без
 * активности — метрика в шапке профиля не отражала реальность.
 *
 * `streakRecord` — high-water mark: он никогда не понижается, даже когда
 * текущая серия прервана.
 *
 * Возвращает ТОЛЬКО поля streak — никогда сам объект-аргумент. Вызывающие
 * делают `updateProfile({ ..., ...bumpStreak(p) })`, где `p` — весь профиль:
 * при возврате `state` распыление затёрло бы stats/grammarPath устаревшей
 * копией (StreakState — structural, StudentProfile проходит по типу).
 */
export function bumpStreak(state: StreakState, today: string = localDateKey()): StreakState {
  const unchanged = {
    streakDays: state.streakDays,
    streakRecord: state.streakRecord,
    lastActiveDate: state.lastActiveDate,
  };

  // Legacy-профиль без lastActiveDate: неизвестно, был ли ученик активен
  // вчера, поэтому серию не продолжаем — начинаем заново.
  if (state.lastActiveDate === undefined) {
    return {
      streakDays: 1,
      streakRecord: Math.max(state.streakRecord, 1),
      lastActiveDate: today,
    };
  }

  // Повторная активность в тот же день (или «вчера» при часовых поясах,
  // где дата ключа ещё не сменилась) — счётчик не трогаем.
  if (state.lastActiveDate >= today) {
    return unchanged;
  }

  // Серия продолжилась только если активность была ВЧЕРА.
  // Разница в днях считается по календарным датам, а не по миллисекундам.
  const dayMs = 24 * 60 * 60 * 1000;
  const yesterday = new Date(`${today}T00:00:00Z`).getTime() - dayMs;
  const lastActive = new Date(`${state.lastActiveDate}T00:00:00Z`).getTime();
  const isConsecutive = lastActive === yesterday;

  const streakDays = isConsecutive ? state.streakDays + 1 : 1;

  return {
    streakDays,
    streakRecord: Math.max(state.streakRecord, streakDays),
    lastActiveDate: today,
  };
}
