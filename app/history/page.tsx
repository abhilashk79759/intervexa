'use client';

import { fetchCandidateResults } from '@/services/candidateResultsClient';
import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import DashboardShell from '@/components/ui/DashboardShell';
import StatusBadge from '@/components/dashboard/StatusBadge';
import { getCompletionEvaluation } from '@/services/completionEvaluation';
import { InterviewResult } from '@/types/database';
import { Search, FileText, FileBarChart2 } from 'lucide-react';
import moment from 'moment';

export default function CandidateHistoryPage() {
  return <React.Suspense fallback={null}><CandidateHistory /></React.Suspense>;
}

function CandidateHistory() {
  const { user, isLoading: isAuthLoading } = useAuth();
  const router = useRouter();
  const [results, setResults] = useState<InterviewResult[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const searchParams = useSearchParams();
  const pendingOnly = searchParams.get('status') === 'pending';
  const [statusFilter, setStatusFilter] = useState(pendingOnly ? 'pending' : 'all');
  useEffect(() => setStatusFilter(pendingOnly ? 'pending' : 'all'), [pendingOnly]);
  const [page, setPage] = useState(1);
  const pageSize = 8;
  useEffect(() => setPage(1), [search, typeFilter, statusFilter]);

  useEffect(() => {
    if (!isAuthLoading && !user) {
      router.replace('/login');
    }
  }, [user, isAuthLoading, router]);

  useEffect(() => {
    const loadHistory = async () => {
      if (!user?.email) return;
      setIsLoading(true);
      try {
        const res = await fetchCandidateResults(user.email);
        if (res.ok) {
          const data = res.data;
          setResults(data.results || []);
        }
      } catch (err) {
        console.error('Failed to fetch interview history:', err);
      } finally {
        setIsLoading(false);
      }
    };
    if (user?.email) loadHistory();
  }, [user?.email]);

  const filtered = results.filter((item) => {
    const title = (item.jobPosition || 'Mock Interview').toLowerCase();
    const typeVal = (item.type || 'Technical').toLowerCase();
    const matchesSearch = title.includes(search.toLowerCase().trim());
    const matchesType = typeFilter === 'all' || typeVal === typeFilter.toLowerCase();
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'pending' && item.fullname === 'Evaluation Pending') ||
      (item.fullname !== 'Evaluation Pending' && getCompletionEvaluation(item).finalStatus === statusFilter);
    return matchesSearch && matchesType && matchesStatus;
  });

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  if (isAuthLoading || !user) {
    return <DashboardLoading label="Loading interview history…" />;
  }

  return (
    <DashboardShell
      title="Interview History"
      subtitle="View and manage your past interview sessions."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[200px] sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search by job role" aria-label="Search by job role"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-full rounded-xl border border-violet-500/30 bg-[#0b091c]/90 pl-9 pr-3 text-xs text-white placeholder:text-slate-400 focus:border-violet-400 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2.5">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="All Types"
            className="h-9 rounded-xl border border-violet-500/30 bg-[#0b091c]/90 px-3 text-xs font-medium text-white focus:border-violet-400 focus:outline-none"
          >
            <option value="all">All Types</option>
            <option value="Technical">Technical</option>
            <option value="Behavioral">Behavioral</option>
            <option value="Experience">Experience</option>
            <option value="Problem-Solving">Problem-Solving</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="All Status"
            className="h-9 rounded-xl border border-violet-500/30 bg-[#0b091c]/90 px-3 text-xs font-medium text-white focus:border-violet-400 focus:outline-none"
          >
            <option value="all">All Status</option>
            <option value="selected">Selected</option>
            <option value="rejected">Rejected</option>
            <option value="pending">Not Started</option>
          </select>
        </div>
      </div>

      {isLoading ? (
        <DashboardLoading inline label="Loading interview history…" />
      ) : filtered.length === 0 ? (
        <div className="glass-panel rounded-2xl p-12 text-center space-y-2">
          <FileText className="h-10 w-10 text-slate-400 mx-auto" />
          <h3 className="text-sm font-semibold text-white">No interview history found.</h3>
          <p className="text-xs text-slate-400">Completed interview sessions will appear here.</p>
        </div>
      ) : (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-violet-500/20 bg-white/[0.03] text-slate-300 font-semibold">
                <tr>
                  <th className="px-5 py-3.5">#</th>
                  <th className="px-5 py-3.5">Job Role</th>
                  <th className="px-5 py-3.5">Type</th>
                  <th className="px-5 py-3.5">Date</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5">Score</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {visible.map((item, idx) => {
                  const awaitingInterview = item.fullname === 'Evaluation Pending';
                  const completion = getCompletionEvaluation(item);
                  const scorePct = awaitingInterview ? null : completion.voiceScore;

                  return (
                    <tr
                      key={item.id || item.interview_id}
                      className="hover:bg-violet-500/[0.07] transition-colors"
                    >
                      <td className="px-5 py-3.5 font-mono text-slate-400">{(currentPage - 1) * pageSize + idx + 1}</td>
                      <td className="px-5 py-3.5 font-semibold text-white">
                        {item.jobPosition || 'Mock Interview Session'}
                      </td>
                      <td className="px-5 py-3.5 text-slate-300">{item.type || 'Technical'}</td>
                      <td className="px-5 py-3.5 text-slate-300 whitespace-nowrap">
                        {item.created_at ? moment(item.created_at).format('DD MMM YYYY') : 'Recent'}
                      </td>
                      <td className="px-5 py-3.5 text-slate-300 whitespace-nowrap">
                        <StatusBadge status={awaitingInterview ? 'not-started' : completion.finalStatus} />
                      </td>
                      <td className="px-5 py-3.5">
                        {scorePct !== null ? (
                          <span className="font-bold text-emerald-300">{scorePct}%</span>
                        ) : (
                          <span className="text-slate-400">Not scored</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <Link
                          href={awaitingInterview ? `/interview/${encodeURIComponent(item.interview_id)}` : `/reports?id=${encodeURIComponent(item.id || item.interview_id)}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-violet-400/30 bg-violet-500/15 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25"
                        >
                          <FileBarChart2 className="h-3.5 w-3.5" />
                          <span>{awaitingInterview ? (item.codingEligibility?.status === 'failed' ? 'Coding Round result' : 'Continue interview') : 'Review'}</span>
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 text-xs">
            <span>{filtered.length} {filtered.length === 1 ? 'interview' : 'interviews'}</span>
            <div className="flex items-center gap-3">
              <button type="button" className="rounded-lg border px-3 py-1 disabled:opacity-40" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
              <span>Page {currentPage} of {pageCount}</span>
              <button type="button" className="rounded-lg border px-3 py-1 disabled:opacity-40" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
