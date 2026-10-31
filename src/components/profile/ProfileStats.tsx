import type { ProfileStats as ProfileStatsType } from "@/types/student-profile";

interface ProfileStatsProps {
  stats: ProfileStatsType;
  /**
   * Слов в активном запасе (F6): строки прогресса с mastery > 0.
   * null — ещё считается, "error" — подсчёт упал (плитка это различает).
   */
  activeVocabCount?: number | "error" | null;
}

const TILE = "bg-secondary rounded-lg px-4 py-3";
const VALUE = "text-[20px] font-medium text-foreground mt-1";
const LABEL = "text-sm text-foreground mt-0.5";

export function ProfileStats({ stats, activeVocabCount = null }: ProfileStatsProps) {
  return (
    <div className="grid grid-cols-4 gap-2">
      <div className={TILE}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-accent"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
        <div className={VALUE}>{stats.totalHours}h</div>
        <div className={LABEL}>Total lessons</div>
      </div>
      <div className={TILE}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-accent"
          aria-hidden="true"
        >
          <path d="M4 5h16M4 10h16M4 15h10M4 20h7" />
        </svg>
        <div className={VALUE}>{stats.vocabularySize.toLocaleString()}</div>
        <div className={LABEL}>Words in dictionary</div>
      </div>
      <div className={TILE}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-model-icon"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <circle cx="12" cy="12" r="6" />
          <circle cx="12" cy="12" r="2" />
        </svg>
        <div className={VALUE}>{stats.accuracy}%</div>
        <div className={LABEL}>Accuracy</div>
      </div>
      <div className={TILE}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-model-icon"
          aria-hidden="true"
        >
          <path d="M3 17l6-6l4 4l8-8" />
          <path d="M17 3h4v4" />
        </svg>
        <div className={VALUE}>{stats.levelGrowth}</div>
        <div className={LABEL}>{stats.growthPeriod}</div>
      </div>
      {/* F6: слова, которые ученик реально повторяет (SM-2), а не весь словарь. */}
      <div className={`${TILE} col-span-4`}>
        <div className={VALUE}>
          {typeof activeVocabCount === "number" ? activeVocabCount.toLocaleString() : "—"}
        </div>
        <div className={LABEL}>
          Words in active vocabulary
          {activeVocabCount === 0 && " — none yet: save words from a chat to start"}
          {activeVocabCount === "error" && " — failed to load, reopen the profile to retry"}
        </div>
      </div>
    </div>
  );
}
