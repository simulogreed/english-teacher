/**
 * ЕДИНСТВЕННАЯ ТОЧКА ВХОДА КО ВСЕМ ПРОМПТАМ ПРИЛОЖЕНИЯ.
 *
 * Хочешь посмотреть или поправить промпт — открывай эту папку (`prompts/`),
 * импортируй из этого файла. Правило: новый промпт живёт здесь, а не инлайном
 * в компоненте или в `execute` инструмента.
 *
 * Карта файлов (по фичам):
 *   router.ts            системный промпт хореографа-роутера
 *   toolDocs.ts          реестр инструментов (описания для роутера и tool())
 *   context.ts           compose() — склейка базового промпта с контекстом
 *   chat.ts              личность Emma (инструмент chat)
 *   grammar.ts           грамматический урок
 *   practical.ts         практический/функциональный урок
 *   intro.ts             введение в тему/план (startIntro)
 *   vocabulary.ts        лексика (стартовая + в составе урока)
 *   wordCard.ts          карточка одного слова (глобальный поиск вокабуляра)
 *   quiz.ts              квиз
 *   practice.ts          карточки практики урока (чтение/письмо/перевод/диалог)
 *   roadmap.ts           учебный план
 *   correction.ts        анализ ошибок студента
 *   drill.ts              микро-задание на одну конструкцию (startDrill)
 *   reader.ts            graded reader: план книги, текст и JSON главы (startReader)
 *   quiz-analysis.ts     анализ результата квиза
 *   roleplay-scene.ts    генерация сцены ролевой игры
 *   roleplay-character.ts системный промпт персонажа (useRoleplayChat)
 *   toefl-reading.ts     TOEFL Reading
 *   toefl-listening.ts   TOEFL Listening
 *   toefl-writing.ts     TOEFL Writing
 *   toefl-speaking.ts    TOEFL Speaking
 */

export { compose, type PromptContext, type StudentContext } from "./context";

export { TOOL_DOCS, TOOL_NAMES, toolDoc, type ToolDoc } from "./toolDocs";

export { buildRouterPrompt } from "./router";

export { CHAT_PERSONALITY_PROMPT } from "./chat";

export {
  buildGrammarPrompt,
  buildGrammarOutlinePrompt,
  buildGrammarRuleDetailPrompt,
  buildGrammarExtrasPrompt,
  grammarLevelBand,
  type GrammarPromptVars,
} from "./grammar";

export { buildPracticalLessonPrompt, type PracticalPromptVars } from "./practical";

export { buildIntroPrompt, type IntroPromptVars } from "./intro";

export { buildVocabularyPrompt, type VocabularyPromptVars } from "./vocabulary";

export { buildWordCardPrompt, type WordCardPromptVars } from "./wordCard";

export { buildQuizPrompt, type QuizPromptVars } from "./quiz";
export { buildPracticalQuizPrompt, type PracticalQuizPromptVars } from "./quiz";

export {
  buildReadingTextPrompt,
  buildWritingCheckPrompt,
  buildTranslationSentencesPrompt,
  buildTranslationCheckPrompt,
  buildDialoguePrompt,
  buildDialogueReplyPrompt,
  type PracticePromptVars,
} from "./practice";

export { buildRoadmapPrompt, type RoadmapPromptVars } from "./roadmap";

export { buildCorrectionPrompt, type CorrectionPromptVars } from "./correction";

export { buildDrillPrompt, type DrillPromptVars } from "./drill";

export {
  buildReaderPlanPrompt,
  buildReaderChapterTextPrompt,
  buildReaderChapterJsonPrompt,
  buildReaderRepairNote,
  buildReaderJsonRepairNote,
  buildReaderAfterReadingPrompt,
  buildReaderAfterReadingRepairNote,
  type ReaderPlanPromptVars,
  type ReaderChapterTextPromptVars,
  type ReaderChapterJsonPromptVars,
  type ReaderAfterReadingPromptVars,
} from "./reader";

export { buildQuizAnalysisPrompt, type QuizAnalysisVars } from "./quiz-analysis";

export { buildRoleplayScenePrompt, type RoleplayScenePromptVars } from "./roleplay-scene";

export { buildCharacterPrompt } from "./roleplay-character";

export { CEFR_READING_RULES, buildReadingSystemPrompt, buildReadingPrompt } from "./toefl-reading";

export {
  buildListeningSystemPrompt,
  buildListeningPrompt,
  pickTopic,
  LECTURE_TOPICS,
  CONVERSATION_TOPICS,
} from "./toefl-listening";

export {
  WRITING_TASK1_SYSTEM,
  WRITING_TASK2_SYSTEM,
  WRITING_SCORING_SYSTEM,
  buildWritingScoringPrompt,
} from "./toefl-writing";

export {
  SPEAKING_TASK_SPECS,
  SPEAKING_SYSTEM,
  SPEAKING_SCORING_SYSTEM,
  buildSpeakingScoringPrompt,
  type SpeakingTaskSpec,
} from "./toefl-speaking";
