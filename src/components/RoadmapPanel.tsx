import type { Roadmap, RoadmapUnit } from "@/types/roadmap";

// DESIGN.md §4: видимый фокус на всех интерактивных элементах (как в ChatInput).
const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

interface RoadmapPanelProps {
  roadmap: Roadmap;
  activeUnitId: string | null;
  onAdvanceFromIntro?: () => void;
  /** lesson-юнит: мгновенная генерация следующего юнита без мини-квиза. */
  onAdvanceLesson?: () => void;
  /** failed-юнит: повторная генерация того же юнита (F2). */
  onRetryUnit?: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

function RoadmapUnitItem({
  unit,
  isActive,
  onAdvanceFromIntro,
  onAdvanceLesson,
  onRetryUnit,
}: {
  unit: RoadmapUnit;
  isActive: boolean;
  onAdvanceFromIntro?: () => void;
  onAdvanceLesson?: () => void;
  onRetryUnit?: () => void;
}) {
  const isIntro = unit.type === "intro";
  return (
    <div className={`mx-2 my-1 px-3 py-2 rounded-lg ${isActive ? "bg-[#f0eeff]" : ""}`}>
      <div className="flex items-start gap-2">
        <span className="mt-1 text-[14px] leading-none">
          {unit.status === "completed" ? (
            <span className="text-[#7c6ee6]">&#10003;</span>
          ) : unit.status === "in_progress" ? (
            <span className="text-[#7c6ee6]">&#9679;</span>
          ) : unit.status === "failed" ? (
            <span className="text-danger" role="img" aria-label="Генерация не удалась">
              !
            </span>
          ) : (
            <span className="text-[#ccc]">&#9675;</span>
          )}
        </span>
        <div className="flex-1 min-w-0">
          <div
            className={`text-[13px] leading-snug break-words ${
              unit.status === "completed" ? "line-through text-[#aaa]" : "text-[#1a1a1a]"
            }`}
          >
            {unit.order + 1}. {unit.title}
          </div>
          <div className="text-[11px] text-[#888] line-clamp-2 mt-0.5">{unit.description}</div>
          {unit.type === "lesson" && (
            <div className="mt-1">
              <span
                className={`inline-flex rounded-full px-1.5 py-0.5 text-[9px] font-medium ${
                  unit.lessonKind === "practical"
                    ? "bg-[#f9eaf2] text-[#a23c6d]"
                    : unit.lessonKind === "review"
                      ? "bg-[#fff4dc] text-[#8a5a10]"
                      : "bg-[#eef2fb] text-[#4d67a8]"
                }`}
              >
                {unit.lessonKind === "practical"
                  ? "Практика"
                  : unit.lessonKind === "review"
                    ? "Повторение"
                    : "Грамматика"}
              </span>
            </div>
          )}
          {isActive && unit.status === "failed" && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-medium text-danger">Генерация не удалась</span>
              {onRetryUnit && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetryUnit();
                  }}
                  className={`text-[10px] px-2 py-0.5 rounded-md bg-accent text-white hover:bg-[#6b5dd6] transition-colors cursor-pointer ${FOCUS_RING}`}
                >
                  Повторить
                </button>
              )}
            </div>
          )}
          {isActive && unit.status === "in_progress" && (
            <div className="mt-1.5 flex items-center gap-2">
              {isIntro ? (
                <>
                  <span className="text-[10px] text-[#7c6ee6] font-medium">Введение</span>
                  {onAdvanceFromIntro && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onAdvanceFromIntro();
                      }}
                      className={`text-[10px] px-2 py-0.5 rounded-md bg-[#7c6ee6] text-white hover:bg-[#6b5dd6] transition-colors cursor-pointer ${FOCUS_RING}`}
                    >
                      Далее →
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span className="text-[10px] text-[#7c6ee6] font-medium">Текущий юнит</span>
                  {onAdvanceLesson && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onAdvanceLesson();
                      }}
                      className={`text-[10px] px-2 py-0.5 rounded-md bg-[#7c6ee6] text-white hover:bg-[#6b5dd6] transition-colors cursor-pointer ${FOCUS_RING}`}
                    >
                      Следующий юнит →
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function RoadmapPanel({
  roadmap,
  activeUnitId,
  onAdvanceFromIntro,
  onAdvanceLesson,
  onRetryUnit,
  collapsed,
  onToggleCollapse,
}: RoadmapPanelProps) {
  const completedCount = roadmap.units.filter((u) => u.status === "completed").length;
  const totalCount = roadmap.units.length;
  const pct = totalCount > 0 ? (completedCount / totalCount) * 100 : 0;

  if (collapsed) {
    return (
      <div className="w-[40px] h-full bg-white border-l border-[#ebebeb] flex flex-col items-center pt-3 shrink-0">
        <button
          onClick={onToggleCollapse}
          className="p-1.5 rounded-md hover:bg-[#f5f5f5] text-[#888] hover:text-[#1a1a1a]"
          title="Развернуть план"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <div className="mt-2 text-[10px] text-[#aaa] writing-vertical">План</div>
      </div>
    );
  }

  return (
    <aside className="w-[280px] h-full min-h-0 bg-white border-l border-[#ebebeb] flex flex-col shrink-0">
      <div className="h-[52px] px-4 flex items-center justify-between border-b border-[#ebebeb]">
        <span className="text-[14px] font-semibold text-[#1a1a1a]">Учебный план</span>
        <button
          onClick={onToggleCollapse}
          className="p-1.5 rounded-md hover:bg-[#f5f5f5] text-[#888] hover:text-[#1a1a1a]"
          title="Свернуть план"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      </div>

      <div className="px-4 py-3 border-b border-[#f4f4f4]">
        <div className="text-[11px] text-[#888]">Цель</div>
        <div className="text-[13px] text-[#1a1a1a] mt-0.5 break-words">{roadmap.goal}</div>
        {roadmap.cefrLevel && (
          <div className="text-[11px] text-[#888] mt-1">Текущий уровень: {roadmap.cefrLevel}</div>
        )}
        <div className="text-[11px] text-[#aaa] mt-1">
          {completedCount}/{totalCount} завершено
        </div>
      </div>

      <div className="px-4 py-2 border-b border-[#f4f4f4]">
        <div className="h-1 bg-[#f0f0f0] rounded-full">
          <div
            className="h-1 bg-[#7c6ee6] rounded-full transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-2">
        {[...roadmap.units]
          .sort((a, b) => a.order - b.order)
          .map((unit) => (
            <RoadmapUnitItem
              key={unit.id}
              unit={unit}
              isActive={unit.id === activeUnitId}
              onAdvanceFromIntro={unit.id === activeUnitId ? onAdvanceFromIntro : undefined}
              onAdvanceLesson={unit.id === activeUnitId ? onAdvanceLesson : undefined}
              onRetryUnit={unit.id === activeUnitId ? onRetryUnit : undefined}
            />
          ))}
      </div>
    </aside>
  );
}
