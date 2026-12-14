import { LessonLabel } from "./LessonLabel";

interface PracticalRole {
  role: string;
  task: string;
}

interface PracticalPhrase {
  phrase: string;
  translation: string;
  whenToUse: string;
  example: string;
}

interface PracticalDialogueLine {
  speaker: string;
  line: string;
  translation: string;
}

interface PracticalMistake {
  mistake: string;
  correction: string;
  why: string;
}

export interface PracticalLessonData {
  title: string;
  subtitle: string;
  objectives: string[];
  scenario: {
    title: string;
    setting: string;
    goal: string;
    roles: PracticalRole[];
  };
  keyPhrases: PracticalPhrase[];
  dialogue: PracticalDialogueLine[];
  commonMistakes?: PracticalMistake[];
  productionTask: {
    prompt: string;
    checklist: string[];
  };
  memoryHook: string;
  degraded?: boolean;
}

export function PracticalLessonCard({
  title,
  subtitle,
  objectives,
  scenario,
  keyPhrases,
  dialogue,
  commonMistakes,
  productionTask,
  memoryHook,
  degraded,
}: PracticalLessonData) {
  return (
    <div className="bg-[#fafafa] border border-[#f0f0f0] rounded-[4px_14px_14px_14px] p-3.5 max-w-[640px]">
      <LessonLabel color="pink" text="Практика" />

      {degraded && (
        <div
          role="status"
          className="mb-2 rounded-lg border border-[#f0d9a8] bg-[#fff8e8] px-2.5 py-2 text-[11px] leading-[1.45] text-[#7a5c00]"
        >
          Урок собран в упрощённом режиме. Повторите фразы и запросите практический урок ещё раз.
        </div>
      )}

      <div className="text-[15px] font-semibold text-[#1a1a1a] mb-2">{title}</div>
      <div className="text-[13px] text-[#555] leading-[1.65] mb-3 bg-[#fdf6fa] rounded-lg px-3 py-2.5">
        {subtitle}
      </div>

      {objectives.length > 0 && (
        <div className="mb-3 rounded-lg border border-[#f1dfe9] bg-white px-3 py-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#b04b7a] mb-1">
            После урока вы сможете
          </div>
          <ul className="list-disc pl-4 text-[12px] text-[#555] leading-[1.5]">
            {objectives.map((objective, index) => (
              <li key={index}>{objective}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mb-3 rounded-[10px] border border-[#f0dfe7] bg-[#fffafd] p-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#b04b7a] mb-1">
          Ситуация
        </div>
        <div className="text-[13px] font-semibold text-[#1a1a1a] mb-1">{scenario.title}</div>
        <div className="text-[12px] text-[#555] leading-[1.55]">{scenario.setting}</div>
        <div className="text-[12px] text-[#555] leading-[1.55] mt-1">
          <span className="font-medium text-[#1a1a1a]">Задача:</span> {scenario.goal}
        </div>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {scenario.roles.map((role, index) => (
            <div key={index} className="rounded-md bg-white px-2.5 py-1.5">
              <div className="text-[11.5px] font-medium text-[#1a1a1a]">{role.role}</div>
              <div className="text-[11px] text-[#777] leading-[1.45]">{role.task}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="mb-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#b04b7a] mb-1.5">
          Ключевые фразы
        </div>
        <div className="flex flex-col gap-1.5">
          {keyPhrases.map((item, index) => (
            <div key={index} className="rounded-[10px] border border-[#efefef] bg-white p-2.5">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-[13px] font-semibold text-[#1a1a1a]">{item.phrase}</span>
                <span className="text-[11.5px] text-[#8b6fe8]">{item.translation}</span>
              </div>
              <div className="text-[11.5px] text-[#666] leading-[1.45] mt-0.5">
                {item.whenToUse}
              </div>
              <div className="text-[11.5px] text-[#888] italic leading-[1.45] mt-0.5">
                {item.example}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mb-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#b04b7a] mb-1.5">
          Диалог-образец
        </div>
        <div className="flex flex-col gap-1.5">
          {dialogue.map((line, index) => (
            <div
              key={index}
              className={`max-w-[88%] rounded-[11px] px-3 py-1.5 ${
                index % 2 === 0
                  ? "self-start rounded-[3px_11px_11px_11px] bg-[#f2f2f2]"
                  : "self-end rounded-[11px_3px_11px_11px] bg-[#f9eaf2]"
              }`}
            >
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#b04b7a]">
                {line.speaker}
              </div>
              <div className="text-[12.5px] text-[#1a1a1a] leading-[1.5]">{line.line}</div>
              <div className="text-[11px] text-[#888] italic leading-[1.4]">{line.translation}</div>
            </div>
          ))}
        </div>
      </div>

      {commonMistakes && commonMistakes.length > 0 && (
        <div className="mb-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#e6a23c] mb-1.5">
            Ловушки
          </div>
          <div className="rounded-[10px] border border-[#f5e6d0] bg-white p-3">
            {commonMistakes.map((item, index) => (
              <div key={index} className="mb-2 last:mb-0">
                <div className="text-[12px] leading-[1.5]">
                  <span className="text-[#cc4444] line-through">{item.mistake}</span>
                  {" → "}
                  <span className="text-[#2e7d32] font-medium">{item.correction}</span>
                </div>
                <div className="text-[11.5px] text-[#888] mt-0.5">{item.why}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mb-3 rounded-[10px] border border-[#dce9df] bg-[#f6fbf7] p-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#2e7d32] mb-1">
          Ваша очередь
        </div>
        <div className="text-[12.5px] text-[#444] leading-[1.55]">{productionTask.prompt}</div>
        <ul className="mt-1.5 list-disc pl-4 text-[11.5px] text-[#555] leading-[1.45]">
          {productionTask.checklist.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      </div>

      <div className="bg-[#fff9e6] border border-[#f0e6c0] rounded-[10px] px-3 py-2.5">
        <div className="text-[11px] font-semibold text-[#c9960c] mb-1">Запомни</div>
        <div className="text-[13px] text-[#5a4800] font-medium leading-[1.5]">{memoryHook}</div>
      </div>
    </div>
  );
}
