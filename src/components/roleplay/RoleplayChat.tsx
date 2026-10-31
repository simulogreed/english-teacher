import { useState, useCallback, useRef, useEffect } from "react";
import { useRoleplay } from "@/contexts/RoleplayContext";
import { useRoleplayChat } from "@/hooks/useRoleplayChat";
import { useModelContext } from "@/contexts/ModelContext";
import { RoleplayHeader } from "./RoleplayHeader";
import { RoleplaySceneBar } from "./RoleplaySceneBar";
import { RoleplayCharacterBanner } from "./RoleplayCharacterBanner";
import { RoleplayMessageBubble } from "./RoleplayMessageBubble";
import { RoleplayTipCard } from "./RoleplayTipCard";
import { RoleplayInput } from "./RoleplayInput";
import { RoleplayCompletionMessage } from "./RoleplayCompletionMessage";

export function RoleplayChat() {
  const { exitScene } = useRoleplay();
  const { selectedModelId } = useModelContext();
  const { scene, messages, isLoading, error, isCompleted, completionData, sendMessage } =
    useRoleplayChat(selectedModelId);

  const [input, setInput] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const [previousLength, setPreviousLength] = useState(0);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, []);

  useEffect(() => {
    if (messages.length > previousLength && containerRef.current) {
      containerRef.current.scrollTo({
        top: containerRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
    setPreviousLength(messages.length);
  }, [messages.length, previousLength]);

  const handleSend = useCallback(async () => {
    if (!input.trim() || isLoading || isCompleted) return;
    const text = input.trim();
    setInput("");
    try {
      await sendMessage(text);
    } catch {
      // Запрос отклонён: возвращаем текст, чтобы его не потерять.
      setInput(text);
    }
  }, [input, isLoading, isCompleted, sendMessage]);

  if (!scene) return null;

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#fafaf8]">
      <RoleplayHeader sceneName={scene.title} onExit={exitScene} />
      <RoleplaySceneBar location={scene.location} goal={scene.goal} level={scene.level} />
      <RoleplayCharacterBanner character={scene.character} isCompleted={isCompleted} />

      <div
        ref={containerRef}
        className="flex-1 overflow-y-auto min-h-0 px-6 py-4 flex flex-col gap-3.5 bg-[#fafaf8]"
      >
        {messages.map((msg) => (
          <div key={msg.id} className="flex flex-col gap-1.5 shrink-0">
            <RoleplayMessageBubble message={msg} characterInitials={scene.character.initials} />
            {msg.tip && <RoleplayTipCard tip={msg.tip} />}
          </div>
        ))}

        {isCompleted && completionData && <RoleplayCompletionMessage data={completionData} />}
      </div>

      {error && (
        <div
          role="alert"
          className="mx-3.5 mb-2 rounded-lg border border-[#f3d4d4] bg-[#fdf5f5] px-3.5 py-2 text-[12.5px] leading-snug text-[#b03030]"
        >
          {error}
        </div>
      )}

      <RoleplayInput
        value={input}
        onChange={setInput}
        onSend={handleSend}
        isLoading={isLoading}
        disabled={isCompleted}
      />

      <div className="text-center py-2 px-4 text-[11px] text-[#c5c5c5]">
        Roleplay mode — practice your English in real conversations
      </div>
    </div>
  );
}
