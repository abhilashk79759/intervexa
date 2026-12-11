'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Code2, UserRound } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { getClientAuthHeaders } from '@/services/authClient';
import { VoiceInterviewShell, useVoiceProfileName } from '@/components/voice/VoiceInterviewView';
import CandidateNameField from '@/components/voice/CandidateNameField';
import CodingEditor from './CodingEditor';
import { CODING_PASS_PERCENT, passesCodingRound, type AssessmentProgress, type AssessmentSolution } from '@/types/codingEligibility';
import type { TestCaseExecutionResult } from '@/types/coding';

const QualifiedCandidate = createContext<Pick<AssessmentProgress, 'name' | 'score' | 'status'> | null>(null);
export const useQualifiedCandidateName = () => useContext(QualifiedCandidate)?.name || '';
export const useQualifiedCodingEvaluation = () => useContext(QualifiedCandidate);

type InterviewDetails = { role: string; experience?: string; difficulty: string; duration: string };

function CandidateInformation({ details, onStart, starting }: {
  details: InterviewDetails;
  onStart: (name: string) => void;
  starting: boolean;
}) {
  const profileName = useVoiceProfileName();
  const [typedName, setTypedName] = useState<string | null>(null);
  const name = typedName ?? profileName;

  return (
    <form className="voice-setup-form" onSubmit={event => { event.preventDefault(); if (name.trim()) onStart(name.trim()); }}>
      <section className="voice-setup-card">
        <div className="voice-section-head"><h2><UserRound />Candidate Details</h2></div>
        <dl className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="font-semibold">Job Role</dt><dd>{details.role}</dd></div>
          <div><dt className="font-semibold">Experience Level</dt><dd>{details.experience || 'As configured for this role'}</dd></div>
          <div><dt className="font-semibold">Interview Difficulty</dt><dd>{details.difficulty}</dd></div>
          <div><dt className="font-semibold">Interview Duration</dt><dd>{details.duration}</dd></div>
        </dl>
        <CandidateNameField value={name} onChange={setTypedName} />
      </section>
      <button className="voice-begin" type="submit" disabled={starting}>{starting ? 'Preparing your questions...' : 'Begin Coding Round'}<ArrowRight size={19} /></button>
    </form>
  );
}

