import { useState } from "react";
import type { OnboardingSetup } from "@/types/onboarding";
import type { StudentGender } from "@/types/student-profile";

const GOAL_PRESETS = [
  { id: "ielts", label: "IELTS / TOEFL", emoji: "certificate" },
  { id: "business", label: "Business English", emoji: "briefcase" },
  { id: "travel", label: "Travel English", emoji: "plane" },
  { id: "general", label: "General English", emoji: "book" },
  { id: "movies", label: "Movies without subtitles", emoji: "tv" },
  { id: "conversation", label: "Conversational English", emoji: "chat" },
  { id: "pronunciation", label: "Pronunciation", emoji: "mic" },
  { id: "academic", label: "Academic English", emoji: "graduation" },
  { id: "grammar", label: "Grammar foundation", emoji: "book" },
  { id: "job", label: "Job interview", emoji: "briefcase" },
  { id: "daily", label: "Daily communication", emoji: "chat" },
] as const;

const LESSONS_OPTIONS = [1, 2, 3, 4, 5, 6, 7];

const GENDER_OPTIONS = [
  { value: "male", label: "Мужской" },
  { value: "female", label: "Женский" },
  { value: "unspecified", label: "Другое" },
] as const satisfies ReadonlyArray<{ value: StudentGender; label: string }>;

interface SetupScreenProps {
  onComplete: (setup: OnboardingSetup) => void;
}

export function SetupScreen({ onComplete }: SetupScreenProps) {
  const [name, setName] = useState("");
  const [gender, setGender] = useState<StudentGender | null>(null);
  const [selectedGoals, setSelectedGoals] = useState<Set<string>>(new Set());
  const [lessonsPerWeek, setLessonsPerWeek] = useState(3);

  const toggleGoal = (id: string) => {
    setSelectedGoals((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else if (next.size < 3) {
        next.add(id);
      }
      return next;
    });
  };

  const handleSubmit = () => {
    if (!name.trim() || !gender) return;
    onComplete({
      name: name.trim(),
      gender,
      goals: [...selectedGoals],
      lessonsPerWeek,
    });
  };

  return (
    <div className="animate-[fadeUp_0.35s_ease]">
      <div className="text-center mb-8">
        <div className="text-[22px] font-semibold text-[#1a1a1a] mb-2">Давайте знакомиться!</div>
        <div className="text-[14px] text-[#6b6b67]">
          Расскажите немного о себе, чтобы мы могли настроить обучение
        </div>
      </div>

      <div className="mb-6">
        <label className="block text-[12px] text-[#6b6b67] mb-2 font-medium">КАК ВАС ЗОВУТ?</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ваше имя"
          className="w-full px-4 py-3 border border-[#e8e8e8] rounded-xl text-[15px] text-[#1a1a1a] bg-white focus:outline-none focus:border-[#1a1a1a] transition-colors"
          autoFocus
        />
      </div>

      <div className="mb-6">
        <label className="block text-[12px] text-[#6b6b67] mb-2 font-medium">
          ВАШ ПОЛ{" "}
          <span className="text-[#a0a09b] font-normal">
            (чтобы репетитор правильно согласовывал обращения)
          </span>
        </label>
        <div className="flex gap-2">
          {GENDER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setGender(opt.value)}
              aria-pressed={gender === opt.value}
              className={`flex-1 py-2.5 rounded-xl text-[14px] font-medium border transition-all ${
                gender === opt.value
                  ? "bg-[#1a1a1a] text-white border-[#1a1a1a]"
                  : "bg-white text-[#1a1a1a] border-[#e8e8e8] hover:border-[#999]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-6">
        <label className="block text-[12px] text-[#6b6b67] mb-2 font-medium">
          ЦЕЛЬ ОБУЧЕНИЯ <span className="text-[#a0a09b] font-normal">(до 3)</span>
        </label>
        <div className="flex flex-wrap gap-2">
          {GOAL_PRESETS.map((goal) => (
            <button
              key={goal.id}
              onClick={() => toggleGoal(goal.id)}
              className={`px-3 py-2 rounded-xl text-[13px] font-medium border transition-all ${
                selectedGoals.has(goal.id)
                  ? "bg-[#1a1a1a] text-white border-[#1a1a1a]"
                  : "bg-white text-[#1a1a1a] border-[#e8e8e8] hover:border-[#999]"
              }`}
            >
              {goal.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-8">
        <label className="block text-[12px] text-[#6b6b67] mb-2 font-medium">УРОКОВ В НЕДЕЛЮ</label>
        <div className="flex gap-2">
          {LESSONS_OPTIONS.map((n) => (
            <button
              key={n}
              onClick={() => setLessonsPerWeek(n)}
              className={`flex-1 py-2.5 rounded-xl text-[14px] font-medium border transition-all ${
                n === lessonsPerWeek
                  ? "bg-[#1a1a1a] text-white border-[#1a1a1a]"
                  : "bg-white text-[#1a1a1a] border-[#e8e8e8] hover:border-[#999]"
              }`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>

      <button
        onClick={handleSubmit}
        disabled={!name.trim() || gender === null}
        className="w-full py-4 bg-[#1A1A1A] text-white border-none rounded-[14px] text-[16px] font-medium cursor-pointer transition-all hover:opacity-[0.88] active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Начать обучение
      </button>
    </div>
  );
}
