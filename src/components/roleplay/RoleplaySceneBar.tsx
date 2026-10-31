interface RoleplaySceneBarProps {
  location: string;
  goal: string;
  level: string;
}

export function RoleplaySceneBar({ location, goal, level }: RoleplaySceneBarProps) {
  return (
    <div className="bg-[#f0f8f5] border-b border-[#e0ede8] px-5 py-2.5 flex items-center gap-2 flex-wrap">
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium rounded-full px-2.5 py-1 bg-[#fef6e8] text-[#854F0B]">
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M6 1a3.5 3.5 0 0 1 3.5 3.5C9.5 7.5 6 11 6 11S2.5 7.5 2.5 4.5A3.5 3.5 0 0 1 6 1z" />
          <circle cx="6" cy="4.5" r="1.2" />
        </svg>
        {location}
      </div>
      <div className="w-px h-4 bg-[#dce8e4] shrink-0" />
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium rounded-full px-2.5 py-1 bg-[#e8f4f0] text-[#0F6E56]">
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle cx="6" cy="6" r="4.5" />
          <circle cx="6" cy="6" r="2" />
        </svg>
        Цель: {goal}
      </div>
      <div className="w-px h-4 bg-[#dce8e4] shrink-0" />
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium rounded-full px-2.5 py-1 bg-[#edf2fb] text-[#185FA5]">
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <rect x="1" y="8" width="2" height="3" />
          <rect x="4.5" y="5" width="2" height="6" />
          <rect x="8" y="2" width="2" height="9" />
        </svg>
        {level}
      </div>
    </div>
  );
}
