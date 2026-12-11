'use client';

import { fetchCandidateResults } from '@/services/candidateResultsClient';
import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { getClientAuthHeaders } from '@/services/authClient';
import { useRouter } from 'next/navigation';
import {
  PlusCircle,
  Copy,
  Trash2,
  Users,
  Clock,
  Search,
  Briefcase,
  FileText,
  AlertCircle,
  RotateCcw,
  History,
  FileBarChart2,
} from 'lucide-react';
import { toast } from 'sonner';
import moment from 'moment';
import DashboardShell from '@/components/ui/DashboardShell';
import StatusBadge from '@/components/dashboard/StatusBadge';
import FeedbackModal from '@/components/FeedbackModal';
import { toPercentage } from '@/services/evaluationViewHelpers';
import { InterviewResult } from '@/types/database';

export default function AllInterviewsPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<'history' | 'pipelines'>('history');

  const [history, setHistory] = useState<InterviewResult[]>([]);
  const [isFetchingHistory, setIsFetchingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [pipelines, setPipelines] = useState<any[]>([]);
  const [isFetchingPipelines, setIsFetchingPipelines] = useState(true);
  const [pipelinesError, setPipelinesError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'selected' | 'rejected' | 're-evaluate' | 'pending'>('all');
  const [pipelineFilter, setPipelineFilter] = useState<'all' | 'active' | 'expired'>('all');

  const [selectedResult, setSelectedResult] = useState<InterviewResult | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    interviewId?: string;
    type: 'history' | 'pipeline';
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  useEffect(() => {
    if (!isLoading) {
      if (!user) {
        router.replace('/login');
      } else if (user.role !== 'recruiter' && user.role !== 'admin') {
        router.replace('/candidate');
      }
    }
  }, [user, isLoading, router]);

  const loadInterviewHistory = async () => {
    if (!user?.email) return;
    setIsFetchingHistory(true);
    setHistoryError(null);
    try {
      const res = await fetchCandidateResults(user.email);
      if (!res.ok) {
        const errData = res.data;
        throw new Error(errData.error || 'Failed to fetch interview history');
      }
      const data = res.data;
      setHistory(data.results || []);
    } catch (err: any) {
      console.error('Error fetching interview history:', err);
      setHistoryError(err.message || 'Unable to load interview history');
    } finally {
      setIsFetchingHistory(false);
    }
  };

  const loadPipelines = async () => {
    if (!user?.email) return;
    setIsFetchingPipelines(true);
    setPipelinesError(null);
    try {
      const authHeaders = await getClientAuthHeaders();
      const res = await fetch(`/api/interview/list?userEmail=${encodeURIComponent(user.email)}`, {
        headers: authHeaders,
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to fetch interview sessions');
      }
      const data = await res.json();
      setPipelines(data.interviews || []);
    } catch (err: any) {
      console.error('Error fetching interview pipelines:', err);
      setPipelinesError(err.message || 'Unable to load interview sessions');
    } finally {
      setIsFetchingPipelines(false);
    }
  };

  useEffect(() => {
    if (user?.email) {
      loadInterviewHistory();
      if (user.role === 'recruiter' || user.role === 'admin') {
        loadPipelines();
      } else {
        setIsFetchingPipelines(false);
      }
    }
  }, [user?.email, user?.role]);

  const handleCopyLink = (interviewId: string) => {
    const url = `${window.location.origin}/interview/${interviewId}`;
    navigator.clipboard.writeText(url);
    toast.success('Interview link copied to clipboard!');
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !user?.email) return;
    setIsDeleting(true);
    const target = deleteTarget;

    try {
      const interviewIdToDelete = target.interviewId || target.id;
      const queryParams = new URLSearchParams({
        userEmail: user.email,
        userId: user.id || '',
      });

      const authHeaders = await getClientAuthHeaders();
      const res = await fetch(
        `/api/interview/${encodeURIComponent(interviewIdToDelete)}?${queryParams.toString()}`,
        {
          method: 'DELETE',
          headers: authHeaders,
        }
      );

      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success) {
        if (target.type === 'history') {
          setHistory((prev) =>
            prev.filter(
              (item) =>
                item.interview_id !== interviewIdToDelete &&
                (item.id || item.interview_id) !== target.id
            )
          );
          loadInterviewHistory();
        } else {
          setPipelines((prev) =>
            prev.filter((item) => item.interview_id !== interviewIdToDelete)
          );
          loadPipelines();
        }
        setDeleteTarget(null);
        toast.success('Interview deleted successfully.');
        return;
      }

      const errorMsg = data.error || 'Failed to delete interview.';
      setDeleteTarget(null);
      toast.error(errorMsg);
    } catch (err: any) {
      console.error('Error deleting interview:', err);
      setDeleteTarget(null);
      toast.error(err.message || 'Failed to delete interview.');
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredHistory = history.filter((item) => {
    const title = item.jobPosition || 'Interview Session';
    const typeVal = (item.type || 'Technical').toLowerCase();
    const matchesSearch =
      title.toLowerCase().includes(search.toLowerCase()) ||
      (item.fullname || '').toLowerCase().includes(search.toLowerCase());
    const matchesType = typeFilter === 'all' || typeVal === typeFilter.toLowerCase();
    const hasScore = item.scores && typeof item.scores.overall === 'number' && item.scores.overall > 0;

    if (!matchesSearch || !matchesType) return false;
    if (historyFilter === 'pending') {
      return !hasScore || !item.decision || item.decision === ('pending' as any);
    }
    if (historyFilter !== 'all') {
      return item.decision === historyFilter;
    }
    return true;
  });

  const filteredPipelines = pipelines.filter((item) => {
    const matchesSearch = (item.jobPosition || '').toLowerCase().includes(search.toLowerCase());
    const matchesType =
      typeFilter === 'all' || (item.type || 'Technical').toLowerCase() === typeFilter.toLowerCase();
    const isExpired = moment(item.link_expiry).isBefore(moment());
    if (!matchesSearch || !matchesType) return false;
    if (pipelineFilter === 'active') return !isExpired;
    if (pipelineFilter === 'expired') return isExpired;
    return true;
  });

  useEffect(() => setPage(1), [activeTab, search, typeFilter, historyFilter, pipelineFilter]);
  const pageSize = 8;
  const visibleCount = activeTab === 'history' ? filteredHistory.length : filteredPipelines.length;
  const pageCount = Math.max(1, Math.ceil(visibleCount / pageSize));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * pageSize;

  if (isLoading || !user || (user.role !== 'recruiter' && user.role !== 'admin')) {
    return <DashboardLoading label="Loading interviews…" />;
  }

  return (
    <DashboardShell
      title="Interview History"
      subtitle="View and manage your past interview sessions."
      actionButton={
        <Link
          href="/recruiter/create"
          className="inline-flex items-center gap-1.5 rounded-xl btn-violet-glow px-3.5 py-2 text-xs font-semibold text-white shrink-0"
        >
          <PlusCircle className="h-4 w-4" />
          <span className="hidden sm:inline">Create Interview</span>
        </Link>
      }
    >
      {/* Tabs + Search / Type / Status Filters bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'history'
                ? 'btn-violet-glow text-white'
                : 'border border-violet-500/25 bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>Interview History ({history.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('pipelines')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'pipelines'
                ? 'btn-violet-glow text-white'
                : 'border border-violet-500/25 bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            <Briefcase className="h-3.5 w-3.5" />
            <span>Created Sessions ({pipelines.length})</span>
          </button>
        </div>

        {/* Screen 07 Filter Row */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:w-56 sm:flex-none">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search interviews..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-full rounded-xl border border-violet-500/30 bg-[#0b091c]/90 pl-9 pr-3 text-xs text-white placeholder:text-slate-400 focus:border-violet-400 focus:outline-none"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by interview type"
            className="h-9 rounded-xl border border-violet-500/30 bg-[#0b091c]/90 px-3 text-xs font-medium text-white focus:border-violet-400 focus:outline-none"
          >
            <option value="all">All Types</option>
            <option value="Technical">Technical</option>
            <option value="Behavioral">Behavioral</option>
            <option value="Experience">Experience</option>
            <option value="Problem-Solving">Problem-Solving</option>
            <option value="Leadership">Leadership</option>
          </select>

          {activeTab === 'history' ? (
            <select
              value={historyFilter}
              onChange={(e) => setHistoryFilter(e.target.value as any)}
              aria-label="Filter by status"
              className="h-9 rounded-xl border border-violet-500/30 bg-[#0b091c]/90 px-3 text-xs font-medium text-white focus:border-violet-400 focus:outline-none"
            >
              <option value="all">All Status</option>
              <option value="selected">Selected</option>
              <option value="rejected">Rejected</option>
              <option value="pending">Not Started</option>
            </select>
          ) : (
            <select
              value={pipelineFilter}
              onChange={(e) => setPipelineFilter(e.target.value as any)}
              aria-label="Filter sessions"
              className="h-9 rounded-xl border border-violet-500/30 bg-[#0b091c]/90 px-3 text-xs font-medium text-white focus:border-violet-400 focus:outline-none"
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="expired">Expired</option>
            </select>
          )}
        </div>
      </div>

      {/* TAB 1: Screen 07 Table View */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          {historyError && (
            <div className="glass-panel rounded-2xl border-rose-500/40 bg-rose-500/10 p-4 flex items-center justify-between gap-3 text-xs text-rose-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>{historyError}</span>
              </div>
              <button
                onClick={loadInterviewHistory}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {isFetchingHistory ? (
            <DashboardLoading inline label="Loading interview history…" />
          ) : filteredHistory.length === 0 ? (
            <div className="glass-panel rounded-2xl p-12 text-center space-y-2">
              <FileText className="h-10 w-10 text-slate-400 mx-auto" />
              <h3 className="text-sm font-semibold text-white">No interview history found.</h3>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Completed voice interviews, ML evaluation scores, and detailed reports will appear here.
              </p>
            </div>
          ) : (
            <div className="glass-panel rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-violet-500/20 bg-white/[0.03] text-slate-300 font-semibold">
                    <tr>
                      <th className="px-5 py-3.5">#</th>
                      <th className="px-5 py-3.5">Job Role</th>
                      <th className="px-5 py-3.5">Interview Level</th>
                      <th className="px-5 py-3.5">Date</th>
                      <th className="px-5 py-3.5">Status</th>
                      <th className="px-5 py-3.5">Score</th>
                      <th className="px-5 py-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {filteredHistory.slice(offset, offset + pageSize).map((item, idx) => {
                      const hasScore =
                        item.scores &&
                        typeof item.scores.overall === 'number' &&
                        item.scores.overall > 0;
                      const scorePct = hasScore ? toPercentage(item.scores.overall) : null;
                      const isHistoryOwner = Boolean(
                        user?.email &&
                          ((item.email && item.email.toLowerCase() === user.email.toLowerCase()) ||
                            (item.userEmail && item.userEmail.toLowerCase() === user.email.toLowerCase()))
                      );

                      return (
                        <tr
                          key={item.id || item.interview_id}
                          className="hover:bg-violet-500/[0.07] transition-colors"
                        >
                          <td className="px-5 py-3.5 font-mono text-slate-400">{offset + idx + 1}</td>
                          <td className="px-5 py-3.5 font-semibold text-white">
                            {item.jobPosition || 'Mock Interview Session'}
                          </td>
                          <td className="px-5 py-3.5 text-slate-300">{pipelines.find(session => session.interview_id === item.interview_id)?.questionList.map((question: import('@/types/database').QuestionItem | string) => typeof question === 'string' ? undefined : question.difficulty).find(Boolean) || '—'}</td>
                          <td className="px-5 py-3.5 text-slate-300 whitespace-nowrap">
                            {item.created_at ? moment(item.created_at).format('DD MMM YYYY') : 'Recent'}
                          </td>
                          <td className="px-5 py-3.5 text-slate-300 whitespace-nowrap">
                            <StatusBadge status={item.fullname === 'Evaluation Pending' ? 'not-started' : item.decision === 'selected' ? 'selected' : 'rejected'} />
                          </td>
                          <td className="px-5 py-3.5">
                            {scorePct !== null ? (
                              <span className="font-bold text-emerald-300">{scorePct}%</span>
                            ) : (
                              <span className="text-slate-400">Pending</span>
                            )}
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center justify-end gap-2">
                              <Link
                                href={`/reports?id=${encodeURIComponent(item.id || item.interview_id)}`}
                                title="Open detailed report"
                                className="inline-flex items-center gap-1 rounded-lg border border-violet-400/30 bg-violet-500/15 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25"
                              >
                                <FileBarChart2 className="h-3.5 w-3.5" />
                                <span>Report</span>
                              </Link>

                              <button
                                type="button"
                                onClick={() => setSelectedResult(item)}
                                className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                              >
                                Review
                              </button>

                              {isHistoryOwner && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDeleteTarget({
                                      id: item.interview_id,
                                      interviewId: item.interview_id,
                                      type: 'history',
                                    })
                                  }
                                  title="Delete interview"
                                  aria-label="Delete interview"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Created Sessions */}
      {activeTab === 'pipelines' && (
        <div className="space-y-4">
          {pipelinesError && (
            <div className="glass-panel rounded-2xl border-rose-500/40 bg-rose-500/10 p-4 flex items-center justify-between text-xs text-rose-200">
              <span>{pipelinesError}</span>
              <button
                onClick={loadPipelines}
                className="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {isFetchingPipelines ? (
            <DashboardLoading inline label="Loading interview sessions…" />
          ) : filteredPipelines.length === 0 ? (
            <div className="glass-panel rounded-2xl p-12 text-center space-y-2">
              <Briefcase className="h-10 w-10 text-slate-400 mx-auto" />
              <h3 className="text-sm font-semibold text-white">No interview sessions found</h3>
              <p className="text-xs text-slate-400">
                Create an interview in Interview Studio to generate shareable voice interview links.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredPipelines.slice(offset, offset + pageSize).map((interview) => {
                const isExpired = moment(interview.link_expiry).isBefore(moment());
                return (
                  <div
                    key={interview.interview_id}
                    className="glass-panel rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 max-w-xl">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-white">{interview.jobPosition}</h3>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-slate-200">
                          {interview.type}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                            isExpired
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                              : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                          }`}
                        >
                          {isExpired ? 'Expired' : 'Active'}
                        </span>
                      </div>

                      <p className="text-xs text-slate-400 line-clamp-1">{interview.jobDescription}</p>

                      <div className="flex items-center gap-3 text-[11px] text-slate-400">
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" /> {interview.duration}
                        </span>
                        <span>•</span>
                        <span>Created {moment(interview.created_at).format('DD MMM YYYY')}</span>
                        <span>•</span>
                        <span className="text-slate-200 font-semibold">
                          {interview.candidatesCount || 0} completed
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleCopyLink(interview.interview_id)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-violet-400/30 bg-white/5 text-xs font-semibold text-slate-200 hover:bg-white/10 cursor-pointer"
                      >
                        <Copy className="h-3.5 w-3.5 text-violet-300" />
                        <span>Copy Link</span>
                      </button>

                      <Link
                        href={`/recruiter/interviews/${interview.interview_id}`}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl btn-violet-glow text-xs font-semibold text-white"
                      >
                        <Users className="h-3.5 w-3.5" />
                        <span>Submissions</span>
                      </Link>

                      {Boolean(
                        interview.userEmail &&
                          user?.email &&
                          interview.userEmail.toLowerCase() === user.email.toLowerCase()
                      ) && (
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteTarget({
                              id: interview.interview_id,
                              interviewId: interview.interview_id,
                              type: 'pipeline',
                            })
                          }
                          title="Delete interview"
                          aria-label="Delete interview"
                          className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {visibleCount > pageSize && <div className="flex items-center justify-end gap-3 text-xs">
        <button type="button" className="rounded-lg border px-3 py-1 disabled:opacity-40" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
        <span>Page {currentPage} of {pageCount}</span>
        <button type="button" className="rounded-lg border px-3 py-1 disabled:opacity-40" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
      </div>}

      {selectedResult && (
        <FeedbackModal result={selectedResult} onClose={() => setSelectedResult(null)} />
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div
            className="w-full max-w-md glass-panel rounded-2xl p-6 space-y-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-dialog-title"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 border border-rose-400/35 text-rose-300">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h3 id="delete-dialog-title" className="text-base font-bold text-white">
                  Delete Interview
                </h3>
                <p className="text-xs text-slate-400">This action cannot be undone</p>
              </div>
            </div>

            <p className="text-xs text-slate-300">
              Are you sure you want to delete this interview record?
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-white/15 text-xs font-semibold text-slate-300 hover:bg-white/10 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
