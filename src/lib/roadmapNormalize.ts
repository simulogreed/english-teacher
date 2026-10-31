import type { Roadmap, RoadmapUnit } from "@/types/roadmap";

/**
 * Детерминированная нормализация плана (F4): модель не гарантирует intro,
 * поэтому структура чинится программно, а не надеждой на промпт.
 */

export const MAX_ROADMAP_UNITS = 8;

export interface RawRoadmapUnit {
  title: string;
  description?: string;
  type?: RoadmapUnit["type"];
  suggestedTopics?: string[];
}

const INTRO_FALLBACK = {
  title: "Введение",
  description: "Обзор цели и тем плана.",
  type: "intro" as const,
  suggestedTopics: [],
};
const CEFR_RE = /\b(A1|A2|B1|B2|C1|C2)\b/i;

/** CEFR-код из свободной строки; `beginner`/`intermediate`/`advanced` тоже понимаем. */
export function normalizeCefrLevel(value?: string | null): string | undefined {
  const code = value?.toUpperCase().match(CEFR_RE)?.[1];
  if (code) return code;
  switch (value?.toLowerCase().trim()) {
    case "beginner":
      return "A2";
    case "intermediate":
      return "B1";
    case "advanced":
      return "C1";
    default:
      return undefined;
  }
}

/** UI/промпты хранят `level` enum — CEFR приводим к нему детерминированно. */
export function toRoadmapLevel(level?: string | null, cefrLevel?: string | null): Roadmap["level"] {
  if (level === "beginner" || level === "intermediate" || level === "advanced") return level;
  switch (normalizeCefrLevel(cefrLevel ?? level)) {
    case "A1":
    case "A2":
      return "beginner";
    case "B1":
    case "B2":
      return "intermediate";
    case "C1":
    case "C2":
      return "advanced";
    default:
      return "intermediate";
  }
}

function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Гарантирует: ровно один intro первым, остальные — lesson (итогового теста
 * в плане больше нет), без дублей lesson по title, не больше 8 юнитов,
 * order 0..n-1, первый `in_progress`, остальные `pending`.
 */
export function normalizeRoadmapUnits(units: RawRoadmapUnit[]): RoadmapUnit[] {
  // Старые планы из localStorage/БД могут содержать test-юнит — выбрасываем.
  const source = units.filter((u) => u.type !== "test");
  // Тип, не заданный моделью, выводим по позиции — как это делал ChatCard.
  const typed = source.map((u, i) => ({
    ...u,
    type: u.type ?? (i === 0 ? "intro" : "lesson"),
    suggestedTopics: u.suggestedTopics ?? [],
  }));

  const intro = typed.find((u) => u.type === "intro") ?? INTRO_FALLBACK;

  const seen = new Set<string>();
  const lessons = typed.filter((u) => {
    if (u.type !== "lesson") return false;
    const key = titleKey(u.title);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const keptLessons = lessons.slice(0, MAX_ROADMAP_UNITS - 1);

  const ordered = [{ ...intro, type: "intro" as const, suggestedTopics: [] }, ...keptLessons];

  return ordered.map((u, i) => ({
    id: crypto.randomUUID(),
    title: u.title,
    description: u.description ?? "",
    suggestedTopics: u.suggestedTopics,
    order: i,
    status: i === 0 ? "in_progress" : "pending",
    type: u.type,
  }));
}

/** Нормализация собранного плана: юниты + CEFR (AC-F4-1). */
export function normalizeRoadmap<T extends { units: RawRoadmapUnit[]; cefrLevel?: string }>(
  roadmap: T,
): T & { units: RoadmapUnit[] } {
  const cefrLevel = normalizeCefrLevel(roadmap.cefrLevel);
  return {
    ...roadmap,
    ...(cefrLevel ? { cefrLevel } : {}),
    units: normalizeRoadmapUnits(roadmap.units),
  };
}
