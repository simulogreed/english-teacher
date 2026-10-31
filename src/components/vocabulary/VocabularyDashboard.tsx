import { useState, useEffect, useCallback } from "react";
import type { VocabEntryWithProgress } from "@/types/vocabulary";
import { VocabularyStats } from "./VocabularyStats";
import { LevelProgressGrid } from "./LevelProgressGrid";
import { LevelDetail } from "./LevelDetail";
import { PracticeSession } from "./PracticeSession";
import { WordSearch } from "./WordSearch";
import {
  getDueVocabWords,
  getVocabLevelWords,
  getVocabOverview,
  fetchVocabGroups,
  LOCAL_USER_ID,
} from "@/lib/db";
import { logger } from "@/lib/logger";
import type { VocabGroup } from "@/types/vocabulary";

export const LEVEL_META: Record<string, { name: string; desc: string; total: number }> = {
  A1: { name: "Beginner", desc: "Basic vocabulary for everyday situations", total: 800 },
  A2: { name: "Elementary", desc: "Familiar topics and routine expressions", total: 1000 },
  B1: { name: "Intermediate", desc: "Main points of clear standard topics", total: 1200 },
  B2: {
    name: "Upper-Intermediate",
    desc: "Complex texts on concrete and abstract topics",
    total: 1500,
  },
  C1: { name: "Advanced", desc: "Flexible and effective use for social purposes", total: 2000 },
  C2: { name: "Proficiency", desc: "Precise and nuanced expression near-native", total: 2500 },
};

interface VocabularyDashboardProps {
  onClose: () => void;
}

