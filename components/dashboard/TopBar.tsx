'use client';

import React from 'react';
import Link from 'next/link';
import { Menu, Search, Bell } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

interface TopBarProps {
  title: string;
  subtitle?: string;
  onMenuClick?: () => void;
  menuOpen?: boolean;
  searchQuery?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  actionButton?: React.ReactNode;
}

export default function TopBar({
  title,
  subtitle,
  onMenuClick,
  menuOpen = false,
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'Search interviews...',
  actionButton,
}: TopBarProps) {
  const { user } = useAuth();

  const initials = React.useMemo(() => {
    const email = user?.email || '';
    const local = email.split('@')[0];
    if (!local) return 'U';
    return local.slice(0, 1).toUpperCase();
  }, [user?.email]);

  return (
    <header className="sticky top-0 z-20 flex min-h-16 w-full items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6 lg:px-8 no-print flex-wrap">
      <div className="flex items-center gap-3 min-w-0">
        {onMenuClick && (
          <button
            type="button"
            onClick={onMenuClick}
            aria-label="Open sidebar menu"
            aria-expanded={menuOpen}
            aria-controls="workspace-navigation"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 focus:outline-none focus:ring-2 focus:ring-violet-500"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}
        <div className="min-w-0">
          <h1 className="truncate text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            {title}
          </h1>
          {subtitle && (
            <p className="hidden sm:block truncate text-xs text-slate-500">
              {subtitle}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
        {onSearchChange !== undefined && (
          <div className="relative hidden md:block w-52 lg:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              aria-label={searchPlaceholder}
              value={searchQuery || ''}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder}
              className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-900 placeholder-slate-400 transition-colors focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-500/25"
            />
          </div>
        )}

        {actionButton}

        <Link
          href={user?.role === 'candidate' ? '/history' : '/recruiter/interviews'}
          aria-label="Recent activity"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-emerald-50 transition-colors"
        >
          <Bell className="h-4 w-4" />
        </Link>

        <Link
          href="/profile"
          aria-label="Profile and settings"
          className="flex h-9 w-9 items-center justify-center rounded-full dashboard-primary text-xs font-bold hover:opacity-90 transition-opacity"
        >
          {initials}
        </Link>
      </div>
    </header>
  );
}
