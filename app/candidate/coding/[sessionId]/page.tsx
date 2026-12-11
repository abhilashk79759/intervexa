'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, AlertCircle, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import CodingWorkspace from '@/components/coding/CodingWorkspace';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function CandidateCodingSessionContent() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const sessionId = ((params?.sessionId as string) || '').trim();
  const queryToken = (searchParams.get('token') || '').trim() || undefined;
  const queryEmail = searchParams.get('email') || undefined;
  const queryName = searchParams.get('name') || undefined;
  const candidateEmail = queryEmail || user?.email || undefined;

  const [resolvedToken, setResolvedToken] = useState<string | undefined>(queryToken);

  useEffect(() => {
    if (!sessionId || typeof window === 'undefined') return;
    const storageKey = `coding_session_token_${sessionId}`;
    if (queryToken) {
      try {
        window.sessionStorage.setItem(storageKey, queryToken);
      } catch {}
      setResolvedToken(queryToken);
    } else {
      try {
        const stored = window.sessionStorage.getItem(storageKey) || undefined;
        if (stored) setResolvedToken(stored);
      } catch {}
    }
  }, [sessionId, queryToken]);

  const [sessionState, setSessionState] = useState<{
    loading: boolean;
    error: string | null;
    interviewId: string | null;
    jobPosition: string | null;
    resolvedEmail?: string;
    resolvedName?: string;
    sessionToken?: string;
  }>({
    loading: true,
    error: null,
    interviewId: null,
    jobPosition: null,
  });

  useEffect(() => {
    let mounted = true;
    async function verifySession() {
      if (!sessionId || !UUID_REGEX.test(sessionId)) {
        if (mounted) {
          setSessionState({
            loading: false,
            error: 'Invalid coding session URL. Session ID must be a valid UUID.',
            interviewId: null,
            jobPosition: null,
          });
        }
        return;
      }

      let activeToken = queryToken || resolvedToken;
      if (!activeToken && typeof window !== 'undefined') {
        try {
          activeToken = window.sessionStorage.getItem(`coding_session_token_${sessionId}`) || undefined;
        } catch {}
      }

      if (!activeToken) {
        if (mounted) {
          setSessionState({
            loading: false,
            error: 'Missing candidate access token. Please open the coding link directly from your active interview room.',
            interviewId: null,
            jobPosition: null,
          });
        }
        return;
      }

      try {
        const emailParam = candidateEmail ? `?candidateEmail=${encodeURIComponent(candidateEmail)}&_t=${Date.now()}` : `?_t=${Date.now()}`;
        const res = await fetch(`/api/coding/session/${encodeURIComponent(sessionId)}${emailParam}`, {
          cache: 'no-store',
          headers: {
            'x-coding-session-token': activeToken,
          },
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Coding session is invalid or expired.');
        }

        if (mounted) {
          setSessionState({
            loading: false,
            error: null,
            interviewId: data.interview?.interview_id || data.session?.interview_id,
            jobPosition: data.interview?.jobPosition || 'Technical Assessment',
            resolvedEmail: data.session?.candidate_email || candidateEmail,
            resolvedName: queryName || data.session?.candidate_name || undefined,
            sessionToken: activeToken,
          });
        }
      } catch (err: any) {
        if (mounted) {
          setSessionState({
            loading: false,
            error: err?.message || 'Unable to authorize this coding session.',
            interviewId: null,
            jobPosition: null,
          });
        }
      }
    }

    verifySession();
    return () => {
      mounted = false;
    };
  }, [sessionId, queryToken, resolvedToken, candidateEmail, queryName]);

  if (sessionState.loading) {
    return (
      <div className="flex min-h-[70vh] flex-col items-center justify-center p-6">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent mb-3" />
        <p className="text-xs font-medium text-slate-500">Verifying authorized coding session...</p>
      </div>
    );
  }

  if (sessionState.error || !sessionState.interviewId) {
    return (
      <div className="max-w-md mx-auto my-20 p-8 rounded-2xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/50 text-center shadow-lg">
        <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">
          Coding Session Unavailable
        </h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {sessionState.error || 'This coding session could not be verified.'}
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <Link
            href="/candidate"
            className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            Candidate Dashboard
          </Link>
          <Link
            href="/"
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
          >
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/interview/${sessionState.interviewId}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-indigo-600 dark:text-slate-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Return to Live Voice Interview Room</span>
        </Link>
        <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
          <span>{sessionState.jobPosition}</span>
          <span>•</span>
          <span>Session: {sessionId.slice(0, 8)}...</span>
        </div>
      </div>

      <CodingWorkspace
        interviewId={sessionState.interviewId}
        sessionId={sessionId}
        sessionToken={sessionState.sessionToken}
        candidateEmail={sessionState.resolvedEmail}
        candidateName={sessionState.resolvedName}
        onReturnToVoice={() => router.push(`/interview/${sessionState.interviewId}`)}
      />
    </div>
  );
}

export default function CandidateCodingSessionPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent" />
        </div>
      }
    >
      <CandidateCodingSessionContent />
    </Suspense>
  );
}
