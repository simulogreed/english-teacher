import { useState, useCallback, useRef, useEffect } from "react";
import type { Roadmap, RoadmapUnit, RoadmapUnitStatus, RoadmapUnitType } from "@/types/roadmap";
import {
  fetchRoadmaps,
  createRoadmapDb,
  updateRoadmapUnitsDb,
  deleteRoadmapDb,
  LOCAL_USER_ID,
} from "@/lib/db";
import { logger } from "@/lib/logger";
import { inferRoadmapLessonKind } from "@/lib/roadmapNormalize";

const ROADMAPS_STORAGE_KEY = "kaginari_roadmaps";

function normalizeRoadmapUnits(units: RoadmapUnit[]): RoadmapUnit[] {
  return units
    .filter((u) => u.type !== "test")
    .sort((a, b) => a.order - b.order)
    .map((u, i) => ({
      ...u,
      type: (u.type ?? "lesson") as RoadmapUnitType,
      lessonKind:
        u.lessonKind ??
        inferRoadmapLessonKind({
          title: u.title,
          description: u.description,
          suggestedTopics: u.suggestedTopics,
          type: u.type,
        }),
      order: i,
    }));
}

function loadRoadmaps(): Roadmap[] {
  try {
    const raw = localStorage.getItem(ROADMAPS_STORAGE_KEY);
    const roadmaps: Roadmap[] = raw ? JSON.parse(raw) : [];
    return roadmaps.map((r) => ({ ...r, units: normalizeRoadmapUnits(r.units) }));
  } catch {
    return [];
  }
}

function saveRoadmaps(roadmaps: Roadmap[]) {
  try {
    localStorage.setItem(ROADMAPS_STORAGE_KEY, JSON.stringify(roadmaps));
  } catch (err) {
    // Квота localStorage не должна ронять persist() и его вызывающих
    // (createRoadmap / advanceToNextUnit в ChatCard).
    logger.warn("useRoadmap", "Failed to save roadmaps to localStorage", err);
  }
}

export function formatRoadmapContext(roadmap: Roadmap): string {
  const activeUnit =
    roadmap.units.find((u) => u.status === "in_progress") ??
    roadmap.units.find((u) => u.status === "failed");
  const completedCount = roadmap.units.filter((u) => u.status === "completed").length;

  const unitsList = roadmap.units
    .map((u) => {
      const statusIcon =
        u.status === "completed"
          ? "[COMPLETED]"
          : u.status === "in_progress"
            ? "[IN PROGRESS]"
            : u.status === "failed"
              ? "[FAILED — предыдущая генерация не удалась, нужен повтор]"
              : "[PENDING]";
      const typeTag =
        u.type === "intro"
          ? " [intro]"
          : u.lessonKind === "practical"
            ? " [practical]"
            : u.lessonKind === "review"
              ? " [review]"
              : " [grammar]";
      return `${u.order + 1}. ${statusIcon} "${u.title}" — ${u.description}${typeTag}`;
    })
    .join("\n");

  const activeNote = activeUnit
    ? `\n\nТЕКУЩИЙ ЮНИТ: "${activeUnit.title}" — ${activeUnit.description}${
        activeUnit.type === "intro"
          ? "\nТип: intro — вызови startIntro: короткое тёплое введение (3-4 предложения на русском, как будто ученику 5 лет), без правил и примеров."
          : activeUnit.lessonKind === "practical"
            ? `\nТип: practical — вызови startPracticalLesson: функциональный урок под реальную ситуацию (фразы, диалог, коммуникативная задача + квиз). Рекомендуемые темы: ${activeUnit.suggestedTopics.length > 0 ? activeUnit.suggestedTopics.join(", ") : "нет"}.`
            : activeUnit.lessonKind === "review"
              ? `\nТип: review — вызови startPracticalLesson в режиме повторения: смешанная практика без новой теории. Рекомендуемые темы: ${activeUnit.suggestedTopics.length > 0 ? activeUnit.suggestedTopics.join(", ") : "нет"}.`
              : `\nТип: grammar — вызови startLesson: правило + слова + практика с квизом. Рекомендуемые темы: ${activeUnit.suggestedTopics.length > 0 ? activeUnit.suggestedTopics.join(", ") : "нет"}.`
      }`
    : "\n\nВсе юниты завершены или план только создан.";

  return `У студента есть учебный план: "${roadmap.goal}" (уровень: ${roadmap.level}).
Прогресс: ${completedCount}/${roadmap.units.length} юнитов завершено.

ВСЕ ЮНИТЫ ПЛАНА:
${unitsList}
${activeNote}

ВАЖНО: При генерации урока для текущего юнита НЕ повторяй грамматику, которая уже была объяснена в COMPLETED юнитах. Сфокусируйся ТОЛЬКО на теме текущего (IN PROGRESS) юнита. Студент уже прошёл завершённые юниты — не нужно заново объяснять их материал. Если уместно, делай отсылки к пройденному: "Как ты уже знаешь из предыдущего юнита, ...".`;
}

