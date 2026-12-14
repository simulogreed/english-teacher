interface LessonLabelProps {
  color: "blue" | "green" | "purple" | "pink";
  text: string;
}

const colorMap = {
  blue: {
    text: "text-[#5b9cf6]",
    icon: (
      <svg
        viewBox="0 0 12 12"
        className="w-3 h-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <rect x="1" y="1" width="10" height="10" rx="2" />
        <line x1="3.5" y1="4" x2="8.5" y2="4" />
        <line x1="3.5" y1="6.5" x2="7" y2="6.5" />
      </svg>
    ),
  },
  green: {
    text: "text-[#52b788]",
    icon: (
      <svg
        viewBox="0 0 12 12"
        className="w-3 h-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      >
        <path d="M2 2h5l3 3v5H2z" />
        <line x1="4" y1="6" x2="8" y2="6" />
        <line x1="4" y1="8" x2="7" y2="8" />
      </svg>
    ),
  },
  pink: {
    text: "text-[#b04b7a]",
    icon: (
      <svg
        viewBox="0 0 12 12"
        className="w-3 h-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <path d="M2.5 5A2.5 2.5 0 0 1 5 2.5h2A2.5 2.5 0 0 1 9.5 5v2A2.5 2.5 0 0 1 7 9.5H5A2.5 2.5 0 0 1 2.5 7V5z" />
        <path d="M3 12l1.5-2.5M9 12L7.5 9.5" strokeLinecap="round" />
      </svg>
    ),
  },
  purple: {
    text: "text-[#8b6fe8]",
    icon: (
      <svg
        viewBox="0 0 12 12"
        className="w-3 h-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <circle cx="6" cy="6" r="5" />
        <path d="M4.5 4.5a1.5 1.5 0 0 1 3 .5c0 1-1.5 1.5-1.5 2.5" />
      </svg>
    ),
  },
};

export function LessonLabel({ color, text }: LessonLabelProps) {
  const { text: textColor, icon } = colorMap[color];

  return (
    <div
      className={`text-[10px] font-semibold tracking-[0.08em] uppercase mb-2.5 flex items-center gap-1.5 ${textColor}`}
    >
      {icon}
      {text}
    </div>
  );
}
