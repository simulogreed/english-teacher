interface RoleplayInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  isLoading: boolean;
  disabled: boolean;
}

export function RoleplayInput({
  value,
  onChange,
  onSend,
  isLoading,
  disabled,
}: RoleplayInputProps) {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !disabled) {
      e.preventDefault();
      onSend();
    }
  };

  return (
    <div className="mx-3.5 mb-3.5 border border-[#dbe9e4] rounded-2xl overflow-hidden">
      <div className="bg-[#f4f9f6] px-3.5 py-2.5 flex items-center gap-2 border-b border-[#e6eeeb]">
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          stroke="#0F6E56"
          strokeWidth="1.8"
        >
          <path d="M7 1a4.5 4.5 0 0 1 4.5 4.5C11.5 8.5 7 13 7 13S2.5 8.5 2.5 5.5A4.5 4.5 0 0 1 7 1z" />
          <circle cx="7" cy="5.5" r="1.5" />
        </svg>
        <span className="text-[12px] text-[#0F6E56] font-medium flex-1">
          {disabled ? "Сценарий завершён" : "Отвечай на английском в роли собеседника"}
        </span>
        {!disabled && !isLoading && (
          <div className="flex items-center gap-1 text-[11.5px] text-[#888]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#1D9E75] animate-pulse" />
            Roleplay активен
          </div>
        )}
        {isLoading && (
          <div className="flex items-center gap-1 text-[11.5px] text-[#888]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#d97740] animate-pulse" />
            Думает...
          </div>
        )}
      </div>
      <div className="bg-white px-4 pt-3 pb-2">
        <textarea
          rows={2}
          placeholder={disabled ? "Сценарий завершён" : "Type your response in English..."}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          className="w-full border-none outline-none text-[14px] text-[#1a1a1a] resize-none bg-transparent leading-relaxed min-h-[22px] disabled:text-[#bbb] disabled:cursor-not-allowed"
        />
      </div>
      <div className="bg-white px-3 py-2.5 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 border border-[#d5e8e2] rounded-lg px-2.5 py-1.5 text-[11.5px] text-[#0F6E56]">
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              stroke="#0F6E56"
              strokeWidth="1.8"
            >
              <circle cx="6" cy="6" r="4.5" />
              <circle cx="6" cy="6" r="1.8" />
            </svg>
            Подсказки
          </div>
        </div>
        <button
          onClick={onSend}
          disabled={disabled || isLoading || !value.trim()}
          className="flex items-stretch bg-[#0F6E56] rounded-[10px] overflow-hidden cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <div className="flex items-center gap-1.5 px-3 py-[7px] text-white text-[13px] font-medium">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="#fff">
              <path d="M14 2 L2 8 L7 8 L7 14 Z" stroke="none" />
            </svg>
            Reply
          </div>
        </button>
      </div>
    </div>
  );
}
