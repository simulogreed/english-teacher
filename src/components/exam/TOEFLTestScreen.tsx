import { useState, useCallback, useEffect, useRef } from "react";
import type {
  TOEFLReadingTest,
  TOEFLListeningBlock,
  SpeakingTaskResult,
  WritingTaskResult,
} from "@/types/toefl";
import { passageOffsets, stripOptionLetter } from "./answerKeys";
import {
  hasScoreableSections,
  scoreReadingListening,
  sectionToeflScore,
  type ReadingAnswers,
  type ListeningAnswers,
} from "./scoring";

/** Общий лимит секции Reading: 20 минут (TOEFL iBT Reading). */
const READING_TIME_LIMIT_SEC = 20 * 60;

/** Формат mm:ss для таймера. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

interface TOEFLTestScreenProps {
  test: TOEFLReadingTest;
  onExit: () => void;
  /**
   * Завершение Reading-секции отдаёт ответы наверх — родитель хранит их.
   * Второй аргумент — индекс последнего пройденного пассажа: без него
   * родитель не знает, с какого пассажа продолжать, когда экран
   * перемонтируется после догенерации второго пассажа.
   */
  onComplete?: (answers: ReadingAnswers, lastPassageIndex: number) => void;
  /** Ответы Reading из родителя: сид для повторного входа и для экрана результатов. */
  readingAnswers?: ReadingAnswers;
  /**
   * С какого пассажа начинать (B1). Родитель передаёт индекс пассажа, на
   * котором ученик остановился: без этого перемонтирование экрана
   * возвращало ученика к первому пассажу вместо второго.
   */
  startAt?: number;
  listeningBlocks?: TOEFLListeningBlock[];
  listeningAnswers?: ListeningAnswers;
  speakingResults?: SpeakingTaskResult[];
  writingResults?: WritingTaskResult[];
}

