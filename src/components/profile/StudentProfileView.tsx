import { useEffect, useState } from "react";
import { useStudentProfile } from "@/contexts/StudentProfileContext";
import { getActiveVocabCount } from "@/lib/db/queries";
import { logger } from "@/lib/logger";
import { ProfileHeader } from "./ProfileHeader";
import { ProfileStats } from "./ProfileStats";
import { WeeklyActivity } from "./WeeklyActivity";
import { GoalsSection } from "./GoalsSection";
import { LearningTrack } from "./LearningTrack";
import { GrammarPath } from "./GrammarPath";

interface StudentProfileViewProps {
  onBack: () => void;
  onRecommendationClick: (prompt: string) => void;
  onStudyTopic?: (topicName: string) => void;
  /** Идёт генерация ответа тьютора — строки «Трек обучения» недоступны (F6). */
  busy?: boolean;
}

export function StudentProfileView({
  onBack,
  onRecommendationClick,
  onStudyTopic,
  busy = false,
}: StudentProfileViewProps) {
  const { profile, resetLevel } = useStudentProfile();

  // Плитка «слов в активном запасе»: считается локально, сбой БД не роняет
  // экран профиля — плитка показывает прочерк с пометкой «failed to load»,
  // чтобы «упало» не выглядело как «ещё считается».
  const [activeVocabCount, setActiveVocabCount] = useState<number | "error" | null>(null);
  useEffect(() => {
    let alive = true;
    getActiveVocabCount()
      .then((n) => {
        if (alive) setActiveVocabCount(n);
      })
      .catch((error) => {
        logger.error("[profile]", "не удалось посчитать слова в активном запасе", error);
        if (alive) setActiveVocabCount("error");
      });
    return () => {
      alive = false;
    };
  }, []);

  // Сброс уровня: сбрасываются только cefr / grammarPath / recommendations
  // (то, что определяется тестом). Цели, streak, статистика и словарь
  // остаются. Перезагрузка приложения не нужна — App перерисовывает
  // онбординг по флагу onboardingCompleted.
  const handleResetOnboarding = () => {
    resetLevel();
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb]">
        <div className="flex items-center gap-2">
          <button
            onClick={onBack}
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
            <h1 className="text-[14px] font-semibold tracking-[-0.01em]">Profile</h1>
            <p className="text-[11px] text-[#a0a09b] leading-tight">
              Manage your learning goals and progress
            </p>
          </div>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[720px] mx-auto px-4 py-6 flex flex-col gap-[10px]">
          <ProfileHeader
            name={profile.name}
            initials={profile.initials}
            sinceDate={profile.sinceDate}
            lessonsPerWeek={profile.lessonsPerWeek}
            streakDays={profile.streakDays}
            streakRecord={profile.streakRecord}
            cefr={profile.cefr}
          />

          <ProfileStats stats={profile.stats} activeVocabCount={activeVocabCount} />

          <WeeklyActivity
            days={profile.weeklyActivity}
            done={profile.weeklyDone}
            total={profile.weeklyTotal}
          />

          <GoalsSection goals={profile.goals} />

          <LearningTrack
            grammarPath={profile.grammarPath}
            releasedFocus={profile.releasedFocus ?? null}
            busy={busy}
            onRecommendationClick={onRecommendationClick}
          />

          <GrammarPath levels={profile.grammarPath} onStudyTopic={onStudyTopic} />

          <button
            onClick={handleResetOnboarding}
            className="mt-4 text-[12px] text-[#c0c0c0] hover:text-[#E05C5C] transition-colors self-start cursor-pointer"
          >
            Сбросить уровень и пройти тест заново
          </button>
          <p className="mt-1 text-[11px] text-[#c0c0c0] self-start">
            Сбросится только уровень — цели, статистика и словарь сохранятся.
          </p>
        </div>
      </div>
    </div>
  );
}
