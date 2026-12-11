'use client';

import { fetchCandidateResults } from '@/services/candidateResultsClient';
import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useEffect, useState, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { InterviewResult } from '@/types/database';
import DashboardShell from '@/components/ui/DashboardShell';
import EvaluationSummary from '@/components/dashboard/EvaluationSummary';
import InterviewCompletion from '@/components/dashboard/InterviewCompletion';
import { AlertTriangle, Sparkles, ArrowRight, RotateCcw } from 'lucide-react';
import moment from 'moment';

export default function EvaluationPage() {
  const { user, isLoading: isAuthLoading } = useAuth();
  const router = useRouter();

  const [results, setResults] = useState<InterviewResult[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [completionView, setCompletionView] = useState(false);

  useEffect(() => {
    if (!isAuthLoading && !user) {
      router.replace('/login');
    }
  }, [user, isAuthLoading, router]);

  const loadResults = useCallback(async (showSpinner = true) => {
    if (!user?.email) return;
    if (showSpinner) setIsLoading(true);
    setLoadError(null);
    try {
      const res = await fetchCandidateResults(user.email);
      if (!res.ok) {
        const errData = res.data;
        throw new Error(errData.error || 'Failed to load evaluation data');
      }
      const data = res.data;
      const completed = (data.results || []).filter(
        (r: InterviewResult) => r.fullname !== 'Evaluation Pending'
      );
      setResults(completed);
      if (completed.length > 0) {
        const requestedId = new URLSearchParams(window.location.search).get('id');
        setSelectedId((prev) => {
          if (prev && completed.some((r: InterviewResult) => (r.id || r.interview_id) === prev)) {
            return prev;
          }
          const requested = completed.find((r: InterviewResult) => r.id === requestedId || r.interview_id === requestedId);
          return requested?.id || requested?.interview_id || completed[0].id || completed[0].interview_id;
        });
      }
    } catch (err: any) {
      console.error('Error loading evaluation data:', err);
      setLoadError(err?.message || 'Unable to load evaluation data.');
    } finally {
      setIsLoading(false);
    }
  }, [user?.email]);

  useEffect(() => {
    if (!user?.email) return;
    setCompletionView(new URLSearchParams(window.location.search).get('completed') === '1');
    loadResults(true);

    const handleSync = () => {
      if (document.visibilityState === 'visible') {
        loadResults(false);
      }
    };
    window.addEventListener('focus', handleSync);
    document.addEventListener('visibilitychange', handleSync);
    return () => {
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleSync);
    };
  }, [user?.email, loadResults]);

  const activeResult = useMemo(
    () => results.find((r) => (r.id || r.interview_id) === selectedId) || results[0] || null,
    [results, selectedId]
  );

  if (isAuthLoading || !user) {
    return <DashboardLoading label="Loading evaluations…" />;
  }

  if (completionView && activeResult && !isLoading && !loadError) {
    return <InterviewCompletion result={activeResult} />;
  }


  return (
    <DashboardShell
      title="Evaluation"
      subtitle="Coding and interview results"
      actionButton={
        results.length > 1 ? (
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            aria-label="Select interview evaluation"
            className="h-9 rounded-xl border border-violet-500/30 bg-[#120f2b] px-3 text-xs font-semibold text-white focus:outline-none"
          >
            {results.map((r) => {
              const key = r.id || r.interview_id;
              return (
                <option key={key} value={key}>
                  {r.jobPosition || 'Mock Interview'} ({moment(r.created_at).format('DD MMM')})
                </option>
              );
            })}
          </select>
        ) : undefined
      }
    >
      {isLoading ? (
        <DashboardLoading inline label="Loading evaluations…" />
      ) : loadError ? (
        <div className="glass-panel rounded-2xl border-rose-500/40 bg-rose-500/10 p-8 text-center space-y-3">
          <AlertTriangle className="h-9 w-9 text-rose-400 mx-auto" />
          <h2 className="text-base font-bold text-white">Could Not Load Evaluation Data</h2>
          <p className="text-xs text-rose-200 max-w-md mx-auto">{loadError}</p>
          <button
            type="button"
            onClick={() => loadResults(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      ) : !activeResult ? (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-4">
          <Sparkles className="h-10 w-10 text-violet-400 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-white">No Evaluations Available Yet</h2>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Complete a mock interview to see your results.
            </p>
          </div>
          <Link
            href={user.role === 'candidate' ? '/interview/practice' : '/recruiter/create'}
            className="inline-flex items-center gap-2 rounded-xl btn-violet-glow px-5 py-2.5 text-xs font-semibold text-white"
          >
            <span>Start an Interview</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : (
        <EvaluationSummary result={activeResult} />
      )}
    </DashboardShell>
  );
}
