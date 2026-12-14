import type { Roadmap, RoadmapLessonKind, RoadmapUnit } from "@/types/roadmap";

/**
 * Детерминированная нормализация плана (F4): модель не гарантирует intro,
 * поэтому структура чинится программно, а не надеждой на промпт.
 */

export const MAX_ROADMAP_UNITS = 8;

export interface RawRoadmapUnit {
  title: string;
  description?: string;
  type?: RoadmapUnit["type"];
  lessonKind?: RoadmapLessonKind;
  suggestedTopics?: string[];
}

const INTRO_FALLBACK = {
  title: "Введение",
  description: "Обзор цели и тем плана.",
  type: "intro" as const,
  lessonKind: "grammar" as const,
  suggestedTopics: [],
};

const GRAMMAR_MARKERS =
  /grammar|грамматик|\btense\b|\bpresent\b|\bpast\b|\bfuture\b|perfect|continuous|conditional|article|артикл|modal|модальн|passive|пассив|reported|косвен|relative clause|придаточ|preposition|предлог|pronoun|местоимен|\bverb\b|глагол|inversion|инверси|gerund|герунд|infinitive|инфинитив|word order|порядок слов|question form|вопросительн/i;
const REVIEW_MARKER = /review|повтор|итог|закреплен/i;

/**
 * Определяет формат урока, если модель не вернула lessonKind (старые планы
 * или слабый structured output). Грамматические маркеры — единственный
 * безопасный признак; всё остальное считаем практической ситуацией.
 */
export function inferRoadmapLessonKind(
  unit: Pick<RawRoadmapUnit, "title" | "description" | "suggestedTopics" | "type">,
): RoadmapLessonKind {
  if (unit.type === "intro") return "grammar";
  const text = [unit.title, unit.description ?? "", ...(unit.suggestedTopics ?? [])].join(" ");
  if (REVIEW_MARKER.test(text)) return "review";
  return GRAMMAR_MARKERS.test(text) ? "grammar" : "practical";
}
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

/**
 * Заголовок intro-юнита: модель любит возвращать служебную метку "intro"
 * или "intro: <тема>". В панели и в промпте введения это выглядит как
 * "intro: Обзор…". Приводим к человеческому «Введение[: тема]».
 */
function normalizeIntroTitle(title: string): string {
  const value = (title ?? "").trim();
  if (!value) return INTRO_FALLBACK.title;
  if (/^(?:intro|введение)$/iu.test(value)) return INTRO_FALLBACK.title;
  const withTopic = value.match(/^(?:intro|введение)\s*[:\-–—]\s*(.+)$/iu);
  if (withTopic) {
    const topic = withTopic[1].trim();
    if (topic) return `${INTRO_FALLBACK.title}: ${topic}`;
  }
  return value;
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
  const cleanText = (value: string | undefined): string =>
    (value ?? "").trim().replace(/\s+/g, " ");

  const cleanTopics = (topics: string[] | undefined): string[] => {
    const seenTopics = new Set<string>();
    const result: string[] = [];
    for (const raw of topics ?? []) {
      const topic = cleanText(raw);
      const key = topic.toLowerCase();
      if (!topic || seenTopics.has(key)) continue;
      seenTopics.add(key);
      result.push(topic);
      if (result.length === 3) break;
    }
    return result;
  };

  // Старые планы из localStorage/БД могут содержать test-юнит — выбрасываем.
  const source = units.filter((u) => u.type !== "test");
  // Тип, не заданный моделью, выводим по позиции — как это делал ChatCard.
  const typed = source.map((u, i) => {
    const type = u.type ?? (i === 0 ? "intro" : "lesson");
    return {
      title: cleanText(u.title),
      description: cleanText(u.description),
      type,
      lessonKind: u.lessonKind ?? inferRoadmapLessonKind({ ...u, type }),
      suggestedTopics: cleanTopics(u.suggestedTopics),
    };
  });

  const introCandidate = typed.find((u) => u.type === "intro");
  const intro = introCandidate
    ? {
        ...introCandidate,
        title: normalizeIntroTitle(introCandidate.title),
        description: introCandidate.description || INTRO_FALLBACK.description,
      }
    : INTRO_FALLBACK;

  const seen = new Set<string>();
  const lessons = typed.filter((u) => {
    if (u.type !== "lesson" || !u.title) return false;
    const key = titleKey(u.title);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const keptLessons = lessons.slice(0, MAX_ROADMAP_UNITS - 1);

  const ordered = [
    { ...intro, type: "intro" as const, suggestedTopics: [] },
    ...keptLessons.map((unit) => ({
      ...unit,
      description: unit.description || unit.title,
    })),
  ];

  return ordered.map((u, i) => ({
    id: crypto.randomUUID(),
    title: u.title,
    description: u.description || "",
    suggestedTopics: u.suggestedTopics,
    order: i,
    status: i === 0 ? "in_progress" : "pending",
    type: u.type,
    lessonKind: u.lessonKind,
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

// ─── F8: аудит структуры плана до сохранения ───────────────────
/**
 * План от слабой локальной модели часто формально валиден, но бесполезен:
 * 3 юнита, ноль практики при цели «путешествия» или 100% грамматики вместо
 * ситуаций. Промпт это запрещает, но проверки не было — план сохранялся как
 * есть. Аудит возвращает список претензий; пустой список — план принят.
 *
 * Проверки намеренно не жёсткие: retry один, а при повторном провале план
 * всё равно сохраняется (delivery-first), иначе пользователь останется без
 * учебного плана.
 */
const GRAMMAR_GOAL_RE =
  /грамматик|grammar|времен|tense|present|past|future|perfect|continuous|conditional|article|артикл|modal|модальн|passive|пассив|preposition|предлог|pronoun|местоимен|\bverb\b|глагол|to be|gerund|герунд|infinitive|инфинитив|word order|порядок слов/i;

export function isGrammarGoal(goal: string): boolean {
  return GRAMMAR_GOAL_RE.test(goal);
}

/** Претензии к структуре плана (пусто — план годен). */
export function auditRoadmapStructure(goal: string, units: RawRoadmapUnit[]): string[] {
  const issues: string[] = [];
  const raw = (units ?? []).filter((unit) => unit.type !== "test");
  const normalized = normalizeRoadmapUnits(raw);
  const lessons = normalized.filter((unit) => unit.type === "lesson");

  if (!raw.some((unit) => unit.type === "intro")) {
    issues.push("нет юнита type=intro (введение обязательно первым)");
  }
  if (normalized.length < 5) {
    issues.push(`в плане ${normalized.length} юнитов, нужно 5–8`);
  }
  if (lessons.length === 0) {
    issues.push("нет ни одного урока после введения");
  }
  if (!isGrammarGoal(goal) && lessons.length > 0) {
    const practical = lessons.filter((unit) => unit.lessonKind === "practical").length;
    const grammar = lessons.filter((unit) => unit.lessonKind === "grammar").length;
    if (practical === 0) {
      issues.push("при практической цели нет ни одного практического юнита");
    } else if (grammar * 2 > lessons.length) {
      issues.push(
        `больше половины уроков — грамматика (${grammar} из ${lessons.length}) при практической цели`,
      );
    }
  }
  if (lessons.length >= 3 && lessons[lessons.length - 1]?.lessonKind !== "review") {
    issues.push("последний урок должен быть повторением (lessonKind=review)");
  }
  return issues;
}
