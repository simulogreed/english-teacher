/**
 * F6: производные данные блока «Трек обучения» на экране профиля.
 *
 * Чистый модуль (никаких вызовов БД и модели): на вход — трек ошибок
 * (`ErrorCategoryStat` из таблицы error_events, F1) и `grammarPath` профиля,
 * на выход — строки фокуса. Старый генератор рекомендаций
 * (`generateRecommendations` из topicMatcher) для этого блока не используется:
 * строки строятся из фактических ошибок ученика, а не из тем грамматики.
 *
 * Имя конструкции берётся из `grammarPath` (findGrammarTopic), если тема
 * нашлась — так ученик видит знакомое название, а материалом для упражнения
 * остаётся правильная форма из последней ошибки.
 */

import type { ErrorCategoryStat } from "@/lib/db/queries";
import { findGrammarTopic } from "@/lib/topicMatcher";
import type { GrammarLevel } from "@/types/student-profile";

export interface FocusItem {
  key: string;
  /** Название строки: тема грамматики, иначе сама конструкция. */
  name: string;
  /** Правильная форма из последней ошибки категории — материал для упражнения. */
  construct: string;
  /** Сколько раз категория встретилась в окне трека ошибок. */
  count: number;
}

/** Сколько строк фокуса показываем по умолчанию (остальные — за «Показать ещё»). */
export const FOCUS_VISIBLE = 4;
/** Верхняя граница выборки: столько категорий и приходит из трека ошибок. */
export const FOCUS_LIMIT = 5;
/** Сколько due-слов показываем инлайном (остальные — текстом «и ещё N слов»). */
export const RECALL_VISIBLE = 8;

/**
 * Строки фокуса: до limit самых частых категорий ошибок. Категория без
 * материала (пустая `latestCorrect`) пропускается — строка без конструкции
 * не рендерится вовсе (см. visual spec, состояние long content).
 *
 * `released` — категория, снятая из фокуса профиля (гистерезис): её не
 * показываем, пока новых ошибок не станет больше, чем было на момент
 * снятия. Без этого UI показывал категорию, которую тьютору давать уже
 * нельзя (фокус снят — конструкция освоена), и ученик получал
 * противоречивую картину: профиль говорит «снято», трек — «давай ещё».
 *
 * Сравнение категорий — без учёта регистра (см. errKey в learnerTrack.ts):
 * категория приходит от модели как свободная строка.
 */
export function buildFocusItems(
  stats: ErrorCategoryStat[],
  grammarPath: GrammarLevel[],
  limit = FOCUS_LIMIT,
  released?: { category: string; count: number } | null,
): FocusItem[] {
  const items: FocusItem[] = [];
  for (const stat of stats) {
    const construct = stat.latestCorrect.trim();
    if (!construct) continue;
    // Снятая категория возвращается в трек только при росте частоты.
    if (
      released &&
      released.category.trim().toLowerCase() === stat.category.trim().toLowerCase() &&
      stat.count <= released.count
    ) {
      continue;
    }
    const topic = findGrammarTopic(construct, grammarPath);
    items.push({
      key: `${stat.category}:${construct}`,
      name: topic?.topic.name ?? construct,
      construct,
      count: stat.count,
    });
    if (items.length >= limit) break;
  }
  return items;
}

/** Промпт-реплика тьютору по строке фокуса (детерминированная строка). */
export function buildFocusPrompt(item: FocusItem): string {
  return `Потренируем конструкцию «${item.name}» — правильная форма: «${item.construct}». Дай 3 коротких упражнения с примерами.`;
}
