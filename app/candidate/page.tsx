'use client';

import { DEFAULT_INTERVIEW_DURATION } from '@/types/interviewDuration';
import { fetchCandidateResults } from '@/services/candidateResultsClient';
import DashboardLoading from '@/components/dashboard/DashboardLoading';
import { getCompletionEvaluation } from '@/services/completionEvaluation';
import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import {
  Briefcase,
  Star,
  BarChart3,
  Mic,
  FileText,
  FileCheck2,
  ArrowRight,
  Play,
  Building2,
  Clock,
  Sparkles,
  ExternalLink,
  Code2,
} from 'lucide-react';
import moment from 'moment';

import DashboardShell from '@/components/ui/DashboardShell';
import StatCard from '@/components/dashboard/StatCard';
import WorkspaceCharts, { getResultCounts } from '@/components/dashboard/WorkspaceCharts';
import StatusBadge from '@/components/dashboard/StatusBadge';
import FeedbackModal from '@/components/FeedbackModal';
import { InterviewResult } from '@/types/database';

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

export default function CandidateDashboard() {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  const [results, setResults] = useState<InterviewResult[]>([]);
  const [isFetching, setIsFetching] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedResult, setSelectedResult] = useState<InterviewResult | null>(null);

  useEffect(() => {
    if (!isLoading) {
      if (!user) {
        router.replace('/login');
      } else if (user.role !== 'candidate' && user.role !== 'admin') {
        router.replace('/recruiter');
      }
    }
  }, [user, isLoading, router]);

  const loadSubmissions = async () => {
    if (!user?.email) return;
    setIsFetching(true);
    try {
      const res = await fetchCandidateResults(user.email);
      if (res.ok) {
        const data = res.data;
        setResults(data.results || []);
      }
    } catch (err) {
      console.error('Failed to load candidate submissions:', err);
    } finally {
      setIsFetching(false);
      setHasLoadedOnce(true);
    }
  };

  useEffect(() => {
    if (user?.email) {
      loadSubmissions();
    }
  }, [user?.email]);

  const candidateFirstName = useMemo(() => {
    if (!user?.email) return 'Candidate';
    const local = user.email.split('@')[0];
    const clean = local.replace(/[^a-zA-Z0-9]/g, ' ').trim().split(/\s+/)[0];
    return clean ? clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() : 'Candidate';
  }, [user?.email]);

  const pendingInvitation = useMemo(() => {
    return results.find((r) => r.fullname === 'Evaluation Pending');
  }, [results]);

  const completedSubmissions = useMemo(() => {
    return results.filter((r) => r.fullname !== 'Evaluation Pending');
  }, [results]);

  const releasedScores = useMemo(
    () =>
      results.filter(
        (r) =>
          (r.decision === 'selected' || r.decision === 'rejected') &&
          typeof r.scores?.overall === 'number' &&
          r.scores.overall > 0
      ),
    [results]
  );

  const averageScorePercent = useMemo(() => {
    if (releasedScores.length === 0) return null;
    const sum = releasedScores.reduce((acc, curr) => acc + curr.scores.overall, 0);
    return Math.round((sum / releasedScores.length) * 10);
  }, [releasedScores]);

  const latestReport = releasedScores[0] || completedSubmissions[0] || null;

  const recentActivity = useMemo(() => {
    const filtered = results.filter((r) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      return (r.jobPosition || '').toLowerCase().includes(q);
    });
    return filtered.slice(0, 6);
  }, [results, searchQuery]);

  if (isLoading || !user || (user.role !== 'candidate' && user.role !== 'admin')) {
    return <DashboardLoading label="Loading your dashboard…" />;
  }

  const resultCounts = getResultCounts(results);
  const reviewed = resultCounts.selected + resultCounts.rejected;

  return (
    <DashboardShell
      title={`${getTimeGreeting()}, ${candidateFirstName}`}
      subtitle="Practice interviews, improve your skills and get ML-based evaluation."
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder="Search sessions..."
    >
      {/* Active Interview Invitation Card if pending */}
      {pendingInvitation && (
        <div className="glass-panel rounded-2xl border-violet-400/40 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/20 border border-violet-400/35 px-2.5 py-0.5 text-[11px] font-semibold text-violet-200">
              <Sparkles className="h-3 w-3 text-cyan-300" />
              <span>Interview Invitation</span>
            </div>
            <h2 className="text-base sm:text-lg font-bold text-white">
              {pendingInvitation.jobPosition || 'Mock Interview Session'}
            </h2>
            <div className="flex items-center gap-3 text-xs text-slate-300">
              <span className="flex items-center gap-1">
                <Building2 className="h-3.5 w-3.5 text-slate-400" />
                {pendingInvitation.userEmail
                  ? pendingInvitation.userEmail.split('@')[1] || 'ML-Based Mock Interview'
                  : 'ML-Based Mock Interview'}
              </span>
              <span>•</span>
              <span className="flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                {pendingInvitation.duration || DEFAULT_INTERVIEW_DURATION}
              </span>
            </div>
          </div>

          <Link
            href={`/interview/${pendingInvitation.interview_id}`}
            className="inline-flex items-center justify-center gap-2 rounded-xl btn-violet-glow px-5 py-2.5 text-xs font-bold text-white shrink-0"
          >
            <Play className="h-3.5 w-3.5 fill-white" />
            <span>Continue Interview</span>
          </Link>
        </div>
      )}

      {/* 3 KPI Stat Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard
          title="Total Interviews"
          value={results.length}
          icon={Briefcase}
          accent="violet"
          isLoading={!hasLoadedOnce && isFetching}
        />
        <StatCard
          title="Average Score"
          value={averageScorePercent !== null ? `${averageScorePercent}%` : '—'}
          subtitle={averageScorePercent === null ? 'Released after review' : undefined}
          icon={Star}
          accent="blue"
          isLoading={!hasLoadedOnce && isFetching}
        />
        <StatCard
          title="Completed Interviews"
          value={resultCounts.completed}
          icon={BarChart3}
          accent="emerald"
          isLoading={!hasLoadedOnce && isFetching}
        />
        <StatCard title="Success Rate" value={reviewed ? `${Math.round(resultCounts.selected / reviewed * 100)}%` : '—'}
          icon={BarChart3} accent="emerald" isLoading={!hasLoadedOnce && isFetching} />
      </div>

      {hasLoadedOnce && <WorkspaceCharts dates={results.map(record => record.created_at)} results={results} />}

      {/* Quick Actions */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold tracking-wide text-slate-200">Quick Actions</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link
            href="/interview/practice"
            className="group flex min-h-12 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold dashboard-primary"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center">
              <Mic className="h-5 w-5" />
            </div>
            <div className="flex flex-1 items-center justify-between gap-2">
              <span className="text-sm font-bold">Practice Mock Interview</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </div>
          </Link>

          <Link
            href={pendingInvitation ? `/interview/${pendingInvitation.interview_id}` : '/history'}
            className="group flex min-h-12 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold bg-blue-50 border border-blue-200 text-blue-800 hover:bg-blue-100"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center">
              <FileText className="h-5 w-5" />
            </div>
            <div className="flex flex-1 items-center justify-between gap-2">
              <span className="text-sm font-bold">Resume Interview</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </div>
          </Link>

          <Link
            href={
              latestReport?.id
                ? `/reports?id=${encodeURIComponent(latestReport.id)}`
                : '/reports'
            }
            className="group flex min-h-12 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold bg-orange-50 border border-orange-200 text-orange-800 hover:bg-orange-100"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center">
              <FileCheck2 className="h-5 w-5" />
            </div>
            <div className="flex flex-1 items-center justify-between gap-2">
              <span className="text-sm font-bold">View Reports</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </div>
          </Link>
        </div>
      </section>

      {/* Recent Activity */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold tracking-wide text-white">Recent Activity</h2>
          <Link
            href="/history"
            className="text-xs font-semibold text-violet-300 hover:text-violet-200 hover:underline"
          >
            View All
          </Link>
        </div>

        {!hasLoadedOnce && isFetching ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 rounded-xl bg-white/5 animate-pulse" />
            ))}
          </div>
        ) : recentActivity.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-200">No interview activity yet</p>
            <p className="text-xs text-slate-400">
              Start a practice mock interview or open an invited session to see results here.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {recentActivity.map((item) => {
              const awaitingInterview = item.fullname === 'Evaluation Pending';
              const evaluation = getCompletionEvaluation(item);
              const scorePct = awaitingInterview ? null : evaluation.voiceScore;
              const codingMeta = (item as any).codingMeta;

              return (
                <div
                  key={item.id || item.interview_id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-violet-500/20 bg-white/[0.03] px-4 py-3 hover:bg-violet-500/[0.08] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 border border-blue-400/30 text-cyan-300">
                      <Mic className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs sm:text-sm font-semibold text-white">
                        {item.jobPosition || 'Mock Interview Session'}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {item.fullname === 'Evaluation Pending' ? 'Not Started' : 'Completed'} •{' '}
                        {item.created_at ? moment(item.created_at).format('DD MMM YYYY') : 'Recent'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 self-end sm:self-center shrink-0">
                    {codingMeta?.enabled && (codingMeta.status === 'pending' || codingMeta.status === 'active') && (
                      <Link
                        href={
                          codingMeta.codingUrl
                            ? `${codingMeta.codingUrl}?email=${encodeURIComponent(user.email)}`
                            : `/interview/${item.interview_id}/coding?email=${encodeURIComponent(user.email)}`
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25"
                      >
                        <Code2 className="h-3 w-3" />
                        <span>Coding Workspace</span>
                      </Link>
                    )}

                    {scorePct !== null ? (
                      <span className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-xs font-bold text-emerald-300">
                        {scorePct}%
                      </span>
                    ) : null}
                    <StatusBadge status={awaitingInterview ? 'not-started' : evaluation.finalStatus} />

                    {item.fullname === 'Evaluation Pending' ? (
                      <Link
                        href={`/interview/${item.interview_id}`}
                        className="inline-flex items-center gap-1 rounded-lg btn-violet-glow px-3 py-1 text-[11px] font-semibold text-white"
                      >
                        <span>Start</span>
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    ) : scorePct !== null ? (
                      <button
                        type="button"
                        onClick={() => setSelectedResult(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-violet-400/30 bg-violet-500/15 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25 cursor-pointer"
                      >
                        <span>Feedback</span>
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    ) : <Link href={`/evaluation?id=${encodeURIComponent(item.id || item.interview_id)}`} className="text-xs font-semibold text-emerald-700">View Evaluation</Link>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {selectedResult && (
        <FeedbackModal
          result={selectedResult}
          onClose={() => setSelectedResult(null)}
        />
      )}
    </DashboardShell>
  );
}
