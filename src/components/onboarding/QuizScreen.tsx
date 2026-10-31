import type { IRTQuestion } from "@/types/onboarding";

interface QuizScreenProps {
  question: IRTQuestion;
  questionNumber: number;
  selectedAnswer: number | null;
  hasAnswered: boolean;
  onSelectAnswer: (index: number) => void;
  onNext: () => void;
}

const CEFR_LABELS: Record<string, string> = {
  A1: "A1 · Базовый",
  A2: "A2 · Начальный",
  B1: "B1 · Средний",
  B2: "B2 · Выше среднего",
  C1: "C1 · Продвинутый",
  C2: "C2 · Свободный",
};

export function QuizScreen({
  question,
  questionNumber,
  selectedAnswer,
  hasAnswered,
  onSelectAnswer,
  onNext,
}: QuizScreenProps) {
  return (
    <div className="animate-[fadeUp_0.35s_ease]">
      <div className="text-[12px] text-[var(--color-secondary-foreground)] mb-7 tracking-[0.04em]">
        Вопрос {questionNumber}
      </div>

      <div className="bg-[#F5E8D8] rounded-[22px] p-6 pb-5 mb-6">
        <span className="inline-block bg-[#EDD5B3] text-[#8B6A3E] text-[11px] font-medium px-2.5 py-1 rounded-full mb-3 tracking-[0.03em]">
          {CEFR_LABELS[question.cefrLevel] ?? question.cefrLevel}
        </span>
        <p className="text-[17px] font-medium text-[#2C1A0A] leading-[1.45] m-0">{question.text}</p>
      </div>

      <div className="flex flex-col gap-2.5">
        {question.options.map((option, i) => {
          let optionClass = "bg-white border-[0.5px] border-[var(--color-border)]";
          if (hasAnswered && i === question.correctIndex) {
            optionClass = "bg-[#EAF5E9] border-[#5CB85C]";
          } else if (hasAnswered && i === selectedAnswer && i !== question.correctIndex) {
            optionClass = "bg-[#FDF0EF] border-[#E05C5C]";
          } else if (!hasAnswered && selectedAnswer === i) {
            optionClass = "bg-[#1A1A1A] border-[#1A1A1A]";
          }

          let textClass = "text-[var(--color-foreground)]";
          if (hasAnswered && i === question.correctIndex) {
            textClass = "text-[#2E6B2E]";
          } else if (hasAnswered && i === selectedAnswer && i !== question.correctIndex) {
            textClass = "text-[#8B2020]";
          } else if (!hasAnswered && selectedAnswer === i) {
            textClass = "text-white";
          }

          let radioBorder = "border-[var(--color-border)]";
          let radioFill = "bg-transparent";
          if (!hasAnswered && selectedAnswer === i) {
            radioBorder = "border-white";
            radioFill = "bg-white";
          }

          return (
            <button
              key={i}
              onClick={() => !hasAnswered && onSelectAnswer(i)}
              disabled={hasAnswered}
              className={`${optionClass} rounded-[16px] px-4 py-3.5 flex items-center gap-3.5 cursor-pointer transition-all duration-150 text-left ${hasAnswered ? "" : "hover:bg-[#FAF6F1] hover:border-[var(--color-border)] active:scale-[0.985]"}`}
            >
              <span
                className={`w-5 h-5 min-w-[20px] rounded-full border-[1.5px] ${radioBorder} flex items-center justify-center transition-colors duration-150`}
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full ${radioFill} transition-colors duration-150`}
                />
              </span>
              <span className={`text-[15px] leading-[1.4] ${textClass}`}>{option}</span>
            </button>
          );
        })}
      </div>

      <button
        onClick={onNext}
        disabled={!hasAnswered}
        className="w-full py-4 bg-[#1A1A1A] text-white border-none rounded-[14px] text-[16px] font-medium cursor-pointer mt-6 transition-all hover:opacity-[0.88] active:scale-[0.98] disabled:opacity-35 disabled:cursor-not-allowed"
      >
        Далее →
      </button>
    </div>
  );
}
