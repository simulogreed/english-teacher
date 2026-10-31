interface SectionBreakProps {
  section: string;
  onStart: () => void;
}

export function SectionBreak({ section, onStart }: SectionBreakProps) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center p-8 bg-white">
      <div className="max-w-md w-full text-center">
        <div className="text-[10px] text-[#7A7570] font-mono tracking-wider uppercase mb-4">
          Section 2 of 4
        </div>
        <h2 className="text-[28px] font-semibold font-serif mb-3">{section}</h2>
        <p className="text-[14px] text-[#7A7570] mb-8 leading-relaxed">
          In this section, you will listen to{" "}
          {section === "Listening" ? "a lecture and a conversation" : "audio recordings"} and answer
          questions based on what you hear.
        </p>
        <button
          onClick={onStart}
          className="px-8 py-3 bg-[#1a1a18] text-white rounded-xl text-[15px] font-medium hover:bg-[#333]"
        >
          Begin Listening Section →
        </button>
      </div>
    </div>
  );
}
