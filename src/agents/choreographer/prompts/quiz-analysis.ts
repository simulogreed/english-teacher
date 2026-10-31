/**
 * Промпт анализатора результата квиза (quizAnalysisSchema).
 *
 * Один текст на два вызова: анализ обычного квиза по теме (`useProfileSync`)
 * и анализ итогового теста учебного плана (`ChatCard`). Раньше там были два
 * разных текста, которые уже разошлись набором ожидаемых полей.
 */
export interface QuizAnalysisVars {
  /** Тема квиза или описание итогового теста. */
  topic: string;
  score: number;
  total: number;
  passed?: boolean;
  /** Неправильные ответы: тексты вопросов или темы, где студент ошибся. */
  wrongAnswers: string[];
  /** Темы, покрытые тестом (для итогового теста учебного плана). */
  coveredTopics?: string;
}

export function buildQuizAnalysisPrompt(vars: QuizAnalysisVars): string {
  const { topic, score, total, passed, wrongAnswers, coveredTopics } = vars;
  const status = typeof passed === "boolean" ? (passed ? "PASSED" : "FAILED") : null;
  const wrong = wrongAnswers.length > 0 ? wrongAnswers.join("; ") : "none";

  return `Analyze a student's quiz result on "${topic}".
${coveredTopics ? `Topics covered: ${coveredTopics}.\n` : ""}Score: ${score}/${total}${status ? ` (${status})` : ""}.
Wrong answers / weak areas: ${wrong}.

The student is a Russian-speaking English learner.
Provide:
- summary: 1-2 sentence context summary
- strong: up to 3 areas where student showed confidence (short phrases in English)
- weak: up to 3 specific weak areas from wrong answers (short phrases in English)
- tip: up to 2 study tips (in Russian, with English phrases)
- comment: brief tutor note in Russian about overall performance`;
}