export function VocabularyDashboard({ onClose }: VocabularyDashboardProps) {
  const [activeLevel, setActiveLevel] = useState<string | null>(null);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [selectedWord, setSelectedWord] = useState<VocabEntryWithProgress | null>(null);
  const [words, setWords] = useState<VocabEntryWithProgress[]>([]);
  const [isPracticeMode, setIsPracticeMode] = useState(false);
  const [isDuePractice, setIsDuePractice] = useState(false);
  /** Слова из глобального поиска, отправленные в тренировку (иначе currentWords уровня). */
  const [searchPracticeWords, setSearchPracticeWords] = useState<VocabEntryWithProgress[] | null>(
    null,
  );
  const [dueWords, setDueWords] = useState<VocabEntryWithProgress[]>([]);
  const [levelCounts, setLevelCounts] = useState<Record<string, number>>({});
  const [vocabPOSCounts, setVocabPOSCounts] = useState<Record<string, Record<string, number>>>({});
  const [levelProgress, setLevelProgress] = useState<
    Record<string, { total: number; studied: number }>
  >({});
  const [groupProgress, setGroupProgress] = useState<
    Record<string, { total: number; studied: number }>
  >({});
  const [groups, setGroups] = useState<VocabGroup[]>([]);
  const [stats, setStats] = useState({
    total: 0,
    mastered: 0,
    inProgress: 0,
    toReview: 0,
    addedThisWeek: 0,
    dueToday: 0,
  });

  useEffect(() => {
    (async () => {
      try {
        const [overview, vocabGroups] = await Promise.all([getVocabOverview(), fetchVocabGroups()]);
        const lc = Object.fromEntries(
          Object.entries(overview.levelProgress).map(([l, v]) => [l, v.total]),
        );
        setLevelCounts(lc);
        setVocabPOSCounts(overview.posCounts);
        setLevelProgress(overview.levelProgress);
        setGroupProgress(overview.groupProgress);
        setGroups(vocabGroups);
        setStats(overview.userStats);
      } catch (e) {
        logger.error("vocab", "Failed to load vocabulary data", e);
      }
    })();
  }, []);

  const handleOpenLevel = useCallback(async (level: string) => {
    setActiveLevel(level);
    setActiveGroup(null);
    setSelectedWord(null);
    try {
      const data = await getVocabLevelWords(LOCAL_USER_ID, level);
      setWords(data);
    } catch (e) {
      logger.error("vocab", "Failed to load vocabulary entries", e);
      setWords([]);
    }
  }, []);

  const handleOpenGroup = useCallback(
    async (groupName: string) => {
      setActiveGroup(groupName);
      setActiveLevel(null);
      setSelectedWord(null);
      try {
        const group = groups.find((g) => g.name === groupName);
        const level = group?.cefrLevel;
        const data = await getVocabLevelWords(LOCAL_USER_ID, level ?? "");
        setWords(data);
      } catch (e) {
        logger.error("vocab", "Failed to load vocabulary entries", e);
        setWords([]);
      }
    },
    [groups],
  );

  const handleCloseLevel = useCallback(() => {
    setActiveLevel(null);
    setActiveGroup(null);
    setSelectedWord(null);
    setWords([]);
    setIsPracticeMode(false);
    setIsDuePractice(false);
    setSearchPracticeWords(null);
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const [overview, vocabGroups] = await Promise.all([getVocabOverview(), fetchVocabGroups()]);
      setStats(overview.userStats);
      setLevelProgress(overview.levelProgress);
      setGroupProgress(overview.groupProgress);
      setGroups(vocabGroups);
      setLevelCounts(
        Object.fromEntries(Object.entries(overview.levelProgress).map(([l, v]) => [l, v.total])),
      );
      setVocabPOSCounts(overview.posCounts);
    } catch (e) {
      logger.error("vocab", "Failed to refresh vocabulary data", e);
    }
  }, []);

  /** Сессия повторения слов, которые due сегодня (SM-2), поверх всех уровней. */
  const handleStartDuePractice = useCallback(async () => {
    try {
      const due = await getDueVocabWords(LOCAL_USER_ID);
      if (due.length === 0) {
        await refreshStats();
        return;
      }
      setDueWords(due);
      setIsDuePractice(true);
      setIsPracticeMode(true);
    } catch (e) {
      logger.error("vocab", "Failed to load due words", e);
    }
  }, [refreshStats]);

  /** Слово из глобального поиска → его уровень с этим словом выбранным. */
  const handleOpenFoundWord = useCallback(async (entry: VocabEntryWithProgress) => {
    setActiveLevel(entry.cefrLevel);
    setActiveGroup(null);
    setSelectedWord(entry);
    try {
      const data = await getVocabLevelWords(LOCAL_USER_ID, entry.cefrLevel);
      setWords(data);
    } catch (e) {
      logger.error("vocab", "Failed to load vocabulary entries", e);
      setWords([]);
    }
  }, []);

  /** Тренировка слов, найденных глобальным поиском (SM-2 сессия). */
  const handleStartSearchPractice = useCallback((wordsToPractice: VocabEntryWithProgress[]) => {
    if (wordsToPractice.length === 0) return;
    setSearchPracticeWords(wordsToPractice);
    setIsDuePractice(false);
    setIsPracticeMode(true);
  }, []);

  const handleStopPractice = useCallback(() => {
    setIsPracticeMode(false);
    setIsDuePractice(false);
    setSearchPracticeWords(null);
  }, []);

  const currentWords = activeLevel || activeGroup ? words : [];

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      {/* Header — скрыт в режиме тренировки: у PracticeSession свой хедер
          с динамическим подзаголовком сессии, две кнопки «назад» не нужны. */}
      {!isPracticeMode && (
        <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb]">
          <div className="flex items-center gap-2">
            <button
              onClick={activeLevel || activeGroup ? handleCloseLevel : onClose}
              aria-label="Назад"
              className="w-[28px] h-[28px] rounded-lg border border-[#ebebeb] flex items-center justify-center text-[#6b6b67] hover:bg-[#f5f5f5] hover:text-[#1a1a18] transition-colors shrink-0"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path d="M19 12H5M12 19l-7-7 7-7" />
              </svg>
            </button>
            <div>
              <h1 className="text-[14px] font-semibold tracking-[-0.01em]">
                {activeGroup
                  ? activeGroup
                  : activeLevel
                    ? `${activeLevel} — ${LEVEL_META[activeLevel]?.name}`
                    : "Vocabulary"}
              </h1>
              <p className="text-[11px] text-[#a0a09b] leading-tight">
                {activeLevel || activeGroup
                  ? `${currentWords.length} words`
                  : "Manage and explore your word collections"}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Content */}
      <div
        className={`flex-1 min-h-0 ${activeLevel || activeGroup ? "flex flex-col overflow-hidden" : "overflow-y-auto"}`}
      >
        {isPracticeMode ? (
          <PracticeSession
            words={isDuePractice ? dueWords : (searchPracticeWords ?? currentWords)}
            userId={LOCAL_USER_ID}
            mode={isDuePractice ? "due" : "standard"}
            title={
              isDuePractice
                ? "К повторению"
                : activeLevel
                  ? `${activeLevel} — ${LEVEL_META[activeLevel]?.name}`
                  : searchPracticeWords
                    ? "Найденные слова"
                    : (activeGroup ?? undefined)
            }
            onComplete={refreshStats}
            onCancel={handleStopPractice}
          />
        ) : activeLevel || activeGroup ? (
          <LevelDetail
            level={activeLevel ?? activeGroup ?? ""}
            words={currentWords}
            selectedWord={selectedWord}
            onSelectWord={setSelectedWord}
            onStartPractice={() => setIsPracticeMode(true)}
          />
        ) : (
          <div className="max-w-[960px] mx-auto px-6 py-6">
            <WordSearch onOpenWord={handleOpenFoundWord} onPractice={handleStartSearchPractice} />
            <VocabularyStats stats={stats} onStartDuePractice={handleStartDuePractice} />
            <LevelProgressGrid
              levelCounts={levelCounts}
              vocabPOSCounts={vocabPOSCounts}
              levelProgress={levelProgress}
              onOpenLevel={handleOpenLevel}
            />
            {groups.length > 0 && (
              <div className="mt-6">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-[14px] font-semibold text-[#1a1a18] tracking-[-0.01em]">
                    Word Groups
                  </h2>
                  <span className="text-[11px] font-medium text-[#a0a09b] bg-[#f7f7f6] px-2.5 py-1 rounded-full">
                    {groups.length} groups
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {groups.map((g) => {
                    const prog = groupProgress[g.name];
                    const total = prog?.total ?? 0;
                    const studied = prog?.studied ?? 0;
                    const pct = total > 0 ? (studied / total) * 100 : 0;
                    return (
                      <button
                        key={g.id}
                        onClick={() => handleOpenGroup(g.name)}
                        className="bg-white border border-[#e5e5e3] rounded-xl p-4 text-left shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_16px_rgba(0,0,0,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(0,0,0,0.1)] hover:border-[#d5d5d3]"
                      >
                        <div className="text-[13px] font-semibold text-[#1a1a18] mb-0.5">
                          {g.name}
                        </div>
                        {g.description && (
                          <p className="text-[11px] text-[#a0a09b] mb-2 leading-[1.4]">
                            {g.description}
                          </p>
                        )}
                        <div className="flex justify-between text-[10px] text-[#a0a09b] mb-1.5">
                          <span>
                            <span className="text-[#6b6b67] font-medium">{studied} studied</span>
                          </span>
                          <span>of {total.toLocaleString()} words</span>
                        </div>
                        <div className="h-1 bg-[#eeeeec] rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#6b6b67] transition-all duration-700 ease-out"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
