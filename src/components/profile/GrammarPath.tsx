import { useState, useRef, useCallback } from "react";
import type { GrammarLevel, GrammarTopic } from "@/types/student-profile";

interface GrammarPathProps {
  levels: GrammarLevel[];
}

const dotStyles: Record<string, string> = {
  done: "bg-[#1D9E75]",
  current: "bg-[#378ADD] outline outline-[3px] outline-[#B5D4F4]",
  upcoming: "bg-[#d4d4d4]",
};

const badgeStyles: Record<string, { bg: string; color: string }> = {
  done: { bg: "#EAF3DE", color: "#27500A" },
  prog: { bg: "#FAEEDA", color: "#633806" },
  none: { bg: "#f5f5f5", color: "#a0a09b" },
};

const badgeLabels: Record<string, string> = {
  done: "Mastered",
  prog: "In progress",
  none: "Not started",
};

function TopicCard({
  topic,
  onStudyTopic,
}: {
  topic: GrammarTopic;
  onStudyTopic?: (topicName: string) => void;
}) {
  const badge = badgeStyles[topic.status];
  const hasTags = topic.strong.length > 0 || topic.weak.length > 0 || topic.tip.length > 0;

  return (
    <div className="bg-white border border-[#ebebeb] rounded-[10px] px-3 py-2.5">
      <div className="flex items-start gap-2 mb-[5px]">
        <span className="text-[13px] font-medium text-[#1a1a1a] flex-1 leading-[1.4]">
          {topic.name}
        </span>
        <span
          className="text-[10px] px-2 py-[2px] rounded-full whitespace-nowrap flex items-center gap-[3px] shrink-0"
          style={{ background: badge.bg, color: badge.color }}
        >
          {topic.status === "done" ? (
            <svg
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20 6L9 17l-5-5" />
            </svg>
          ) : topic.status === "prog" ? (
            <svg
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 3" />
            </svg>
          ) : (
            <svg
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 12h14" />
            </svg>
          )}
          {badgeLabels[topic.status]}
        </span>
      </div>
      {topic.description && (
        <p className="text-[12px] text-[#6b6b67] leading-[1.5]">{topic.description}</p>
      )}
      {topic.comment && (
        <p className="text-[11px] text-[#8a8a85] leading-[1.45] mt-1">{topic.comment}</p>
      )}
      {topic.status !== "done" && onStudyTopic && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onStudyTopic(topic.name);
          }}
          className="mt-[6px] text-[11px] font-medium px-2.5 py-[4px] rounded-lg bg-[#1a1a1a] text-white hover:opacity-80 transition-opacity inline-flex items-center gap-1 cursor-pointer"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
          </svg>
          Изучить
        </button>
      )}
      {hasTags && (
        <div className="flex gap-1 flex-wrap mt-[6px]">
          {topic.strong.map((s) => (
            <span
              key={s}
              className="text-[10px] px-[7px] py-[2px] rounded-full bg-[#EAF3DE] text-[#3B6D11] inline-flex items-center gap-0.5"
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M7 11.5L12 6l.5 6.5L17 7" />
                <path d="M10 21l2-6 2 6" />
              </svg>
              {s}
            </span>
          ))}
          {topic.weak.map((w) => (
            <span
              key={w}
              className="text-[10px] px-[7px] py-[2px] rounded-full bg-[#FCEBEB] text-[#A32D2D] inline-flex items-center gap-0.5"
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01" />
              </svg>
              {w}
            </span>
          ))}
          {topic.tip.map((t) => (
            <span
              key={t}
              className="text-[10px] px-[7px] py-[2px] rounded-full bg-[#E6F1FB] text-[#185FA5] inline-flex items-center gap-0.5"
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z" />
              </svg>
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function LevelBlock({
  level,
  isExpanded,
  onToggle,
  onStudyTopic,
}: {
  level: GrammarLevel;
  isExpanded: boolean;
  onToggle: () => void;
  onStudyTopic?: (topicName: string) => void;
}) {
  const contentRef = useRef<HTMLDivElement>(null);

  return (
    <>
      <div
        className="flex items-center gap-2 py-1.5 pl-2.5 cursor-pointer select-none"
        onClick={onToggle}
      >
        <span
          className="text-[11px] font-medium px-[10px] py-[3px] rounded-full"
          style={{ background: level.tagBg, color: level.tagColor }}
        >
          {level.code}
        </span>
        <span className="text-[13px] font-medium text-[#1a1a1a] flex-1">{level.name}</span>
        <span className="text-[12px] text-[#6b6b67]">
          {level.done}/{level.total}
        </span>
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#a0a09b"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </div>

      <div
        className="overflow-hidden transition-[max-height] duration-300 ease-in-out"
        style={{
          maxHeight: isExpanded
            ? contentRef.current
              ? `${contentRef.current.scrollHeight}px`
              : "2000px"
            : "0px",
        }}
      >
        <div ref={contentRef} className="pb-3 pl-2.5">
          {level.topics.length > 0 ? (
            <div className="flex flex-col gap-[5px]">
              {level.topics.map((topic) => (
                <TopicCard key={topic.name} topic={topic} onStudyTopic={onStudyTopic} />
              ))}
            </div>
          ) : (
            <div className="bg-[#f5f5f5] rounded-lg px-3 py-2.5 text-[12px] text-[#a0a09b] flex items-center gap-1.5">
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <path d="M12 16v-4M12 8h.01" />
              </svg>
              Not started yet — {level.total} topics ahead
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export function GrammarPath({
  levels,
  onStudyTopic,
}: GrammarPathProps & { onStudyTopic?: (topicName: string) => void }) {
  const [expandedSet, setExpandedSet] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    const current = levels.find((l) => l.state === "current");
    if (current) initial.add(current.id);
    return initial;
  });

  const toggle = useCallback((id: string) => {
    setExpandedSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  return (
    <div className="bg-white border border-[#ebebeb] rounded-2xl p-5">
      <div className="text-[11px] text-[#a0a09b] tracking-[0.07em] font-medium mb-0.5">
        GRAMMAR PATH
      </div>
      <div className="flex flex-col mt-1">
        {levels.map((level, i) => (
          <div key={level.id} className="flex">
            <div className="w-9 flex flex-col items-center shrink-0 pt-2">
              <div className={`w-3 h-3 rounded-full shrink-0 z-[2] ${dotStyles[level.state]}`} />
              {i < levels.length - 1 && (
                <div
                  className="flex-1 w-[1.5px] min-h-4"
                  style={{
                    background:
                      "repeating-linear-gradient(to bottom, #d4d4d4 0, #d4d4d4 4px, transparent 4px, transparent 9px)",
                  }}
                />
              )}
            </div>
            <div className="flex-1 flex flex-col">
              <LevelBlock
                level={level}
                isExpanded={expandedSet.has(level.id)}
                onToggle={() => toggle(level.id)}
                onStudyTopic={onStudyTopic}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
