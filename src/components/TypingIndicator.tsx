import { useState, useEffect } from "react";

const PHRASES = [
  "Preparing your lesson...",
  "Thinking of grammar rules...",
  "Building vocabulary...",
  "Creating exercises...",
  "Choosing the right examples...",
  "Almost ready...",
];

export function TypingIndicator() {
  const [phraseIndex, setPhraseIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setPhraseIndex((prev) => (prev + 1) % PHRASES.length);
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="flex flex-col items-start max-w-3xl mx-auto w-full px-4">
      <div className="text-[11px] text-[#c0c0c0] mb-[5px]">English Teacher</div>
      <div className="flex items-center gap-2.5">
        <div className="flex gap-1">
          <span className="w-[6px] h-[6px] rounded-full bg-[#a0a0a0] animate-[pulse_1.4s_ease-in-out_infinite]" />
          <span className="w-[6px] h-[6px] rounded-full bg-[#a0a0a0] animate-[pulse_1.4s_ease-in-out_0.2s_infinite]" />
          <span className="w-[6px] h-[6px] rounded-full bg-[#a0a0a0] animate-[pulse_1.4s_ease-in-out_0.4s_infinite]" />
        </div>
        <span
          key={phraseIndex}
          className="text-[12px] text-[#999] animate-[fadeIn_0.3s_ease-in-out]"
        >
          {PHRASES[phraseIndex]}
        </span>
      </div>
    </div>
  );
}
