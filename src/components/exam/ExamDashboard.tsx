import { useState, useCallback, useEffect, useRef } from "react";
import { useModelContext } from "@/contexts/ModelContext";
import { buildPassage } from "@/lib/exam/passageBuilder";
import { buildListeningBlock } from "@/lib/exam/listeningBuilder";
import { logger } from "@/lib/logger";
import { TOPIC_TEMPLATES } from "@/lib/topicDescriptions";
import { createExamSession, listExamSessions, updateExamResults } from "@/lib/db";
import type {
  TOEFLReadingTest,
  TOEFLPassage,
  TOEFLListeningBlock,
  SpeakingTaskResult,
  WritingTaskResult,
  ExamSession,
  ExamRecommendations,
} from "@/types/toefl";
import { TOEFLTestScreen } from "./TOEFLTestScreen";
import { ListeningSectionScreen } from "./ListeningSectionScreen";
import { SpeakingSectionScreen } from "./SpeakingSectionScreen";
import { WritingSectionScreen } from "./WritingSectionScreen";
import { SectionBreak } from "./SectionBreak";
import { ExamResultsModal } from "./ExamResultsModal";
import {
  hasScoreableSections,
  scoreReadingListening,
  sectionToeflScore,
  type ListeningAnswers,
  type ReadingAnswers,
} from "./scoring";

const CEFR_LEVELS = [
  {
    code: "A1",
    name: "Beginner",
    desc: "Базовая лексика для повседневных ситуаций",
    color: "#3B82F6",
  },
  { code: "A2", name: "Elementary", desc: "Знакомые темы и типичные выражения", color: "#06B6D4" },
  { code: "B1", name: "Intermediate", desc: "Основные темы в понятных текстах", color: "#10B981" },
  {
    code: "B2",
    name: "Upper-Intermediate",
    desc: "Сложные тексты на конкретные темы",
    color: "#F59E0B",
  },
  {
    code: "C1",
    name: "Advanced",
    desc: "Гибкое и эффективное использование языка",
    color: "#F97316",
  },
  {
    code: "C2",
    name: "Proficiency",
    desc: "Точное и нюансированное выражение мыслей",
    color: "#EF4444",
  },
];

type SectionState =
  | "dashboard"
  | "reading"
  // Ученик закончил Reading, но второй пассаж не догенерирован:
  // спиннер, пока он в очереди, или экран ретрая, когда упал.
  | "readingPending"
  | "breakToListening"
  | "listening"
  | "breakToSpeaking"
  | "speaking"
  | "breakToWriting"
  | "writing"
  | "results";

interface TestData {
  reading: TOEFLReadingTest;
  // Listening не живёт здесь: блоки приходят фоновым префетчем
  // по одному и складываются в listeningSlots.
}

type ListeningKey = "lecture1" | "lecture2" | "conversation";
const LISTENING_KEYS: ListeningKey[] = ["lecture1", "lecture2", "conversation"];
const LISTENING_BLOCK_COUNT = LISTENING_KEYS.length;
/** Reading-тест по контракту — два пассажа; меньше значит, что генерация упала. */
const READING_PASSAGE_COUNT = 2;

/** Ключи фонового префетча: Listening-блоки плюс второй Reading-пассаж. */
type PrefetchKey = ListeningKey | "passage2";

/** Задача фонового префетча: строго по одной, чтобы не распирать KV-кэш. */
type ExamJob =
  | { key: "passage2"; run: () => Promise<TOEFLPassage> }
  | { key: ListeningKey; run: () => Promise<TOEFLListeningBlock> };

interface PrefetchState {
  /** Очередь дошла до конца (все задачи успешны или упали). */
  done: boolean;
  /** Упавшие задачи префетча — по Listening-блокам ретраится экран секции, по пассажу — экран Reading. */
  failed: PrefetchKey[];
}

interface ExamDashboardProps {
  onClose: () => void;
}

// Все промпты Reading/Listening перенесены в prompts/toefl-reading.ts и
// prompts/toefl-listening.ts (единая папка промптов приложения).
// Ре-экспорт нужен тесту `tests/unit/components/exam/listeningPrompts.test.ts`.
export {
  pickTopic,
  LECTURE_TOPICS,
  CONVERSATION_TOPICS,
} from "@/agents/choreographer/prompts/toefl-listening";
import {
  CONVERSATION_TOPICS,
  pickTopic,
  LECTURE_TOPICS,
} from "@/agents/choreographer/prompts/toefl-listening";

