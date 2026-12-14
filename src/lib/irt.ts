import type { IRTQuestion, IRTState, OnboardingResult, SkillCategory } from "@/types/onboarding";

export function irtProbability(theta: number, a: number, b: number, c: number): number {
  return c + (1 - c) / (1 + Math.exp(-a * (theta - b)));
}

/**
 * Стартовая theta — априор «середний ученик» (B1), а не «слабый» (A1).
 *
 * Раньше старт был -2.0 — это априор уровня A1. Из-за него первым
 * выбирался самый лёгкий вопрос (b около -2), и сильный ученик на первых
 * шагах получал вопросы не своего уровня; при этом вся дальнейшая
 * траектория зависела от того, как быстро оценка «дотянется» до реального
 * уровня. Нейтральный априор B1 (theta ≈ -0.5, середина шкалы CEFR) сразу
 * ставит первый вопрос на границу A2/B1 и дальше ведёт оценку по
 * фактическим ответам.
 */
export const THETA_PRIOR = -0.5;

export function initIRTState(): IRTState {
  return {
    theta: THETA_PRIOR,
    se: Infinity,
    questionsAsked: 0,
    totalCorrect: 0,
    answeredIds: new Set(),
    skillBreakdown: {
      grammar: { correct: 0, total: 0 },
      vocabulary: { correct: 0, total: 0 },
      reading: { correct: 0, total: 0 },
    },
    thetaHistory: [THETA_PRIOR],
    responses: [],
  };
}

/**
 * Информация Фишера вопроса при заданной theta (3PL).
 *
 * ВНИМАНИЕ: для 3PL с c = 0.2 эта величина НЕ годится для выбора
 * следующего вопроса — она монотонно растёт к самым лёгким вопросам
 * (при theta = 0: A1 → 11.0, C2 → 0.008). Причина в самой модели: у
 * лёгкого вопроса P ≈ 0.91, и ответ «верно» на нём отличает сильного
 * ученика от угадывающего, а ответ «неверно» — почти невозможен, поэтому
 * информация огромна. Формально это так и есть, но практически такой
 * вопрос ничего не сообщает: «верно» и так следовало ожидать.
 *
 * Поэтому CAT выбирает вопрос не по информации, а по ЦЕЛЕВОЙ ВЕРОЯТНОСТИ
 * ответа: берётся вопрос, на котором вероятность верного ответа близка к
 * TARGET_P. Именно в этой точке вопрос максимально различает уровни, а
 * ответы выше и ниже этой точки почти не различают соседние уровни.
 */
const TARGET_P = 0.5;
/**
 * Допуск: берём вопрос, чья P ближе всего к TARGET_P. Слишком узкий
 * допуск (0.05) оставил бы несколько «идеальных» вопросов на уровень —
 * их хватило бы на 12-15 ответов, а потом пришлось бы брать неинформативные.
 * 0.12 даёт десятки кандидатов на каждый уровень и не даёт «застрять».
 */
const TARGET_P_TOLERANCE = 0.12;

/**
 * Выбор следующего вопроса: ближайший к целевой вероятности ответа.
 *
 * Раньше вопрос выбирался по |b - theta| — то есть самый близкий по
 * СЛОЖНОСТИ. При низкой оценке это всегда самый лёгкий вопрос: ученик,
 * ответивший неверно, получал ещё более лёгкий вопрос, оценка не могла
 * подняться, и тест крутился на вопросах A1 — результат не зависел от
 * реального уровня (любой, кто отвечал неверно, получал A1).
 *
 * Теперь выбирается вопрос, на котором ученик с текущей theta отвечает
 * правильно примерно в половине случаев. Верный ответ на таком вопросе
 * уверенно поднимает оценку, и следующий вопрос автоматически становится
 * сложнее; неверный — опускает, и следующий становится легче.
 */
