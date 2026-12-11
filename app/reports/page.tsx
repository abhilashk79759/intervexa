'use client';

import { DEFAULT_INTERVIEW_DURATION } from '@/types/interviewDuration';
import { fetchCandidateResults } from '@/services/candidateResultsClient';
import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import DashboardShell from '@/components/ui/DashboardShell';
import DataTable from '@/components/dashboard/DataTable';
import EvaluationSummary from '@/components/dashboard/EvaluationSummary';
import { getCompletionEvaluation } from '@/services/completionEvaluation';
import { flushSync } from 'react-dom';
import {
  getOverallScorePercent,
  getRandomForestPercent,
  extractStrengthsAndImprovements,
  extractQuestionBreakdown,
  getVisibleRecommendations,
  toPercentage,
  isResultUnderReview,
} from '@/services/evaluationViewHelpers';
import { InterviewResult } from '@/types/database';
import {
  Download,
  Share2,
  Mic,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import { toast } from 'sonner';
import moment from 'moment';

type ReportTab = 'summary' | 'question-wise' | 'strengths' | 'improvements';

export default function DetailedReportPage() {
  const { user, isLoading: isAuthLoading } = useAuth();
  const router = useRouter();

  const [results, setResults] = useState<InterviewResult[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [reportSearch, setReportSearch] = useState('');
  const [reportFilter, setReportFilter] = useState('all');
  const [activeTab, setActiveTab] = useState<ReportTab>('summary');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!isAuthLoading && !user) {
      router.replace('/login');
    }
  }, [user, isAuthLoading, router]);

  useEffect(() => {
    const loadReports = async () => {
      if (!user?.email) return;
      setIsLoading(true);
      try {
        const res = await fetchCandidateResults(user.email);
        if (res.ok) {
          const data = res.data;
          const list: InterviewResult[] = (data.results || []).filter(
            (r: InterviewResult) => r.fullname !== 'Evaluation Pending'
          );
          setResults(list);
          if (list.length > 0) {
            const urlId =
              typeof window !== 'undefined'
                ? new URLSearchParams(window.location.search).get('id')
                : null;
            const matched = urlId
              ? list.find((r) => r.id === urlId || r.interview_id === urlId)
              : null;
            setSelectedId(
              matched ? matched.id || matched.interview_id : list[0].id || list[0].interview_id
            );
          }
        }
      } catch (err) {
        console.error('Error loading interview reports:', err);
      } finally {
        setIsLoading(false);
      }
    };
    if (user?.email) loadReports();
  }, [user?.email]);

  const activeReport = useMemo(
    () => results.find((r) => (r.id || r.interview_id) === selectedId) || results[0] || null,
    [results, selectedId]
  );
  const completion = activeReport ? getCompletionEvaluation(activeReport) : null;

  const handleDownloadPdf = () => {
    if (typeof window === 'undefined' || !activeReport) return;
    window.print();
  };

  const handleShareReport = async () => {
    if (typeof window === 'undefined' || !activeReport) return;
    const id = activeReport.id || activeReport.interview_id;
    const shareUrl = `${window.location.origin}/reports?id=${encodeURIComponent(id)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success('Report link copied to clipboard!');
    } catch {
      toast.error('Could not copy report link.');
    }
  };

  if (isAuthLoading || !user) {
    return <DashboardLoading label="Loading reports…" />;
  }

  const overallPct = user.role === 'candidate' ? getRandomForestPercent(activeReport) : getOverallScorePercent(activeReport);
  const strictEvaluation = user.role === 'candidate' ? undefined : activeReport?.scores?.strict_evaluation;
  const techPct = toPercentage(activeReport?.scores?.technical);
  const commPct = toPercentage(activeReport?.scores?.communication);
  const psPct = toPercentage(activeReport?.scores?.problem_solving);
  const clarityPct = toPercentage(
    activeReport?.scores?.linguistic_metrics?.confidenceScore ?? activeReport?.scores?.experience
  );

  const { strengths, improvements } = extractStrengthsAndImprovements(activeReport);
  const questionBreakdown = extractQuestionBreakdown(activeReport);

  return (
    <DashboardShell
      title="Reports"
      subtitle="Detailed performance analysis and feedback."
      actionButton={
        activeReport ? (
          <div className="flex items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/35 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500/20 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Download PDF</span>
            </button>
            <button
              type="button"
              onClick={handleShareReport}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/35 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500/20 cursor-pointer"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Share</span>
            </button>
          </div>
        ) : undefined
      }
    >
      {!isLoading && results.length > 0 && (
        <section className="space-y-3 no-print" aria-label="Interview reports">
          <div className="flex flex-wrap gap-3">
            <input type="search" aria-label="Search reports" placeholder="Search by job role or candidate"
              className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm" value={reportSearch}
              onChange={event => setReportSearch(event.target.value)} />
            <select aria-label="Filter reports" className="rounded-xl border px-3 py-2 text-sm"
              value={reportFilter} onChange={event => setReportFilter(event.target.value)}>
              <option value="all">All reports</option><option value="selected">Selected</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
          <DataTable data={results.filter(report => {
            const search = `${report.jobPosition || ''} ${report.fullname || ''}`.toLowerCase();
            return search.includes(reportSearch.trim().toLowerCase()) &&
              (reportFilter === 'all' || getCompletionEvaluation(report).finalStatus === reportFilter);
          })} emptyState={{ title: 'No matching reports', description: 'Try a different search or status.' }} columns={[
            { header: 'Report Name', render: report => `Interview report · ${(report.id || report.interview_id).slice(0, 8)}` },
            { header: 'Job Role', render: report => <div><strong>{report.jobPosition || 'Mock Interview'}</strong><p>{report.fullname}</p></div> },
            { header: 'Voice score', render: report => {
              const score = getCompletionEvaluation(report).voiceScore;
              return score === null ? 'Not scored' : `${score}%`;
            } },
            { header: 'Date', render: report => report.created_at ? moment(report.created_at).format('DD MMM YYYY') : '—' },
            { header: 'Actions', render: report => {
              const key = report.id || report.interview_id;
              return <div className="flex items-center gap-3">
                <button type="button" className="font-semibold text-emerald-700" onClick={() => {
                  setSelectedId(key);
                  setActiveTab('summary');
                }}>View</button>
                {!isResultUnderReview(report) && <button type="button" className="font-semibold text-emerald-700" onClick={() => {
                  flushSync(() => { setSelectedId(key); setActiveTab('summary'); });
                  window.print();
                }}>Download</button>}
              </div>;
            } },
          ]} />
        </section>
      )}

      {isLoading ? (
        <DashboardLoading inline label="Loading detailed report…" />
      ) : !activeReport ? (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-4">
          <Sparkles className="h-10 w-10 text-violet-400 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-white">No Interview Reports Yet</h2>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Complete an interview session to view question-wise analysis, performance metrics, and downloadable PDF reports.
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
        <div className="space-y-5">
          {/* Header Banner Card matching Screen 08 */}
          <div className="glass-panel rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-violet-500/20 border border-violet-400/40 text-violet-300">
                <Mic className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">
                  {activeReport.jobPosition || 'Mock Interview Report'}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {activeReport.created_at
                    ? moment(activeReport.created_at).format('DD MMM YYYY')
                    : 'Recent'}{' '}
                  • {activeReport.duration || DEFAULT_INTERVIEW_DURATION}
                </p>
                {activeReport.codingEligibility?.status === 'passed' && (
                  <p className="mt-1 text-xs font-semibold text-emerald-300">Coding Round passed · {activeReport.codingEligibility.score}%</p>
                )}
              </div>
            </div>

            <div className="text-left sm:text-right">
              <span className="block text-[11px] font-medium text-slate-400">
                Final Voice Interview Score
              </span>
              <span className="text-3xl font-black text-emerald-400">
                {completion?.voiceScore == null ? 'Not scored' : `${completion.voiceScore}%`}
              </span>
              {strictEvaluation?.status === 'complete' && (
                <span className="block mt-1 text-xs font-semibold text-violet-200">
                  {strictEvaluation.classification}
                </span>
              )}
            </div>
          </div>

          {activeReport.scores?.completion_evaluation?.version === 2 || isResultUnderReview(activeReport) ? (
            <EvaluationSummary result={activeReport} />
          ) : (
            <>
              {/* 4 Report Tabs matching Screen 08 */}
              <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3 no-print">
                {[
                  { id: 'summary', label: 'Summary' },
                  { id: 'question-wise', label: 'Question Wise' },
                  { id: 'strengths', label: 'Strengths' },
                  { id: 'improvements', label: 'Areas to Improve' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id as ReportTab)}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      activeTab === t.id
                        ? 'btn-violet-glow text-white'
                        : 'bg-white/5 border border-violet-500/20 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* TAB 1: SUMMARY */}
              {activeTab === 'summary' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4">
                    <h3 className="text-sm font-bold text-white">Performance Summary</h3>
                    <div className="space-y-3.5">
                      {(strictEvaluation?.status === 'complete'
                        ? [
                            { label: 'Technical Correctness', key: 'technical_correctness' as const },
                            { label: 'Conceptual Understanding', key: 'conceptual_understanding' as const },
                            { label: 'Question Relevance', key: 'question_relevance' as const },
                            { label: 'Depth of Explanation', key: 'depth_of_explanation' as const },
                            { label: 'Problem-Solving', key: 'problem_solving' as const },
                            { label: 'Communication Clarity', key: 'communication_clarity' as const },
                          ].map((item) => ({
                            label: `${item.label} · ${strictEvaluation.weights[item.key]}%`,
                            pct: strictEvaluation.category_scores[item.key] || 0,
                          }))
                        : [
                            { label: 'Technical Knowledge', pct: techPct },
                            { label: 'Communication', pct: commPct },
                            { label: 'Problem-Solving', pct: psPct },
                            { label: 'Concept Clarity', pct: clarityPct || overallPct },
                          ]).map((row) => (
                        <div key={row.label} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs font-medium">
                            <span className="text-slate-200">{row.label}</span>
                            <span className="font-bold text-white">{row.pct}%</span>
                          </div>
                          <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-violet-500 via-indigo-400 to-cyan-400"
                              style={{ width: `${row.pct}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4">
                    <h3 className="text-sm font-bold text-white">Key Feedback</h3>
                    <div className="space-y-2.5 text-xs text-slate-200">
                      {strengths.slice(0, 3).map((item, idx) => (
                        <div key={`s-${idx}`} className="flex items-start gap-2.5">
                          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </div>
                      ))}
                      {improvements.slice(0, 2).map((item, idx) => (
                        <div key={`i-${idx}`} className="flex items-start gap-2.5">
                          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </div>
                      ))}
                      {activeReport.recommendations && (
                        <p className="pt-2 border-t border-white/10 text-slate-300 leading-relaxed whitespace-pre-line">
                          {getVisibleRecommendations(activeReport)}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: QUESTION WISE */}
              {activeTab === 'question-wise' && (
                <div className="space-y-3">
                  {questionBreakdown.length === 0 ? (
                    <div className="glass-panel rounded-2xl p-8 text-center text-xs text-slate-400">
                      Question-by-question breakdown was not recorded separately for this session.
                    </div>
                  ) : (
                    questionBreakdown.map((item, idx) => (
                      <div key={idx} className="glass-panel rounded-2xl p-5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-violet-300">
                            Question {idx + 1}
                          </span>
                          <div className="flex items-center gap-2">
                            {item.classification && (
                              <span className="rounded-md bg-white/5 border border-white/10 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                                {item.classification}
                              </span>
                            )}
                            {user.role !== 'candidate' && item.scorePercent !== null && (
                              <span className="rounded-md bg-emerald-500/15 border border-emerald-400/35 px-2 py-0.5 text-xs font-bold text-emerald-300">
                                {item.scorePercent}%
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-sm font-semibold text-white">{item.question}</p>
                        {item.answer && (
                          <div className="rounded-xl bg-[#0b091c]/80 border border-white/10 p-3 text-xs text-slate-300">
                            <span className="font-semibold text-slate-400 block mb-1">Response:</span>
                            {item.answer}
                          </div>
                        )}
                        {item.feedback && (
                          <p className="text-xs text-cyan-200/90">{item.feedback}</p>
                        )}
                        {strictEvaluation?.status === 'complete' && strictEvaluation.question_evaluations[idx] && (
                          <div className="space-y-2 border-t border-white/10 pt-3 text-xs">
                            {Object.entries(strictEvaluation.question_evaluations[idx].category_scores).map(([key, assessment]) => (
                              <div key={key} className="rounded-lg bg-white/[0.03] p-2.5">
                                <div className="flex justify-between gap-3">
                                  <span className="font-semibold text-slate-200">{key.replaceAll('_', ' ')}</span>
                                  <span className="text-violet-200">{assessment.score ?? 0}/100</span>
                                </div>
                                {assessment.rationale && <p className="mt-1 text-slate-400">{assessment.rationale}</p>}
                                {assessment.evidence.map((quote, quoteIndex) => (
                                  <blockquote key={quoteIndex} className="mt-1 border-l-2 border-cyan-400/50 pl-2 text-cyan-100/80">“{quote}”</blockquote>
                                ))}
                              </div>
                            ))}
                            {strictEvaluation.question_evaluations[idx].correct_concepts.length > 0 && (
                              <div><span className="font-semibold text-emerald-300">Correct concepts:</span> {strictEvaluation.question_evaluations[idx].correct_concepts.map((item) => item.concept).join(', ')}</div>
                            )}
                            {strictEvaluation.question_evaluations[idx].incorrect_claims.length > 0 && (
                              <div className="space-y-1">
                                <span className="font-semibold text-rose-300">Incorrect claims:</span>
                                {strictEvaluation.question_evaluations[idx].incorrect_claims.map((item, claimIndex) => (
                                  <p key={claimIndex} className="text-rose-100/80">“{item.evidence}” — {item.correction}</p>
                                ))}
                              </div>
                            )}
                            {strictEvaluation.question_evaluations[idx].missing_concepts.length > 0 && (
                              <p><span className="font-semibold text-amber-300">Missing concepts:</span> {strictEvaluation.question_evaluations[idx].missing_concepts.join(', ')}</p>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 3: STRENGTHS */}
              {activeTab === 'strengths' && (
                <div className="glass-panel rounded-2xl p-6 space-y-3">
                  <h3 className="text-sm font-bold text-emerald-300 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Demonstrated Strengths</span>
                  </h3>
                  <ul className="space-y-2.5 text-xs sm:text-sm text-slate-200">
                    {strengths.length > 0 ? (
                      strengths.map((s, idx) => (
                        <li key={idx} className="flex items-start gap-2.5">
                          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{s}</span>
                        </li>
                      ))
                    ) : (
                      <li className="text-slate-400">No strengths recorded yet.</li>
                    )}
                  </ul>
                </div>
              )}

              {/* TAB 4: AREAS TO IMPROVE */}
              {activeTab === 'improvements' && (
                <div className="glass-panel rounded-2xl p-6 space-y-4">
                  <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4" />
                    <span>Areas to Improve & Recommendations</span>
                  </h3>
                  <ul className="space-y-2.5 text-xs sm:text-sm text-slate-200">
                    {improvements.length > 0 ? (
                      improvements.map((imp, idx) => (
                        <li key={idx} className="flex items-start gap-2.5">
                          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                          <span>{imp}</span>
                        </li>
                      ))
                    ) : (
                      <li className="text-slate-400">
                        Continue deepening system edge cases and structured explanations.
                      </li>
                    )}
                  </ul>
                  {activeReport.recommendations && (
                    <div className="rounded-xl bg-white/[0.03] border border-white/10 p-4 text-xs text-slate-300 whitespace-pre-line leading-relaxed">
                      {getVisibleRecommendations(activeReport)}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </DashboardShell>
  );
}