export function TOEFLTestScreen({
  test,
  onExit,
  onComplete,
  readingAnswers,
  startAt,
  listeningBlocks,
  listeningAnswers,
  speakingResults,
  writingResults,
}: TOEFLTestScreenProps) {
  const [currentPassageIndex, setCurrentPassageIndex] = useState(startAt ?? 0);
  const [currentQuestion, setCurrentQuestion] = useState(0);

  /**
   * Оставшееся время Reading (B12).
   *
   * Раньше в шапке стояла формула `55 - currentPassageIndex * 5 -
   * Math.floor(currentQuestion / 2)`: это не секундомер, а «примерный
   * остаток», который менялся только при переходе к следующему вопросу.
   * Для ученика это выглядело как «время остановилось» — счётчик стоял
   * на 55:00 минуты, пока ученик думал над вопросом, и прыгал на 5 минут
   * при смене вопроса.
   *
   * Теперь это настоящий таймер: отсчёт идёт каждую секунду от общего
   * лимита секции. Смена пассажа НЕ сбрасывает время — в TOEFL Reading
   * два пассажа идут под одним общим лимитом (20 минут), поэтому
   * лимит общий на всю секцию.
   */
  const [secondsLeft, setSecondsLeft] = useState(READING_TIME_LIMIT_SEC);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [answers, setAnswers] = useState<ReadingAnswers>(readingAnswers ?? {});
  const [showResults, setShowResults] = useState(false);

  // Актуальные ответы — ref, чтобы обработчик «Далее» видел последний
  // ответ (B2), а не устаревший снимок из замыкания.
  const answersRef = useRef<ReadingAnswers>(answers);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  const offsets = passageOffsets(test.passages);
  /** Всего вопросов в тесте — для полосы прогресса. */
  const totalTestQuestions = test.passages.reduce((sum, p) => sum + p.questions.length, 0);
  const passage = test.passages[currentPassageIndex];
  /** Индекс вопроса «вставь предложение» в текущем пассаже (или null). */
  const insertQuestionIndex = passage.questions.findIndex((q) => q.type === "insert");
  const question = passage.questions[currentQuestion];
  const totalQuestions = passage.questions.length;
  const isLastQuestion = currentQuestion === totalQuestions - 1;
  const isLastPassage = currentPassageIndex === test.passages.length - 1;

  const handleAnswer = useCallback(
    (answer: string | string[]) => {
      const questionKey = offsets[currentPassageIndex] + currentQuestion;
      setAnswers((prev) => ({ ...prev, [questionKey]: answer }));
    },
    [currentPassageIndex, currentQuestion, offsets],
  );

  const handleNext = useCallback(() => {
    if (isLastQuestion) {
      if (isLastPassage) {
        if (onComplete && !listeningBlocks) {
          // B2: ответы берём из актуального состояния, а не из снимка
          // `answers` в замыкании useCallback. Снимок устаревал на один
          // клик, и ответ на ПОСЛЕДНИЙ вопрос пассажа не попадал
          // в результат — ученик терял балл, которого не выбирал.
          onComplete({ ...answersRef.current }, currentPassageIndex);
        } else {
          setShowResults(true);
        }
      } else {
        setCurrentPassageIndex((prev) => prev + 1);
        setCurrentQuestion(0);
      }
    } else {
      setCurrentQuestion((prev) => prev + 1);
    }
  }, [isLastQuestion, isLastPassage, onComplete, listeningBlocks, currentPassageIndex]);

  const handlePrevious = useCallback(() => {
    if (currentQuestion > 0) {
      setCurrentQuestion((prev) => prev - 1);
    } else if (currentPassageIndex > 0) {
      const prevPassageIdx = currentPassageIndex - 1;
      setCurrentPassageIndex(prevPassageIdx);
      // B3: последний вопрос ПРЕДЫДУЩЕГО пассажа — по его фактической
      // длине. Раньше стояла константа 9: при пассаже из 8 или 12 вопросов
      // экран открывал несуществующий вопрос (или падал).
      const prevLen = test.passages[prevPassageIdx]?.questions.length ?? 0;
      setCurrentQuestion(Math.max(0, prevLen - 1));
    }
  }, [currentQuestion, currentPassageIndex, test.passages]);

  if (showResults || listeningBlocks) {
    return (
      <TestResults
        test={test}
        answers={answers}
        onExit={onExit}
        listeningBlocks={listeningBlocks}
        listeningAnswers={listeningAnswers}
        speakingResults={speakingResults}
        writingResults={writingResults}
      />
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      {/* Exam Chrome Header */}
      <div className="h-[52px] px-4 flex items-center justify-between shrink-0 border-b border-[#ebebeb] bg-[#1a1a18] text-white">
        <div className="flex items-center gap-4">
          <button
            onClick={onExit}
            className="text-[11px] opacity-70 hover:opacity-100 transition-opacity"
          >
            ← Выход
          </button>
          <div className="text-[10px] opacity-60 tracking-wider uppercase">TOEFL iBT · Reading</div>
        </div>
        <div className="flex items-center gap-6">
          <div
            className={`text-[12px] font-medium ${
              secondsLeft <= 60 ? "text-[#EF4444]" : "text-[#C8A97A]"
            }`}
            data-testid="reading-timer"
          >
            ⏱ {formatClock(secondsLeft)}
          </div>
          <div className="text-[11px] opacity-80">
            Текст {currentPassageIndex + 1} из {test.passages.length}
          </div>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-1 bg-[#f0f0f0]">
        <div
          className="h-full bg-[#1a1a18] transition-all duration-300"
          style={{
            // По общему числу вопросов в тесте: «20» было захардкожено и
            // ломалось, если пассаж содержал не 10 вопросов (полоса
            // переполнялась или не доходила до конца).
            width: `${((offsets[currentPassageIndex] + currentQuestion + 1) / totalTestQuestions) * 100}%`,
          }}
        />
      </div>

      {/* Main Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Passage Pane */}
        <div
          data-testid="reading-passage-pane"
          className="w-1/2 border-r border-[#ebebeb] bg-[#F8F6F2] overflow-y-auto p-6"
        >
          <h2 className="text-[16px] font-semibold mb-4 text-[#1a1a18] font-serif">
            {passage.title}
          </h2>
          <div className="space-y-4">
            {passage.paragraphs.map((paragraph, idx) => (
              <p
                key={idx}
                className="text-[14px] leading-[1.9] text-[#2A2420] font-serif"
                dangerouslySetInnerHTML={{
                  __html: highlightContent(
                    paragraph,
                    question.type === "vocabulary" ? passage.vocabularyWord : null,
                    insertQuestionIndex,
                    answers,
                    offsets[currentPassageIndex] + currentQuestion,
                    currentQuestion,
                  ),
                }}
              />
            ))}
          </div>
        </div>

        {/* Question Pane */}
        <div data-testid="reading-question-pane" className="w-1/2 overflow-y-auto p-6">
          <QuestionRenderer
            question={question}
            answer={answers[offsets[currentPassageIndex] + currentQuestion]}
            onAnswer={handleAnswer}
          />

          {/* Navigation */}
          <div className="mt-8 pt-4 border-t border-[#ebebeb] flex justify-between items-center">
            <button
              onClick={handlePrevious}
              disabled={currentPassageIndex === 0 && currentQuestion === 0}
              className="px-4 py-2 text-[13px] border border-[#ebebeb] rounded-lg hover:bg-[#f5f5f5] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              ← Назад
            </button>

            <div className="flex gap-1">
              {Array.from({ length: totalQuestions }).map((_, idx) => (
                <div
                  key={idx}
                  className={`w-2 h-2 rounded-full ${
                    idx === currentQuestion
                      ? "bg-[#1a1a18]"
                      : answers[offsets[currentPassageIndex] + idx]
                        ? "bg-[#10B981]"
                        : "bg-[#e5e5e3]"
                  }`}
                />
              ))}
            </div>

            <button
              onClick={handleNext}
              className="px-6 py-2 text-[13px] bg-[#1a1a18] text-white rounded-lg hover:bg-[#333]"
            >
              {isLastPassage && isLastQuestion
                ? "Завершить"
                : isLastQuestion
                  ? "Следующий текст →"
                  : "Далее →"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Подсветка в тексте пассажа.
 *
 * `insertQuestionIndex` — индекс вопроса типа insert ВНУТРИ пассажа.
 * Раньше он был зашит как 8 (в TOEFL это Q9) — при другой раскладке
 * вопросов маркеры [A]..[D] подсвечивались не на том вопросе, а выбранный
 * ответ читался из чужого ключа.
 */
function highlightContent(
  text: string,
  vocabWord: string | null,
  insertQuestionIndex: number | null,
  answers: Record<number, string | string[]>,
  passageOffset: number,
  currentQIndex: number,
): string {
  let result = text;

  if (vocabWord) {
    result = result.replace(
      new RegExp(`(${vocabWord})`, "gi"),
      '<span class="bg-[#DBEAFE] border-b-2 border-[#3B82F6] font-semibold">$1</span>',
    );
  }

  const markers = ["A", "B", "C", "D"];

  if (insertQuestionIndex !== null) {
    const answerKey = passageOffset + insertQuestionIndex;
    const selected = answers[answerKey];
    const isActive = currentQIndex === insertQuestionIndex;

    markers.forEach((marker) => {
      const regex = new RegExp(`\\[(${marker})\\]`, "g");
      const isSelected = selected === marker;
      const activeClass = isActive && isSelected ? "bg-[#2D6A4F]" : "bg-[#1a1a18]";
      const cursorClass = isActive ? "cursor-pointer" : "cursor-default";
      result = result.replace(
        regex,
        `<span class="inline-flex items-center justify-center w-[18px] h-[18px] ${activeClass} text-white text-[9px] font-bold rounded mx-0.5 ${cursorClass}">${marker}</span>`,
      );
    });
  }

  return result;
}

function QuestionRenderer({
  question,
  answer,
  onAnswer,
}: {
  question: TOEFLReadingTest["passages"][0]["questions"][0];
  answer: string | string[] | undefined;
  onAnswer: (answer: string | string[]) => void;
}) {
  if (question.type === "basic") {
    return (
      <div>
        <div className="text-[10px] text-[#a0a09b] tracking-wider uppercase mb-2">
          QUESTION {question.questionNumber}
        </div>
        <div className="text-[15px] font-serif text-[#1a1a18] leading-relaxed mb-4">
          {question.question}
        </div>
        <div className="space-y-2">
          {question.options.map((option, idx) => (
            <button
              key={idx}
              onClick={() => onAnswer(String.fromCharCode(65 + idx))}
              className={`w-full text-left p-3 rounded-lg border transition-all ${
                answer === String.fromCharCode(65 + idx)
                  ? "border-[#1a1a18] bg-[#F0EDE8]"
                  : "border-[#e5e5e3] hover:border-[#c5c5c3]"
              }`}
            >
              <span className="text-[11px] font-bold text-[#a0a09b] mr-2">
                {String.fromCharCode(65 + idx)}
              </span>
              <span className="text-[14px]">{stripOptionLetter(option)}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (question.type === "vocabulary") {
    return (
      <div>
        <div className="text-[10px] text-[#a0a09b] tracking-wider uppercase mb-2">
          QUESTION {question.questionNumber} — Vocabulary in Context
        </div>
        <div className="text-[15px] font-serif text-[#1a1a18] leading-relaxed mb-2">
          The word <strong className="text-[#3B82F6] bg-[#DBEAFE] px-1">{question.word}</strong> in
          the passage is closest in meaning to:
        </div>
        <div className="space-y-2">
          {question.options.map((option, idx) => (
            <button
              key={idx}
              onClick={() => onAnswer(String.fromCharCode(65 + idx))}
              className={`w-full text-left p-3 rounded-lg border transition-all ${
                answer === String.fromCharCode(65 + idx)
                  ? "border-[#1a1a18] bg-[#F0EDE8]"
                  : "border-[#e5e5e3] hover:border-[#c5c5c3]"
              }`}
            >
              <span className="text-[11px] font-bold text-[#a0a09b] mr-2">
                {String.fromCharCode(65 + idx)}
              </span>
              <span className="text-[14px]">{stripOptionLetter(option)}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (question.type === "insert") {
    const selectedPos = answer as string | undefined;

    return (
      <div>
        <div className="text-[10px] text-[#a0a09b] tracking-wider uppercase mb-2">
          QUESTION {question.questionNumber} — Insert a Sentence
        </div>
        <div className="text-[15px] font-serif text-[#1a1a18] leading-relaxed mb-3">
          Look at the four squares{" "}
          <strong className="bg-[#1a1a18] text-white px-1 text-[10px]">[■]</strong> that indicate
          where the following sentence could be added. Click on a square to select the position.
        </div>

        <div className="bg-[#F0EDE8] border-l-3 border-[#C8A97A] p-4 rounded-r-lg mb-4">
          <div className="text-[12px] text-[#a0a09b] uppercase tracking-wider mb-1">
            Sentence to insert
          </div>
          <div className="text-[14px] font-serif italic">"{question.sentenceToInsert}"</div>
        </div>

        <div className="bg-[#F8F6F2] border border-[#e5e5e3] rounded-lg p-4">
          <div className="text-[10px] text-[#a0a09b] uppercase tracking-wider mb-3">
            Выберите позицию
          </div>
          <div className="flex flex-wrap gap-2">
            {question.options.map((opt) => (
              <button
                key={opt.position}
                onClick={() => onAnswer(opt.position)}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-all ${
                  selectedPos === opt.position
                    ? "border-[#1a1a18] bg-[#F0EDE8]"
                    : "border-[#e5e5e3] hover:border-[#c5c5c3]"
                }`}
              >
                <span
                  className={`inline-flex items-center justify-center w-[16px] h-[16px] text-[8px] font-bold rounded ${
                    selectedPos === opt.position
                      ? "bg-[#2D6A4F] text-white"
                      : "bg-[#1a1a18] text-white"
                  }`}
                >
                  {opt.position}
                </span>
                <span className="text-[12px]">{opt.description}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (question.type === "proseSummary") {
    const selectedAnswers = (answer as string[]) || [];

    return (
      <div>
        <div className="text-[10px] text-[#a0a09b] tracking-wider uppercase mb-2">
          QUESTION {question.questionNumber} — Prose Summary
        </div>
        <div className="text-[15px] font-serif text-[#1a1a18] leading-relaxed mb-3">
          An introductory sentence for a brief summary of the passage is provided below. Complete
          the summary by selecting the <strong>THREE</strong> answer choices that express the most
          important ideas.
        </div>

        <div className="bg-[#F5F0E8] border border-[#e5e5e3] rounded-lg p-4 mb-4">
          <div className="text-[10px] text-[#a0a09b] uppercase tracking-wider mb-2">
            Introductory sentence (given)
          </div>
          <div className="text-[13px] font-serif">{question.introSentence}</div>
        </div>

        <div className="text-[11px] text-[#a0a09b] mb-2">
          Выбрано: {selectedAnswers.length} из 3
        </div>

        <div className="space-y-2">
          {question.options.map((opt) => {
            const isSelected = selectedAnswers.includes(opt.id);
            return (
              <button
                key={opt.id}
                onClick={() => {
                  if (isSelected) {
                    onAnswer(selectedAnswers.filter((a) => a !== opt.id));
                  } else if (selectedAnswers.length < 3) {
                    onAnswer([...selectedAnswers, opt.id]);
                  }
                }}
                className={`w-full text-left p-3 rounded-lg border transition-all ${
                  isSelected
                    ? "border-[#1a1a18] bg-[#F0EDE8]"
                    : "border-[#e5e5e3] hover:border-[#c5c5c3]"
                }`}
              >
                <span className="text-[11px] font-bold text-[#a0a09b] mr-2">{opt.id}</span>
                <span className="text-[13px]">{opt.text}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return null;
}

function TestResults({
  test,
  answers,
  onExit,
  listeningBlocks,
  listeningAnswers,
  speakingResults,
  writingResults,
}: {
  test: TOEFLReadingTest;
  answers: Record<number, string | string[]>;
  onExit: () => void;
  listeningBlocks?: TOEFLListeningBlock[];
  listeningAnswers?: ListeningAnswers;
  speakingResults?: SpeakingTaskResult[];
  writingResults?: WritingTaskResult[];
}) {
  const { reading, listening } = scoreReadingListening(
    test,
    answers,
    listeningBlocks ?? [],
    listeningAnswers ?? {},
  );

  // Раздел не сгенерирован — вместо выдуманного балла показываем сбой загрузки.
  if (!hasScoreableSections({ reading, listening })) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-white">
        <div className="max-w-[560px] w-full text-center">
          <p className="text-[16px] font-semibold text-[#EF4444] mb-2">
            Не удалось загрузить материалы экзамена
          </p>
          <p className="text-[13px] text-[#a0a09b] mb-6">
            Один из разделов не сгенерирован — результат не рассчитан. Вернитесь к панели и
            сгенерируйте тест заново.
          </p>
          <button
            onClick={onExit}
            className="w-full py-3 bg-[#1a1a18] text-white rounded-xl font-medium hover:bg-[#333]"
          >
            К панели
          </button>
        </div>
      </div>
    );
  }

  const speakingAvg =
    speakingResults && speakingResults.length > 0
      ? Math.round(
          speakingResults.reduce((s, r) => s + r.score.toefl_equivalent, 0) /
            speakingResults.length,
        )
      : 0;
  const writingAvg =
    writingResults && writingResults.length > 0
      ? Math.round(
          writingResults.reduce((s, r) => s + r.score.toefl_score, 0) / writingResults.length,
        )
      : 0;

  const readingToefl = sectionToeflScore(reading, 30);
  const listeningToefl = sectionToeflScore(listening, 30);
  const overallToefl = readingToefl + listeningToefl + speakingAvg + writingAvg;
  const passed = overallToefl >= 72;

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-8 bg-white">
      <div className="max-w-[560px] w-full text-center">
        <div
          className={`w-24 h-24 rounded-full flex items-center justify-center mx-auto mb-6 ${
            passed ? "bg-[#ecfdf5]" : "bg-[#fef2f2]"
          }`}
        >
          {passed ? (
            <svg
              className="w-12 h-12 text-[#10B981]"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M5 13l4 4L19 7"
              />
            </svg>
          ) : (
            <svg
              className="w-12 h-12 text-[#EF4444]"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          )}
        </div>

        <h2 className="text-[24px] font-semibold mb-2">
          {passed ? "Экзамен сдан!" : "Экзамен не пройден"}
        </h2>
        <p className="text-[#a0a09b] mb-6">
          {passed
            ? "Поздравляем! Вы показали хороший результат."
            : "Рекомендуем повторить материал и попробовать снова."}
        </p>

        <div className="bg-[#F8F6F2] rounded-xl p-6 mb-6">
          <div className="text-[48px] font-bold text-[#1a1a18] mb-1">{overallToefl}</div>
          <div className="text-[14px] text-[#a0a09b] mb-4">из 120 баллов TOEFL iBT</div>
          <div className="grid grid-cols-4 gap-3 text-[12px]">
            <div className="p-3 bg-white rounded-lg border border-[#DDD9D1]">
              <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-1">
                Reading
              </div>
              <div className="text-[18px] font-bold">{readingToefl}</div>
              <div className="text-[10px] text-[#7A7570]">
                {reading.correct}/{reading.total}
              </div>
            </div>
            <div className="p-3 bg-white rounded-lg border border-[#DDD9D1]">
              <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-1">
                Listening
              </div>
              <div className="text-[18px] font-bold">{listeningToefl}</div>
              <div className="text-[10px] text-[#7A7570]">
                {listening.correct}/{listening.total}
              </div>
            </div>
            <div className="p-3 bg-white rounded-lg border border-[#DDD9D1]">
              <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-1">
                Speaking
              </div>
              <div className="text-[18px] font-bold">{speakingAvg}</div>
              <div className="text-[10px] text-[#7A7570]">of 30</div>
            </div>
            <div className="p-3 bg-white rounded-lg border border-[#DDD9D1]">
              <div className="text-[9px] text-[#7A7570] font-mono tracking-wider uppercase mb-1">
                Writing
              </div>
              <div className="text-[18px] font-bold">{writingAvg}</div>
              <div className="text-[10px] text-[#7A7570]">of 30</div>
            </div>
          </div>
        </div>

        <button
          onClick={onExit}
          className="w-full py-3 bg-[#1a1a18] text-white rounded-xl font-medium hover:bg-[#333]"
        >
          Сохранить и вернуться
        </button>
      </div>
    </div>
  );
}