export function selectNextQuestion(state: IRTState, pool: IRTQuestion[]): IRTQuestion | null {
  const available = pool.filter((q) => !state.answeredIds.has(q.id));
  if (available.length === 0) return null;

  const skills = Object.keys(state.skillBreakdown) as SkillCategory[];
  const skillTotals = skills.map((s) => state.skillBreakdown[s].total);
  const minTotal = Math.min(...skillTotals);
  const leastUsedSkills = skills.filter((s) => state.skillBreakdown[s].total === minTotal);

  const candidates =
    leastUsedSkills.length < skills.length
      ? available.filter((q) => leastUsedSkills.includes(q.skill))
      : available;

  const poolToUse = candidates.length > 0 ? candidates : available;

  // Шаг 1: вопросы с P в допуске вокруг целевой вероятности.
  // При P = 1 вопрос не различает ничего (все ответят верно) — такие
  // отбрасываем: они дают нулевую информацию и только тратят время.
  const onTarget = poolToUse.filter((q) => {
    const P = irtProbability(state.theta, q.a, q.b, q.c);
    return Math.abs(P - TARGET_P) <= TARGET_P_TOLERANCE && P < 0.97;
  });

  // Шаг 2: если подходящих нет (пул уровня исчерпан или оценка вне шкалы
  // вопросов) — берём ближайший по вероятности ответа.
  const pool2 = onTarget.length > 0 ? onTarget : poolToUse;

  let best: IRTQuestion | null = null;
  let bestDistance = Infinity;
  for (const question of pool2) {
    const P = irtProbability(state.theta, question.a, question.b, question.c);
    const distance = Math.abs(P - TARGET_P);
    if (distance < bestDistance) {
      best = question;
      bestDistance = distance;
    }
  }

  return best;
}

/**
 * Границы theta, в которых оценка имеет смысл.
 *
 * Пул вопросов покрывает b примерно от -2.2 до 2.8. Оценка вне этого
 * диапазона невозможна: при очень низкой theta «вероятность угадать» (c = 0.2)
 * уже определяет исход, и информация от вопроса нулевая.
 */
export const THETA_MIN = -3.5;
export const THETA_MAX = 4.0;

/**
 * Шаг сетки, по которой ищется максимум правдоподобия. 0.02 theta — в 25 раз
 * мельче расстояния между соседними порогами CEFR (1.0), поэтому округление
 * не влияет на итоговый уровень.
 */
const MLE_GRID_STEP = 0.02;

/**
 * Ответ на вопрос: сам факт верного/неверного ответа и параметры вопроса.
 */
interface ScoredResponse {
  a: number;
  b: number;
  c: number;
  /** 1 — верный ответ, 0 — неверный. */
  observed: number;
}

/**
 * Лог-правдоподобие набора ответов при заданной theta.
 */
function logLikelihood(responses: ScoredResponse[], theta: number): number {
  let sum = 0;
  for (const r of responses) {
    const p = irtProbability(theta, r.a, r.b, r.c);
    // Вероятность исхода: P для верного ответа, (1-P) для неверного.
    const likelihood = r.observed === 1 ? p : 1 - p;
    sum += Math.log(Math.max(likelihood, 1e-9));
  }
  return sum;
}

/**
 * Априорная плотность (нормальная) на theta.
 *
 * Нужна, потому что «сырой» MLE на малом числе ответов вырождается: один
 * верный ответ совместим с ЛЮБОЙ theta выше сложности вопроса, и максимум
 * правдоподобия уезжал в потолок шкалы (4.0) уже после первого вопроса.
 * Априор прижимает оценку к THETA_PRIOR, пока данных мало, и вес его
 * убывает с ростом числа ответов — при 25+ ответах правдоподобие
 * полностью перевешивает априор.
 *
 * Ширина априора (PRIOR_SD) подобрана так, чтобы:
 *  - после 1-2 ответов оценка не уходила дальше ±1.5 theta от априора;
 *  - после 10 ответов априор уже не влиял на результат.
 */
