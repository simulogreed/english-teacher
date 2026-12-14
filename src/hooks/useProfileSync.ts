import { useCallback, useRef } from "react";
import { findGrammarTopic, generateRecommendations } from "@/lib/topicMatcher";
import { llmGenerateObject } from "@/lib/llm/client";
import { bumpStreak, rebuildWeekCarousel } from "@/lib/utils";
import { buildQuizAnalysisPrompt } from "@/agents/choreographer/prompts/quiz-analysis";
import { applyErrorTurn, type ErrorObservation, type RecallHit } from "@/lib/learnerTrack";
import { getRecentErrorCategoryStats, touchRecalledWord } from "@/lib/db/queries";
import type { ErrorCategoryStat } from "@/lib/db/queries";
import { logger } from "@/lib/logger";
import type { StudentProfile } from "@/types/student-profile";
import type { ActiveQuiz } from "@/types/quiz";

interface UseProfileSyncOptions {
  profile: StudentProfile;
  updateProfile: (updates: Partial<StudentProfile>) => void;
  modelId: string;
}

export function useProfileSync({ profile, updateProfile, modelId }: UseProfileSyncOptions) {
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const markTopicStarted = useCallback(
    (topicName: string) => {
      const p = profileRef.current;
      const match = findGrammarTopic(topicName, p.grammarPath);
      if (!match || match.topic.status !== "none") return;

      const newPath = structuredClone(p.grammarPath);
      const topic = newPath[match.levelIndex].topics[match.topicIndex];
      topic.status = "prog";

      const level = newPath[match.levelIndex];
      level.done = level.topics.filter((t) => t.status === "done").length;
      if (level.state === "upcoming") {
        level.state = "current";
      }

      updateProfile({ grammarPath: newPath });
    },
    [updateProfile],
  );

  const markQuizResult = useCallback(
    async (topicName: string, quiz: ActiveQuiz) => {
      const isPassed = quiz.isPassed;
      const scorePercent =
        quiz.questions.length > 0 ? Math.round((quiz.score / quiz.questions.length) * 100) : 0;

      // Extract wrong answer contexts
      const wrongQuestions: string[] = [];
      for (let i = 0; i < quiz.questions.length; i++) {
        if (quiz.userAnswers[i] !== quiz.questions[i].correctIndex) {
          wrongQuestions.push(quiz.questions[i].question);
        }
      }

      // AI analysis
      let strong: string[] = [];
      let weak: string[] = [];
      let tip: string[] = [];
      let comment = isPassed
        ? `Пройдено: ${quiz.score}/${quiz.questions.length}`
        : `Нужно повторить: ${quiz.score}/${quiz.questions.length}`;
      let summary = "";

      try {
        const object = await llmGenerateObject<{
          strong: string[];
          weak: string[];
          tip: string[];
          comment: string;
          summary: string;
        }>(
          modelId,
          "quizAnalysisSchema",
          buildQuizAnalysisPrompt({
            topic: topicName,
            score: quiz.score,
            total: quiz.questions.length,
            passed: isPassed,
            wrongAnswers: wrongQuestions,
          }),
        );
        strong = object.strong;
        weak = object.weak;
        tip = object.tip;
        comment = object.comment;
        summary = object.summary;
      } catch {
        // Fallback: extract weak from wrong questions
        weak = wrongQuestions.slice(0, 3).map((q) => q.slice(0, 50));
      }

      // Снимок профиля берётся ПОСЛЕ await: анализ модели — медленный путь,
      // и всё, что изменилось за это время (markDayActive, другой квиз),
      // должно попасть в обновление, а не затираться устаревшим снимком.
      const p = profileRef.current;
      const match = findGrammarTopic(topicName, p.grammarPath);

      // Update grammar path
      const newPath = structuredClone(p.grammarPath);

      if (match) {
        // Quiz from chat only updates strong/weak/tip/comment, NEVER sets "done"
        // Only roadmap completion (markTopicCompletedFromRoadmap) can set "done"
        const topic = newPath[match.levelIndex].topics[match.topicIndex];
        if (topic.status === "none") {
          topic.status = "prog";
        }
        topic.comment = comment;
        topic.strong = strong;
        topic.weak = weak;
        topic.tip = tip;
      }

      // Stats update (accuracy, totalHours) — no CEFR progress change.
      // Наградные побочные эффекты (streak, часы, отметка дня) считаются ТОЛЬКО
      // за сданное прохождение: сюда же приходят и проваленные попытки, иначе
      // каждая неудача с перезапуском раздувала бы streakDays/totalHours.
      // accuracy логично обновлять по любой завершённой попытке.
      //
      // Знаменатель среднего — число ЗАВЕРШЁННЫХ ПОПЫТОК, а не число освоенных
      // тем. Раньше знаменателем был cefr.completedTopics, который растёт
      // только при успехе: провалы «съедали» точку один раз и переставали
      // влиять (3 успеха + 5 провалов → accuracy падала до 20 и дальше не
      // менялась). Теперь каждая попытка учитывается.
      const prevAccuracy = p.stats.accuracy;
      // Знаменатель среднего — число завершённых попыток.
      //
      // У legacy-профилей поля quizAttempts нет: у них известно только число
      // освоенных тем (completedTopics), и оно использовалось как приближение
      // к числу попыток. Берём его как стартовое значение, чтобы НЕ обнулять
      // накопленную точность, и дальше считаем попытки точно.
      const prevAttempts = p.stats.quizAttempts ?? Math.max(p.cefr.completedTopics, 0);
      const totalQuizzes = Math.max(prevAttempts, 1);
      const newAccuracy = Math.round(
        (prevAccuracy * totalQuizzes + scorePercent) / (totalQuizzes + 1),
      );
      const quizAttempts = prevAttempts + 1;

      const recommendations = generateRecommendations(newPath);

      // Update weekly activity (carousel)
      const weeklyActivity = isPassed
        ? rebuildWeekCarousel(p.weeklyActivity, "done")
        : p.weeklyActivity;
      const weeklyDone = isPassed
        ? weeklyActivity.filter((d) => d.status === "done").length
        : p.weeklyDone;

      // Streak: только за сданное прохождение и только раз в календарный
      // день — повторный сданный квиз в тот же день не раздувает счётчик.
      const streakUpdate = isPassed ? bumpStreak(p) : undefined;

      updateProfile({
        grammarPath: newPath,
        stats: {
          ...p.stats,
          accuracy: newAccuracy,
          quizAttempts,
          totalHours: p.stats.totalHours + (isPassed ? 0.5 : 0),
        },
        recommendations,
        weeklyActivity,
        weeklyDone,
        ...(streakUpdate ?? {}),
      });

      return summary;
    },
    [updateProfile, modelId],
  );

  const markTopicCompletedFromRoadmap = useCallback(
    (
      topicName: string,
      results: { strong: string[]; weak: string[]; tip: string[]; comment: string },
    ) => {
      const p = profileRef.current;
      const match = findGrammarTopic(topicName, p.grammarPath);
      if (!match) return;

      const newPath = structuredClone(p.grammarPath);
      const topic = newPath[match.levelIndex].topics[match.topicIndex];

      // Guard: don't double-count topics already completed
      const alreadyDone = topic.status === "done";

      topic.status = "done";
      topic.strong = results.strong;
      topic.weak = results.weak;
      topic.tip = results.tip;
      topic.comment = results.comment;

      const level = newPath[match.levelIndex];
      level.done = level.topics.filter((t) => t.status === "done").length;

      // Переход на следующий уровень: завершённый уровень становится "done",
      // следующий — "current".
      //
      // Раньше старый уровень ОСТАВАЛСЯ "current", и в пути оказывалось два
      // текущих уровня сразу. Из-за этого findIndex(state === "current")
      // находил завершённый (первый по порядку), а не новый:
      //  - cefr.progress залипал на 100% и не сбрасывался для нового уровня;
      //  - GrammarPath раскрывал завершённый уровень вместо текущего;
      //  - topicMatcher давал бонус «current» сразу двум уровням.
      if (level.done === level.total && level.state === "current") {
        level.state = "done";
        const nextLevel = newPath[match.levelIndex + 1];
        if (nextLevel && nextLevel.state === "upcoming") {
          nextLevel.state = "current";
        }
      }

      // Прогресс уровня: считаем по уровню, который реально текущий.
      const currentLevel2 = newPath.find((l) => l.state === "current");
      const progress =
        currentLevel2 && currentLevel2.total > 0
          ? Math.round(
              (currentLevel2.topics.filter((t) => t.status === "done").length /
                currentLevel2.total) *
                100,
            )
          : 0;

      const recommendations = generateRecommendations(newPath);

      updateProfile({
        grammarPath: newPath,
        cefr: {
          ...p.cefr,
          completedTopics: alreadyDone ? p.cefr.completedTopics : p.cefr.completedTopics + 1,
          progress,
        },
        recommendations,
      });
    },
    [updateProfile],
  );

  const markDayActive = useCallback(() => {
    const p = profileRef.current;
    const weeklyActivity = rebuildWeekCarousel(p.weeklyActivity, "done");
    const weeklyDone = weeklyActivity.filter((d) => d.status === "done").length;

    // Счётчик streakDays растёт раз в календарный день (локальная дата);
    // bumpStreak — no-op для счётчика при повторном вызове в тот же день.
    updateProfile({
      weeklyActivity,
      weeklyDone,
      ...bumpStreak(p),
    });
  }, [updateProfile]);

  /**
   * Ход ученика прошёл через разбор ошибок (correctionSchema): переносит
   * состояние фокуса learner-трека (F2). Переход — чистая функция
   * applyErrorTurn, частоты категорий за 7 дней читаются из error_events.
   * Сбой БД не роняет чат: ход просто не меняет фокус.
   */
  const recordErrorTurn = useCallback(
    async (events: ErrorObservation[]) => {
      let stats: ErrorCategoryStat[] = [];
      try {
        stats = await getRecentErrorCategoryStats();
      } catch (error) {
        // без частот нельзя ни поставить фокус, ни зафиксировать счётчик снятия
        logger.error("[useProfileSync]", "learner-track: статистика ошибок недоступна", error);
        return;
      }
      const patch = applyErrorTurn(profileRef.current, events, stats);
      if (patch) updateProfile(patch);
    },
    [updateProfile],
  );

  /**
   * Слово, возвращённое в речь учеником (F7, AC-12): обновление прогресса
   * повторения. Запись каталога ищется по паре (word, cefrLevel) — слово вне
   * каталога молча пропускается. Сбой БД не роняет чат: ошибка только в лог.
   * Качество повторения (good/again) вычисляет detectRecall — модель не зовётся.
   */
  const touchRecall = useCallback(async (hit: RecallHit) => {
    try {
      await touchRecalledWord(hit.word, hit.cefrLevel, hit.rating);
    } catch (error) {
      logger.error("[useProfileSync]", "srs-bridge: прогресс слова не обновлён", error);
    }
  }, []);

  const getProfileContext = useCallback(() => {
    const p = profileRef.current;
    const weakAreas: string[] = [];
    const currentTopicsInProgress: string[] = [];
    const completedTopics: string[] = [];

    for (const level of p.grammarPath) {
      if (level.state !== "current" && level.state !== "done") continue;
      for (const topic of level.topics) {
        if (topic.status === "prog") {
          currentTopicsInProgress.push(topic.name);
          weakAreas.push(...topic.weak);
        } else if (topic.status === "done") {
          completedTopics.push(topic.name);
        }
      }
    }

    return {
      cefrLevel: p.cefr.current,
      gender: p.gender,
      weakAreas: weakAreas.slice(0, 5),
      currentTopicsInProgress,
      completedTopics,
      goals: p.goals.map((g) => g.name),
      // Состояние фокуса живёт в профиле: единственный синхронный персистентный
      // источник на момент сборки промпта (learner-дополнение из БД асинхронно,
      // в useTeacherChat). Legacy-профили: поле отсутствует → focus нет.
      focus: p.focus ?? null,
    };
  }, []);

  return {
    markTopicStarted,
    markQuizResult,
    markTopicCompletedFromRoadmap,
    markDayActive,
    recordErrorTurn,
    touchRecall,
    getProfileContext,
  };
}