export function ExamDashboard({ onClose }: ExamDashboardProps) {
  const { selectedModelId } = useModelContext();
  const [selectedLevel, setSelectedLevel] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [testData, setTestData] = useState<TestData | null>(null);
  const [section, setSection] = useState<SectionState>("dashboard");
  const [error, setError] = useState<string | null>(null);
  const [readingAnswers, setReadingAnswers] = useState<ReadingAnswers>({});
  /**
   * Индекс пассажа, на котором ученик остановился (B1).
   *
   * Reading устроен так: первый пассаж виден сразу, второй догенерируется
   * в фоне. Пока второй не готов, экран Reading размонтируется (ветка
   * «readingPending»), а когда пассаж доезжает — монтируется заново.
   * Без этого поля новый экран стартовал с пассажа 1, и ученик проходил
   * первый пассаж второй раз, а второй так и не видел.
   */
  const [readingPassageIndex, setReadingPassageIndex] = useState(0);
  const [listeningAnswers, setListeningAnswers] = useState<ListeningAnswers>({});
  const [speakingResults, setSpeakingResults] = useState<SpeakingTaskResult[]>([]);
  const [writingResults, setWritingResults] = useState<WritingTaskResult[]>([]);
  const [examHistory, setExamHistory] = useState<ExamSession[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [examStartTime, setExamStartTime] = useState<number>(0);
  // Фоновый префетч Listening: слоты по ключам (порядок блоков не
  // ломается, даже если упал промежуточный) + состояние очереди.
  const [listeningSlots, setListeningSlots] = useState<
    Partial<Record<ListeningKey, TOEFLListeningBlock>>
  >({});
  const [prefetch, setPrefetch] = useState<PrefetchState>({ done: false, failed: [] });
  const genEpoch = useRef(0);
  const jobsRef = useRef<ExamJob[]>([]);

  const selectedLevelData = CEFR_LEVELS.find((l) => l.code === selectedLevel);

  const listeningBlocks = LISTENING_KEYS.flatMap((key) => {
    const block = listeningSlots[key];
    return block ? [block] : [];
  });

  useEffect(() => {
    loadHistory();
  }, []);

  // Уход с экзамена — фоновая генерация становится неактуальной.
  useEffect(() => {
    return () => {
      genEpoch.current += 1;
    };
  }, []);

  async function loadHistory() {
    try {
      const sessions = await listExamSessions();
      setExamHistory(sessions.filter((s) => s.status === "completed"));
    } catch {
      // Silently fail — history is not critical
    }
  }

  // Фоновый префетч: задания строго по одному — пиковая нагрузка KV
  // падает с ~15к до ~4к токенов, а первый пассаж ученик видит сразу.
  // Ошибка одного блока не валит остальные; недостающие Listening-блоки
  // ретраятся с экрана секции (retryListening).
  /**
   * Генерирует пассаж Reading с повтором при негодном результате.
   *
   * Локальная модель иногда присылает материал, не соответствующий
   * структуре TOEFL (не 10 вопросов, не 4 варианта ответа). Такой пассаж
   * ломает экран вопросов, поэтому мы его отбраковываем и пробуем ещё раз
   * (до 3 попыток). Если все попытки исчерпаны — ошибка уходит наверх,
   * и ученик видит внятное сообщение вместо сломанного экзамена.
   */
  async function generatePassageWithRetry(
    modelId: string,
    level: string,
    passageNum: number,
    topicsList: string,
    isStale: () => boolean,
  ): Promise<TOEFLPassage> {
    const MAX_ATTEMPTS = 3;
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (isStale()) throw new Error("Генерация экзамена отменена");
      try {
        // Пассаж собирается из ДВУХ запросов (текст → вопросы): одним
        // большим JSON локальная модель обрывает ответ на середине,
        // и «починка» такого обрыва давала вопрос с одним вариантом
        // ответа вместо четырёх. См. src/lib/exam/passageBuilder.ts.
        return await buildPassage(modelId, level, passageNum, topicsList);
      } catch (err) {
        lastError = err;
        logger.warn("exam", `passage ${passageNum} generation failed (attempt ${attempt})`, err);
      }
    }
    throw new Error(
      `Не удалось сгенерировать корректный материал Reading (${MAX_ATTEMPTS} попытки). ` +
        `Последняя ошибка: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
  }

  /**
   * Генерирует Listening-блок с повтором при негодном результате.
   *
   * Та же логика, что и для пассажа Reading: блок с вопросом без
   * четырёх вариантов ответа или с неверным числом correct_ids ломал
   * экран Listening и подсчёт баллов. Негодный блок отбраковывается,
   * генерация повторяется (до 3 попыток).
   */
  async function generateListeningWithRetry(
    modelId: string,
    level: string,
    blockType: "lecture" | "conversation",
    existingTopics: string[],
    isStale: () => boolean,
  ): Promise<TOEFLListeningBlock> {
    const MAX_ATTEMPTS = 3;
    const topic = pickTopic(
      blockType === "lecture" ? LECTURE_TOPICS : CONVERSATION_TOPICS,
      existingTopics,
    );
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (isStale()) throw new Error("Генерация экзамена отменена");
      try {
        // Блок собирается из ДВУХ запросов (транскрипт → вопросы):
        // одним большим JSON локальная модель обрывает ответ, и вопросы
        // приходят без части вариантов ответа. См. listeningBuilder.ts.
        return await buildListeningBlock(modelId, level, blockType, topic);
      } catch (err) {
        lastError = err;
        logger.warn("exam", `listening ${blockType} generation failed (attempt ${attempt})`, err);
      }
    }
    throw new Error(
      `Не удалось сгенерировать корректный Listening-блок (${MAX_ATTEMPTS} попытки). ` +
        `Последняя ошибка: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
  }

  async function runJobs(jobs: ExamJob[], isStale: () => boolean) {
    for (const job of jobs) {
      if (isStale()) return;
      try {
        const value = await job.run();
        if (isStale()) return;
        setPrefetch((prev) => ({ ...prev, failed: prev.failed.filter((k) => k !== job.key) }));
        if (job.key === "passage2") {
          const passage = value as TOEFLPassage;
          setTestData((prev) =>
            prev ? { ...prev, reading: { passages: [...prev.reading.passages, passage] } } : prev,
          );
        } else {
          const key: ListeningKey = job.key;
          setListeningSlots((prev) => ({ ...prev, [key]: value as TOEFLListeningBlock }));
        }
      } catch (err) {
        if (isStale()) return;
        logger.warn("exam", `prefetch failed: ${job.key}`, err);
        const key: PrefetchKey = job.key;
        setPrefetch((prev) =>
          prev.failed.includes(key) ? prev : { ...prev, failed: [...prev.failed, key] },
        );
      }
    }
    if (!isStale()) setPrefetch((prev) => ({ ...prev, done: true }));
  }

  const handleStartTest = useCallback(async () => {
    if (!selectedLevel) return;

    // Новая сессия генерации: цепочки из прошлых запусков устаревают.
    const epoch = ++genEpoch.current;
    const isStale = () => genEpoch.current !== epoch;

    setIsLoading(true);
    setError(null);
    setPrefetch({ done: false, failed: [] });
    setListeningSlots({});

    try {
      const session = await createExamSession(selectedLevel);
      if (isStale()) return;
      setSessionId(session.id);
      setExamStartTime(Date.now());

      const topics = TOPIC_TEMPLATES[selectedLevel] || [];
      const topicsList = topics.map((t) => `- ${t.name}: ${t.description}`).join("\n");

      // Разные темы для двух lecture-блоков: второй промпт получает уже
      // занятую тему и выбирает другую.
      const lecture1Topic = pickTopic(LECTURE_TOPICS, []);

      // 1) Первый пассаж — единственный блокирующий шаг: дальше ученик
      //    читает, а остальные блоки генерируются фоном.
      //
      // Повтор при негодном пассаже: локальная модель маленькая и
      // периодически присылает 8 вопросов вместо 10 или вариант ответа
      // без четвёртой опции. Такая ошибка раньше проходила незамеченной
      // (схема на текстовом пути проверяла только наличие paragraphs),
      // и ученик получал сломанный экран вопросов. Теперь такие пассажи
      // отбраковываются, а экзамен просто перегенерирует материал.
      const passage1 = await generatePassageWithRetry(
        selectedModelId,
        selectedLevel,
        1,
        topicsList,
        isStale,
      );
      if (isStale()) return;
      setTestData({ reading: { passages: [passage1] } });
      setSection("reading");
      setIsLoading(false);

      // 2) Префетч остального: последовательно, в фоне.
      const jobs: ExamJob[] = [
        {
          key: "passage2",
          run: () =>
            generatePassageWithRetry(selectedModelId, selectedLevel, 2, topicsList, isStale),
        },
        {
          key: "lecture1",
          run: () =>
            generateListeningWithRetry(
              selectedModelId,
              selectedLevel,
              "lecture",
              [],
              isStale,
            ),
        },
        {
          key: "lecture2",
          run: () =>
            generateListeningWithRetry(
              selectedModelId,
              selectedLevel,
              "lecture",
              [lecture1Topic],
              isStale,
            ),
        },
        {
          key: "conversation",
          run: () =>
            generateListeningWithRetry(
              selectedModelId,
              selectedLevel,
              "conversation",
              [],
              isStale,
            ),
        },
      ];
      jobsRef.current = jobs;
      await runJobs(jobs, isStale);
    } catch (err) {
      if (isStale()) return;
      setError(err instanceof Error ? err.message : "Failed to start test");
    } finally {
      if (!isStale()) setIsLoading(false);
    }
  }, [selectedLevel, selectedModelId]);

  // Ретрай упавших Listening-блоков (экран секции, кнопка «Повторить»).
  const retryListening = useCallback(async () => {
    const jobs = jobsRef.current.filter(
      (job) => job.key !== "passage2" && !listeningSlots[job.key],
    );
    if (jobs.length === 0) return;
    const epoch = genEpoch.current;
    const isStale = () => genEpoch.current !== epoch;
    setPrefetch({ done: false, failed: [] });
    await runJobs(jobs, isStale);
  }, [listeningSlots]);

  // Ретрай второго Reading-пассажа (экран «материал не сгенерировался»).
  const retryReading = useCallback(async () => {
    const job = jobsRef.current.find((j) => j.key === "passage2");
    if (!job) return;
    setPrefetch((prev) => ({ ...prev, failed: prev.failed.filter((k) => k !== "passage2") }));
    const epoch = genEpoch.current;
    const isStale = () => genEpoch.current !== epoch;
    await runJobs([job], isStale);
  }, []);

  // Пассаж доехал после ретрая — возвращаем ученика в Reading-секцию.
  useEffect(() => {
    if (
      section === "readingPending" &&
      testData &&
      testData.reading.passages.length >= READING_PASSAGE_COUNT
    ) {
      setSection("reading");
    }
  }, [section, testData]);

  // Section completion handlers
  const handleReadingComplete = useCallback(
    (answers: ReadingAnswers, lastPassageIndex: number) => {
      setReadingAnswers(answers);
      // Следующий экран Reading должен открыться на пассаже после
      // пройденного, а не на первом.
      setReadingPassageIndex(lastPassageIndex + 1);
      // Второй пассаж не догенерирован — дальше не идём: сначала дозагрузка
      // или ретрай, иначе результат оказался бы за половину Reading.
      const materialReady = (testData?.reading.passages.length ?? 0) >= READING_PASSAGE_COUNT;
      setSection(materialReady ? "breakToListening" : "readingPending");
    },
    [testData],
  );

  const handleListeningComplete = useCallback(
    async (answers: ListeningAnswers) => {
      setListeningAnswers(answers);
      if (sessionId) {
        await calculateAndSaveReadingListening(answers);
      }
      setSection("breakToSpeaking");
    },
    [sessionId, testData, readingAnswers, listeningBlocks],
  );

  const handleSpeakingComplete = useCallback(
    async (results: SpeakingTaskResult[]) => {
      setSpeakingResults(results);
      if (sessionId) {
        const avgScore =
          results.length > 0
            ? Math.round(
                results.reduce((sum, r) => sum + r.score.toefl_equivalent, 0) / results.length,
              )
            : 0;
        try {
          await updateExamResults({
            id: sessionId,
            speakingScore: avgScore,
            speakingTasks: results,
          });
        } catch (err) {
          logger.error("exam", "failed to persist speaking results", err);
        }
      }
      setSection("breakToWriting");
    },
    [sessionId],
  );

  const handleWritingComplete = useCallback(
    async (results: WritingTaskResult[]) => {
      setWritingResults(results);
      if (sessionId) {
        const avgScore =
          results.length > 0
            ? Math.round(results.reduce((sum, r) => sum + r.score.toefl_score, 0) / results.length)
            : 0;
        const durationSec = Math.round((Date.now() - examStartTime) / 1000);
        try {
          await updateExamResults({
            id: sessionId,
            writingScore: avgScore,
            writingTasks: results,
            durationSec,
          });
        } catch (err) {
          logger.error("exam", "failed to persist writing results", err);
        }
      }
      setSection("results");
    },
    [sessionId, examStartTime],
  );

  async function calculateAndSaveReadingListening(listenAnswers: ListeningAnswers) {
    if (!testData || !sessionId) return;

    const scores = scoreReadingListening(
      testData.reading,
      readingAnswers,
      listeningBlocks,
      listenAnswers,
    );
    // Раздел не сгенерирован — не сохраняем выдуманные или NaN-баллы.
    if (!hasScoreableSections(scores)) {
      logger.error("exam", "section scores skipped: a section has no questions", scores);
      return;
    }

    try {
      await updateExamResults({
        id: sessionId,
        readingScore: scores.reading.correct,
        readingTotal: scores.reading.total,
        readingAnswers,
        listeningScore: scores.listening.correct,
        listeningTotal: scores.listening.total,
        listeningAnswers: listenAnswers,
      });
    } catch (err) {
      logger.error("exam", "failed to persist reading/listening scores", err);
    }
  }

  async function handleExamDone() {
    if (sessionId) {
      const scores = scoreReadingListening(
        testData?.reading ?? null,
        readingAnswers,
        listeningBlocks,
        listeningAnswers,
      );

      if (!hasScoreableSections(scores)) {
        // Экзамен не закрываем: итог из нулевых знаменателей — это NaN.
        logger.error("exam", "exam result skipped: a section has no questions", scores);
      } else {
        try {
          const speakingAvg =
            speakingResults.length > 0
              ? Math.round(
                  speakingResults.reduce((s, r) => s + r.score.toefl_equivalent, 0) /
                    speakingResults.length,
                )
              : 0;
          const writingAvg =
            writingResults.length > 0
              ? Math.round(
                  writingResults.reduce((s, r) => s + r.score.toefl_score, 0) /
                    writingResults.length,
                )
              : 0;

          const overallScore =
            sectionToeflScore(scores.reading, 30) +
            sectionToeflScore(scores.listening, 30) +
            speakingAvg +
            writingAvg;

          const recommendations = generateRecommendations(
            scores.reading.correct,
            scores.reading.total,
            scores.listening.correct,
            scores.listening.total,
            speakingResults,
            writingResults,
          );

          await updateExamResults({
            id: sessionId,
            status: "completed",
            overallScore,
            recommendations,
          });
        } catch (err) {
          logger.error("exam", "failed to persist exam result", err);
        }
      }
    }

    await loadHistory();
    resetState();
  }

  function generateRecommendations(
    rCorrect: number,
    rTotal: number,
    lCorrect: number,
    lTotal: number,
    speaking: SpeakingTaskResult[],
    writing: WritingTaskResult[],
  ): ExamRecommendations {
    const sections: ExamRecommendations["sections"] = {};
    const nextSteps: string[] = [];

    if (rTotal > 0) {
      const rPct = rCorrect / rTotal;
      sections.reading = {
        strengths: rPct > 0.7 ? ["Good comprehension of main ideas"] : [],
        improvements:
          rPct < 0.6
            ? [
                "Practice reading academic passages regularly",
                "Focus on identifying main ideas and supporting details",
                "Work on vocabulary in context",
              ]
            : ["Practice inference questions", "Pay more attention to author's purpose and tone"],
      };
      if (rPct < 0.6) nextSteps.push("Review reading strategies for TOEFL");
    }

    if (lTotal > 0) {
      const lPct = lCorrect / lTotal;
      sections.listening = {
        strengths: lPct > 0.7 ? ["Good note-taking during lectures"] : [],
        improvements:
          lPct < 0.6
            ? [
                "Practice active listening to academic lectures",
                "Take structured notes during listening",
              ]
            : ["Focus on speaker's attitude and function questions"],
      };
      if (lPct < 0.6) nextSteps.push("Listen to English academic podcasts daily");
    }

    if (speaking.length > 0) {
      const avgDelivery =
        speaking.reduce((s, r) => s + r.score.scores.delivery, 0) / speaking.length;
      const avgLang =
        speaking.reduce((s, r) => s + r.score.scores.language_use, 0) / speaking.length;
      const avgTopic = speaking.reduce((s, r) => s + r.score.scores.topic_dev, 0) / speaking.length;
      sections.speaking = {
        strengths: avgDelivery > 2.5 ? ["Clear pronunciation and pacing"] : [],
        improvements: [
          ...(avgLang < 2.5 ? ["Expand vocabulary range for speaking responses"] : []),
          ...(avgTopic < 2.5 ? ["Develop ideas with more specific examples"] : []),
          ...(avgDelivery < 2.5 ? ["Practice speaking at a natural, steady pace"] : []),
        ],
      };
      nextSteps.push("Record yourself answering TOEFL speaking prompts daily");
    }

    if (writing.length > 0) {
      const allImprovements = writing.flatMap((r) => r.score.feedback.improvements);
      sections.writing = {
        strengths: writing[0]?.score.feedback.strengths ?? [],
        improvements:
          allImprovements.length > 0
            ? allImprovements.slice(0, 3)
            : ["Practice timed writing exercises"],
      };
      nextSteps.push("Practice writing integrated essays with 20-minute timer");
    }

    return {
      summary: `Your overall performance shows ${rCorrect > rTotal * 0.6 ? "solid" : "developing"} reading skills and ${lCorrect > lTotal * 0.6 ? "good" : "developing"} listening comprehension. Focus on the areas highlighted below.`,
      sections,
      nextSteps: nextSteps.slice(0, 5),
    };
  }

  function resetState() {
    genEpoch.current += 1; // фоновый префетч становится неактуальным
    setSection("dashboard");
    setTestData(null);
    setListeningSlots({});
    setPrefetch({ done: false, failed: [] });
    setReadingAnswers({});
    setReadingPassageIndex(0);
    setListeningAnswers({});
    setSpeakingResults([]);
    setWritingResults([]);
    setSessionId(null);
    setError(null);
  }

  // ─── Section Rendering ───

  if (section === "reading" && testData) {
    return (
      <TOEFLTestScreen
        test={testData.reading}
        readingAnswers={readingAnswers}
        startAt={readingPassageIndex}
        onExit={() => {
          resetState();
        }}
        onComplete={handleReadingComplete}
      />
    );
  }

  // Ученик закончил Reading, но второй пассаж не догенерирован:
  // ждём его из очереди или предлагаем сгенерировать заново.
  if (section === "readingPending" && testData) {
    if (prefetch.failed.includes("passage2")) {
      return (
        <div className="flex-1 flex items-center justify-center bg-white">
          <div className="text-center max-w-[380px]">
            <p className="text-[14px] text-[#EF4444] mb-4">
              Не удалось сгенерировать Reading-материал. Попробуйте ещё раз.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                onClick={retryReading}
                className="px-6 py-2 bg-[#1a1a18] text-white rounded-lg text-[14px] font-semibold hover:bg-[#333]"
              >
                Повторить
              </button>
              <button
                onClick={resetState}
                className="px-6 py-2 border border-[#e5e5e3] text-[#6b6b67] rounded-lg text-[14px] font-semibold hover:bg-[#f5f5f5]"
              >
                К панели
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="flex-1 flex items-center justify-center bg-white">
        <div className="text-center">
          <div className="w-10 h-10 border-2 border-[#1a1a18] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-[14px] text-[#6b6b67]">Догенерируем Reading-материал…</p>
        </div>
      </div>
    );
  }

  if (section === "breakToListening") {
    return <SectionBreak section="Listening" sectionNumber={2} onStart={() => setSection("listening")} />;
  }

  if (section === "listening") {
    if (listeningBlocks.length >= LISTENING_BLOCK_COUNT) {
      return (
        <ListeningSectionScreen
          blocks={listeningBlocks}
          onComplete={handleListeningComplete}
          onExit={() => {
            resetState();
          }}
        />
      );
    }
    if (!prefetch.done) {
      // Ещё генерируется — ждём; как только соберутся все3 блока,
      // этот экран сам сменится секцией.
      return (
        <div className="flex-1 flex items-center justify-center bg-white">
          <div className="text-center">
            <div className="w-10 h-10 border-2 border-[#1a1a18] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-[14px] text-[#6b6b67]">Генерируем Listening-секцию…</p>
          </div>
        </div>
      );
    }
    // Префетч кончился, но блоков не хватает — ошибка с ретраем.
    return (
      <div className="flex-1 flex items-center justify-center bg-white">
        <div className="text-center max-w-[380px]">
          <p className="text-[14px] text-[#EF4444] mb-4">
            Не удалось сгенерировать Listening-блоки. Попробуйте ещё раз.
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              onClick={retryListening}
              className="px-6 py-2 bg-[#1a1a18] text-white rounded-lg text-[14px] font-semibold hover:bg-[#333]"
            >
              Повторить
            </button>
            <button
              onClick={resetState}
              className="px-6 py-2 border border-[#e5e5e3] text-[#6b6b67] rounded-lg text-[14px] font-semibold hover:bg-[#f5f5f5]"
            >
              К панели
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (section === "breakToSpeaking") {
    return <SectionBreak section="Speaking" sectionNumber={3} onStart={() => setSection("speaking")} />;
  }

  if (section === "speaking" && selectedLevel) {
    return (
      <SpeakingSectionScreen
        level={selectedLevel}
        onComplete={handleSpeakingComplete}
        onExit={() => {
          resetState();
        }}
      />
    );
  }

  if (section === "breakToWriting") {
    return <SectionBreak section="Writing" sectionNumber={4} onStart={() => setSection("writing")} />;
  }

  if (section === "writing" && selectedLevel) {
    return (
      <WritingSectionScreen
        level={selectedLevel}
        onComplete={handleWritingComplete}
        onExit={() => {
          resetState();
        }}
      />
    );
  }

  if (section === "results" && testData) {
    return (
      <TOEFLTestScreen
        test={testData.reading}
        readingAnswers={readingAnswers}
        listeningBlocks={listeningBlocks}
        listeningAnswers={listeningAnswers}
        speakingResults={speakingResults}
        writingResults={writingResults}
        onExit={() => handleExamDone()}
      />
    );
  }

  // ─── Dashboard ───

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb]">
        <div className="flex items-center gap-2">
          <button
            onClick={onClose}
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
            <h1 className="text-[14px] font-semibold tracking-[-0.01em]">Экзамен</h1>
            <p className="text-[11px] text-[#a0a09b] leading-tight">
              Полный тест TOEFL iBT — 4 секции
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-[800px] mx-auto">
          {/* Level Selection */}
          <div className="mb-8">
            <h2 className="text-[12px] font-medium text-[#a0a09b] tracking-wide uppercase mb-4">
              Выберите уровень CEFR
            </h2>
            <div className="grid grid-cols-3 gap-3">
              {CEFR_LEVELS.map((level) => (
                <button
                  key={level.code}
                  onClick={() => setSelectedLevel(level.code)}
                  className={`relative p-4 rounded-xl border-2 text-left transition-all duration-200 ${
                    selectedLevel === level.code
                      ? "border-[#1a1a18] bg-[#1a1a18]"
                      : "border-[#e5e5e3] hover:border-[#c5c5c3] hover:-translate-y-0.5 hover:shadow-md"
                  }`}
                >
                  <div
                    className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold tracking-wider uppercase mb-2"
                    style={{
                      backgroundColor:
                        selectedLevel === level.code
                          ? "rgba(255,255,255,0.15)"
                          : `${level.color}15`,
                      color: selectedLevel === level.code ? "rgba(255,255,255,0.7)" : level.color,
                    }}
                  >
                    CEFR
                  </div>
                  <div
                    className={`text-[18px] font-semibold mb-0.5 ${selectedLevel === level.code ? "text-white" : "text-[#1a1a18]"}`}
                  >
                    {level.code}
                  </div>
                  <div
                    className={`text-[12px] font-medium mb-1 ${selectedLevel === level.code ? "text-white" : "text-[#6b6b67]"}`}
                  >
                    {level.name}
                  </div>
                  <div
                    className={`text-[10px] ${selectedLevel === level.code ? "text-white/50" : "text-[#a0a09b]"}`}
                  >
                    {level.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Start Button */}
          <div className="mb-10">
            <button
              disabled={!selectedLevel || isLoading}
              onClick={handleStartTest}
              className={`w-full py-3.5 rounded-xl text-[14px] font-semibold transition-all duration-200 ${
                selectedLevel && !isLoading
                  ? "bg-[#1a1a18] text-white hover:bg-[#333] hover:shadow-lg"
                  : "bg-[#f5f5f5] text-[#a0a09b] cursor-not-allowed"
              }`}
            >
              {isLoading
                ? "Генерация теста..."
                : selectedLevel
                  ? `Начать полный тест — уровень ${selectedLevel}`
                  : "Выберите уровень для начала теста"}
            </button>
            {selectedLevelData && (
              <p className="text-[11px] text-[#a0a09b] text-center mt-2">
                4 секции: Reading (20 вопросов) → Listening → Speaking (4 задания) → Writing (2
                эссе)
              </p>
            )}
            {error && <p className="text-[12px] text-[#EF4444] text-center mt-2">{error}</p>}
          </div>

          {/* History Section */}
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[12px] font-medium text-[#a0a09b] tracking-wide uppercase">
                История тестов
              </h2>
              <span className="text-[11px] font-medium text-[#a0a09b] bg-[#f7f7f6] px-2.5 py-1 rounded-full">
                {examHistory.length} тестов
              </span>
            </div>

            {examHistory.length === 0 ? (
              <div className="text-center py-8 text-[13px] text-[#a0a09b]">
                Пройдите первый тест, чтобы увидеть историю здесь
              </div>
            ) : (
              <div className="space-y-3">
                {examHistory.map((test) => {
                  const levelData = CEFR_LEVELS.find((l) => l.code === test.level);
                  const hasAllSections = test.readingScore !== null && test.listeningScore !== null;
                  const overallPct =
                    test.readingTotal && test.readingTotal > 0
                      ? Math.round(((test.readingScore ?? 0) / test.readingTotal) * 100)
                      : 0;
                  const passed =
                    test.overallScore !== null ? test.overallScore >= 60 : overallPct >= 60;

                  return (
                    <div
                      key={test.id}
                      onClick={() => setSelectedExamId(test.id)}
                      className="bg-white border border-[#e5e5e3] rounded-xl p-4 hover:border-[#c5c5c3] hover:shadow-sm transition-all duration-200 cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div
                            className="w-10 h-10 rounded-lg flex items-center justify-center text-[14px] font-bold"
                            style={{
                              backgroundColor: `${levelData?.color}15`,
                              color: levelData?.color,
                            }}
                          >
                            {test.level}
                          </div>
                          <div>
                            <div className="text-[13px] font-medium text-[#1a1a18]">
                              TOEFL Test — {test.level}
                            </div>
                            <div className="text-[11px] text-[#a0a09b]">
                              {test.completedAt
                                ? new Date(test.completedAt).toLocaleDateString("ru-RU", {
                                    day: "numeric",
                                    month: "short",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })
                                : "In progress"}
                              {hasAllSections && (
                                <span className="ml-2">
                                  · R: {test.readingScore}/{test.readingTotal} L:{" "}
                                  {test.listeningScore}/{test.listeningTotal}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-4">
                          {test.overallScore !== null && (
                            <div className="text-right">
                              <div className="text-[16px] font-bold">{test.overallScore}</div>
                              <div className="text-[10px] text-[#a0a09b]">/ 120</div>
                            </div>
                          )}
                          <div
                            className={`px-2.5 py-1 rounded text-[10px] font-semibold tracking-wide ${
                              passed
                                ? "bg-[#ecfdf5] text-[#059669] border border-[#a7f3d0]"
                                : "bg-[#fef2f2] text-[#dc2626] border border-[#fecaca]"
                            }`}
                          >
                            {passed ? "✓ Сдан" : "✗ Не сдан"}
                          </div>
                          <svg
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="#a0a09b"
                            strokeWidth="2"
                            strokeLinecap="round"
                            className="shrink-0"
                          >
                            <path d="M9 18l6-6-6-6" />
                          </svg>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Results Detail Modal */}
      {selectedExamId && (
        <ExamResultsModal
          examId={selectedExamId}
          onClose={() => {
            setSelectedExamId(null);
            loadHistory();
          }}
        />
      )}
    </div>
  );
}
