interface RoleplayHeaderProps {
  sceneName: string;
  onExit: () => void;
}

export function RoleplayHeader({ sceneName, onExit }: RoleplayHeaderProps) {
  return (
    <div className="flex items-center px-4 py-3 border-b border-[#e8efec] gap-2.5 bg-white">
      <div className="flex items-center gap-2 flex-1">
        <button
          className="w-[27px] h-[27px] rounded-full bg-[#f5f5f5] border-none cursor-pointer flex items-center justify-center shrink-0"
          onClick={onExit}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            stroke="#666"
            strokeWidth="2.5"
          >
            <polyline points="7,1 3,5 7,9" />
          </svg>
        </button>
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#1D9E75] shrink-0" />
          <div>
            <div className="text-[14px] font-medium text-[#1a1a1a]">{sceneName}</div>
            <div className="text-[11px] text-[#0F6E56] font-medium">Roleplay активен</div>
          </div>
        </div>
      </div>
      <button
        className="border border-[#e0dada] bg-[#fff5f5] rounded-lg px-3 py-1.5 text-[12px] text-[#a33a2e] cursor-pointer font-medium"
        onClick={onExit}
      >
        Завершить сцену
      </button>
    </div>
  );
}
