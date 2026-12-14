/**
 * Единая сборка системных промптов генерации.
 *
 * Любой промпт складывается из двух частей: базового текста (описание задачи)
 * и контекста, который подмешивается одинаково во всех инструментах:
 *
 *   базовый текст → ROADMAP → STUDENT CONTEXT → CUSTOM INSTRUCTIONS (промт папки)
 *
 * Раньше каждое место вызова собирало эту строку вручную
 * (`PROMPT(...) + profileNote + projectNote`): где подмешивался профиль, где
 * промт папки, а где и того и другого вместе — приходилось искать глазами по
 * 900-строчному `tools.ts`. Теперь каждый инструмент сам решает, какой контекст
 * ему нужен, но объявляет это в одном месте — аргументом `compose()`.
 */

import type { StudentGender } from "@/types/student-profile";
import type { LearnerContext } from "@/types/learner-track";

/** Профиль студента, каким его отдаёт StudentProfileContext приложения. */
export interface StudentContext {
  cefrLevel: string;
  /** Род обращений к студенту; у legacy-профилей отсутствует. */
  gender?: StudentGender;
  weakAreas: string[];
  currentTopicsInProgress: string[];
  /**
   * Освоенные грамматические темы (status done): нужны reader'у, чтобы
   * перерабатывать пройденное и не объяснять его заново. Необязательное поле:
   * legacy-профили и старые вызовы валидны без него.
   */
  completedTopics?: string[];
  goals: string[];
  /**
   * Learner-трек (F2):derived из БД и профиля (категории ошибок, фокус,
   * due-слово). Отсутствует, если собирать нечего — блока в промпте нет.
   */
  learner?: LearnerContext | null;
}

export interface PromptContext {
  /** Контекст учебного плана (roadmap) — подмешивается не во все инструменты. */
  roadmap?: string;
  /** Профиль студента: уровень CEFR, слабые темы, цели. */
  profile?: StudentContext | null;
  /** Промт папки (инструкции пользователя, привязанные к чату). */
  custom?: string;
}

/** Склеивает базовый промпт и контекст в одну системную строку. */
export function compose(base: string, ctx: PromptContext = {}): string {
  const parts = [
    base.trim(),
    formatRoadmap(ctx.roadmap),
    formatProfile(ctx.profile),
    formatCustom(ctx.custom),
  ].filter((part): part is string => Boolean(part && part.trim()));
  return parts.join("\n\n");
}

function formatRoadmap(roadmap: string | undefined): string {
  const text = roadmap?.trim();
  if (!text) return "";
  return `## КОНТЕКСТ УЧЕБНОГО ПЛАНА\n\n${text}\n\n## ЖЁСТКОЕ ОГРАНИЧЕНИЕ SCOPE\n\nСтудент уже прошёл завершённые (COMPLETED) юниты — НИ В КОЕМ СЛУЧАЕ не объясняй заново то, что там покрыто. Твоя задача — объяснить ТОЛЬКО тему текущего (IN PROGRESS) юнита.\n\n⚠️ НАРУШЕНИЯ, КОТОРЫХ НУЖНО ИЗБЕГАТЬ:\n- НЕ добавляй правила из будущих (PENDING) юнитов — они будут изучены позже\n- НЕ повторяй правила из COMPLETED юнитов\n- НЕ делай обзор всей темы целиком — только текущий юнит\n- Если текущий юнит — lesson (урок): объясни ТОЛЬКО те аспекты, которые перечислены в разделе "ТЕКУЩИЙ ЮНИТ" ниже.\n\nДелай отсылки к пройденному так: "Как ты уже знаешь из предыдущего юнита, ..." — но не пересказывай пройденный материал.\n\nCRITICAL: Сгенерируй МЕНЬШЕ контента, а не больше. Depth over breadth. 3-4 правила максимум.`;
}

/**
 * Нота о поле: модель не должна угадывать род обращений к студенту.
 * undefined (legacy-профиль) → ноты нет, персона страхуется нейтральными
 * формулировками (см. CHAT_PERSONALITY_PROMPT).
 */
const GENDER_NOTE: Record<StudentGender, string> = {
  male: "Student gender: male — use masculine grammatical forms when addressing the student in Russian.",
  female:
    "Student gender: female — use feminine grammatical forms when addressing the student in Russian.",
  unspecified:
    "Student gender: not specified — keep Russian phrasing gender-neutral when addressing the student.",
};

/**
 * Студенческий контекст. Формат детерминированный: vocabulary_entries
 * уникальна по (word, cefrLevel), а дубли строк в списках ломали бы это.
 */
