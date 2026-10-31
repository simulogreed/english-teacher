import type { RoleplayMessage } from "@/types/roleplay";

interface RoleplayMessageBubbleProps {
  message: RoleplayMessage;
  characterInitials: string;
}

export function RoleplayMessageBubble({ message, characterInitials }: RoleplayMessageBubbleProps) {
  const isUser = message.role === "user";

  return (
    <div className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
      <div className="text-[11px] text-[#b8b8b8] mb-1 flex items-center gap-1.5">
        {!isUser && (
          <div className="w-4 h-4 rounded-full bg-[#d5e8f7] flex items-center justify-center text-[7px] font-semibold text-[#185FA5] shrink-0">
            {characterInitials}
          </div>
        )}
        {isUser ? "You" : characterInitials} &nbsp;•&nbsp; сейчас
      </div>
      {isUser ? (
        <div className="bg-[#f0f0ed] rounded-[14px_14px_3px_14px] py-2.5 px-3.5 text-[13.5px] text-[#1a1a1a] leading-relaxed max-w-[340px]">
          {message.text}
        </div>
      ) : (
        <div className="bg-white border border-[#e6eeeb] rounded-[4px_14px_14px_14px] py-3 px-4 text-[13.5px] text-[#1a1a1a] leading-relaxed max-w-[420px] border-l-[3px] border-l-[#5DCAA5]">
          {message.text}
        </div>
      )}
    </div>
  );
}
