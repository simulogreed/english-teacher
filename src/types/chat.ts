import type { ChoreographerMessage } from "@/agents/choreographer/agent";

export interface CompletedQuizState {
  messageId: string;
  score: number;
  isPassed: boolean;
  retryCount: number;
  questionsCount: number;
}

export interface QuizStateData {
  activeQuiz: {
    messageId: string;
    currentQuestion: number;
    score: number;
    userAnswers: (number | null)[];
    retryCount: number;
    isCompleted: boolean;
    isPassed: boolean;
    answeredCurrent: boolean;
  } | null;
  completedQuizIds: string[];
  completedQuizStates: CompletedQuizState[];
}

export interface ChatMeta {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
  projectId: string | null;
}

export interface Chat extends ChatMeta {
  messages: ChoreographerMessage[];
  quizState?: QuizStateData;
}

export interface Project {
  id: string;
  name: string;
  customPrompt: string;
  createdAt: Date;
  updatedAt: Date;
}

export type ChatGroup = "today" | "yesterday" | "thisWeek" | "thisMonth" | "older";

export function getChatGroup(date: Date): ChatGroup {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays === 0) return "today";
  if (diffDays === 1) return "yesterday";
  if (diffDays < 7) return "thisWeek";
  if (diffDays < 30) return "thisMonth";
  return "older";
}

export function getGroupLabel(group: ChatGroup): string {
  const labels: Record<ChatGroup, string> = {
    today: "Сегодня",
    yesterday: "Вчера",
    thisWeek: "Эта неделя",
    thisMonth: "Этот месяц",
    older: "Старее",
  };
  return labels[group];
}
