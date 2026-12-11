import type { InterviewResult } from '@/types/database';
import { CODING_PASS_PERCENT, INTERVIEW_PASS_PERCENT, passesCodingRound, passesInterviewRound } from '@/types/codingEligibility';
import { describeCompletion, getCompletionEvaluation } from '@/services/completionEvaluation';
import { Code2, Mic } from 'lucide-react';
import VoiceEvaluationDetails from './VoiceEvaluationDetails';

export function getInterviewEvaluationPercent(result: InterviewResult): number | null {
  return getCompletionEvaluation(result).voiceScore;
}

export default function EvaluationSummary({ result }: { result: InterviewResult }) {
  const completion = getCompletionEvaluation(result);
  const rounds = [
    { label: 'Coding Round Evaluation', icon: Code2, score: completion.codingScore, requirement: `At least ${CODING_PASS_PERCENT}%`, passed: passesCodingRound(completion.codingScore) },
    { label: 'Voice Interview Evaluation', icon: Mic, score: completion.voiceScore, requirement: `Above ${INTERVIEW_PASS_PERCENT}%`, passed: passesInterviewRound(completion.voiceScore) },
  ];
  return (
    <div className="space-y-5 text-left">
      <div className="grid gap-4 sm:grid-cols-2">
        {rounds.map(({ label, icon: Icon, score, requirement, passed }) => (
          <section key={label} className="glass-panel space-y-2 rounded-2xl p-5" aria-label={label}>
            <h2 className="flex items-center gap-2 text-sm font-bold"><Icon size={18} aria-hidden />{label}</h2>
            <p className="text-2xl font-extrabold">{score === null ? 'Not scored' : `${score}%`}</p>
            <p className="text-sm">Required score {requirement}</p>
            <p className={`text-sm font-bold ${passed ? 'text-emerald-700' : 'text-rose-700'}`}>{passed ? 'PASSED' : 'REJECTED'}</p>
          </section>
        ))}
      </div>
      <section className="glass-panel rounded-2xl p-5" aria-label="Final status">
        <h2 className="font-bold">Final Status</h2>
        <span className={`mt-2 inline-flex rounded-full px-3 py-1 text-sm font-bold ${completion.finalStatus === 'selected' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
          {completion.finalStatus === 'selected' ? 'SELECTED' : 'REJECTED'}
        </span>
        <p className="mt-2 text-sm">{describeCompletion(completion)}</p>
      </section>
      {result.scores?.voice_evaluation && <VoiceEvaluationDetails evaluation={result.scores.voice_evaluation} />}
    </div>
  );
}
