import type { TOEFLListeningBlock, TOEFLReadingTest } from "@/types/toefl";
import { passageOffsets } from "./answerKeys";

/** Ответы Reading: ключ = индекс пассажа * 10 + номер вопроса в пассаже. */
export type ReadingAnswers = Record<number, string | string[]>;
/** Ответы Listening: ключ блока → (номер вопроса → ответ). */
export type ListeningAnswers = Record<string, Record<number, string | string[]>>;

export interface SectionScore {
  correct: number;
  total: number;
}

export interface ExamSectionScores {
  reading: SectionScore;
  listening: SectionScore;
}

/**
 * Единственная копия логики подсчёта Reading + Listening — юнит-тестируемая
 * и чистая, чтобы оба вызывающих места (сейв секций и финал экзамена) не
 * расходились. `total` — реальное число сгенерированных вопросов, а не
 * константа 20: неполная генерация не превращается в «зачёт за 10 из 20».
 */
export function scoreReadingListening(
  test: TOEFLReadingTest | null | undefined,
  readingAnswers: ReadingAnswers,
  listeningBlocks: TOEFLListeningBlock[],
  listeningAnswers: ListeningAnswers,
): ExamSectionScores {
  let readingCorrect = 0;
  let readingTotal = 0;

  // Ключи ответов — по фактическим длинам пассажей (passageOffsets), а не
  // по захардкоженной десятке: иначе при пассаже ≠10 вопросов ключи
  // пересекались, и ответ на один вопрос читался как ответ на другой.
  const offsets = passageOffsets(test?.passages ?? []);

  test?.passages.forEach((passage, pIdx) => {
    readingTotal += passage.questions.length;
    passage.questions.forEach((q, qIdx) => {
      const key = offsets[pIdx] + qIdx;
      const userAnswer = readingAnswers[key];
      if (q.type === "basic" || q.type === "vocabulary") {
        if (userAnswer === String.fromCharCode(65 + q.correctIndex)) readingCorrect++;
      } else if (q.type === "insert") {
        if (userAnswer === q.correctPosition) readingCorrect++;
      } else if (q.type === "proseSummary") {
        const userArr = (userAnswer as string[]) || [];
        const correctSet = new Set(q.correctAnswers);
        readingCorrect += userArr.filter((a) => correctSet.has(a)).length;
      }
    });
  });

  let listeningCorrect = 0;
  let listeningTotal = 0;

  listeningBlocks.forEach((block, bIdx) => {
    listeningTotal += block.questions.length;
    const blockAnswers = listeningAnswers[bIdx] ?? {};
    block.questions.forEach((q, qIdx) => {
      const userAnswer = blockAnswers[qIdx];
      if (!userAnswer) return;
      if (q.table) {
        const userTable = userAnswer as unknown as Record<string, string>;
        q.table.rows.forEach((row, rIdx) => {
          if (userTable[rIdx] === row.correct_col) listeningCorrect++;
        });
      } else if (q.select_count === 2) {
        const userArr = userAnswer as string[];
        const correctSet = new Set(q.correct_ids);
        listeningCorrect += userArr.filter((a) => correctSet.has(a)).length;
      } else {
        if (userAnswer === q.correct_ids[0]) listeningCorrect++;
      }
    });
  });

  return {
    reading: { correct: readingCorrect, total: readingTotal },
    listening: { correct: listeningCorrect, total: listeningTotal },
  };
}

/**
 * Вклад секции в итоговый балл TOEFL. Раздел без вопросов даёт 0 —
 * деления на ноль и NaN не происходит.
 */
export function sectionToeflScore(score: SectionScore, maxPoints: number): number {
  return score.total > 0 ? Math.round((score.correct / score.total) * maxPoints) : 0;
}

/** false, если хоть один раздел не сгенерирован — результат сохранять нельзя. */
export function hasScoreableSections(scores: ExamSectionScores): boolean {
  return scores.reading.total > 0 && scores.listening.total > 0;
}
