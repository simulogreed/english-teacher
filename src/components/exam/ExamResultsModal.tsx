import { useState, useEffect } from "react";
import { getExamSession } from "@/lib/db";
import type { ExamSession } from "@/types/toefl";

interface ExamResultsModalProps {
  examId: string;
  onClose: () => void;
}

export function ExamResultsModal({ examId, onClose }: ExamResultsModalProps) {
  const [exam, setExam] = useState<ExamSession | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getExamSession(examId)
      .then((data) => {
        setExam(data);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [examId]);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
        <div className="w-10 h-10 border-2 border-white border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!exam) {
    return (
      <div
        className="fixed inset-0 bg-black/40 flex items-center justify-center z-50"
        onClick={onClose}
      >
        <div className="bg-white rounded-2xl p-8 max-w-md w-full text-center">
          <p className="text-[14px] text-[#6b6b67]">Результаты не найдены</p>
          <button
            onClick={onClose}
            className="mt-4 px-6 py-2 bg-[#1a1a18] text-white rounded-lg text-[13px] font-semibold"
          >
            Закрыть
          </button>
        </div>
      </div>
    );
  }

  const recs = exam.recommendations;
  const totalScore = exam.overallScore ?? 0;
  const readingPct = exam.readingTotal
    ? Math.round(((exam.readingScore ?? 0) / exam.readingTotal) * 100)
    : 0;
  const listeningPct = exam.listeningTotal
    ? Math.round(((exam.listeningScore ?? 0) / exam.listeningTotal) * 100)
    : 0;

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl max-w-[680px] w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#1a1a18] text-white rounded-t-2xl p-6">
          <div className="flex justify-between items-start">
            <div>
              <div className="text-[10px] opacity-50 font-mono tracking-wider uppercase mb-1">
                Exam Results
              </div>
              <div className="text-[20px] font-semibold font-serif">
                TOEFL iBT — Level {exam.level}
              </div>
              <div className="text-[11px] opacity-60 mt-1">
                {exam.completedAt
                  ? new Date(exam.completedAt).toLocaleDateString("ru-RU", {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : ""}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] opacity-50 font-mono tracking-wider uppercase mb-1">
                Overall Score
              </div>
              <div className="text-[36px] font-bold text-[#C8A97A]">{totalScore}</div>
              <div className="text-[10px] opacity-50">of 120</div>
            </div>
          </div>
        </div>

        {/* Section Scores */}
        <div className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <SectionScoreCard
              label="Reading"
              score={exam.readingScore ?? 0}
              total={exam.readingTotal ?? 0}
              toefl={
                exam.readingTotal
                  ? Math.round(((exam.readingScore ?? 0) / exam.readingTotal) * 30)
                  : 0
              }
              pct={readingPct}
            />
            <SectionScoreCard
              label="Listening"
              score={exam.listeningScore ?? 0}
              total={exam.listeningTotal ?? 0}
              toefl={
                exam.listeningTotal
                  ? Math.round(((exam.listeningScore ?? 0) / exam.listeningTotal) * 30)
                  : 0
              }
              pct={listeningPct}
            />
            <SectionScoreCard
              label="Speaking"
              score={exam.speakingScore}
              total={30}
              toefl={exam.speakingScore ?? 0}
              pct={Math.round(((exam.speakingScore ?? 0) / 30) * 100)}
            />
            <SectionScoreCard
              label="Writing"
              score={exam.writingScore}
              total={30}
              toefl={exam.writingScore ?? 0}
              pct={Math.round(((exam.writingScore ?? 0) / 30) * 100)}
            />
          </div>

          {/* Recommendations */}
          {recs && (
            <div className="border border-[#DDD9D1] rounded-xl overflow-hidden">
              <div className="bg-[#F8F6F2] px-5 py-3 border-b border-[#DDD9D1]">
                <div className="text-[10px] font-mono tracking-wider uppercase text-[#7A7570]">
                  Recommendations & Analysis
                </div>
              </div>
              <div className="p-5 space-y-4">
                <p className="text-[13px] text-[#2A2420] leading-[1.7]">{recs.summary}</p>

                {Object.entries(recs.sections).map(([key, section]) => {
                  if (!section) return null;
                  const label =
                    {
                      reading: "Reading",
                      listening: "Listening",
                      speaking: "Speaking",
                      writing: "Writing",
                    }[key] ?? key;
                  return (
                    <div key={key} className="border border-[#ebebeb] rounded-lg p-4">
                      <div className="text-[12px] font-semibold mb-2">{label}</div>
                      {section.strengths.length > 0 && (
                        <div className="mb-2">
                          {section.strengths.map((s, i) => (
                            <div
                              key={i}
                              className="text-[12px] text-[#2D6A4F] leading-[1.5] flex gap-2"
                            >
                              <span className="shrink-0">+</span> {s}
                            </div>
                          ))}
                        </div>
                      )}
                      {section.improvements.length > 0 && (
                        <div>
                          {section.improvements.map((imp, i) => (
                            <div
                              key={i}
                              className="text-[12px] text-[#9B2335] leading-[1.5] flex gap-2"
                            >
                              <span className="shrink-0">!</span> {imp}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}

                {recs.nextSteps.length > 0 && (
                  <div className="bg-[#EDF4FF] border border-[#BFDBFE] rounded-lg p-4">
                    <div className="text-[10px] font-mono tracking-wider uppercase text-[#1E3A5F] mb-2">
                      Next Steps
                    </div>
                    {recs.nextSteps.map((step, i) => (
                      <div key={i} className="text-[12px] text-[#1E3A5F] leading-[1.5] flex gap-2">
                        <span className="shrink-0 font-semibold">{i + 1}.</span> {step}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Speaking Task Details */}
          {exam.speakingTasks && exam.speakingTasks.length > 0 && (
            <div className="border border-[#DDD9D1] rounded-xl overflow-hidden">
              <div className="bg-[#F8F6F2] px-5 py-3 border-b border-[#DDD9D1]">
                <div className="text-[10px] font-mono tracking-wider uppercase text-[#7A7570]">
                  Speaking Tasks Detail
                </div>
              </div>
              <div className="p-5 space-y-3">
                {exam.speakingTasks.map((task, i) => (
                  <div key={i} className="border border-[#ebebeb] rounded-lg p-3">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-semibold">
                        Task {i + 1} — {task.task_type.replace(/_/g, " ")}
                      </span>
                      <span className="text-[12px] font-semibold">
                        {task.score.toefl_equivalent}/30
                      </span>
                    </div>
                    <div className="text-[11px] text-[#7A7570] mb-1">
                      D: {task.score.scores.delivery}/4 · L: {task.score.scores.language_use}/4 · T:{" "}
                      {task.score.scores.topic_dev}/4 · WPM: {task.wpm}
                    </div>
                    <p className="text-[11px] text-[#6b6b67] italic line-clamp-2">
                      {task.transcript.slice(0, 150)}...
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Writing Task Details */}
          {exam.writingTasks && exam.writingTasks.length > 0 && (
            <div className="border border-[#DDD9D1] rounded-xl overflow-hidden">
              <div className="bg-[#F8F6F2] px-5 py-3 border-b border-[#DDD9D1]">
                <div className="text-[10px] font-mono tracking-wider uppercase text-[#7A7570]">
                  Writing Tasks Detail
                </div>
              </div>
              <div className="p-5 space-y-3">
                {exam.writingTasks.map((task, i) => (
                  <div key={i} className="border border-[#ebebeb] rounded-lg p-3">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-semibold">
                        Task {i + 1} — {task.task_type.replace(/_/g, " ")}
                      </span>
                      <span className="text-[12px] font-semibold">
                        {task.score.toefl_score}/30 · {task.word_count} words
                      </span>
                    </div>
                    {task.score.feedback.improvements.length > 0 && (
                      <div className="space-y-1">
                        {task.score.feedback.improvements.map((imp, j) => (
                          <p key={j} className="text-[11px] text-[#9B2335]">
                            ! {imp}
                          </p>
                        ))}
                      </div>
                    )}
                    {task.score.feedback.vocabulary_suggestions.map((vs, j) => (
                      <div key={j} className="text-[11px] text-[#7A7570]">
                        <span className="line-through">{vs.original}</span> →{" "}
                        <span className="font-semibold">{vs.better}</span> ({vs.reason})
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          <button
            onClick={onClose}
            className="w-full py-3 bg-[#1a1a18] text-white rounded-xl text-[14px] font-semibold hover:bg-[#333] mt-2"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}

function SectionScoreCard({
  label,
  score,
  total,
  toefl,
  pct,
}: {
  label: string;
  score: number | null;
  total: number;
  toefl: number;
  pct: number;
}) {
  return (
    <div className="p-4 border border-[#DDD9D1] rounded-xl">
      <div className="text-[10px] font-mono tracking-wider uppercase text-[#7A7570] mb-2">
        {label}
      </div>
      <div className="flex items-end justify-between">
        <div>
          <span className="text-[24px] font-bold">{score ?? "—"}</span>
          <span className="text-[12px] text-[#7A7570]">/{total}</span>
        </div>
        <div className="text-right">
          <div className="text-[14px] font-semibold">{toefl}/30</div>
          <div className="w-[60px] h-1.5 bg-[#f0f0f0] rounded-full overflow-hidden mt-1">
            <div
              className="h-full rounded-full"
              style={{
                width: `${pct}%`,
                backgroundColor: pct >= 70 ? "#10B981" : pct >= 50 ? "#F59E0B" : "#EF4444",
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
