'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, AlertCircle } from 'lucide-react';

export default function PracticeInterviewRedirectPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function setupPracticeSession() {
      try {
        const res = await fetch('/api/interview/practice');
        if (!res.ok) {
          throw new Error('Failed to obtain practice interview session');
        }
        const data = await res.json();
        if (data?.interviewId && isMounted) {
          router.replace(`/interview/${data.interviewId}`);
        } else {
          throw new Error('No practice interview available');
        }
      } catch (err: any) {
        if (isMounted) {
          setError(err?.message || 'Unable to load practice interview.');
        }
      }
    }

    setupPracticeSession();

    return () => {
      isMounted = false;
    };
  }, [router]);

  if (error) {
    return (
      <div className="max-w-md mx-auto my-20 p-8 bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-red-900/50 text-center shadow-lg">
        <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Practice Interview Unavailable</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{error}</p>
        <button
          onClick={() => router.push('/')}
          className="mt-6 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors"
        >
          Return Home
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center p-4">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent mb-4" />
      <div className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
        <Sparkles className="h-4 w-4 text-indigo-500 animate-pulse" />
        <span>Preparing your practice mock interview...</span>
      </div>
    </div>
  );
}
