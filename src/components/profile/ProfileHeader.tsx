import type { ProfileCEFR } from "@/types/student-profile";

interface ProfileHeaderProps {
  name: string;
  initials: string;
  sinceDate: string;
  lessonsPerWeek: number;
  streakDays: number;
  /** Личный рекорд серии — high-water mark, не понижается при прерывании серии. */
  streakRecord: number;
  cefr: ProfileCEFR;
}

export function ProfileHeader({
  name,
  initials,
  sinceDate,
  lessonsPerWeek,
  streakDays,
  streakRecord,
  cefr,
}: ProfileHeaderProps) {
  return (
    <div className="bg-[#FAEEDA] border border-[#FAC775] rounded-2xl p-5">
      <div className="flex items-center gap-2.5 mb-4">
        <div className="w-12 h-12 rounded-full bg-[#FAC775] flex items-center justify-center font-medium text-[17px] text-[#412402] shrink-0">
          {initials}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[15px] font-medium text-[#412402]">{name}</div>
          <div className="text-[12px] text-[#854F0B] mt-0.5 flex items-center gap-0.5">
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0"
            >
              <rect x="4" y="5" width="16" height="16" rx="2" />
              <path d="M16 3v4M8 3v4M4 11h16" />
            </svg>
            Since {sinceDate} · {lessonsPerWeek} lessons per week
          </div>
        </div>
        <div className="flex flex-col items-end gap-[3px]">
          <div className="flex items-center gap-1.5">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#D85A30"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 12c2-2.96 0-7-1-8 0 3.038-1.773 4.741-3 6-1.226 1.26-2 3.24-2 5a6 6 0 1 0 12 0c0-1.532-1.056-3.94-2-5-1.786 3-2.791 3-4 2z" />
            </svg>
            <span className="text-[13px] font-medium text-[#412402]">{streakDays} day streak</span>
          </div>
          {/* Подпись под серией: личный рекорд показывается реальный.
              Раньше здесь была зашитая строка «Personal record!» — она
              показывалась ВСЕГДА, даже когда рекорд был 1 день, а сам
              streakRecord в UI не выводился нигде. */}
          <div className="text-[11px] text-[#854F0B]">
            {streakRecord > streakDays
              ? `Personal record: ${streakRecord} days`
              : "Personal record!"}
          </div>
        </div>
      </div>

      <div className="flex items-baseline gap-2.5 mb-3.5">
        <div className="flex flex-col items-center">
          <span className="text-[11px] text-[#854F0B] font-medium tracking-[0.05em]">CURRENT</span>
          <span className="text-[48px] font-medium text-[#412402] leading-[1.05]">
            {cefr.current}
          </span>
        </div>
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#BA7517"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="self-center"
        >
          <path d="M5 12h14M12 5l7 7-7 7" />
        </svg>
        <div className="flex flex-col items-center opacity-55">
          <span className="text-[11px] text-[#854F0B] font-medium tracking-[0.05em]">TARGET</span>
          <span className="text-[48px] font-medium text-[#412402] leading-[1.05]">
            {cefr.target}
          </span>
        </div>
        <div className="flex-1" />
        <div className="flex flex-col items-end gap-1">
          <div className="text-[12px] text-[#854F0B] font-medium">Progress for {cefr.current}</div>
          <div className="text-2xl font-medium text-[#412402]">{cefr.progress}%</div>
          <div className="w-[120px] h-[5px] bg-[#FAC775] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#BA7517] rounded-full"
              style={{ width: `${cefr.progress}%` }}
            />
          </div>
          <div className="text-[11px] text-[#854F0B]">
            {cefr.completedTopics} of {cefr.totalTopics} topics completed
          </div>
        </div>
      </div>
    </div>
  );
}
