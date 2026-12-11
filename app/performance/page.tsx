'use client';

import { fetchCandidateResults } from '@/services/candidateResultsClient';
import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useEffect, useState, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { InterviewResult } from '@/types/database';
import DashboardShell from '@/components/ui/DashboardShell';
import { MetricTrend, SkillPerformance, getResultCounts } from '@/components/dashboard/WorkspaceCharts';
import StatCard from '@/components/dashboard/StatCard';
import {
  toPercentage,
  getOverallScorePercent,
  extractStrengthsAndImprovements,
  isResultUnderReview,
} from '@/services/evaluationViewHelpers';
import {
  BrainCircuit,
  MessageSquare,
  Lightbulb,
  TrendingUp,
  Sun,
  ArrowRight,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';

export default function PerformancePage() {
  const { user, isLoading: isAuthLoading } = useAuth();
  const router = useRouter();
  const [results, setResults] = useState<InterviewResult[]>([]);
  const [allResults, setAllResults] = useState<InterviewResult[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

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
        throw new Error(errData.error || 'Failed to fetch performance stats');
      }
      const data = res.data;
      const records: InterviewResult[] = data.results || [];
      setAllResults(records);
      const scored = records.filter(
        (r: InterviewResult) =>
          r.fullname !== 'Evaluation Pending' &&
          !isResultUnderReview(r) &&
          getOverallScorePercent(r) > 0
      );
      setResults(scored);
    } catch (err: any) {
      console.error('Failed to fetch performance stats:', err);
      setLoadError(err?.message || 'Unable to load performance metrics.');
    } finally {
      setIsLoading(false);
    }
  }, [user?.email]);

  useEffect(() => {
    if (!user?.email) return;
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

  const metrics = useMemo(() => {
    if (results.length === 0) return null;
    const avg = (getter: (r: InterviewResult) => number) =>
      Math.round(results.reduce((acc, r) => acc + getter(r), 0) / results.length);

    return {
      technical: avg((r) => toPercentage(r.scores?.technical)),
      communication: avg((r) => toPercentage(r.scores?.communication)),
      problemSolving: avg((r) => toPercentage(r.scores?.problem_solving)),
      readiness: avg((r) => getOverallScorePercent(r)),
      projects: avg((r) => toPercentage(r.scores?.experience)),
    };
  }, [results]);

  const improvementSuggestions = useMemo(() => {
    if (results.length === 0) return [];
    const collected: string[] = [];
    for (const r of results) {
      const { improvements } = extractStrengthsAndImprovements(r);
      for (const imp of improvements) {
        if (!collected.includes(imp)) {
          collected.push(imp);
        }
        if (collected.length >= 3) break;
      }
      if (collected.length >= 3) break;
    }
    return collected;
  }, [results]);

  if (isAuthLoading || !user) {
    return <DashboardLoading label="Loading performance…" />;
  }

  const counts = getResultCounts(allResults);
  const decisions = counts.selected + counts.rejected;
  const scoreTrend = [...results].filter(result => result.created_at)
    .sort((a, b) => Date.parse(a.created_at!) - Date.parse(b.created_at!))
    .slice(-7).map(result => ({
      label: new Date(result.created_at!).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      value: getOverallScorePercent(result),
    }));
  const scoreChange = scoreTrend.length > 1 ? scoreTrend.at(-1)!.value - scoreTrend[0].value : null;

  return (
    <DashboardShell
      title="Your Performance"
      subtitle="Track your skill levels and improvement over time."
    >
      {isLoading ? (
        <DashboardLoading inline label="Calculating skill performance…" />
      ) : loadError ? (
        <div className="glass-panel rounded-2xl border-rose-500/40 bg-rose-500/10 p-8 text-center space-y-3">
          <AlertTriangle className="h-9 w-9 text-rose-400 mx-auto" />
          <h2 className="text-base font-bold text-white">Could Not Load Performance Metrics</h2>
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
      ) : !metrics ? (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-4">
          <TrendingUp className="h-10 w-10 text-violet-400 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-white">No Scored Sessions Yet</h2>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Completed mock interviews with released ML scores will summarize your Technical Knowledge, Communication, Problem-Solving, and Interview Readiness here.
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
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard title="Average Score" value={`${metrics.readiness}%`} icon={BrainCircuit} accent="emerald" />
            <StatCard title="Total Interviews" value={allResults.length} icon={MessageSquare} accent="blue" />
            <StatCard title="Success Rate" value={decisions ? `${Math.round(counts.selected / decisions * 100)}%` : '—'} icon={Lightbulb} />
            <StatCard title="Score Improvement" value={scoreChange === null ? '—' : `${scoreChange > 0 ? '+' : ''}${scoreChange} pp`} icon={TrendingUp} accent="emerald" />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <MetricTrend title="Score Trend" points={scoreTrend} ceiling={100} />
            <SkillPerformance skills={[
              { label: 'Technical Knowledge', value: metrics.technical },
              { label: 'Problem Solving', value: metrics.problemSolving },
              { label: 'Communication', value: metrics.communication },
              { label: 'Project / Practical Knowledge', value: metrics.projects },
            ]} />
          </div>

          {/* Improvement Suggestion Box matching Screen 06 */}
          <div className="glass-panel rounded-2xl p-5 border-amber-400/35 bg-amber-500/[0.06] flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-300">
              <Sun className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-amber-200">Improvement Suggestions</h2>
              {improvementSuggestions.length > 0 ? (
                <ul className="mt-1 space-y-1 text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {improvementSuggestions.map((s, idx) => (
                    <li key={idx}>• {s}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-xs sm:text-sm text-slate-300 leading-relaxed">
                  No specific improvement areas recorded for your completed evaluations yet.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
