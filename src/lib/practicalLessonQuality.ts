/**
 * Программный гейт практического урока.
 *
 * Локальная модель склонна подменять functional lesson грамматической
 * лекцией, повторять фразы, оставлять английский текст в русском переводе
 * или придумывать «фразы» вида "Present Simple". Здесь отбрасываем записи,
 * которые нельзя показать ученику, и проверяем итоговый объект схемой.
 */
import type { z } from "zod";
import { practicalLessonSchema } from "@/agents/choreographer/schemas";

export type PracticalLesson = z.infer<typeof practicalLessonSchema>;

export interface SanitizePracticalLessonResult {
  ok: boolean;
  lesson: PracticalLesson;
  removed: string[];
  reason?: string;
}

const LATIN_RE = /[A-Za-z]/;
const CYRILLIC_RE = /[А-Яа-яЁё]/;
const GRAMMAR_LABEL_RE =
  /^(present|past|future|tense|grammar|subject|verb|object|rule|form|structure|артикл|время|правило|форма|подлежащее|сказуемое)\b/i;

function clean(text: string | undefined): string {
  return (text ?? "").trim().replace(/\s+/g, " ");
}

function key(text: string): string {
  return clean(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ");
}

function validEnglish(text: string): boolean {
  return LATIN_RE.test(text);
}

function validRussian(text: string): boolean {
  return CYRILLIC_RE.test(text);
}

function isUsablePhrase(phrase: string): boolean {
  const text = clean(phrase);
  if (!text || !validEnglish(text)) return false;
  if (text.split(/\s+/).length < 2) return false;
  return !GRAMMAR_LABEL_RE.test(text);
}

/**
 * Fallback не изображает «настоящий» урок по теме, но остаётся честным
 * практическим каркасом: универсальные фразы выживания в разговоре + задача.
 * UI получает degraded=true, поэтому ученик видит предупреждение.
 */
export function practicalLessonScaffold(topic: string, scope?: string): PracticalLesson {
  const setting = scope?.trim() || `Разговорная ситуация по теме «${topic}».`;
  return {
    title: topic,
    subtitle:
      "Сейчас потренируем универсальные фразы, которые помогают справиться почти в любой ситуации общения. Это упрощённый каркас — повторите его и запросите урок ещё раз.",
    objectives: [
      "Вежливо начать разговор и попросить помощь.",
      "Переспросить, если вы не поняли собеседника.",
      "Завершить разговор и поблагодарить.",
    ],
    scenario: {
      title: topic,
      setting,
      goal: "Получить нужную информацию и понять ответ собеседника.",
      roles: [
        { role: "Student", task: "Задаёт вопросы и уточняет информацию." },
        { role: "English Teacher", task: "Отвечает как собеседник в реальной ситуации." },
      ],
    },
    keyPhrases: [
      {
        phrase: "Could you help me, please?",
        translation: "Не могли бы вы мне помочь, пожалуйста?",
        whenToUse: "Когда нужно вежливо обратиться за помощью.",
        example: "Excuse me, could you help me, please?",
      },
      {
        phrase: "I'm sorry, I didn't catch that.",
        translation: "Извините, я не расслышал(а).",
        whenToUse: "Когда собеседник говорит слишком быстро или непонятно.",
        example: "I'm sorry, I didn't catch that. Could you say it again?",
      },
      {
        phrase: "Could you say that again, please?",
        translation: "Не могли бы вы повторить это, пожалуйста?",
        whenToUse: "Когда нужно попросить повторить фразу.",
        example: "Could you say that again, please? More slowly, please.",
      },
      {
        phrase: "Thank you very much.",
        translation: "Большое спасибо.",
        whenToUse: "Когда разговор завершён и вы хотите поблагодарить.",
        example: "Thank you very much for your help.",
      },
    ],
    dialogue: [
      {
        speaker: "Student",
        line: "Excuse me, could you help me, please?",
        translation: "Извините, не могли бы вы мне помочь?",
      },
      {
        speaker: "Teacher",
        line: "Of course. What do you need?",
        translation: "Конечно. Что вам нужно?",
      },
      {
        speaker: "Student",
        line: "I'm sorry, I didn't catch that. Could you say that again, please?",
        translation: "Извините, я не расслышал(а). Не могли бы вы повторить?",
      },
      {
        speaker: "Teacher",
        line: "Sure. What do you need?",
        translation: "Конечно. Что вам нужно?",
      },
    ],
    productionTask: {
      prompt: "Составьте свой короткий диалог по теме и произнесите его вслух.",
      checklist: [
        "Есть вежливое обращение.",
        "Есть просьба или вопрос.",
        "Есть уточнение или реакция на ответ.",
      ],
    },
    memoryHook: "Help me → catch that → say it again → thank you.",
  };
}

export function sanitizePracticalLesson(input: PracticalLesson): SanitizePracticalLessonResult {
  const removed: string[] = [];
  const title = clean(input.title);
  const subtitle = clean(input.subtitle);
  const objectives = (input.objectives ?? [])
    .map(clean)
    .filter((item) => {
      if (!item || !validRussian(item)) {
        removed.push(`objective без русского текста: «${item}»`);
        return false;
      }
      return true;
    })
    .slice(0, 4);

  const scenario = {
    title: clean(input.scenario.title),
    setting: clean(input.scenario.setting),
    goal: clean(input.scenario.goal),
    roles: input.scenario.roles
      .map((role) => ({ role: clean(role.role), task: clean(role.task) }))
      .filter((role) => {
        if (!role.role || !validRussian(role.task)) {
          removed.push(`роль без задачи на русском: «${role.role}»`);
          return false;
        }
        return true;
      }),
  };

  const seenPhrases = new Set<string>();
  const keyPhrases = input.keyPhrases
    .map((item) => ({
      phrase: clean(item.phrase),
      translation: clean(item.translation),
      whenToUse: clean(item.whenToUse),
      example: clean(item.example),
    }))
    .filter((item) => {
      const k = key(item.phrase);
      if (!isUsablePhrase(item.phrase)) {
        removed.push(`непригодная фраза: «${item.phrase}»`);
        return false;
      }
      if (!validRussian(item.translation) || !validRussian(item.whenToUse)) {
        removed.push(`фраза без русского объяснения: «${item.phrase}»`);
        return false;
      }
      if (!validEnglish(item.example)) {
        removed.push(`пример без английского текста: «${item.phrase}»`);
        return false;
      }
      if (seenPhrases.has(k)) {
        removed.push(`дубль фразы: «${item.phrase}»`);
        return false;
      }
      seenPhrases.add(k);
      return true;
    })
    .slice(0, 8);

  const dialogue = input.dialogue
    .map((line) => ({
      speaker: clean(line.speaker),
      line: clean(line.line),
      translation: clean(line.translation),
    }))
    .filter((line) => {
      if (!line.speaker || !validEnglish(line.line) || !validRussian(line.translation)) {
        removed.push(`реплика диалога отбракована: «${line.line}»`);
        return false;
      }
      return true;
    })
    .slice(0, 10);

  const commonMistakes = (input.commonMistakes ?? [])
    .map((item) => ({
      mistake: clean(item.mistake),
      correction: clean(item.correction),
      why: clean(item.why),
    }))
    .filter((item) => {
      if (
        !validEnglish(item.mistake) ||
        !validEnglish(item.correction) ||
        !validRussian(item.why)
      ) {
        removed.push(`частная ошибка отбракована: «${item.mistake}»`);
        return false;
      }
      return true;
    })
    .slice(0, 3);

  const productionTask = {
    prompt: clean(input.productionTask.prompt),
    checklist: input.productionTask.checklist.map(clean).filter(Boolean).slice(0, 5),
  };
  if (!validRussian(productionTask.prompt) || productionTask.checklist.length < 2) {
    removed.push("продуктивное задание неполное");
  }

  const candidate: PracticalLesson = {
    title,
    subtitle,
    objectives,
    scenario,
    keyPhrases,
    dialogue,
    ...(commonMistakes.length > 0 ? { commonMistakes } : {}),
    productionTask,
    memoryHook: clean(input.memoryHook),
  };

  if (
    !title ||
    !validRussian(subtitle) ||
    objectives.length === 0 ||
    !scenario.title ||
    !validRussian(scenario.setting) ||
    !validRussian(scenario.goal) ||
    scenario.roles.length < 2 ||
    keyPhrases.length < 4 ||
    dialogue.length < 4 ||
    !validRussian(productionTask.prompt) ||
    productionTask.checklist.length < 2
  ) {
    return {
      ok: false,
      lesson: candidate,
      removed,
      reason: "после проверки осталось слишком мало пригодного практического материала",
    };
  }

  const parsed = practicalLessonSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      lesson: candidate,
      removed,
      reason: `schema: ${issue?.path.join(".") || "lesson"} — ${issue?.message || "invalid lesson"}`,
    };
  }

  return { ok: true, lesson: parsed.data, removed };
}
