'use client';

import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { getClientAuthHeaders } from '@/services/authClient';
import Link from 'next/link';
import { 
  ArrowLeft, 
  Copy, 
  ExternalLink, 
  Users, 
  Clock, 
  Briefcase, 
  CheckCircle2, 
  XCircle, 
  HelpCircle, 
  Award, 
  Calendar,
  Sparkles,
  Search,
  Code2,
  Cpu,
  HardDrive
} from 'lucide-react';
import { toast } from 'sonner';
import moment from 'moment';
import FeedbackModal from '@/components/FeedbackModal';
import DashboardShell from '@/components/ui/DashboardShell';
import { InterviewResult, CandidateDecision } from '@/types/database';

export default function InterviewDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const { user, isLoading: isAuthLoading } = useAuth();
  const interviewId = params.interview_id as string;

  useEffect(() => {
    if (!isAuthLoading) {
      if (!user) {
        router.replace('/login');
      } else if (user.role !== 'recruiter' && user.role !== 'admin') {
        router.replace('/candidate');
      }
    }
  }, [user, isAuthLoading, router]);

  const [interview, setInterview] = useState<any | null>(null);
  const [results, setResults] = useState<InterviewResult[]>([]);
  const [codingData, setCodingData] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedResult, setSelectedResult] = useState<InterviewResult | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  const loadData = async () => {
    setIsLoading(true);
    try {
      const authHeaders = await getClientAuthHeaders();
      const res = await fetch(`/api/interview/${interviewId}?includeResults=true`, {
        headers: authHeaders,
      });
      if (res.ok) {
        const data = await res.json();
        setInterview(data.interview);
        setResults(data.results || []);
        setCodingData(data.codingData || null);
      } else {
        toast.error('Could not load interview details');
      }
    } catch (err) {
      toast.error('Error fetching interview details');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (interviewId) {
      loadData();
    }
  }, [interviewId]);

  const handleCopyLink = () => {
    const origin = window.location.origin;
    const url = `${origin}/interview/${interviewId}`;
    navigator.clipboard.writeText(url);
    toast.success('Interview link copied to clipboard!');
  };

  const handleUpdateDecision = (resultId: string, newDecision: CandidateDecision) => {
    setResults((prev) =>
      prev.map((r) => (r.id === resultId ? { ...r, decision: newDecision } : r))
    );
    if (selectedResult && selectedResult.id === resultId) {
      setSelectedResult((prev) => (prev ? { ...prev, decision: newDecision } : null));
    }
    toast.success(`Hiring decision updated to: ${newDecision}`);
  };

  const filteredResults = results.filter((r) =>
    r.fullname.toLowerCase().includes(searchTerm.toLowerCase()) ||
    r.email.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (isAuthLoading || !user || (user.role !== 'recruiter' && user.role !== 'admin') || isLoading) {
    return <DashboardLoading label="Loading interview details…" />;
  }

  if (!interview) {
    return (
      <DashboardShell title="Interview Not Found" subtitle="Session details could not be loaded.">
        <div className="max-w-md mx-auto my-12 p-8 text-center glass-panel rounded-2xl border border-white/10">
          <h2 className="text-xl font-bold text-white">Interview Not Found</h2>
          <Link href="/recruiter/interviews" className="mt-4 inline-block text-sm text-violet-400 hover:text-violet-300 underline">
            Return to Interview History
          </Link>
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      title={interview.jobPosition || 'Interview Details'}
      subtitle="Session details, candidate submissions, and ML skill evaluations."
    >
      <div className="space-y-6">
        {/* Back button */}
        <Link
          href="/recruiter/interviews"
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Interview History</span>
        </Link>

        {/* Header Banner */}
        <div className="glass-panel rounded-2xl border border-violet-500/20 p-6 sm:p-8 shadow-xl shadow-violet-950/20">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/30">
                  {interview.type} Screening
                </span>
                <span className="text-xs px-2.5 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-slate-300 flex items-center gap-1 font-medium">
                  <Clock className="h-3 w-3 text-violet-400" />
                  {interview.duration}
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
                {interview.jobPosition}
              </h1>
              <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
                {interview.jobDescription}
              </p>
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400 pt-1">
                <span className="flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-violet-400" />
                  Created {moment(interview.created_at).format('ll')}
                </span>
                <span>•</span>
                <span>Expires {moment(interview.link_expiry).format('ll')}</span>
                <span>•</span>
                <span className="font-semibold text-slate-200">
                  {Array.isArray(interview.questionList) ? interview.questionList.length : 0} Questions Configured
                </span>
              </div>
            </div>

            {/* Share Actions */}
            <div className="flex flex-col sm:flex-row md:flex-col gap-3 shrink-0">
              <button
                onClick={handleCopyLink}
                className="btn-violet-glow flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-white text-xs font-semibold"
              >
                <Copy className="h-4 w-4" />
                <span>Copy Candidate Link</span>
              </button>
              <Link
                href={`/interview/${interviewId}`}
                target="_blank"
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-slate-200 transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open Interviewer Room</span>
              </Link>
            </div>
          </div>
        </div>

        {/* Coding Round & Submissions Section */}
        {(interview.coding_enabled || codingData?.round) && (
          <div className="glass-panel rounded-2xl border border-white/10 p-6 sm:p-8 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-violet-500/15 border border-violet-500/30 text-violet-300">
                  <Code2 className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-white">
                    Coding Assessment & Submitted Solutions
                  </h2>
                  <p className="text-xs text-slate-400">
                    Difficulty: {codingData?.round?.difficulty || interview.coding_config?.difficulty || 'Medium'} • Duration: {codingData?.round?.duration || interview.coding_config?.durationMinutes || 30} mins
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold uppercase bg-violet-500/15 border border-violet-500/30 text-violet-300">
                Status: {codingData?.round?.status || 'pending'}
              </span>
            </div>

            {(!codingData?.submissions || codingData.submissions.length === 0) ? (
              <div className="p-6 rounded-2xl bg-white/[0.03] border border-dashed border-white/15 text-center text-xs text-slate-400">
                No coding solutions submitted yet. Once a session completes the coding workspace, code, measured test-case results, and evaluation output will appear here.
              </div>
            ) : (
              <div className="space-y-5">
                {codingData.submissions.map((sub: any) => {
                  const question = (codingData.questions || []).find((q: any) => q.id === sub.question_id);
                  const ev = (codingData.evaluations || []).find((e: any) => e.submission_id === sub.id);
                  return (
                    <div
                      key={sub.id}
                      className="p-5 rounded-2xl border border-white/10 bg-[#0d0c24]/80 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-white">
                            {question?.title || 'Coding Problem'} ({String(sub.language).toUpperCase()})
                          </h3>
                          <p className="text-[11px] text-slate-400">
                            Participant: {sub.candidate_email || 'Candidate'} • Submitted {moment(sub.submitted_at).format('MMM D, YYYY h:mm A')}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold">
                            {sub.passed_test_cases}/{sub.total_test_cases} Tests Passed ({sub.execution_status})
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] text-slate-300 text-[11px] font-mono">
                            <Cpu className="h-3 w-3" /> {sub.execution_time} ms
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] text-slate-300 text-[11px] font-mono">
                            <HardDrive className="h-3 w-3" /> {sub.memory_used} KB
                          </span>
                          {ev && (
                            <span className="px-2.5 py-1 rounded-lg bg-violet-600 text-white font-bold">
                              Score: {ev.score}/100
                            </span>
                          )}
                        </div>
                      </div>

                      <pre className="p-4 rounded-xl bg-[#050410] border border-white/10 text-slate-100 text-xs font-mono overflow-x-auto max-h-64">
                        {sub.source_code}
                      </pre>

                      {ev && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                          <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-1.5 text-slate-300">
                            <span className="text-[10px] font-bold uppercase text-violet-400 block">
                              Algorithm & Complexity Analysis
                            </span>
                            <p><strong className="text-white">Algorithm:</strong> {ev.algorithm_identified}</p>
                            <p><strong className="text-white">Time Complexity:</strong> {ev.time_complexity}</p>
                            <p><strong className="text-white">Space Complexity:</strong> {ev.space_complexity}</p>
                            <p className="text-slate-400">{ev.complexity_analysis}</p>
                          </div>
                          <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-1.5 text-slate-300">
                            <span className="text-[10px] font-bold uppercase text-emerald-400 block">
                              Code Quality & Improvement Suggestions
                            </span>
                            <p className="text-slate-200">{ev.code_quality_feedback}</p>
                            {Array.isArray(ev.improvement_suggestions) && ev.improvement_suggestions.length > 0 && (
                              <ul className="list-disc pl-4 text-slate-400 space-y-0.5">
                                {ev.improvement_suggestions.map((s: string, i: number) => (
                                  <li key={i}>{s}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Submissions Section */}
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Users className="h-5 w-5 text-violet-400" />
                <span>Completed Submissions ({results.length})</span>
              </h2>
              <p className="text-xs text-slate-400">
                Random Forest ML skill evaluations, transcripts, and evaluation status
              </p>
            </div>

            {/* Search bar */}
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search name or email..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-white/10 bg-white/[0.05] text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/40"
              />
            </div>
          </div>

          {/* Results Table */}
          {filteredResults.length === 0 ? (
            <div className="p-12 text-center glass-panel rounded-2xl border border-dashed border-white/15">
              <Users className="h-10 w-10 text-slate-400 mx-auto mb-2" />
              <h3 className="font-semibold text-white text-sm">
                No submissions yet
              </h3>
              <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                Start or share the interview link. Once a live voice session finishes, evaluation reports and scores will appear here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto glass-panel rounded-2xl border border-white/10">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="border-b border-white/10 bg-white/[0.03] text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="py-3.5 px-4">Participant</th>
                    <th className="py-3.5 px-4">Submitted</th>
                    <th className="py-3.5 px-4">ML Score</th>
                    <th className="py-3.5 px-4">Overall Score</th>
                    <th className="py-3.5 px-4">Technical</th>
                    <th className="py-3.5 px-4">Communication</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredResults.map((cand) => (
                    <tr
                      key={cand.id}
                      className="hover:bg-white/[0.04] transition-colors"
                    >
                      <td className="py-3.5 px-4 font-medium text-white">
                        <div>{cand.fullname}</div>
                        <div className="text-[11px] text-slate-400 font-normal">{cand.email}</div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap text-slate-400">
                        {moment(cand.created_at).format('MMM D, YYYY')}
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-300 border border-violet-500/30">
                          {cand.scores?.ml_similarity_score || Math.min(100, Math.round((cand.scores?.overall || 7) * 9.5))}%
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-black text-sm text-violet-300">
                          {cand.scores?.overall || 0}/10
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-slate-200">
                          {cand.scores?.technical || 0}/10
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-slate-200">
                          {cand.scores?.communication || 0}/10
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full border ${
                            cand.decision === 'selected'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              : cand.decision === 're-evaluate'
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                              : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                          }`}
                        >
                          {cand.decision === 'selected' && <CheckCircle2 className="h-3 w-3" />}
                          {cand.decision === 're-evaluate' && <HelpCircle className="h-3 w-3" />}
                          {cand.decision === 'rejected' && <XCircle className="h-3 w-3" />}
                          {cand.decision}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => setSelectedResult(cand)}
                            className="px-3 py-1.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 text-violet-200 border border-violet-500/30 font-semibold transition-colors"
                          >
                            View Report
                          </button>
                          <Link
                            href={`/reports?resultId=${encodeURIComponent(cand.id || cand.interview_id)}`}
                            className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 font-medium transition-colors"
                          >
                            Full Page
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Feedback Modal */}
      {selectedResult && (
        <FeedbackModal
          result={selectedResult}
          recruiterEmail={user?.email}
          onClose={() => setSelectedResult(null)}
          onUpdateDecision={handleUpdateDecision}
        />
      )}
    </DashboardShell>
  );
}
