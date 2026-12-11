'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import MonacoEditor from './CodingEditor';
import {
  Play,
  Send,
  RotateCcw,
  Maximize2,
  Minimize2,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Terminal,
  Code2,
  Cpu,
  HardDrive,
  ChevronLeft,
  ChevronRight,
  Lock,
  Sparkles,
  Copy,
  Sun,
  Moon,
  Save,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  CodingEvaluation,
  CodingLanguage,
  CodingRound,
  CodingSubmission,
  CODING_LANGUAGE_LABELS,
  PublicCodingQuestion,
  TestCaseExecutionResult,
} from '@/types/coding';

interface CodingWorkspaceProps {
  interviewId?: string;
  sessionId?: string;
  sessionToken?: string;
  candidateEmail?: string;
  candidateName?: string;
  embedded?: boolean;
  onRoundCompleted?: (followUpSummary: any) => void;
  onReturnToVoice?: () => void;
}

const MONACO_LANG_MAP: Record<CodingLanguage, string> = {
  python: 'python',
  java: 'java',
  cpp: 'cpp',
};

export default function CodingWorkspace({
  interviewId: propInterviewId,
  sessionId,
  sessionToken,
  candidateEmail,
  candidateName,
  embedded = false,
  onRoundCompleted,
  onReturnToVoice,
}: CodingWorkspaceProps) {
  const [resolvedInterviewId, setResolvedInterviewId] = useState<string>(propInterviewId || '');
  const resolveSessionToken = useCallback((): string | undefined => {
    if (sessionToken && sessionToken.trim()) return sessionToken.trim();
    if (typeof window !== 'undefined') {
      try {
        const urlToken = new URLSearchParams(window.location.search).get('token');
        if (urlToken && urlToken.trim()) return urlToken.trim();
        if (sessionId) {
          const storedBySession = window.sessionStorage.getItem(`coding_session_token_${sessionId}`);
          if (storedBySession) return storedBySession;
        }
        const ivKey = resolvedInterviewId || propInterviewId;
        if (ivKey) {
          const storedByIv = window.sessionStorage.getItem(`coding_token_${ivKey}`);
          if (storedByIv) return storedByIv;
        }
      } catch {}
    }
    return undefined;
  }, [sessionToken, sessionId, resolvedInterviewId, propInterviewId]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [round, setRound] = useState<CodingRound | null>(null);
  const [questions, setQuestions] = useState<PublicCodingQuestion[]>([]);
  const [submissions, setSubmissions] = useState<CodingSubmission[]>([]);
  const [evaluations, setEvaluations] = useState<CodingEvaluation[]>([]);

  const [activeIdx, setActiveIdx] = useState(0);
  const [selectedLang, setSelectedLang] = useState<CodingLanguage>('python');
  const [codeByKey, setCodeByKey] = useState<Record<string, string>>({});
  const [autosaveLabel, setAutosaveLabel] = useState<string>('');

  // Timer & UI state
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [editorTheme, setEditorTheme] = useState<'vs-dark' | 'light'>('vs-dark');
  const [activeConsoleTab, setActiveConsoleTab] = useState<'samples' | 'custom' | 'submission'>('samples');
  const [customInput, setCustomInput] = useState('');

  // Execution states
  const [isRunning, setIsRunning] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [runOutput, setRunOutput] = useState<{
    mode: 'sample_cases' | 'custom_input';
    sampleResults?: TestCaseExecutionResult[];
    customExec?: any;
    compileOutput?: string | null;
  } | null>(null);

  const [latestSubmission, setLatestSubmission] = useState<CodingSubmission | null>(null);
  const [latestEvaluation, setLatestEvaluation] = useState<CodingEvaluation | null>(null);
  const [latestFollowUp, setLatestFollowUp] = useState<any | null>(null);

  const autosaveTimerRef = useRef<NodeJS.Timeout | null>(null);

  const interviewId = resolvedInterviewId || propInterviewId || '';
  const activeQuestion = questions[activeIdx] || null;

  const storageKey = useCallback(
    (qId: string, lang: CodingLanguage) => `coding_ws_${interviewId}_${qId}_${lang}`,
    [interviewId]
  );

  // Load coding round (either by sessionId or interviewId) and preserve active timer
  useEffect(() => {
    let mounted = true;
    async function initRound() {
      setIsLoading(true);
      setLoadError(null);
      try {
        let data: any;
        let activeIvId = propInterviewId || '';

        const activeToken = resolveSessionToken();
        const tokenHeaders: Record<string, string> = activeToken
          ? { 'x-coding-session-token': activeToken }
          : {};

        if (sessionId) {
          const emailQuery = candidateEmail
            ? `?candidateEmail=${encodeURIComponent(candidateEmail)}&_t=${Date.now()}`
            : `?_t=${Date.now()}`;
          const res = await fetch(`/api/coding/session/${encodeURIComponent(sessionId)}${emailQuery}`, {
            cache: 'no-store',
            headers: tokenHeaders,
          });
          data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Failed to validate coding session.');
          }
          activeIvId = data.interview?.interview_id || data.session?.interview_id || activeIvId;
          if (mounted && activeIvId) {
            setResolvedInterviewId(activeIvId);
          }
        } else if (activeIvId) {
          // Fallback: load by interviewId
          await fetch('/api/coding/round', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...tokenHeaders,
            },
            body: JSON.stringify({
              interview_id: activeIvId,
              session_token: activeToken,
              candidateEmail: candidateEmail || undefined,
            }),
          }).catch(() => null);

          const res = await fetch(
            `/api/coding/round?interview_id=${encodeURIComponent(activeIvId)}&_t=${Date.now()}`,
            {
              cache: 'no-store',
              headers: tokenHeaders,
            }
          );
          data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Failed to load coding workspace');
          }
          if (!data.codingEnabled || !data.round) {
            throw new Error('Coding round is not enabled for this interview.');
          }
        } else {
          throw new Error('Missing coding session or interview ID.');
        }

        if (!mounted) return;
        setRound(data.round);
        const loadedQuestions: PublicCodingQuestion[] = data.questions || [];
        setQuestions(loadedQuestions);
        setSubmissions(data.submissions || []);
        setEvaluations(data.evaluations || []);
        setRemainingSeconds(
          typeof data.remainingSeconds === 'number'
            ? data.remainingSeconds
            : (data.round.duration || 30) * 60
        );

        const allowedLangs: CodingLanguage[] = data.round.languages || ['python', 'java', 'cpp'];
        const defaultLang = allowedLangs[0] || 'python';
        setSelectedLang(defaultLang);

        // Restore autosaved code or starter templates
        const initialCodeMap: Record<string, string> = {};
        for (const q of loadedQuestions) {
          for (const lang of allowedLangs) {
            const key = `${q.id}:${lang}`;
            let saved = '';
            if (typeof window !== 'undefined') {
              try {
                saved = localStorage.getItem(`coding_ws_${activeIvId}_${q.id}_${lang}`) || '';
              } catch {}
            }
            initialCodeMap[key] = saved || q.starter_code?.[lang] || '';
          }
        }
        setCodeByKey(initialCodeMap);

        if (loadedQuestions[0]?.sample_cases?.[0]?.input !== undefined) {
          setCustomInput(loadedQuestions[0].sample_cases[0].input);
        }

        // Pre-populate existing submission/evaluation for Q1 if already submitted
        if (data.submissions?.length > 0) {
          const sub = data.submissions.find((s: CodingSubmission) => s.question_id === loadedQuestions[0]?.id) || data.submissions[0];
          setLatestSubmission(sub);
          const ev = (data.evaluations || []).find((e: CodingEvaluation) => e.submission_id === sub.id) || null;
          setLatestEvaluation(ev);
          setActiveConsoleTab('submission');
        }
      } catch (err: any) {
        if (mounted) {
          setLoadError(err?.message || 'Unable to load coding challenge.');
        }
      } finally {
        if (mounted) setIsLoading(false);
      }
    }

    if (sessionId || propInterviewId) initRound();
    return () => {
      mounted = false;
    };
  }, [sessionId, propInterviewId, candidateEmail]);

  // Countdown timer
  useEffect(() => {
    if (remainingSeconds === null || remainingSeconds <= 0) return;
    if (round?.status === 'evaluated' || round?.status === 'submitted' || round?.status === 'expired') {
      return;
    }

    const interval = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev === null || prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [remainingSeconds !== null && remainingSeconds > 0, round?.status]);

  // Sync active question's existing submission & sample input when switching questions
  useEffect(() => {
    if (!activeQuestion) return;
    if (activeQuestion.sample_cases?.[0]?.input !== undefined) {
      setCustomInput(activeQuestion.sample_cases[0].input);
    }
    const existingSub = submissions.find((s) => s.question_id === activeQuestion.id) || null;
    setLatestSubmission(existingSub);
    const existingEval = existingSub
      ? evaluations.find((e) => e.submission_id === existingSub.id) || null
      : null;
    setLatestEvaluation(existingEval);
  }, [activeIdx, activeQuestion?.id, submissions, evaluations]);

  const currentCodeKey = activeQuestion ? `${activeQuestion.id}:${selectedLang}` : '';
  const currentCode = currentCodeKey ? codeByKey[currentCodeKey] ?? '' : '';

  const handleCodeChange = (value: string | undefined) => {
    if (!activeQuestion) return;
    const nextCode = value ?? '';
    const mapKey = `${activeQuestion.id}:${selectedLang}`;
    setCodeByKey((prev) => ({ ...prev, [mapKey]: nextCode }));
    setAutosaveLabel('Saving...');
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(storageKey(activeQuestion.id, selectedLang), nextCode);
          setAutosaveLabel('Autosaved');
        } catch {
          setAutosaveLabel('');
        }
      }
    }, 500);
  };

  const handleResetCode = () => {
    if (!activeQuestion) return;
    const starter = activeQuestion.starter_code?.[selectedLang] || '';
    const mapKey = `${activeQuestion.id}:${selectedLang}`;
    setCodeByKey((prev) => ({ ...prev, [mapKey]: starter }));
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(storageKey(activeQuestion.id, selectedLang));
      } catch {}
    }
    toast.info('Code reset to starter template');
  };

  const handleRunCode = async (useCustomInput: boolean) => {
    if (!activeQuestion || isRunning) return;
    if (!currentCode.trim()) {
      toast.error('Please write some code before running.');
      return;
    }

    setIsRunning(true);
    setActiveConsoleTab(useCustomInput ? 'custom' : 'samples');

    try {
      const activeToken = resolveSessionToken();
      const res = await fetch('/api/coding/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { 'x-coding-session-token': activeToken } : {}),
        },
        body: JSON.stringify({
          interview_id: interviewId,
          session_id: sessionId || undefined,
          session_token: activeToken,
          question_id: activeQuestion.id,
          language: selectedLang,
          source_code: currentCode,
          custom_input: useCustomInput ? customInput : undefined,
          candidate_email: candidateEmail || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Failed to execute code.');
        return;
      }

      if (data.mode === 'custom_input') {
        setRunOutput({
          mode: 'custom_input',
          customExec: data.execution,
        });
      } else {
        setRunOutput({
          mode: 'sample_cases',
          sampleResults: data.sampleResults || [],
          compileOutput: data.compileOutput || null,
        });
        const passed = data.passedSamples ?? 0;
        const total = data.totalSamples ?? 0;
        if (data.compileOutput) {
          toast.error('Compilation error detected.');
        } else if (passed === total && total > 0) {
          toast.success(`All ${total} sample test case(s) passed!`);
        } else {
          toast.warning(`${passed}/${total} sample test case(s) passed.`);
        }
      }
    } catch (err: any) {
      toast.error(err?.message || 'Network error running code.');
    } finally {
      setIsRunning(false);
    }
  };

  const handleConfirmSubmit = async () => {
    if (!activeQuestion || isSubmitting) return;
    setShowSubmitConfirm(false);

    if (!currentCode.trim()) {
      toast.error('Cannot submit empty code.');
      return;
    }

    setIsSubmitting(true);
    setActiveConsoleTab('submission');

    try {
      const isLastOrSingle = activeIdx === questions.length - 1 || questions.length <= 1;
      const activeToken = resolveSessionToken();
      const res = await fetch('/api/coding/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { 'x-coding-session-token': activeToken } : {}),
        },
        body: JSON.stringify({
          interview_id: interviewId,
          session_id: sessionId || undefined,
          session_token: activeToken,
          question_id: activeQuestion.id,
          language: selectedLang,
          source_code: currentCode,
          candidate_email: candidateEmail || 'candidate@example.com',
          finalize_round: isLastOrSingle,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Submission failed.');
        return;
      }

      const sub: CodingSubmission = data.submission;
      const ev: CodingEvaluation = data.evaluation;
      setLatestSubmission(sub);
      setLatestEvaluation(ev);
      setLatestFollowUp(data.followUpSummary);
      setSubmissions((prev) => [sub, ...prev.filter((p) => p.id !== sub.id)]);
      if (ev) {
        setEvaluations((prev) => [ev, ...prev.filter((e) => e.id !== ev.id)]);
      }

      if (isLastOrSingle) {
        setRound((prev) => (prev ? { ...prev, status: 'evaluated' } : prev));
        if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
          try {
            const bc = new BroadcastChannel(`coding_round_${interviewId}`);
            bc.postMessage({
              type: 'CODING_ROUND_COMPLETED',
              interviewId,
              sessionId,
              followUpSummary: data.followUpSummary,
            });
            bc.close();
          } catch {}
        }
        onRoundCompleted?.(data.followUpSummary);
        toast.success(
          data.showFeedback === false
            ? 'Solution submitted! Moving back to follow-up interview.'
            : `Solution submitted! ${sub.passed_test_cases}/${sub.total_test_cases} official test cases passed.`
        );
      } else {
        toast.success(
          data.showFeedback === false
            ? `Question ${activeIdx + 1} submitted. Moving to next problem!`
            : `Question ${activeIdx + 1} submitted (${sub.passed_test_cases}/${sub.total_test_cases} passed). Moving to next problem!`
        );
        setActiveIdx((i) => Math.min(questions.length - 1, i + 1));
      }
    } catch (err: any) {
      toast.error(err?.message || 'Network error submitting code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const formatCountdown = (secs: number | null) => {
    if (secs === null) return '--:--';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent mb-3" />
        <p className="text-xs font-medium text-slate-500">Preparing secure coding workspace...</p>
      </div>
    );
  }

  if (loadError || !round || !activeQuestion) {
    return (
      <div className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-8 text-center">
        <AlertTriangle className="h-10 w-10 text-red-500 mx-auto mb-2" />
        <h3 className="text-base font-bold text-slate-900 dark:text-white">Coding Workspace Unavailable</h3>
        <p className="mt-1 text-xs text-slate-500">{loadError || 'No coding questions found.'}</p>
      </div>
    );
  }

  const allowedLanguages = round.languages && round.languages.length > 0 ? round.languages : (['python', 'java', 'cpp'] as CodingLanguage[]);
  const isExpired = remainingSeconds === 0 && round.status !== 'evaluated' && round.status !== 'submitted';
  const isRoundFinished = round.status === 'evaluated' || round.status === 'submitted';

  return (
    <div
      className={`${
        isFullscreen
          ? 'fixed inset-0 z-50 bg-slate-950 p-3 sm:p-4 flex flex-col'
          : 'rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-xl overflow-hidden flex flex-col'
      }`}
    >
      {/* Top Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-900 text-white border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600">
            <Code2 className="h-4 w-4 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold tracking-wide">AI Coding Assessment</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-semibold">
                {round.difficulty}
              </span>
              {isRoundFinished && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-semibold">
                  Evaluated
                </span>
              )}
            </div>
            {candidateName && (
              <p className="text-[11px] text-slate-400">Candidate: {candidateName}</p>
            )}
          </div>
        </div>

        {/* Problem Tabs */}
        <div className="flex items-center gap-1.5">
          {questions.map((q, idx) => {
            const qSubmitted = submissions.some((s) => s.question_id === q.id);
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  idx === activeIdx
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <span>Problem {idx + 1}</span>
                {qSubmitted && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
              </button>
            );
          })}
        </div>

        {/* Right Header Controls: Timer, Theme, Fullscreen */}
        <div className="flex items-center gap-2.5">
          <div
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-mono text-xs font-bold border ${
              remainingSeconds !== null && remainingSeconds <= 120
                ? 'bg-red-950/60 text-red-300 border-red-700 animate-pulse'
                : 'bg-slate-800 text-slate-200 border-slate-700'
            }`}
          >
            <Clock className="h-3.5 w-3.5 text-indigo-400" />
            <span>{formatCountdown(remainingSeconds)}</span>
          </div>

          <button
            type="button"
            onClick={() => setEditorTheme((t) => (t === 'vs-dark' ? 'light' : 'vs-dark'))}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
            title="Toggle editor theme"
          >
            {editorTheme === 'vs-dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((f) => !f)}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen editor'}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>

          {onReturnToVoice && isRoundFinished && (
            <button
              type="button"
              onClick={onReturnToVoice}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
            >
              Resume Voice Interview →
            </button>
          )}
        </div>
      </div>

      {/* Main Split View: Left Problem Panel | Right Editor + Console */}
      <div className={`grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-0 ${isFullscreen ? 'overflow-hidden' : ''}`}>
        {/* LEFT PANEL: Problem Statement */}
        <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-y-auto p-5 space-y-5 max-h-[78vh]">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    activeQuestion.difficulty === 'Easy'
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : activeQuestion.difficulty === 'Medium'
                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                      : 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                  }`}
                >
                  {activeQuestion.difficulty}
                </span>
                <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-semibold">
                  {activeQuestion.topic}
                </span>
              </div>

              <div className="flex items-center gap-2 text-[10px] text-slate-400 font-mono">
                <span className="flex items-center gap-1">
                  <Cpu className="h-3 w-3" /> {activeQuestion.time_limit_seconds}s
                </span>
                <span className="flex items-center gap-1">
                  <HardDrive className="h-3 w-3" /> {activeQuestion.memory_limit_mb}MB
                </span>
              </div>
            </div>

            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              {activeIdx + 1}. {activeQuestion.title}
            </h2>
          </div>

          <div className="prose prose-sm dark:prose-invert max-w-none text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
            {activeQuestion.description}
          </div>

          {/* Input / Output Format */}
          <div className="grid grid-cols-1 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Input Format
              </h4>
              <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                {activeQuestion.input_format}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Output Format
              </h4>
              <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                {activeQuestion.output_format}
              </p>
            </div>
          </div>

          {/* Constraints */}
          <div className="p-3 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/50">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-1">
              Constraints
            </h4>
            <pre className="text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
              {activeQuestion.constraints}
            </pre>
          </div>

          {/* Sample Examples */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Sample Examples
              </h4>
              <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                <Lock className="h-3 w-3" />+{activeQuestion.hidden_test_case_count} hidden test cases
              </span>
            </div>

            {(activeQuestion.sample_cases || []).map((tc, sIdx) => (
              <div
                key={tc.id || sIdx}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700 dark:text-slate-200">
                    Example {sIdx + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomInput(tc.input);
                      setActiveConsoleTab('custom');
                      toast.info(`Copied Example ${sIdx + 1} to Custom Input`);
                    }}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 hover:underline"
                  >
                    <Copy className="h-3 w-3" /> Try in Custom Input
                  </button>
                </div>

                <div>
                  <span className="text-[10px] font-semibold uppercase text-slate-400 block">Input:</span>
                  <pre className="mt-0.5 p-2 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
                    {tc.input || '(empty)'}
                  </pre>
                </div>
                <div>
                  <span className="text-[10px] font-semibold uppercase text-slate-400 block">
                    Expected Output:
                  </span>
                  <pre className="mt-0.5 p-2 rounded-lg bg-slate-900 text-emerald-300 font-mono text-[11px] overflow-x-auto">
                    {tc.expected_output}
                  </pre>
                </div>
                {tc.explanation && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    <strong>Explanation:</strong> {tc.explanation}
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* Problem Navigation Footer */}
          {questions.length > 1 && (
            <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={activeIdx === 0}
                onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </button>
              <span className="text-xs text-slate-500">
                {activeIdx + 1} / {questions.length}
              </span>
              <button
                type="button"
                disabled={activeIdx === questions.length - 1}
                onClick={() => setActiveIdx((i) => Math.min(questions.length - 1, i + 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* RIGHT PANEL: Monaco Editor & Output Console */}
        <div className="lg:col-span-7 flex flex-col bg-slate-950 min-h-[600px] max-h-[78vh]">
          {/* Editor Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900 border-b border-slate-800">
            <div className="flex items-center gap-3">
              <select
                value={selectedLang}
                onChange={(e) => setSelectedLang(e.target.value as CodingLanguage)}
                aria-label="Programming Language"
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white focus:border-indigo-500 focus:outline-none"
              >
                {allowedLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {CODING_LANGUAGE_LABELS[lang]}
                  </option>
                ))}
              </select>

              {autosaveLabel && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Save className="h-3 w-3 text-emerald-400" />
                  {autosaveLabel}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Code</span>
              </button>

              <button
                type="button"
                disabled={isRunning || isSubmitting || isExpired}
                onClick={() => handleRunCode(activeConsoleTab === 'custom')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-xs font-bold text-white transition-colors"
              >
                <Play className="h-3.5 w-3.5 text-emerald-400" />
                <span>{isRunning ? 'Running...' : 'Run Code'}</span>
              </button>

              <button
                type="button"
                disabled={isRunning || isSubmitting || isExpired || isRoundFinished}
                onClick={() => setShowSubmitConfirm(true)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-xs font-bold text-white shadow-sm transition-colors"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{isSubmitting ? 'Evaluating...' : 'Submit Solution'}</span>
              </button>
            </div>
          </div>

          {/* Monaco Code Editor */}
          <div className="flex-1 min-h-[290px]">
            <MonacoEditor
              height="100%"
              language={MONACO_LANG_MAP[selectedLang]}
              theme={editorTheme}
              value={currentCode}
              onChange={handleCodeChange}
              options={{
                minimap: { enabled: false },
                fontSize: 13,
                tabSize: 4,
                insertSpaces: true,
                lineNumbers: 'on',
                automaticLayout: true,
                scrollBeyondLastLine: false,
                wordWrap: 'on',
                readOnly: isExpired || isRoundFinished,
              }}
            />
          </div>

          {/* Bottom Console & Test Results */}
          <div className="h-[245px] border-t border-slate-800 bg-slate-900 flex flex-col">
            <div className="flex items-center justify-between px-4 border-b border-slate-800 bg-slate-900/90">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveConsoleTab('samples')}
                  className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
                    activeConsoleTab === 'samples'
                      ? 'border-indigo-500 text-indigo-400'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Test Case Results
                </button>
                <button
                  type="button"
                  onClick={() => setActiveConsoleTab('custom')}
                  className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
                    activeConsoleTab === 'custom'
                      ? 'border-indigo-500 text-indigo-400'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Custom Input Console
                </button>
                <button
                  type="button"
                  onClick={() => setActiveConsoleTab('submission')}
                  className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
                    activeConsoleTab === 'submission'
                      ? 'border-emerald-500 text-emerald-400'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  Submission & AI Report
                </button>
              </div>
              <span className="text-[10px] font-mono text-slate-500 flex items-center gap-1">
                <Terminal className="h-3 w-3" /> Sandboxed Execution Engine
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-4 text-xs text-slate-200 space-y-3">
              {/* TAB 1: Sample Test Cases */}
              {activeConsoleTab === 'samples' && (
                <>
                  {!runOutput || runOutput.mode !== 'sample_cases' ? (
                    <p className="text-slate-400">
                      Click <strong>Run Code</strong> to execute your program against the visible sample test cases inside an isolated sandbox.
                    </p>
                  ) : runOutput.compileOutput ? (
                    <div className="p-3 rounded-xl bg-red-950/60 border border-red-800 text-red-200 font-mono text-[11px] whitespace-pre-wrap">
                      <strong className="block text-red-400 mb-1">Compilation Error:</strong>
                      {runOutput.compileOutput}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {(runOutput.sampleResults || []).map((res) => (
                        <div
                          key={res.test_case_index}
                          className={`p-3 rounded-xl border ${
                            res.passed
                              ? 'bg-emerald-950/30 border-emerald-800/70'
                              : 'bg-red-950/30 border-red-800/70'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="font-bold flex items-center gap-1.5">
                              {res.passed ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                              ) : (
                                <XCircle className="h-4 w-4 text-red-400" />
                              )}
                              Sample Case #{res.test_case_index}: {res.status}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400">
                              {res.execution_time_ms ?? 0} ms • {res.memory_used_kb ?? 0} KB
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-[11px]">
                            <div className="p-2 rounded bg-slate-950/80">
                              <span className="text-slate-400 block text-[10px]">Input</span>
                              <pre className="whitespace-pre-wrap">{res.input}</pre>
                            </div>
                            <div className="p-2 rounded bg-slate-950/80">
                              <span className="text-slate-400 block text-[10px]">Expected</span>
                              <pre className="text-emerald-300 whitespace-pre-wrap">{res.expected_output}</pre>
                            </div>
                            <div className="p-2 rounded bg-slate-950/80">
                              <span className="text-slate-400 block text-[10px]">Your Output</span>
                              <pre className={res.passed ? 'text-emerald-300' : 'text-red-300'}>
                                {res.actual_output || res.error_message || '(no output)'}
                              </pre>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {/* TAB 2: Custom Input */}
              {activeConsoleTab === 'custom' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-slate-400">Custom Stdin</label>
                      <button
                        type="button"
                        disabled={isRunning || isExpired}
                        onClick={() => handleRunCode(true)}
                        className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-[10px] font-bold text-white"
                      >
                        {isRunning ? 'Running...' : 'Run Custom Input'}
                      </button>
                    </div>
                    <textarea
                      rows={5}
                      value={customInput}
                      onChange={(e) => setCustomInput(e.target.value)}
                      placeholder="Enter custom stdin here..."
                      className="w-full rounded-lg bg-slate-950 border border-slate-800 p-2 font-mono text-[11px] text-slate-100 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                      Sandbox Output {runOutput?.customExec ? `(${runOutput.customExec.status})` : ''}
                    </label>
                    <pre className="h-[108px] overflow-y-auto rounded-lg bg-slate-950 border border-slate-800 p-2 font-mono text-[11px] text-emerald-300 whitespace-pre-wrap">
                      {runOutput?.mode === 'custom_input' && runOutput.customExec
                        ? runOutput.customExec.compileOutput ||
                          runOutput.customExec.stderr ||
                          runOutput.customExec.stdout ||
                          '(no output)'
                        : 'Output will appear here...'}
                    </pre>
                  </div>
                </div>
              )}

              {/* TAB 3: Official Submission & AI Report */}
              {activeConsoleTab === 'submission' && (
                <>
                  {!latestSubmission ? (
                    <p className="text-slate-400">
                      Click <strong>Submit Solution</strong> to run your code against all official sample and hidden test cases and generate your coding evaluation.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-800/80 border border-slate-700">
                        <div>
                          <span className="text-sm font-extrabold text-white">
                            {latestSubmission.execution_status}
                          </span>
                          <span className="ml-2 text-xs font-mono text-emerald-400">
                            {latestSubmission.passed_test_cases}/{latestSubmission.total_test_cases} Official Test Cases Passed
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-[11px] font-mono text-slate-300">
                          <span>Avg Time: {latestSubmission.execution_time} ms</span>
                          <span>Peak Mem: {latestSubmission.memory_used} KB</span>
                          {latestEvaluation && (
                            <span className="px-2 py-0.5 rounded bg-indigo-600 text-white font-bold">
                              Score: {latestEvaluation.score}/100
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Official test case pass/fail pills (hidden inputs/outputs are masked) */}
                      {latestSubmission.test_case_results && (
                        <div className="flex flex-wrap gap-1.5">
                          {latestSubmission.test_case_results.map((tc) => (
                            <span
                              key={tc.test_case_index}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                                tc.passed
                                  ? 'bg-emerald-950/50 text-emerald-300 border-emerald-800'
                                  : 'bg-red-950/50 text-red-300 border-red-800'
                              }`}
                            >
                              {tc.passed ? (
                                <CheckCircle2 className="h-3 w-3" />
                              ) : (
                                <XCircle className="h-3 w-3" />
                              )}
                              {tc.is_hidden ? `Hidden #${tc.test_case_index}` : `Sample #${tc.test_case_index}`}: {tc.status}
                            </span>
                          ))}
                        </div>
                      )}

                      {latestEvaluation && (
                        <div className="p-3 rounded-xl bg-indigo-950/30 border border-indigo-800/60 space-y-1.5 text-xs">
                          <div className="flex flex-wrap gap-3 text-[11px]">
                            <span>
                              <strong>Algorithm:</strong> {latestEvaluation.algorithm_identified}
                            </span>
                            <span>
                              <strong>Time:</strong> {latestEvaluation.time_complexity}
                            </span>
                            <span>
                              <strong>Space:</strong> {latestEvaluation.space_complexity}
                            </span>
                          </div>
                          {latestEvaluation.code_quality_feedback && (
                            <p className="text-slate-300">{latestEvaluation.code_quality_feedback}</p>
                          )}
                          {latestEvaluation.improvement_suggestions?.length > 0 && (
                            <ul className="list-disc pl-4 text-slate-300 space-y-0.5">
                              {latestEvaluation.improvement_suggestions.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Confirmation Dialog */}
      {showSubmitConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Submit Solution for Official Evaluation?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Your <strong>{CODING_LANGUAGE_LABELS[selectedLang]}</strong> code for{' '}
              <strong>{activeQuestion.title}</strong> will be executed against all official sample and hidden test cases.
              {activeIdx === questions.length - 1
                ? ' Submitting this problem will complete the coding round and hand results to your AI interviewer for follow-up questions.'
                : ''}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSubmit}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                Confirm & Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
