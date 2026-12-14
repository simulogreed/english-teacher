import { GrammarLessonCard } from "./GrammarLessonCard";
import { PracticalLessonCard, type PracticalLessonData } from "./PracticalLessonCard";
import { VocabularyCard } from "./VocabularyCard";
import { PracticeHub } from "./practice/PracticeHub";
import { RoadmapCard } from "./RoadmapCard";
import { RoleplaySceneCard } from "../roleplay/RoleplaySceneCard";
import type { LessonPracticeContext } from "@/lib/decomposeMessage";
import type { ActiveQuiz } from "@/types/quiz";
import type { CompletedQuizState } from "@/types/chat";
import type { RoleplayScene } from "@/types/roleplay";

interface GrammarData {
  _agent?: string;
  _tool?: string;
  title: string;
  subtitle: string;
  objectives?: string[];
  ruleSummary: string;
  rules: {
    label: string;
    formula: string;
    explanation: string;
    examples: { sentence: string; translation: string }[];
    exceptions?: { case: string; detail: string; example: string }[];
  }[];
  usageScenarios: {
    situation: string;
    description: string;
    examples: { sentence: string; translation: string }[];
  }[];
  commonMistakes?: {
    mistake: string;
    correction: string;
    why: string;
  }[];
  memoryHook: string;
  degraded?: boolean;
}

interface VocabData {
  words: {
    word: string;
    partOfSpeech: string;
    translation: string;
    example: string;
  }[];
  degraded?: boolean;
}

interface QuizData {
  questions: {
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  }[];
}

interface RoadmapData {
  goal: string;
  level: string;
  units: Array<{ title: string; description: string }>;
}

interface LessonResultRendererProps {
  messageId: string;
  parts: { toolName: string; result: unknown; context?: LessonPracticeContext }[];
  activeQuiz: ActiveQuiz | null;
  completedQuizStates: CompletedQuizState[];
  onQuizAnswer: (index: number) => void;
  onQuizAdvance: () => void;
  onQuizRetry: () => void;
  onQuizComplete: () => void;
  /** Активный квиз: «Продолжить →» открывает следующий юнит плана. */
  onContinueLesson?: () => void;
}

export function LessonResultRenderer({
  messageId,
  parts,
  activeQuiz,
  completedQuizStates,
  onQuizAnswer,
  onQuizAdvance,
  onQuizRetry,
  onQuizComplete,
  onContinueLesson,
}: LessonResultRendererProps) {
  return (
    <div className="flex flex-col gap-4 w-full">
      {parts.map((part, i) => {
        switch (part.toolName) {
          case "generateGrammarLesson": {
            const { _agent, _tool, ...grammarData } = part.result as GrammarData;
            return <GrammarLessonCard key={i} {...grammarData} />;
          }
          case "generatePracticalLesson": {
            const { _agent, _tool, ...practicalData } = part.result as PracticalLessonData & {
              _agent?: string;
              _tool?: string;
            };
            return <PracticalLessonCard key={i} {...practicalData} />;
          }
          case "generateVocabulary":
            return <VocabularyCard key={i} {...(part.result as VocabData)} />;
          case "generateQuiz":
            // Раздел практики: сетка карточек-активностей, квиз — одна из них.
            return (
              <PracticeHub
                key={i}
                messageId={messageId}
                quiz={part.result as QuizData}
                context={part.context}
                activeQuiz={activeQuiz}
                completedQuizStates={completedQuizStates}
                onQuizAnswer={onQuizAnswer}
                onQuizAdvance={onQuizAdvance}
                onQuizRetry={onQuizRetry}
                onQuizComplete={onQuizComplete}
                onContinueLesson={onContinueLesson}
              />
            );
          case "generateRoadmap":
            return <RoadmapCard key={i} {...(part.result as RoadmapData)} />;
          case "generateRoleplayScene": {
            const { _agent, _tool, ...sceneData } = part.result as RoleplayScene & {
              _agent?: string;
              _tool?: string;
            };
            return <RoleplaySceneCard key={i} scene={sceneData as RoleplayScene} />;
          }
          default:
            return null;
        }
      })}
    </div>
  );
}
