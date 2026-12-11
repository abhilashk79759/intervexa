'use client';

import React, { Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import CodingWorkspace from '@/components/coding/CodingWorkspace';

function CodingWorkspaceContent() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const interviewId = ((params?.id as string) || '').trim();
  const candidateEmail = searchParams.get('email') || undefined;
  const candidateName = searchParams.get('name') || undefined;

  return (
    <div className="max-w-7xl mx-auto px-4 py-5 space-y-4">
      <div className="flex items-center justify-between">
        <Link
          href={`/interview/${interviewId}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-indigo-600 dark:text-slate-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to AI Voice Interview Room</span>
        </Link>
        <span className="text-[11px] font-mono text-slate-400">
          Interview ID: {interviewId}
        </span>
      </div>

      <CodingWorkspace
        interviewId={interviewId}
        candidateEmail={candidateEmail}
        candidateName={candidateName}
        onReturnToVoice={() => router.push(`/interview/${interviewId}`)}
      />
    </div>
  );
}

export default function StandaloneCodingInterviewPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent" />
        </div>
      }
    >
      <CodingWorkspaceContent />
    </Suspense>
  );
}