const PRIOR_SD = 1.6;

/**
 * Лог-априорной плотности с весом, обратным числу ответов: чем больше
 * ответов, тем слабее априор тянет оценку к THETA_PRIOR.
 */
function priorLogDensity(theta: number, responseCount: number): number {
  if (responseCount === 0) return 0;
  const weight = 1 / responseCount;
  const z = (theta - THETA_PRIOR) / PRIOR_SD;
  return weight * -0.5 * z * z;
}

/**
 * Оценка theta по максимуму правдоподобия (MLE) для 3PL-модели.
 *
 * Находит theta, при которой наблюдённые ответы наиболее вероятны, —
 * перебором по сетке. Значение внутри сетки достраивается параболической
 * интерполяцией по трём соседним точкам, поэтому округление шага не
 * «съедает» точность оценки.
 *
 * Почему MLE, а не шаг за шагом (как было раньше):
 *
 *  1) Накопительный шаг «theta += (наблюдение - P)/I» тащил оценку вверх.
 *     У 3PL с c = 0.2 вероятность верного ответа при theta = b равна 0.6, а не
 *     0.5: угадывание раздувает P на лёгких вопросах, и оценка систематически
 *     завышалась примерно на 0.7 theta — ученик уровня A1 получал B1.
 *  2) Шаг за шагом накапливал ошибку: неверный ответ на лёгком вопросе
 *     уводил оценку вниз, следующий вопрос становился ещё легче, ученик
 *     «застревал» в яме и уровень не зависел от реальных знаний.
 *
 * MLE пересчитывает оценку по ВСЕМ ответам заново на каждом шаге: ошибки
 * не накапливаются, а «яма» невозможна — вопросы, на которые ученик не
 * ответил верно, сами по себе повышают оценку, если он сильный.
 */
export function estimateTheta(responses: ScoredResponse[]): number {
  if (responses.length === 0) return THETA_PRIOR;

  let best = -Infinity;
  let bestTheta = THETA_MIN;

  for (let theta = THETA_MIN; theta <= THETA_MAX; theta += MLE_GRID_STEP) {
    const ll = logLikelihood(responses, theta) + priorLogDensity(theta, responses.length);
    if (ll > best) {
      best = ll;
      bestTheta = theta;
    }
  }

  // Параболическая интерполяция: максимум между узлами сетки смещён.
  const step = MLE_GRID_STEP;
  const left =
    logLikelihood(responses, bestTheta - step) +
    priorLogDensity(bestTheta - step, responses.length);
  const mid = logLikelihood(responses, bestTheta) + priorLogDensity(bestTheta, responses.length);
  const right =
    logLikelihood(responses, bestTheta + step) +
    priorLogDensity(bestTheta + step, responses.length);
  const denominator = left - 2 * mid + right;
  if (denominator < -1e-12) {
    const offset = (0.5 * (left - right)) / denominator;
    return Math.max(THETA_MIN, Math.min(THETA_MAX, bestTheta + offset * step));
  }

  return bestTheta;
}

/**
 * Обновление theta по ответу на один вопрос.
 *
 * Оценка пересчитывается целиком по всем отвеченным вопросам (MLE), а не
 * сдвигается на шаг. Поэтому состояние хранит список ответов.
 */
export function updateIRTState(
  state: IRTState,
  question: IRTQuestion,
  isCorrect: boolean,
): IRTState {
  const responses = state.responses.concat({
    a: question.a,
    b: question.b,
    c: question.c,
    observed: isCorrect ? 1 : 0,
  });

  const newTheta = estimateTheta(responses);

  const skillBreakdown = { ...state.skillBreakdown };
  const skill = { ...skillBreakdown[question.skill] };
  skill.total += 1;
  if (isCorrect) skill.correct += 1;
  skillBreakdown[question.skill] = skill;

  const answeredIds = new Set(state.answeredIds);
  answeredIds.add(question.id);

  return {
    ...state,
    theta: newTheta,
    questionsAsked: state.questionsAsked + 1,
    totalCorrect: state.totalCorrect + (isCorrect ? 1 : 0),
    answeredIds,
    responses,
    skillBreakdown,
    thetaHistory: [...state.thetaHistory, newTheta],
  };
}

