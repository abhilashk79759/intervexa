import type { VoicePerformanceEvaluation } from '@/types/database';
import { VOICE_CRITERIA, voiceCriterionKeys } from '@/services/voicePerformanceRubric';

export default function VoiceEvaluationDetails({ evaluation }: { evaluation: VoicePerformanceEvaluation }) {
  const feedback = [
    { label: 'Strengths', items: evaluation.strengths },
    { label: 'Weaknesses', items: evaluation.weaknesses },
    { label: 'Incorrect answers', items: evaluation.incorrectAnswers.map(item => `${item.question} “${item.quote}” — ${item.correction}`) },
    { label: 'Missing answers', items: evaluation.missingAnswers },
    { label: 'Improvement suggestions', items: evaluation.improvements },
  ];

  return (
    <div className="space-y-5">
      <section className="glass-panel rounded-2xl p-5" aria-label="Voice interview criteria">
        <h2 className="font-bold">Voice Interview Evaluation</h2>
        <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {voiceCriterionKeys.map(key => (
            <div key={key} className="flex items-baseline justify-between gap-3 border-b border-slate-200 py-2 text-sm">
              <dt>{VOICE_CRITERIA[key].label} <span className="text-xs text-slate-500">({VOICE_CRITERIA[key].weight}%)</span></dt>
              <dd className="shrink-0 font-semibold">{evaluation.scores[key]}/10</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm font-semibold">Final Voice Interview Score {evaluation.scoreOutOfTen}/10 ({evaluation.percent}%)</p>
      </section>
      <section className="glass-panel rounded-2xl p-5" aria-label="AI feedback">
        <h2 className="font-bold">AI Feedback</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {feedback.map(group => (
            <div key={group.label}>
              <h3 className="text-sm font-semibold">{group.label}</h3>
              {group.items.length ? <ul className="mt-1 list-disc space-y-1 ps-4 text-sm">
                {group.items.map((item, index) => <li key={index}>{item}</li>)}
              </ul> : <p className="mt-1 text-sm text-slate-500">None recorded.</p>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
