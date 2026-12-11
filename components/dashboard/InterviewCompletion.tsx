'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { BarChart3, Check, ChevronLeft, CircleCheck, CircleX, Code2, Coins, House, Mic } from 'lucide-react';
import confetti from 'canvas-confetti';
import { useAuth } from '@/context/AuthContext';
import { CODING_PASS_PERCENT, INTERVIEW_PASS_PERCENT, passesCodingRound, passesInterviewRound } from '@/types/codingEligibility';
import type { InterviewResult } from '@/types/database';
import { describeCompletion, getCompletionEvaluation } from '@/services/completionEvaluation';
import VoiceEvaluationDetails from './VoiceEvaluationDetails';
import TopBar from './TopBar';
import './interview-completion.css';

function percent(score: number | null) {
  return score === null ? 'Not scored' : `${Number(score.toFixed(2))}%`;
}

function RoundCard({ coding, score, passed, requirement }: {
  coding: boolean;
  score: number | null;
  passed: boolean;
  requirement: string;
}) {
  const status = passed ? 'PASSED' : 'REJECTED';
  const Icon = coding ? Code2 : Mic;
  const StatusIcon = passed ? CircleCheck : CircleX;
  const tone = passed ? 'pass' : 'fail';
  return (
    <section className="completion-card completion-round" data-tone={tone}>
      <h2><span className="completion-icon"><Icon size={22} /></span>{coding ? 'Coding Round Evaluation' : 'Voice Interview Evaluation'}</h2>
      <div className="completion-round-score">
        {score !== null && <strong>{percent(score)}</strong>}
        <span className="completion-pill" data-tone={tone}><StatusIcon size={17} />{status}</span>
      </div>
      <dl className="completion-round-details">
        <div><dt>Your Score</dt><dd>{percent(score)}</dd></div>
        <div><dt>Required Score</dt><dd>{requirement}</dd></div>
        <div><dt>{coding ? 'Eligibility' : 'Evaluation Status'}</dt><dd>{coding && score !== null ? passed ? 'Eligible' : 'Not Eligible' : status}</dd></div>
      </dl>
    </section>
  );
}


export default function InterviewCompletion({ result, candidateName, jobPosition, inline = false }: {
  result: InterviewResult;
  candidateName?: string;
  jobPosition?: string;
  inline?: boolean;
}) {
  const { user } = useAuth();
  const evaluation = getCompletionEvaluation(result);
  const { codingScore, voiceScore, finalStatus } = evaluation;
  const codingRequirement = `At least ${CODING_PASS_PERCENT}%`;
  const voiceRequirement = `Above ${INTERVIEW_PASS_PERCENT}%`;
  const codingPassed = passesCodingRound(codingScore);
  const voicePassed = passesInterviewRound(voiceScore);
  const name = candidateName || result.fullname || 'Candidate';
  const role = jobPosition || result.jobPosition || 'Mock Interview';
  const resultId = encodeURIComponent(result.id || result.interview_id);
  const selected = finalStatus === 'selected';
  const tone = selected ? 'pass' : 'fail';
  const StatusIcon = selected ? CircleCheck : CircleX;
  const dashboard = user?.role === 'recruiter' || user?.role === 'admin' ? '/recruiter/dashboard' : '/candidate';

  useEffect(() => {
    if (inline) window.history.replaceState(null, '', `/evaluation?id=${resultId}&completed=1`);
  }, [inline, resultId]);

  useEffect(() => {
    if (!selected || !result.id || !user?.id) return;
    const key = `interview-selection-v1:${user.id}:${result.id}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, 'true');
    } catch { return; }
    void confetti({ particleCount: 75, spread: 65, origin: { y: .22 }, colors: ['#00883c', '#38b879', '#b8efd0'], disableForReducedMotion: true });
  }, [result.id, selected, user?.id]);

  return (
    <div className="completion-page">
      <TopBar title={`Welcome back, ${name.split(' ')[0]}!`} actionButton={typeof user?.credits === 'number' ? (
        <span className="completion-pill" data-tone="pass"><Coins size={16} />Credits: {user.credits}</span>
      ) : undefined} />
      <main className="completion-main">
        <nav className="completion-crumb" aria-label="Breadcrumb"><Link href="/history"><ChevronLeft size={16} />My Interviews</Link><span>/</span><span aria-current="page">Interview Completed</span></nav>
        <div className="completion-content">
          <header className="completion-hero">
            <span className="completion-check"><Check size={38} strokeWidth={3} /></span>
            <h1>Interview Completed</h1>
            <p>Thank you, <strong>{name}</strong>. Your session for <strong className="completion-role">{role}</strong> is complete.</p>
            {selected && <p className="completion-congratulations">Congratulations! You Are Selected!</p>}
          </header>
          <div className="completion-rounds">
            <RoundCard coding score={codingScore} passed={codingPassed} requirement={codingRequirement} />
            <RoundCard coding={false} score={voiceScore} passed={voicePassed} requirement={voiceRequirement} />
          </div>
          <section className="completion-card completion-overall" aria-label="Overall Evaluation Summary">
            <div className="completion-summary">
              <h2>Evaluation Summary</h2>
              <ul>
                {([['Coding Round', codingScore, codingPassed], ['Voice Interview', voiceScore, voicePassed]] as const).map(([label, score, passed]) => (
                  <li key={label}><i /><span>{label}</span><strong>{percent(score)}</strong><small>{passed ? 'PASSED' : 'REJECTED'}</small></li>
                ))}
              </ul>
            </div>
            <div className="completion-status">
              <h2>Final Status</h2>
              <span className="completion-pill" data-tone={tone}><StatusIcon size={21} />{selected ? 'SELECTED' : 'REJECTED'}</span>
              <p>{describeCompletion(evaluation)}</p>
            </div>
          </section>
          {result.scores?.voice_evaluation && <div className="mt-5"><VoiceEvaluationDetails evaluation={result.scores.voice_evaluation} /></div>}
          <div className="completion-actions">
            <a href={`/evaluation?id=${resultId}`}><BarChart3 size={19} />View Evaluation</a>
            <Link href={dashboard}><House size={19} />Return to Dashboard</Link>
          </div>
        </div>
      </main>
    </div>
  );
}
