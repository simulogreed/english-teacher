import type { RoleplayCharacter } from "@/types/roleplay";

interface RoleplayCharacterBannerProps {
  character: RoleplayCharacter;
  isCompleted?: boolean;
}

export function RoleplayCharacterBanner({ character, isCompleted }: RoleplayCharacterBannerProps) {
  return (
    <div className="mx-6 mt-4 flex items-center gap-3 bg-white border border-[#e6eeeb] rounded-xl px-3.5 py-3">
      <div className="w-[42px] h-[42px] rounded-full bg-[#d5e8f7] flex items-center justify-center text-[12px] font-semibold text-[#185FA5] shrink-0 border-2 border-[#b8d6ee]">
        {character.initials}
      </div>
      <div>
        <div className="text-[14px] font-semibold text-[#1a1a1a]">{character.name}</div>
        <div className="text-[12px] text-[#555] mt-0.5">{character.role}</div>
        <div className="text-[11.5px] text-[#0F6E56] mt-1 font-medium flex items-center gap-1">
          <span
            className={`w-[7px] h-[7px] rounded-full inline-block ${isCompleted ? "bg-[#999]" : "bg-[#1D9E75]"}`}
          />
          {isCompleted
            ? "Сценарий завершён"
            : "В роли · отвечает как " + character.role.split("·")[0].trim()}
        </div>
      </div>
    </div>
  );
}
