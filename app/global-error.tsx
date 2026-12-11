'use client';

import React, { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[GlobalError]', error);
  }, [error]);

  return (
    <html lang="en" className="dark">
      <body className="min-h-screen flex items-center justify-center bg-[#070614] text-slate-100 p-6 font-sans">
        <div className="max-w-md w-full rounded-3xl p-8 text-center space-y-5 border border-violet-500/35 bg-[#110e26]/90">
          <h1 className="text-xl font-bold text-white">Application Recovery</h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            {error?.message || 'The application encountered a startup error. Reload to restore your session.'}
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => reset()}
              className="rounded-xl bg-violet-600 hover:bg-violet-500 px-5 py-2.5 text-xs font-semibold text-white cursor-pointer"
            >
              Reload Application
            </button>
            <a
              href="/login"
              className="rounded-xl border border-violet-400/30 bg-white/5 hover:bg-white/10 px-5 py-2.5 text-xs font-semibold text-slate-200"
            >
              Go to Login
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
