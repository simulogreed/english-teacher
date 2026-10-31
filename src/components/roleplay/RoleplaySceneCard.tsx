import type { RoleplayScene } from "@/types/roleplay";
import { useRoleplay } from "@/contexts/RoleplayContext";

interface RoleplaySceneCardProps {
  scene: RoleplayScene;
}

export function RoleplaySceneCard({ scene }: RoleplaySceneCardProps) {
  const { enterScene, sessions } = useRoleplay();
  const session = sessions.get(scene.id);
  const isCompleted = session?.isCompleted ?? false;

  return (
    <div className="max-w-[460px] bg-[#fafafa] border border-[#eee] rounded-[4px_14px_14px_14px] overflow-hidden">
      <div className="bg-[#f0f8f5] px-4 pt-3.5 pb-3 border-b border-[#e4f0eb]">
        <div className="text-[10px] font-semibold tracking-wider text-[#0F6E56] uppercase flex items-center gap-1.5 mb-2">
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="6" cy="6" r="5" />
            <polyline points="6,3 6,6 8,7.5" />
          </svg>
          Ролевая игра — Сцена
        </div>
        <div className="text-[15px] font-semibold text-[#1a1a1a] mb-1">{scene.title}</div>
        <div className="text-[12.5px] text-[#888] leading-snug">{scene.subtitle}</div>
      </div>

      <div className="px-4 py-3.5">
        <div className="flex gap-2 flex-wrap mb-3.5">
          <div className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-medium bg-[#fef6e8] text-[#854F0B]">
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M6 1a3.5 3.5 0 0 1 3.5 3.5C9.5 7.5 6 11 6 11S2.5 7.5 2.5 4.5A3.5 3.5 0 0 1 6 1z" />
              <circle cx="6" cy="4.5" r="1.2" />
            </svg>
            {scene.location}
          </div>
          <div className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-medium bg-[#e8f4f0] text-[#0F6E56]">
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="6" cy="6" r="4.5" />
              <circle cx="6" cy="6" r="2" />
            </svg>
            {scene.goal}
          </div>
          <div className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-medium bg-[#edf2fb] text-[#185FA5]">
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <rect x="1" y="8" width="2" height="3" />
              <rect x="4.5" y="5" width="2" height="6" />
              <rect x="8" y="2" width="2" height="9" />
            </svg>
            {scene.level}
          </div>
        </div>

        <div className="flex items-center gap-2.5 p-2.5 bg-white border border-[#eee] rounded-[10px] mb-3.5">
          <div className="w-9 h-9 rounded-full bg-[#dbeafe] flex items-center justify-center text-[11px] font-semibold text-[#185FA5] shrink-0">
            {scene.character.initials}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-medium text-[#1a1a1a]">{scene.character.name}</div>
            <div className="text-[11.5px] text-[#888] mt-0.5">{scene.character.role}</div>
          </div>
          <div className="text-[10px] bg-[#e8f4f0] text-[#0F6E56] rounded-md px-2 py-0.5 whitespace-nowrap">
            AI Persona
          </div>
        </div>

        {isCompleted ? (
          <button
            className="w-full bg-[#f0f0f0] text-[#888] border-none rounded-[10px] py-2.5 text-[13.5px] font-medium cursor-pointer flex items-center justify-center gap-1.5"
            onClick={() => enterScene(scene)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="7" cy="7" r="6" />
              <polyline points="5,7 6.5,8.5 9,5.5" />
            </svg>
            Сценарий пройдён ({session?.score}/100) — Посмотреть
          </button>
        ) : (
          <button
            className="w-full bg-[#1a1a1a] text-white border-none rounded-[10px] py-2.5 text-[13.5px] font-medium cursor-pointer flex items-center justify-center gap-1.5 hover:bg-[#333] transition-colors"
            onClick={() => enterScene(scene)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M5 2H3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V9" />
              <polyline points="8,1 13,1 13,6" />
              <line x1="13" y1="1" x2="7" y2="7" />
            </svg>
            Войти в сцену
          </button>
        )}
      </div>
    </div>
  );
}
