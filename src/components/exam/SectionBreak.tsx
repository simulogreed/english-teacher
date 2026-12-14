interface SectionBreakProps {
  /** Название секции: Listening, Speaking или Writing. */
  section: string;
  /** Номер секции (1-4) — показывается в заголовке. */
  sectionNumber?: number;
  /** Всего секций в экзамене. */
  totalSections?: number;
  onStart: () => void;
}

/**
 * Заставка между секциями экзамена.
 *
 * Раньше здесь были зашиты «Section 2 of 4» и кнопка «Begin Listening
 * Section →» — для ВСЕХ секций, включая Speaking и Writing. Ученик
 * перед Speaking видел «Begin Listening Section», а номер всегда
 * был «2 of 4». Теперь номер и подпись кнопки соответствуют секции.
 */
export function SectionBreak({
  section,
  sectionNumber = 2,
  totalSections = 4,
  onStart,
}: SectionBreakProps) {
  const descriptions: Record<string, string> = {
    Listening:
      "you will listen to a lecture and a conversation and answer questions based on what you hear.",
    Speaking:
      "you will record spoken answers to four tasks and be scored on delivery, language use and topic development.",
    Writing:
      "you will write two essays — an integrated response and an academic discussion — and be scored on accuracy, completeness and organization.",
  };
  const description = descriptions[section] ?? "you will answer the questions in this section.";

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-8 bg-white">
      <div className="max-w-md w-full text-center">
        <div className="text-[10px] text-[#7A7570] font-mono tracking-wider uppercase mb-4">
          Section {sectionNumber} of {totalSections}
        </div>
        <h2 className="text-[28px] font-semibold font-serif mb-3">{section}</h2>
        <p className="text-[14px] text-[#7A7570] mb-8 leading-relaxed">
          In this section, {description}
        </p>
        <button
          onClick={onStart}
          className="px-8 py-3 bg-[#1a1a18] text-white rounded-xl text-[15px] font-medium hover:bg-[#333]"
        >
          Begin {section} Section →
        </button>
      </div>
    </div>
  );
}
