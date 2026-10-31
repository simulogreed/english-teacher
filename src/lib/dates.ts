/**
 * Приводит значение даты из хранилища к валидной Date.
 *
 * Сессии/чаты возвращаются из JSON (localStorage, drizzle-колонки mode:"json")
 * со строковым или числовым timestamp — тип Date при чтении теряется. Любое
 * невалидное значение (null, undefined, мусорная строка, Invalid Date)
 * заменяется текущей датой, чтобы `.toISOString()` ниже по конвейеру не падал.
 */
/**
 * Локальная календарная дата в формате YYYY-MM-DD.
 *
 * В отличие от `date.toISOString().slice(0, 10)` (UTC), сравнение по этой
 * строке соответствует календарю пользователя: вечер в UTC-5 не считается
 * уже следующим днём.
 */
export function localDateKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function toValidDate(value: unknown): Date {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? new Date() : value;
  }
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      return date;
    }
  }
  return new Date();
}
