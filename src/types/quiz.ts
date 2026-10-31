export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface ActiveQuiz {
  messageId: string;
  questions: QuizQuestion[];
  currentQuestion: number;
  score: number;
  userAnswers: (number | null)[];
  retryCount: number;
  isCompleted: boolean;
  isPassed: boolean;
  answeredCurrent: boolean;
}
