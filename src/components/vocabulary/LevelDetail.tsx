import { useState } from "react";
import type { VocabEntryWithProgress } from "@/types/vocabulary";

function getPosStyle(pos: string): string {
  const lower = pos.toLowerCase();
  if (lower.includes("n.") || lower === "noun" || lower === "n")
    return "bg-[#eef3fa] text-[#4a6fa5]";
  if (lower.includes("v.") || lower === "verb" || lower === "v" || lower.includes("modal"))
    return "bg-[#f0faf4] text-[#2d7a4f]";
  if (lower.includes("adj.") || lower === "adj" || lower === "adjective")
    return "bg-[#fffbf0] text-[#92660a]";
  if (lower.includes("adv.") || lower === "adv" || lower === "adverb")
    return "bg-[#fdf5ec] text-[#c97a3a]";
  if (
    lower.includes("prep") ||
    lower.includes("conj") ||
    lower.includes("det.") ||
    lower.includes("pron.")
  )
    return "bg-[#f3f0f9] text-[#6b5b95]";
  return "bg-[#f3f0f9] text-[#6b5b95]";
}

interface LevelDetailProps {
  level: string;
  words: VocabEntryWithProgress[];
  selectedWord: VocabEntryWithProgress | null;
  onSelectWord: (word: VocabEntryWithProgress | null) => void;
  onStartPractice?: () => void;
}

export function LevelDetail({
  words,
  selectedWord,
  onSelectWord,
  onStartPractice,
}: LevelDetailProps) {
  const [filter, setFilter] = useState("");

  const filtered = filter
    ? words.filter(
        (w) =>
          w.word.toLowerCase().includes(filter.toLowerCase()) ||
          (w.translation ?? "").toLowerCase().includes(filter.toLowerCase()),
      )
    : words;

  return (
    <div className="flex-1 min-h-0 flex flex-row gap-4 p-4">
      {/* Word List */}
      <div className="w-[300px] shrink-0 bg-white border border-[#e5e5e3] rounded-xl overflow-hidden flex flex-col min-h-0 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
        <div className="px-4 py-3 border-b border-[#ebebeb] bg-[#f7f7f6] flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#a0a09b] uppercase tracking-[0.08em]">
            {filtered.length} Words
          </span>
          {onStartPractice && (
            <button
              onClick={onStartPractice}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1a1a18] text-white text-[10px] font-semibold hover:bg-[#333] transition-colors"
            >
              <span>🎮</span>
              <span>Practice</span>
            </button>
          )}
        </div>
        <div className="px-3 py-2 border-b border-[#ebebeb]">
          <input
            type="text"
            placeholder="Filter words..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="w-full px-3 py-2 bg-white border border-[#e5e5e3] rounded-lg text-[12px] outline-none focus:border-[#d5d5d3] transition-colors"
          />
        </div>
        <div className="flex-1 overflow-y-auto min-h-0">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-[12px] text-[#a0a09b]">No words found</div>
          ) : (
            filtered.map((w) => {
              const isActive = selectedWord?.word === w.word;
              return (
                <button
                  key={w.id}
                  onClick={() => onSelectWord(w)}
                  className={`w-full px-4 py-2.5 border-b border-[#f0f0f0] flex items-center justify-between gap-2 text-left transition-colors ${isActive ? "bg-[#f7f7f6] border-l-2 border-l-[#1a1a1a]" : "hover:bg-[#fafafa]"}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${isActive ? "bg-[#f0f0ef] text-[#1a1a18]" : "bg-[#f7f7f6] text-[#a0a09b]"} uppercase tracking-[0.05em] shrink-0`}
                    >
                      {w.pos}
                    </span>
                    <span className="text-[13px] font-medium text-[#1a1a18] truncate">
                      {w.word}
                    </span>
                  </div>
                  <span className="text-[12px] text-[#a0a09b] truncate text-right flex-1">
                    {w.translation}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Word Detail */}
      <div className="flex-1 min-w-0 bg-white border border-[#e5e5e3] rounded-xl overflow-hidden flex flex-col min-h-0 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
        {!selectedWord ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-[#a0a09b]">
            <svg
              width="40"
              height="40"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#d5d5d3"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            <p className="text-[13px] text-center leading-relaxed">
              Select a word from the list
              <br />
              to see its details
            </p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-6">
            {/* Header */}
            <div className="flex items-start justify-between mb-6 pb-6 border-b border-[#ebebeb]">
              <div>
                <h2 className="text-[32px] font-bold tracking-[-0.02em] text-[#1a1a18] leading-none mb-2">
                  {selectedWord.word}
                </h2>
                <div className="font-mono text-[13px] text-[#4a6fa5] tracking-[0.03em] mb-1.5">
                  {selectedWord.phonetic}
                </div>
                <div className="text-[16px] text-[#6b6b67]">{selectedWord.translation}</div>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  className="w-10 h-10 rounded-[11px] bg-[#f7f7f6] border border-[#e5e5e3] flex items-center justify-center text-[14px] hover:bg-[#eef3fa] hover:border-[#d5d5d3] transition-colors"
                  title="Listen"
                >
                  🔊
                </button>
                <button
                  className={`w-10 h-10 rounded-[11px] bg-[#f7f7f6] border border-[#e5e5e3] flex items-center justify-center text-[14px] hover:bg-[#fffbf0] hover:border-[#d5d5d3] transition-colors ${selectedWord.isFavorite ? "text-[#c97a3a]" : ""}`}
                  title="Favourite"
                >
                  ★
                </button>
              </div>
            </div>

            {/* POS Tag */}
            <span
              className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold font-mono tracking-[0.05em] uppercase mb-5 ${getPosStyle(selectedWord.pos)}`}
            >
              {selectedWord.pos}
            </span>

            {/* Definition */}
            <div className="mb-5">
              <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#a0a09b] mb-2">
                Definition
              </div>
              <p className="text-[13px] text-[#6b6b67] leading-[1.65]">{selectedWord.definition}</p>
            </div>

            {/* Examples */}
            <div className="mb-5">
              <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#a0a09b] mb-2">
                Examples
              </div>
              <div className="flex flex-col gap-2">
                {selectedWord.examples?.map((ex, i) => (
                  <div
                    key={i}
                    className="bg-[#f7f7f6] rounded-lg p-3.5 border-l-2 border-[#d5d5d3]"
                  >
                    <div
                      className="text-[12px] text-[#1a1a18] leading-[1.5] mb-1"
                      dangerouslySetInnerHTML={{ __html: ex.en }}
                    />
                    <div className="text-[11px] text-[#a0a09b] leading-[1.4]">{ex.ru}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Synonyms */}
            <div className="mb-5">
              <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#a0a09b] mb-2">
                Synonyms
              </div>
              <div className="flex gap-1.5 flex-wrap">
                {selectedWord.synonyms?.map((s) => (
                  <span
                    key={s}
                    className="text-[11px] px-2.5 py-1 bg-[#f7f7f6] border border-[#e5e5e3] rounded-full text-[#6b6b67]"
                  >
                    {s}
                  </span>
                ))}
              </div>
            </div>

            {/* Mastery */}
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#a0a09b] mb-2">
                Mastery Level
              </div>
              <div className="flex gap-1">
                {Array.from({ length: 5 }, (_, i) => (
                  <div
                    key={i}
                    className={`flex-1 h-1.5 rounded-full ${i < selectedWord.mastery ? "bg-[#1a1a1a]" : "bg-[#eeeeec]"}`}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