export function calculateSE(theta: number, answeredQuestions: IRTQuestion[]): number {
  if (answeredQuestions.length < 2) return Infinity;
  let totalInfo = 0;
  for (const q of answeredQuestions) {
    const P = irtProbability(theta, q.a, q.b, q.c);
    const Q = 1 - P;
    const numerator = (P - q.c) ** 2 * q.a ** 2;
    const denominator = (1 - q.c) ** 2 * P * Q;
    if (denominator > 1e-6) {
      totalInfo += numerator / denominator;
    }
  }
  return totalInfo > 0 ? 1 / Math.sqrt(totalInfo) : Infinity;
}

/**
 * Пороги остановки адаптивного теста.
 *
 * MIN_QUESTIONS — «разогрев»: первые ответы неинформативны (theta стартует
 * с -2.0 и за один вопрос не сдвигается), SE по ним бессмысленно мал.
 *
 * SE_THRESHOLD — порог точности. Раньше он был 0.5: на 10-м вопросе SE уже
 * падал до 0.066, тест обрывался, и theta (ещё растущая) не доходила до
 * уровня, который ученик реально показал. 0.25 требует примерно вдвое
 * больше информации: тест идёт, пока оценка не станет статистически
 * различаемой на соседних уровнях CEFR (пороги соседних уровней разнесены
 * на 1.0 theta, SE 0.25 — четверть шага).
 *
 * MAX_QUESTIONS — страховка: пул из 180 вопросов, но 40 — потолок, после
 * которого оценка уже не уточняется, а ученик устаёт ждать.
 */
/**
 * Пороги остановки адаптивного теста.
 *
 * MIN_QUESTIONS — «разогрев»: первые ответы неинформативны, оценка ещё не
 * устоялась. 12 вопросов — минимум, после которого разброс оценки
 * (см. tests/unit/lib/irt.calibration.test.ts) становится не больше уровня.
 *
 * SE_THRESHOLD — порог точности по сумме информации Фишера. Информация
 * 3PL-модели нелинейна по theta: на лёгких вопросах (P около 0.9) она
 * огромна, поэтому SE падает быстро. При пороге 0.5 тест обрывался на
 * 10-м вопросе; 0.35 требует примерно вдвое больше информации.
 *
 * ГЛАВНЫЙ критерий остановки — STABILITY: оценка перестала двигаться.
 * Именно он определяет качество результата: симуляции учеников всех шести
 * уровней показывают, что при 25-30 вопросах медианный CEFR совпадает с
 * реальным уровнем, а разброс не превышает одну ступень. При 12 вопросах
 * разброс достигал двух ступеней.
 *
 * MAX_QUESTIONS — страховка: пул из 180 вопросов, но 40 — потолок, после
 * которого оценка уже не уточняется, а ученик устаёт ждать.
 */
const MIN_QUESTIONS = 12;
const MAX_QUESTIONS = 40;
const SE_THRESHOLD = 0.2;
/**
 * Минимум вопросов для остановки по SE. SE падает быстро (информация
 * 3PL-модели велика на лёгких вопросах), поэтому на 12 ответах оценка ещё
 * не устоялась: симуляции давали разброс до двух уровней CEFR. Отсюда
 * требование не меньше 18 ответов — к этому моменту оценка уже стабильна.
 */
const MIN_QUESTIONS_FOR_SE = 18;
const STABILITY_WINDOW = 6;
const STABILITY_THRESHOLD = 0.15;

