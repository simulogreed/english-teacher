import type { WeeklyDay } from "@/types/student-profile";

interface WeeklyActivityProps {
  days: WeeklyDay[];
  done: number;
  total: number;
}

const statusStyles: Record<string, string> = {
  done: "bg-[#B5D4F4]",
  today: "bg-[#378ADD]",
  missed: "bg-[#f5f5f5] border border-[#ebebeb]",
  future: "bg-[#f5f5f5] opacity-45",
};

export function WeeklyActivity({ days, done, total }: WeeklyActivityProps) {
  return (
    <div className="bg-white border border-[#ebebeb] rounded-2xl p-5">
      <div className="text-[11px] text-[#a0a09b] tracking-[0.07em] font-medium mb-2.5">
        WEEKLY ACTIVITY · {done} of {total} days
      </div>
      <div className="flex gap-[5px]">
        {days.map((day) => (
          <div key={day.label} className="flex flex-col items-center gap-1 flex-1">
            <div className={`w-full aspect-square rounded-[7px] ${statusStyles[day.status]}`} />
            <span className="text-[10px] text-[#a0a09b]">{day.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
