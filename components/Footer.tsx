'use client';

import React from 'react';
import { BrainCircuit, Mic } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { APP_FULL_NAME, APP_SHORT_NAME } from '@/config/appConfig';

export default function Footer() {
  const pathname = usePathname();
  const isFullDashboardRoute =
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/reset-password' ||
    pathname === '/dashboard' ||
    pathname.startsWith('/recruiter') ||
    pathname.startsWith('/candidate') ||
    pathname.startsWith('/billing') ||
    pathname.startsWith('/evaluation') ||
    pathname.startsWith('/performance') ||
    pathname.startsWith('/reports') ||
    pathname.startsWith('/history') ||
    pathname.startsWith('/profile') ||
    pathname.startsWith('/interview');

  if (isFullDashboardRoute) {
    return null;
  }

  return (
    <footer className="border-t border-slate-200 bg-white py-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <div className="relative flex h-6 w-6 items-center justify-center rounded-md bg-indigo-600 text-white">
            <BrainCircuit className="h-3.5 w-3.5" />
          </div>
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            {APP_FULL_NAME}
          </span>
          <span className="hidden md:inline">• ML-Based Mock Interview and Skill Evaluation System</span>
        </div>

        <div className="flex items-center gap-5">
          <Link href="/model-overview" className="hover:text-indigo-600 transition-colors">
            ML Methodology
          </Link>
          <span>•</span>
          <span>TF-IDF Keyword Extraction</span>
          <span>•</span>
          <span>Cosine Vector Similarity</span>
        </div>
      </div>
    </footer>
  );
}