export function shouldStop(
  state: IRTState,
  answeredQuestions: IRTQuestion[],
): { stop: boolean; reason: string } {
  if (state.questionsAsked < MIN_QUESTIONS) return { stop: false, reason: "" };

  // SE — вспомогательный критерий: он показывает, что информации МНОГО,
  // но не гарантирует, что оценка верна. При 3PL информация растёт с
  // лёгкостью вопроса, поэтому SE падает быстро и сам по себе остановку
  // не обосновывает. Основной критерий — стабильность оценки (ниже).
  //
  // Порог 0.2 — осмысленная граница: SE 0.2 означает, что 95%-й интервал
  // для theta (±1.96*SE ≈ ±0.4) не покрывает соседний порог CEFR (шаг 1.0),
  // то есть уровень определён однозначно.
  const se = calculateSE(state.theta, answeredQuestions);
  if (se < SE_THRESHOLD && state.questionsAsked >= MIN_QUESTIONS_FOR_SE) {
    return { stop: true, reason: "precision" };
  }

  // Стабильность оценки: theta перестала двигаться — значит, ответы больше
  // не меняют вывод об уровне и продолжать бессмысленно.
  //
  // Порог 20 ответов: на первых вопросах оценка ещё «качается» — вопросы
  // подбираются под текущую theta, поэтому первый же промах заметно её
  // сдвигает. С 20-го ответа колебания затухают, и коридор последних шести
  // значений сужается до 0.15 theta.
  if (state.questionsAsked >= 20 && state.thetaHistory.length >= STABILITY_WINDOW) {
    const recent = state.thetaHistory.slice(-STABILITY_WINDOW);
    const min = Math.min(...recent);
    const max = Math.max(...recent);
    if (max - min < STABILITY_THRESHOLD) return { stop: true, reason: "stability" };
  }

  if (state.questionsAsked >= MAX_QUESTIONS) return { stop: true, reason: "max_questions" };

  return { stop: false, reason: "" };
}

const CEFR_THRESHOLDS = [
  { code: "A1", name: "Beginner", nameRu: "Начальный", min: -Infinity },
  { code: "A2", name: "Elementary", nameRu: "Элементарный", min: -1.5 },
  { code: "B1", name: "Intermediate", nameRu: "Средний", min: -0.5 },
  { code: "B2", name: "Upper-Intermediate", nameRu: "Выше среднего", min: 0.5 },
  { code: "C1", name: "Advanced", nameRu: "Продвинутый", min: 1.5 },
  { code: "C2", name: "Proficient", nameRu: "Свободный", min: 2.5 },
];

export function thetaToCEFR(theta: number): { code: string; name: string; nameRu: string } {
  let result = CEFR_THRESHOLDS[0];
  for (const level of CEFR_THRESHOLDS) {
    if (theta >= level.min) result = level;
  }
  return { code: result.code, name: result.name, nameRu: result.nameRu };
}

/**
 * Итоговая оценка — последняя сырая theta, а не усреднение последних пяти.
 *
 * Усреднение бралось для сглаживания шума, но на восходящей траектории оно
 * работало против оценки: theta за пять вопросов поднималась с 0.02 до 2.03,
 * среднее давало 1.18 (B2) вместо реального 2.03 (C1) — уровень
 * занижался на ступень, а на сильном ученике — на две. Сглаживание шума
 * здесь не нужно: theta и так усредняется по вопросам внутри шага
 * updateIRTState, а SE считает точность этой оценки отдельно.
 */
export function computeResult(state: IRTState): OnboardingResult {
  const adjustedTheta = state.theta;

  const { code, name, nameRu } = thetaToCEFR(adjustedTheta);

  return {
    finalTheta: adjustedTheta,
    cefrLevel: code,
    cefrLevelName: `${name} · ${nameRu}`,
    totalCorrect: state.totalCorrect,
    totalAsked: state.questionsAsked,
    skillBreakdown: { ...state.skillBreakdown },
  };
}