function formatProfile(profile: StudentContext | null | undefined): string {
  if (!profile) return "";
  const list = (items: string[]) => (items.length > 0 ? items.join(", ") : "none");
  const genderNote = profile.gender ? GENDER_NOTE[profile.gender] : "";
  const learner = formatLearnerBlock(profile.learner);
  return (
    `STUDENT CONTEXT: Student is at ${profile.cefrLevel} level. ${genderNote} ` +
    `Weak areas: ${list(profile.weakAreas)}. ` +
    `Topics currently in progress: ${list(profile.currentTopicsInProgress)}. ` +
    `Goals: ${list(profile.goals)}.` +
    (learner ? `\n\n${learner}` : "")
  );
}

/** Бюджет фокус-блока: весь добавленный кусок — не больше 400 символов. */
const FOCUS_BLOCK_MAX_CHARS = 400;
const FOCUS_CATEGORIES_MAX = 3;
/** Категория — произвольный текст модели: каждый элемент капится как конструкция. */
const FOCUS_CATEGORY_MAX_CHARS = 40;
/** Конструкция — последняя правильная форма модели, может быть длинной фразой. */
const FOCUS_CONSTRUCT_MAX_CHARS = 90;
/** Due-слово из SM-2: тоже капнут, иначе длинное слово съедает бюджет блока. */
const FOCUS_WORD_MAX_CHARS = 30;

const FOCUS_BLOCK_HEADER = "## ТЕКУЩИЙ ФОКУС\n\n";

function cap(text: string, maxChars: number): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Блок `## ТЕКУЩИЙ ФОКУС` (F2): одна минута чтения, ≤400 символов, ноль
 * данных — ноль блока. Требование к Emma — вплести фокус в живую беседу
 * (Сквозное требование), не превращать ответ в упражнение.
 */
function formatLearnerBlock(learner: LearnerContext | null | undefined): string {
  if (!learner) return "";
  // Граничный вход: контекст собирается из БД и legacy-профилей — без
  // защитного «??» отсутствующее поле падает slice'ом на форматтере.
  const categories = (learner.recentErrorCategories ?? [])
    .slice(0, FOCUS_CATEGORIES_MAX)
    .map((c) => cap(c, FOCUS_CATEGORY_MAX_CHARS))
    .filter(Boolean);
  const construct = learner.focusConstruct
    ? cap(learner.focusConstruct, FOCUS_CONSTRUCT_MAX_CHARS)
    : "";
  const word = learner.recallWord ? cap(learner.recallWord, FOCUS_WORD_MAX_CHARS) : "";

  const targets: string[] = [];
  if (construct) targets.push(`the construction \`${construct}\``);
  if (word) targets.push(`the word "${word}"`);
  // Инструкция резервируется ПЕРВОЙ и присутствует всегда, когда блок есть:
  // для капнутых конструкт/слова её длина ограничена сверху, поэтому
  // категории не могут вытеснить её и «нарезать» лимитом 400
  // (validation-1, finding 3).
  const instruction =
    targets.length > 0
      ? `Lead the student to produce ${targets.join(" and ")} again in what you say next — inside the live conversation itself, never as an exercise or a drill.`
      : "Lead the student to use these areas again in what you say next — inside the live conversation itself, never as an exercise or a drill.";
  if (categories.length === 0 && !construct && !word) return "";

  const prefix = FOCUS_BLOCK_HEADER;
  // Бюджет строки категорий — остаток ПОСЛЕ брони инструкции; категории
  // добавляются по одной, пока влезают целиком, лишние отбрасываются.
  let cats = categories;
  let mistakesLine = cats.length > 0 ? `Frequent recent mistakes: ${cats.join(", ")}.` : "";
  while (
    mistakesLine.length > 0 &&
    prefix.length +
      mistakesLine.length +
      (mistakesLine && instruction ? 1 : 0) +
      instruction.length >
      FOCUS_BLOCK_MAX_CHARS
  ) {
    cats = cats.slice(0, -1);
    mistakesLine = cats.length > 0 ? `Frequent recent mistakes: ${cats.join(", ")}.` : "";
  }

  return `${prefix}${[mistakesLine, instruction].filter(Boolean).join(" ")}`;
}

/**
 * Промт папки (проекта) — инструкции пользователя, привязанные к чату.
 * Подставляется ТОЛЬКО в системные промпты генерации ответа/урока, НЕ в
 * роутер: он должен менять содержание ответа, а не выбор инструмента.
 */
function formatCustom(custom: string | undefined): string {
  const prompt = custom?.trim();
  if (!prompt) return "";
  return `CUSTOM INSTRUCTIONS FOR THIS CHAT (must be followed):\n${prompt}`;
}
