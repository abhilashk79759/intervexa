'use client';

import React, { useState } from 'react';
import {
  X,
  Award,
  CheckCircle2,
  XCircle,
  HelpCircle,
  FileText,
  Mail,
  Clock,
  Sparkles,
  Binary,
  Network,
  UserCheck,
  Save,
} from 'lucide-react';
import { InterviewResult, CandidateDecision } from '@/types/database';
import { useAuth } from '@/context/AuthContext';
import { getClientAuthHeaders, buildDecisionRequestPayload } from '@/services/authClient';
import { getRandomForestPercent, toPercentage } from '@/services/evaluationViewHelpers';
import { PROJECT_DISPLAY_NAME } from '@/config/appConfig';
import { toast } from 'sonner';
import moment from 'moment';

interface FeedbackModalProps {
  result: InterviewResult | null;
  onClose: () => void;
  onUpdateDecision?: (resultId: string, newDecision: CandidateDecision, notes?: string) => void;
  recruiterEmail?: string;
}

export default function FeedbackModal({
  result,
  onClose,
  onUpdateDecision,
  recruiterEmail,
}: FeedbackModalProps) {
  const { user } = useAuth();
  const [selectedDecision, setSelectedDecision] = useState<CandidateDecision>(
    result?.decision || 're-evaluate'
  );
  const [recruiterNotes, setRecruiterNotes] = useState<string>(
    result?.recruiter_notes || ''
  );
  const [isSavingDecision, setIsSavingDecision] = useState(false);
  const [decidedMeta, setDecidedMeta] = useState<{ decidedBy?: string; decidedAt?: string }>({
    decidedBy: result?.decided_by,
    decidedAt: result?.decided_at,
  });

  if (!result) return null;

  const scores = result.scores || {
    technical: 0,
    communication: 0,
    problem_solving: 0,
    experience: 0,
    overall: 0,
    ml_similarity_score: 0,
  };

  const rfPercent = getRandomForestPercent(result);
  const overallPercent = toPercentage(scores.overall);

  const handleSaveDecision = async () => {
    if (!result.id) return;
    setIsSavingDecision(true);

    try {
      const authenticatedEmail = (user?.email || recruiterEmail || '').trim().toLowerCase();
      const authHeaders = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/candidate/decision', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(
          buildDecisionRequestPayload({
            resultId: result.id,
            decision: selectedDecision,
            notes: recruiterNotes,
            authenticatedEmail,
          })
        ),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setDecidedMeta({
          decidedBy: data.decided_by,
          decidedAt: data.decided_at,
        });
        toast.success(`Decision recorded: ${selectedDecision.toUpperCase()}`);
        if (onUpdateDecision) {
          onUpdateDecision(result.id, selectedDecision, recruiterNotes);
        }
      } else {
        toast.error(data.error || 'Failed to save decision');
      }
    } catch {
      toast.error('Network error saving decision');
    } finally {
      setIsSavingDecision(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="relative w-full max-w-2xl glass-panel rounded-2xl p-6 sm:p-8 my-8 max-h-[90vh] overflow-y-auto text-slate-100">
        <button
          onClick={onClose}
          aria-label="Close evaluation modal"
          className="absolute top-5 right-5 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Modal Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-[11px] uppercase font-bold tracking-wider px-2.5 py-0.5 rounded-full bg-violet-500/20 text-violet-200 border border-violet-400/35 flex items-center gap-1">
                <Network className="h-3 w-3" />
                {PROJECT_DISPLAY_NAME}
              </span>
              <span
                className={`text-xs uppercase font-bold px-2.5 py-0.5 rounded-full border ${
                  selectedDecision === 'selected'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35'
                    : selectedDecision === 're-evaluate'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-400/35'
                    : 'bg-rose-500/20 text-rose-300 border-rose-400/35'
                }`}
              >
                {selectedDecision}
              </span>
            </div>
            <h2 className="text-xl font-bold text-white">{result.fullname}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-400">
              <span className="flex items-center gap-1">
                <Mail className="h-3.5 w-3.5" />
                {result.email}
              </span>
              <span>•</span>
              <span className="flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {moment(result.created_at).format('MMM D, YYYY h:mm A')}
              </span>
            </div>
          </div>

          {/* Strictly Random Forest (ML) Evaluation + Overall Score */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="text-center p-2.5 rounded-xl bg-violet-500/15 border border-violet-400/35">
              <span className="text-[9px] uppercase font-bold text-violet-300 block">
                Random Forest (ML)
              </span>
              <div className="text-lg font-black text-white">{rfPercent}%</div>
            </div>

            <div className="text-center p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-400/35">
              <span className="text-[9px] uppercase font-bold text-emerald-300 block">
                Overall Score
              </span>
              <div className="text-lg font-black text-white">{overallPercent}%</div>
            </div>
          </div>
        </div>

        {/* Competency Breakdown */}
        <div className="py-5 border-b border-white/10 space-y-3">
          <h3 className="text-xs uppercase font-bold tracking-wider text-slate-300 flex items-center gap-1.5">
            <Award className="h-4 w-4 text-violet-400" />
            <span>Random Forest & Competency Breakdown</span>
          </h3>

          <div className="space-y-2.5">
            {[
              { label: 'Technical Knowledge', val: toPercentage(scores.technical) },
              { label: 'Communication', val: toPercentage(scores.communication) },
              { label: 'Problem-Solving', val: toPercentage(scores.problem_solving) },
              { label: 'Practical Experience', val: toPercentage(scores.experience) },
              ...(typeof scores.coding_score === 'number'
                ? [{ label: 'Coding Assessment', val: toPercentage(scores.coding_score) }]
                : []),
            ].map((cat) => (
              <div key={cat.label} className="space-y-1">
                <div className="flex justify-between text-xs font-semibold">
                  <span className="text-slate-300">{cat.label}</span>
                  <span className="text-white">{cat.val}%</span>
                </div>
                <div className="h-2 w-full bg-white/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all duration-300"
                    style={{ width: `${cat.val}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Evaluation Feedback */}
        <div className="py-5 border-b border-white/10 space-y-2">
          <h3 className="text-xs uppercase font-bold tracking-wider text-slate-300 flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-violet-400" />
            <span>Performance Feedback</span>
          </h3>
          <div className="p-3.5 rounded-xl bg-[#0b091c]/85 border border-violet-500/20 text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
            {result.recommendations || 'No evaluation summary generated.'}
          </div>
        </div>

        {/* Conversation Transcript */}
        <div className="py-5 border-b border-white/10 space-y-2">
          <h3 className="text-xs uppercase font-bold tracking-wider text-slate-300 flex items-center gap-1.5">
            <FileText className="h-4 w-4 text-violet-400" />
            <span>Recorded Voice Transcript</span>
          </h3>
          <div className="p-4 rounded-xl bg-[#090717] border border-violet-500/20 max-h-40 overflow-y-auto text-xs font-mono space-y-2 leading-relaxed">
            {result.conversation_transcript ? (
              result.conversation_transcript.split('\n').map((line, idx) => (
                <p
                  key={idx}
                  className={line.startsWith('AI') ? 'text-violet-300' : 'text-emerald-300'}
                >
                  {line}
                </p>
              ))
            ) : (
              <p className="text-slate-500 italic">No transcript recorded</p>
            )}
          </div>
        </div>

        {/* Decision Record (Preserved for authorized recruiters/admins) */}
        {(user?.role === 'recruiter' || user?.role === 'admin') && (
          <div className="pt-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-violet-400" />
                <h3 className="text-xs uppercase font-bold tracking-wider text-white">
                  Evaluation Status Record
                </h3>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 text-slate-300 font-semibold border border-white/10">
                <Binary className="h-3 w-3 inline mr-1" /> Reviewer Confirmation
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDecision('selected')}
                className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  selectedDecision === 'selected'
                    ? 'bg-emerald-600 text-white'
                    : 'border border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/15'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Approved</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedDecision('re-evaluate')}
                className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  selectedDecision === 're-evaluate'
                    ? 'bg-amber-600 text-white'
                    : 'border border-amber-400/40 text-amber-300 hover:bg-amber-500/15'
                }`}
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>Re-Evaluate</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedDecision('rejected')}
                className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  selectedDecision === 'rejected'
                    ? 'bg-rose-600 text-white'
                    : 'border border-rose-400/40 text-rose-300 hover:bg-rose-500/15'
                }`}
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>Needs Work</span>
              </button>
            </div>

            <textarea
              rows={2}
              value={recruiterNotes}
              onChange={(e) => setRecruiterNotes(e.target.value)}
              placeholder="Add review notes..."
              className="w-full rounded-xl border border-violet-500/25 bg-[#0b091c]/90 p-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-400"
            />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-[11px] text-slate-400">
                {decidedMeta.decidedBy ? (
                  <span>
                    Updated by <strong className="text-slate-200">{decidedMeta.decidedBy}</strong> (
                    {moment(decidedMeta.decidedAt).format('MMM D, YYYY h:mm A')})
                  </span>
                ) : (
                  <span className="italic">No manual review saved yet.</span>
                )}
              </div>

              <button
                type="button"
                disabled={isSavingDecision}
                onClick={handleSaveDecision}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl btn-violet-glow text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{isSavingDecision ? 'Saving...' : 'Save Review'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
