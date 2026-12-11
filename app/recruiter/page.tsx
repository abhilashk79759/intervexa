'use client';

import { fetchCandidateResults } from '@/services/candidateResultsClient';
import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { getClientAuthHeaders } from '@/services/authClient';
import { supabase, isSupabaseConfigured } from '@/services/supabaseClient';
import {
  Briefcase,
  Star,
  BarChart3,
  Mic,
  FileText,
  FileCheck2,
  ArrowRight,
  AlertCircle,
  ExternalLink,
  Search,
} from 'lucide-react';
import moment from 'moment';

import DashboardShell from '@/components/ui/DashboardShell';
import StatCard from '@/components/dashboard/StatCard';
import WorkspaceCharts, { getResultCounts } from '@/components/dashboard/WorkspaceCharts';
import StatusBadge from '@/components/dashboard/StatusBadge';
import FeedbackModal from '@/components/FeedbackModal';
import { InterviewResult, CandidateDecision } from '@/types/database';

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

function formatDisplayName(email?: string): string {
  if (!email) return 'User';
  const local = email.split('@')[0];
  const clean = local.replace(/[^a-zA-Z0-9]/g, ' ').trim().split(/\s+/)[0];
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() : 'User';
}

export default function RecruiterDashboard() {
  const { user, isLoading, refreshCredits, updateUserCredits } = useAuth();
  const router = useRouter();

  const [interviews, setInterviews] = useState<any[]>([]);
  const [results, setResults] = useState<InterviewResult[]>([]);
  const [isFetching, setIsFetching] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedResult, setSelectedResult] = useState<InterviewResult | null>(null);

  const [serverStats, setServerStats] = useState<{
    activeBalance: number;
    interviewsCreated: number;
    candidatesScreened: number;
    selectedByAi: number;
  } | null>(null);

  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const userEmail = user?.email;

  useEffect(() => {
    if (!isLoading) {
      if (!user) {
        router.replace('/login');
      } else if (user.role !== 'recruiter' && user.role !== 'admin') {
        router.replace('/candidate');
      }
    }
  }, [user, isLoading, router]);

  const loadData = useCallback(
    async (showLoading = false) => {
      const currentUser = userRef.current;
      if (!currentUser?.email) return;

      if (showLoading) {
        setIsFetching(true);
      }

      try {
        const cleanEmail = currentUser.email.trim().toLowerCase();
        const authHeaders = await getClientAuthHeaders({
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        });

        const listPromise = fetch(
          `/api/interview/list?userEmail=${encodeURIComponent(cleanEmail)}&_t=${Date.now()}`,
          { cache: 'no-store', headers: authHeaders }
        );

        const resultsPromise = fetchCandidateResults(cleanEmail, authHeaders);

        const [listRes, resultsRes] = await Promise.all([listPromise, resultsPromise]);

        if (listRes.ok) {
          const listData = await listRes.json();
          setInterviews(listData.interviews || []);
          if (listData.stats) {
            setServerStats(listData.stats);
            if (
              typeof listData.stats.activeBalance === 'number' &&
              currentUser.credits !== listData.stats.activeBalance
            ) {
              updateUserCredits(listData.stats.activeBalance);
            }
          }
        }

        if (resultsRes.ok) {
          const resData = resultsRes.data;
          setResults(resData.results || []);
        }
      } catch (err) {
        console.error('Failed to load recruiter dashboard data:', err);
      } finally {
        setIsFetching(false);
        setHasLoadedOnce(true);
      }
    },
    [updateUserCredits]
  );

  useEffect(() => {
    if (!userEmail) return;

    loadData(true);
    refreshCredits();

    const handleSync = () => {
      if (document.visibilityState === 'visible') {
        loadData(false);
        refreshCredits();
      }
    };
    window.addEventListener('focus', handleSync);
    document.addEventListener('visibilitychange', handleSync);

    const pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadData(false);
      }
    }, 15000);

    let channel: any = null;
    if (isSupabaseConfigured() && supabase) {
      try {
        const channelName = `recruiter-live-${userEmail.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
        channel = supabase
          .channel(channelName)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'interview_results' },
            () => {
              loadData(false);
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'interviews' },
            () => {
              loadData(false);
              refreshCredits();
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'users' },
            () => {
              refreshCredits();
            }
          )
          .subscribe();
      } catch (e) {
        console.warn('Realtime channel error:', e);
      }
    }

    return () => {
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleSync);
      clearInterval(pollTimer);
      if (channel && supabase) {
        supabase.removeChannel(channel);
      }
    };
  }, [userEmail, loadData, refreshCredits]);

  // Real metrics derived strictly from backend responses
  const totalInterviews = serverStats?.interviewsCreated ?? interviews.length;

  const scoredResults = useMemo(
    () =>
      results.filter(
        (r) =>
          r.fullname !== 'Evaluation Pending' &&
          typeof r.scores?.overall === 'number' &&
          r.scores.overall > 0
      ),
    [results]
  );

  const averageScorePercent = useMemo(() => {
    if (scoredResults.length === 0) return null;
    const sum = scoredResults.reduce((acc, curr) => acc + curr.scores.overall, 0);
    return Math.round((sum / scoredResults.length) * 10);
  }, [scoredResults]);

  const latestReport = useMemo(() => {
    if (scoredResults.length > 0) return scoredResults[0];
    return results.find((r) => r.fullname !== 'Evaluation Pending') || null;
  }, [scoredResults, results]);

  const creditsRemaining = serverStats?.activeBalance ?? user?.credits ?? 0;

  interface RecentActivityItem {
    id: string;
    interview_id: string;
    title: string;
    subtitle: string;
    date: string;
    status: string;
    scorePercent: number | null;
    rawResult?: InterviewResult;
  }

  const recentActivity: RecentActivityItem[] = useMemo(() => {
    const items: RecentActivityItem[] = [];

    results.forEach((r) => {
      if (r.fullname === 'Evaluation Pending') return;
      const scorePct =
        typeof r.scores?.overall === 'number' && r.scores.overall > 0
          ? Math.round(r.scores.overall * 10)
          : null;
      const dateStr = r.created_at
        ? moment(r.created_at).format('DD MMM YYYY')
        : 'Recent';
      items.push({
        id: r.id || r.interview_id,
        interview_id: r.interview_id,
        title: `${r.jobPosition || 'Mock Interview'} (${r.fullname || 'Candidate'})`,
        subtitle: `Completed • ${dateStr}`,
        date: r.created_at || new Date().toISOString(),
        status: r.decision || 'completed',
        scorePercent: scorePct,
        rawResult: r,
      });
    });

    interviews.forEach((inv) => {
      const alreadyIncluded = items.some((i) => i.interview_id === inv.interview_id);
      if (!alreadyIncluded) {
        const dateStr = inv.created_at
          ? moment(inv.created_at).format('DD MMM YYYY')
          : 'Recent';
        items.push({
          id: inv.interview_id,
          interview_id: inv.interview_id,
          title: inv.jobPosition || 'Mock Interview Session',
          subtitle: `${inv.status === 'completed' ? 'Completed' : 'Ready'} • ${dateStr}`,
          date: inv.created_at || new Date().toISOString(),
          status: inv.status || 'not-started',
          scorePercent: null,
        });
      }
    });

    items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    if (!searchQuery.trim()) {
      return items.slice(0, 6);
    }

    const q = searchQuery.toLowerCase().trim();
    return items
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [results, interviews, searchQuery]);

  const handleUpdateDecision = (resultId: string, newDecision: CandidateDecision) => {
    setResults((prev) =>
      prev.map((r) => (r.id === resultId ? { ...r, decision: newDecision } : r))
    );
    if (selectedResult && selectedResult.id === resultId) {
      setSelectedResult((prev) => (prev ? { ...prev, decision: newDecision } : null));
    }
  };

  if (isLoading || !user || (user.role !== 'recruiter' && user.role !== 'admin')) {
    return <DashboardLoading label="Loading your dashboard…" />;
  }

  const displayName = formatDisplayName(user.email);

  const resultCounts = getResultCounts(results);
  const reviewed = resultCounts.selected + resultCounts.rejected;

  return (
    <DashboardShell
      title={`${getTimeGreeting()}, ${displayName}`}
      subtitle="Practice interviews, improve your skills and get ML-based evaluation."
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder="Search sessions..."
    >
      {/* Zero Credits Notice */}
      {creditsRemaining <= 0 && (
        <div className="glass-panel rounded-2xl border-amber-400/35 bg-amber-500/10 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-amber-200 text-xs sm:text-sm">
            <AlertCircle className="h-5 w-5 text-amber-400 shrink-0" />
            <span>
              Your credit balance is 0. Candidates cannot start scheduled interviews until you add credits.
            </span>
          </div>
          <Link
            href="/recruiter/billing"
            className="shrink-0 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs px-4 py-2 transition-colors"
          >
            Buy Credits
          </Link>
        </div>
      )}

      {/* Top 3 Real KPI Stat Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard
          title="Total Interviews"
          value={totalInterviews}
          icon={Briefcase}
          accent="violet"
          isLoading={!hasLoadedOnce && isFetching}
        />
        <StatCard
          title="Average Score"
          value={averageScorePercent !== null ? `${averageScorePercent}%` : '—'}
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

      {hasLoadedOnce && <WorkspaceCharts dates={interviews.map(record => record.created_at)} results={results} />}

      {/* Quick Actions (3 Reference Cards) */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold tracking-wide text-slate-200">Quick Actions</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link
            href="/recruiter/create"
            className="group flex min-h-12 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold dashboard-primary"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center">
              <Mic className="h-5 w-5" />
            </div>
            <div className="flex flex-1 items-center justify-between gap-2">
              <span className="text-sm font-bold leading-snug">
                Create Interview
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
            </div>
          </Link>

          <Link
            href="/recruiter/create?mode=resume"
            className="group flex min-h-12 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold bg-blue-50 border border-blue-200 text-blue-800 hover:bg-blue-100"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center">
              <FileText className="h-5 w-5" />
            </div>
            <div className="flex flex-1 items-center justify-between gap-2">
              <span className="text-sm font-bold leading-snug">
                Resume Interview
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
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
              <span className="text-sm font-bold leading-snug">
                View Reports
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
            </div>
          </Link>
        </div>
      </section>

      {/* Recent Activity */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold tracking-wide text-white">Recent Activity</h2>
          <div className="flex items-center gap-3">
            <div className="relative md:hidden">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search..."
                className="h-8 w-36 rounded-lg border border-violet-500/25 bg-white/5 pl-8 pr-2 text-xs text-white placeholder-slate-400"
              />
            </div>
            <Link
              href="/recruiter/interviews"
              className="text-xs font-semibold text-violet-300 hover:text-violet-200 hover:underline"
            >
              View All
            </Link>
          </div>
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
              Create your first mock interview session to begin tracking evaluations and reports.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {recentActivity.map((item) => (
              <div
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-violet-500/20 bg-white/[0.03] px-4 py-3 hover:bg-violet-500/[0.08] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 border border-blue-400/30 text-cyan-300">
                    <Mic className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs sm:text-sm font-semibold text-white">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-slate-400">{item.subtitle}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 self-end sm:self-center shrink-0">
                  {item.scorePercent !== null ? (
                    <span className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-xs font-bold text-emerald-300">
                      {item.scorePercent}%
                    </span>
                  ) : (
                    <StatusBadge status={item.status} />
                  )}

                  {item.rawResult ? (
                    <button
                      type="button"
                      onClick={() => setSelectedResult(item.rawResult || null)}
                      className="inline-flex items-center gap-1 rounded-lg border border-violet-400/30 bg-violet-500/15 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25 cursor-pointer"
                    >
                      <span>Review</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  ) : (
                    <Link
                      href={`/recruiter/interviews/${item.interview_id}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-violet-400/30 bg-violet-500/15 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25"
                    >
                      <span>Details</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {selectedResult && (
        <FeedbackModal
          result={selectedResult}
          onClose={() => setSelectedResult(null)}
          onUpdateDecision={handleUpdateDecision}
        />
      )}
    </DashboardShell>
  );
}