export default function CandidateCodingGate({ interviewId, children }: { interviewId: string; children: React.ReactNode }) {
  const { user, isLoading: authLoading, sessionCheckUnavailable, retrySessionCheck } = useAuth();
  const [details, setDetails] = useState<InterviewDetails>();
  const [attempt, setAttempt] = useState<AssessmentProgress | null>(null);
  const [loadedFor, setLoadedFor] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'start' | 'run' | 'submit' | null>(null);
  const actionInFlight = useRef(false);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [solutions, setSolutions] = useState<Record<string, AssessmentSolution>>({});
  const [submissionAttempted, setSubmissionAttempted] = useState(false);
  const [output, setOutput] = useState('');
  const [sampleResults, setSampleResults] = useState<TestCaseExecutionResult[]>([]);
  const identity = user ? `${user.id}:${interviewId}` : undefined;
  const draftKey = `intervexa-coding:${identity}`;
  const attemptStatus = attempt?.status;

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!identity) return;
    try {
      const response = await fetch(`/api/coding/eligibility?interviewId=${encodeURIComponent(interviewId)}`, {
        headers: await getClientAuthHeaders(), cache: 'no-store', signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setDetails(data.interview);
      setAttempt(data.attempt);
      setLoadedFor(identity);
      setError('');
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : 'Unable to load the Coding Round.');
    }
  }, [identity, interviewId]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (loadedFor !== identity || attemptStatus !== 'evaluating') return;
    const controller = new AbortController();
    const timer = setInterval(() => void load(controller.signal), 4000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [attemptStatus, identity, loadedFor, load]);

  useEffect(() => {
    if (!identity || loadedFor !== identity) return;
    setSubmissionAttempted(false);
    try { setSolutions(JSON.parse(localStorage.getItem(draftKey) || '{}')); } catch { setSolutions({}); }
  }, [draftKey, identity, loadedFor]);

  async function request(action: 'start' | 'run' | 'submit', fields: Record<string, unknown>) {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy(action);
    setError('');
    if (action === 'run') {
      setOutput('');
      setSampleResults([]);
    }
    try {
      const response = await fetch('/api/coding/eligibility', {
        method: 'POST', headers: await getClientAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action, interviewId, ...fields }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409 && action === 'submit') await load();
        throw new Error(data.error);
      }
      if (data.attempt) setAttempt(data.attempt);
      if (data.result) {
        setOutput(`${data.result.passedTestCases}/${data.result.totalTestCases} sample tests passed. ${data.result.compileOutput || data.result.stderr || data.result.executionStatus}`);
        setSampleResults(data.result.results || []);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The request failed. Your code is saved in this browser.');
    } finally {
      actionInFlight.current = false;
      setBusy(null);
    }
  }

  const verified = Boolean(identity && loadedFor === identity);
  if (verified && attempt?.status === 'passed' && passesCodingRound(attempt.score)) {
    return <QualifiedCandidate.Provider value={attempt}>{children}</QualifiedCandidate.Provider>;
  }

  const problem = verified ? attempt?.problems[questionIndex] : null;
  const defaultSolution = problem && {
    language: problem.languages[0], source: problem.starter_code[problem.languages[0]] || '',
  };
  const solution = problem ? solutions[problem.id] || attempt?.solutions[problem.id] || defaultSolution : null;
  const selectedSolutions = attempt?.problems.map(item => [item.id, solutions[item.id] || attempt.solutions[item.id]] as const) || [];
  const unansweredQuestions = selectedSolutions.flatMap(([, answer], index) => answer?.source.trim() ? [] : [index + 1]);
  const answersToSubmit = selectedSolutions.filter(([, answer]) => answer?.source.trim());
  const needsConfirmation = unansweredQuestions.length > 0;

  function openQuestion(index: number) {
    setQuestionIndex(index);
    setOutput('');
    setSampleResults([]);
  }

  function submitRound(confirmed = false) {
    if (needsConfirmation && !confirmed) {
      setSubmissionAttempted(true);
      return;
    }
    if (!answersToSubmit.length) return;
    setSubmissionAttempted(false);
    void request('submit', { solutions: Object.fromEntries(answersToSubmit) });
  }

  function saveDraft(value: AssessmentSolution) {
    if (!problem) return;
    const next = { ...solutions, [problem.id]: value, [`${problem.id}:${value.language}`]: value };
    setSolutions(next);
    try { localStorage.setItem(draftKey, JSON.stringify(next)); } catch {}
  }

  return (
    <VoiceInterviewShell>
      <main className="voice-setup-content">
        <section className="voice-setup-card">
          <div className="voice-section-head"><h2><Code2 />Coding Round</h2></div>
          {!attempt && <p>Complete the role-based assessment and score at least {CODING_PASS_PERCENT}% to unlock the voice interview.</p>}
          {error && attempt?.status !== 'pending' && <p role="alert" className="voice-check-error">{error}</p>}
          {verified && error && attempt?.status !== 'pending' && <button type="button" className="voice-mic" onClick={() => void load()}>Check saved progress</button>}
          {!user && (authLoading ? <p role="status">Checking your session…</p>
            : sessionCheckUnavailable ? (
              <div className="mt-3">
                <p role="alert">We couldn’t check your session. Your saved coding progress is still available.</p>
                <button type="button" className="voice-mic mt-3" onClick={() => void retrySessionCheck()}>Retry session check</button>
              </div>
            ) : <Link className="voice-begin mt-4" href={`/login?redirect=${encodeURIComponent(`/interview/${interviewId}`)}`}>Sign in to continue</Link>)}
          {user && !verified && (error ? <button type="button" className="voice-mic mt-3" onClick={() => void load()}>Retry</button> : <p role="status">Checking your Coding Round eligibility...</p>)}
        </section>
        {verified && !attempt && details && <CandidateInformation details={details} starting={busy === 'start'} onStart={name => void request('start', { name })} />}
        {verified && attempt && (attempt.status === 'failed' || (attempt.status === 'passed' && !passesCodingRound(attempt.score))) && (
          <section className="voice-setup-card">
            <h2>You Are Not Eligible for the Interview</h2>
            <p className="my-3">A Coding Round score of at least {CODING_PASS_PERCENT}% is required to proceed to the Voice Interview.</p>
            <p>Actual score <strong>{attempt.score}%</strong></p>
            <p>Required score <strong>At least {CODING_PASS_PERCENT}%</strong></p>
            <p>Coding Round status <strong>Failed</strong></p>
            <p>Eligibility status <strong>Not Eligible</strong></p>
          </section>
        )}
        {verified && attempt?.status === 'evaluating' && <p className="voice-notice" role="status">Evaluating your solutions. Your result will appear when it has been saved.</p>}
        {verified && attempt?.status === 'pending' && problem && solution && (
          <section className="voice-setup-card space-y-4">
            <nav aria-label="Coding Round questions" className="flex flex-wrap gap-2">
              {attempt.problems.map((item, index) => <button key={item.id} type="button" className="voice-mic" aria-current={index === questionIndex ? 'step' : undefined} onClick={() => openQuestion(index)} disabled={Boolean(busy)}>Question {index + 1}</button>)}
            </nav>
            <h2>{problem.title}</h2>
            <p className="whitespace-pre-wrap">{problem.description}</p>
            <dl className="space-y-2 text-sm">
              <div><dt className="font-semibold">Input</dt><dd>{problem.input_format}</dd></div>
              <div><dt className="font-semibold">Output</dt><dd>{problem.output_format}</dd></div>
              <div><dt className="font-semibold">Constraints</dt><dd>{problem.constraints}</dd></div>
            </dl>
            {problem.sample_cases.map(example => <div key={example.id} className="voice-notice break-all"><p><strong>Sample input</strong> {example.input}</p><p><strong>Expected output</strong> {example.expected_output}</p></div>)}
            <label className="flex items-center gap-2 font-semibold">Language
              <select value={solution.language} onChange={event => {
                const language = problem.languages.find(item => item === event.target.value);
                if (language) saveDraft(solutions[`${problem.id}:${language}`] || { language, source: problem.starter_code[language] || '' });
              }} disabled={Boolean(busy)} className="rounded-md border border-slate-300 bg-white px-3 py-1">
                {problem.languages.map(language => <option key={language} value={language}>{language.toUpperCase()}</option>)}
              </select>
            </label>
            <CodingEditor height="360px" language={solution.language} value={solution.source} onChange={value => saveDraft({ language: solution.language, source: value || '' })}
              options={{ readOnly: Boolean(busy), minimap: { enabled: false }, ariaLabel: 'Solution code' }} />
            <p id="coding-round-progress" className="text-sm">Solutions ready to grade {answersToSubmit.length} of {selectedSolutions.length}. Unanswered questions receive zero marks.</p>
            <div className="flex flex-wrap gap-3">
              <button className="voice-mic" type="button" disabled={Boolean(busy) || !solution.source.trim()} onClick={() => {
                if (!solutions[problem.id] && !attempt.solutions[problem.id]) saveDraft(solution);
                void request('run', { questionId: problem.id, solution });
              }}>{busy === 'run' ? 'Running...' : 'Run Code'}</button>
              <button className="voice-mic" type="button" disabled={Boolean(busy)} aria-describedby="coding-round-progress"
                onClick={() => submitRound()}>{busy === 'submit' ? 'Evaluating...' : 'Submit Coding Round'}</button>
            </div>
            {submissionAttempted && needsConfirmation && (
              <div className="voice-notice">
                <p role="alert">{answersToSubmit.length
                  ? `Questions left blank: ${unansweredQuestions.join(', ')}. These receive zero marks and submission is final.`
                  : 'Enter at least one solution before submitting.'}</p>
                {answersToSubmit.length > 0 && <button type="button" className="voice-mic mt-2" disabled={Boolean(busy)} onClick={() => submitRound(true)}>Submit with unanswered questions</button>}
              </div>
            )}
            {error && <div className="voice-notice"><p role="alert" className="voice-check-error">{error}</p>
              <button type="button" className="voice-mic mt-2" onClick={() => void load()}>Check saved progress</button></div>}
            {output && <p role="status" className="voice-notice whitespace-pre-wrap">{output}</p>}
            {sampleResults.length > 0 && <ul className="space-y-2" aria-label="Sample test results">
              {sampleResults.map(result => <li key={result.test_case_index} className="voice-notice break-all">
                <strong>Sample {result.test_case_index} · {result.status}</strong>
                {result.actual_output !== undefined && <p className="whitespace-pre-wrap">Actual output {result.actual_output || '(empty)'}</p>}
                {result.expected_output !== undefined && <p className="whitespace-pre-wrap">Expected output {result.expected_output}</p>}
              </li>)}
            </ul>}
          </section>
        )}
      </main>
    </VoiceInterviewShell>
  );
}