export function useRoadmap() {
  const userId = LOCAL_USER_ID;
  const [roadmaps, setRoadmaps] = useState<Roadmap[]>(loadRoadmaps);
  const roadmapsRef = useRef(roadmaps);
  roadmapsRef.current = roadmaps;

  // Initial load from Supabase (merge with localStorage fallback)
  useEffect(() => {
    if (!userId) return;
    const localRoadmaps = loadRoadmaps();
    logger.info(
      "useRoadmap",
      `Initial localStorage roadmaps: ${localRoadmaps.length}`,
      localRoadmaps.map((r) => ({ chatId: r.chatId, goal: r.goal })),
    );
    fetchRoadmaps(userId)
      .then((data) => {
        logger.info("useRoadmap", `fetchRoadmaps returned ${data.length} roadmaps from DB`);
        // Key by chatId (non-empty) or roadmap id (for orphans) to avoid Map dedup of empty chatIds
        const dbMap = new Map<string, Roadmap>();
        for (const r of data) {
          const key = r.chatId || r.id;
          dbMap.set(key, { ...r, units: normalizeRoadmapUnits(r.units) });
        }
        setRoadmaps((prev) => {
          const merged = [...dbMap.values()];
          for (const local of prev) {
            const key = local.chatId || local.id;
            if (!dbMap.has(key)) {
              merged.push(local);
            }
          }
          logger.info(
            "useRoadmap",
            `Merged roadmaps: ${merged.length} total (${dbMap.size} unique from DB, ${prev.length} from localStorage)`,
          );
          return merged;
        });
      })
      .catch((err) => {
        logger.warn("useRoadmap", `fetchRoadmaps failed, keeping localStorage fallback`, err);
      });
  }, [userId]);

  const persist = useCallback((updated: Roadmap[]) => {
    setRoadmaps(updated);
    saveRoadmaps(updated);
  }, []);

  const syncUnits = useCallback(
    (roadmapId: string, units: RoadmapUnit[]) => {
      if (!userId) return;
      updateRoadmapUnitsDb(roadmapId, units).catch((err: unknown) => {
        logger.warn("useRoadmap", `updateRoadmapUnitsDb failed for roadmap ${roadmapId}`, err);
      });
    },
    [userId],
  );

  const getRoadmapForChat = useCallback((chatId: string): Roadmap | null => {
    if (!chatId) return null;
    const found = roadmapsRef.current.find((r) => r.chatId === chatId) ?? null;
    return found;
  }, []);

  const createRoadmap = useCallback(
    (roadmap: Roadmap, chatDbReady?: Promise<void>) => {
      if (!roadmap.chatId) {
        logger.error("useRoadmap", `Refusing to create roadmap with empty chatId`, {
          goal: roadmap.goal,
          id: roadmap.id,
        });
        return;
      }
      const sortedUnits = [...roadmap.units].sort((a, b) => a.order - b.order);

      // Normalize unit types: preserve AI-assigned type, fallback for missing
      const typedUnits = sortedUnits.map((u, i) => {
        const type = (u.type ?? (i === 0 ? "intro" : "lesson")) as RoadmapUnitType;
        return {
          ...u,
          type,
          lessonKind:
            u.lessonKind ??
            inferRoadmapLessonKind({
              title: u.title,
              description: u.description,
              suggestedTopics: u.suggestedTopics,
              type,
            }),
        };
      });

      const hasAnyInProgress = typedUnits.some((u) => u.status === "in_progress");

      const normalizedUnits = !hasAnyInProgress
        ? typedUnits.map((u, i) => ({
            ...u,
            status: (i === 0 ? "in_progress" : "pending") as RoadmapUnitStatus,
          }))
        : typedUnits;

      const updated = roadmapsRef.current.filter((r) => r.chatId !== roadmap.chatId);
      updated.push({ ...roadmap, units: normalizedUnits });
      persist(updated);

      if (userId) {
        const doWrite = () => createRoadmapDb({ ...roadmap, units: normalizedUnits }, userId);
        if (chatDbReady) {
          // Only write roadmap to DB if chat was successfully saved to DB
          chatDbReady.then(
            () =>
              doWrite().catch((err) => {
                logger.warn("useRoadmap", `Roadmap DB write failed`, err);
              }),
            () => {
              logger.warn("useRoadmap", `Chat not saved to DB, skipping roadmap DB sync`);
            },
          );
        } else {
          // No chatDbReady (chat created without userId) — try DB write directly
          doWrite().catch((err) => {
            logger.warn("useRoadmap", `Roadmap DB write failed (no chatDbReady)`, err);
          });
        }
      }
    },
    [persist, userId],
  );

  const getActiveUnit = useCallback((chatId: string): RoadmapUnit | null => {
    const roadmap = roadmapsRef.current.find((r) => r.chatId === chatId);
    if (!roadmap) return null;
    // failed-юнит — тоже «текущий»: панель показывает у него «Повторить»,
    // а план не продвигается, пока юнит не сгенерирован.
    return (
      roadmap.units.find((u) => u.status === "in_progress") ??
      roadmap.units.find((u) => u.status === "failed") ??
      null
    );
  }, []);

  /** Единая точка смены статуса одного юнита: state + localStorage + DB. */
  const setUnitStatus = useCallback(
    (chatId: string, unitId: string, status: RoadmapUnitStatus) => {
      const roadmap = roadmapsRef.current.find((r) => r.chatId === chatId);
      const target = roadmap?.units.find((u) => u.id === unitId);
      if (!roadmap || !target || target.status === status) return;

      const updatedUnits = roadmap.units.map((u) => (u.id === unitId ? { ...u, status } : u));
      persist(
        roadmapsRef.current.map((r) =>
          r.chatId === chatId
            ? { ...r, units: updatedUnits, updatedAt: new Date().toISOString() }
            : r,
        ),
      );
      syncUnits(roadmap.id, updatedUnits);
    },
    [persist, syncUnits],
  );

  /** Генерация юнита не удалась: НЕ completed — прогресс не должен врать. */
  const markUnitFailed = useCallback(
    (chatId: string, unitId: string) => {
      const roadmap = roadmapsRef.current.find((r) => r.chatId === chatId);
      const target = roadmap?.units.find((u) => u.id === unitId);
      // Завершённый юнит не откатываем: ошибка могла прийти от следующего запроса.
      if (!target || target.status === "completed") return;
      setUnitStatus(chatId, unitId, "failed");
    },
    [setUnitStatus],
  );

  /** Повторная генерация failed-юнита: юнит снова «в работе». */
  const resumeUnit = useCallback(
    (chatId: string, unitId: string) => {
      const roadmap = roadmapsRef.current.find((r) => r.chatId === chatId);
      if (roadmap?.units.find((u) => u.id === unitId)?.status !== "failed") return;
      setUnitStatus(chatId, unitId, "in_progress");
    },
    [setUnitStatus],
  );

  const advanceIntroUnit = useCallback(
    (chatId: string): RoadmapUnit | null => {
      const roadmap = roadmapsRef.current.find((r) => r.chatId === chatId);
      if (!roadmap) return null;

      const currentActive = roadmap.units.find((u) => u.status === "in_progress");
      if (!currentActive || currentActive.type !== "intro") return null;

      const sortedUnits = [...roadmap.units].sort((a, b) => a.order - b.order);
      const nextUnit = sortedUnits.find((u) => u.status === "pending");

      const updatedUnits = roadmap.units.map((u) => {
        if (u.id === currentActive.id) return { ...u, status: "completed" as RoadmapUnitStatus };
        if (nextUnit && u.id === nextUnit.id)
          return { ...u, status: "in_progress" as RoadmapUnitStatus };
        return u;
      });

      persist(
        roadmapsRef.current.map((r) =>
          r.chatId === chatId
            ? { ...r, units: updatedUnits, updatedAt: new Date().toISOString() }
            : r,
        ),
      );

      syncUnits(roadmap.id, updatedUnits);

      return nextUnit ?? null;
    },
    [persist, syncUnits],
  );

  const advanceToNextUnit = useCallback(
    (chatId: string): RoadmapUnit | null => {
      const roadmap = roadmapsRef.current.find((r) => r.chatId === chatId);
      if (!roadmap) return null;

      const currentActive = roadmap.units.find((u) => u.status === "in_progress");
      const sortedUnits = [...roadmap.units].sort((a, b) => a.order - b.order);
      const nextUnit = sortedUnits.find((u) => u.status === "pending");

      const updatedUnits = roadmap.units.map((u) => {
        if (currentActive && u.id === currentActive.id)
          return { ...u, status: "completed" as RoadmapUnitStatus };
        if (nextUnit && u.id === nextUnit.id)
          return { ...u, status: "in_progress" as RoadmapUnitStatus };
        return u;
      });

      persist(
        roadmapsRef.current.map((r) =>
          r.chatId === chatId
            ? { ...r, units: updatedUnits, updatedAt: new Date().toISOString() }
            : r,
        ),
      );

      syncUnits(roadmap.id, updatedUnits);

      return nextUnit ?? null;
    },
    [persist, syncUnits],
  );

  const deleteRoadmap = useCallback(
    (chatId: string) => {
      const roadmap = roadmapsRef.current.find((r) => r.chatId === chatId);
      persist(roadmapsRef.current.filter((r) => r.chatId !== chatId));
      if (roadmap && userId) {
        deleteRoadmapDb(roadmap.id).catch((err: unknown) =>
          logger.error("useRoadmap", `deleteRoadmapDb failed for roadmap ${roadmap.id}`, err),
        );
      }
    },
    [persist, userId],
  );

  const getRoadmapContext = useCallback((chatId: string): string | null => {
    const roadmap = roadmapsRef.current.find((r) => r.chatId === chatId);
    return roadmap ? formatRoadmapContext(roadmap) : null;
  }, []);

  return {
    roadmaps,
    getRoadmapForChat,
    createRoadmap,
    getActiveUnit,
    markUnitFailed,
    resumeUnit,
    advanceToNextUnit,
    advanceIntroUnit,
    deleteRoadmap,
    getRoadmapContext,
  };
}
