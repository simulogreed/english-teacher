interface ChatHeaderProps {
  onToggleSidebar?: () => void;
}

export function ChatHeader({ onToggleSidebar }: ChatHeaderProps) {
  return (
    <div className="h-[52px] flex items-center px-4 border-b border-[#ebebeb] gap-3 bg-white shrink-0">
      {onToggleSidebar && (
        <button
          onClick={onToggleSidebar}
          className="w-8 h-8 bg-transparent border border-[#ebebeb] rounded-lg cursor-pointer flex items-center justify-center text-[#6b6b67] hover:bg-[#f5f5f5] transition-colors shrink-0"
          title="Toggle sidebar"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M9 3v18" />
          </svg>
        </button>
      )}
      <div className="flex items-center gap-2 flex-1">
        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#a8c4f5] via-[#8baee8] to-[#c4a8f5] shrink-0" />
        <div className="text-sm font-medium text-[#1a1a1a] flex items-center gap-1">
          English Teacher
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <polyline points="2,4 6.5,8.5 11,4" stroke="#aaa" strokeWidth="2" />
          </svg>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="w-8 h-8 flex items-center justify-center text-[#bbb] cursor-pointer">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
            <path
              d="M6.5 9.5a3.5 3.5 0 0 0 5 0l2-2a3.5 3.5 0 0 0-5-5L7.5 3.5"
              stroke="currentColor"
              strokeWidth="1.8"
            />
            <path
              d="M9.5 6.5a3.5 3.5 0 0 0-5 0l-2 2a3.5 3.5 0 0 0 5 5L8.5 12.5"
              stroke="currentColor"
              strokeWidth="1.8"
            />
          </svg>
        </div>
        <button className="border border-[#e2e2e2] bg-white rounded-lg py-1.5 px-3 text-sm text-[#333] cursor-pointer font-inherit">
          Edit
        </button>
        <button className="border-none bg-[#1a1a1a] rounded-lg py-1.5 px-3 text-sm text-white cursor-pointer font-inherit">
          Publish agent
        </button>
      </div>
    </div>
  );
}
