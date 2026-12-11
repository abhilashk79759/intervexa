'use client';

import React, { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { PROJECT_DISPLAY_NAME } from '@/config/appConfig';
import {
  LayoutDashboard,
  Sparkles,
  FileText,
  History,
  BrainCircuit,
  TrendingUp,
  FileBarChart2,
  UserCog,
  Coins,
  UsersRound,
  LogOut,
  X,
} from 'lucide-react';

interface AppSidebarProps {
  role?: 'recruiter' | 'candidate' | 'admin';
  isOpen?: boolean;
  onClose?: () => void;
}

export default function AppSidebar({ role, isOpen = false, onClose }: AppSidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user, logout } = useAuth();
  const drawer = useRef<HTMLDialogElement>(null);

  const resolvedRole = role || user?.role || 'recruiter';
  const isRecruiterOrAdmin = resolvedRole === 'recruiter' || resolvedRole === 'admin';

  // Close the drawer on navigation, including changes within a dashboard layout.
  useEffect(() => {
    if (onClose) {
      onClose();
    }
  }, [pathname, onClose]);

  useEffect(() => {
    const dialog = drawer.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) dialog.showModal();
    if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  const navItems = [
    {
      label: 'Dashboard',
      href: isRecruiterOrAdmin ? '/recruiter' : '/candidate',
      icon: LayoutDashboard,
      match: (p: string) =>
        p === '/recruiter' ||
        p === '/recruiter/dashboard' ||
        p === '/candidate' ||
        p === '/candidate/dashboard' ||
        p === '/dashboard',
    },
    {
      label: 'Interview Studio',
      href: isRecruiterOrAdmin ? '/recruiter/create' : '/interview/practice',
      icon: Sparkles,
      match: (p: string) =>
        (p === '/recruiter/create' || p === '/interview/practice') && searchParams?.get('mode') !== 'resume',
    },
    {
      label: 'Resume Interview',
      href: isRecruiterOrAdmin ? '/recruiter/create?mode=resume' : '/history?status=pending',
      icon: FileText,
      match: (p: string) =>
        (p === '/recruiter/create' && searchParams?.get('mode') === 'resume') ||
        (p === '/history' && searchParams?.get('status') === 'pending'),
    },
    {
      label: 'Interview History',
      href: isRecruiterOrAdmin ? '/recruiter/interviews' : '/history',
      icon: History,
      match: (p: string) => p.startsWith('/recruiter/interviews') || (p.startsWith('/history') && searchParams?.get('status') !== 'pending'),
    },
    {
      label: 'Evaluation',
      href: '/evaluation',
      icon: BrainCircuit,
      match: (p: string) => p.startsWith('/evaluation'),
    },
    {
      label: 'Performance',
      href: '/performance',
      icon: TrendingUp,
      match: (p: string) => p.startsWith('/performance'),
    },
    {
      label: 'Reports',
      href: '/reports',
      icon: FileBarChart2,
      match: (p: string) => p.startsWith('/reports'),
    },
    {
      label: 'Credits & Billing',
      href: isRecruiterOrAdmin ? '/recruiter/billing' : '/profile?tab=account',
      icon: Coins,
      match: (p: string) => p === '/billing' || p === '/recruiter/billing' ||
        (p === '/profile' && searchParams?.get('tab') === 'account'),
    },
    {
      label: 'Profile & Settings',
      href: '/profile',
      icon: UserCog,
      match: (p: string) =>
        p.startsWith('/profile') && searchParams?.get('tab') !== 'account',
    },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between overflow-y-auto border-r border-slate-200 bg-white">
      <div>
        {/* Brand Header */}
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
          <Link
            href={isRecruiterOrAdmin ? '/recruiter' : '/candidate'}
            onClick={onClose}
            className="flex items-center gap-2.5 group"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <UsersRound className="h-5 w-5" />
            </div>
            <div className="leading-tight">
              <span className="block text-[13px] font-bold tracking-tight text-slate-900">
                {PROJECT_DISPLAY_NAME}
              </span>
            </div>
          </Link>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close menu"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* 8 Core Nav Links */}
        <nav className="space-y-1 px-3 py-4" aria-label="Primary Sidebar Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.match(pathname || '');

            return (
              <Link
                key={item.label}
                href={item.href}
                onClick={onClose}
                aria-current={active ? 'page' : undefined}
                className={`group flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium transition-all ${
                  active
                    ? 'dashboard-primary font-semibold'
                    : 'text-slate-700 hover:bg-emerald-50 hover:text-emerald-800'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 transition-colors ${
                    active ? 'text-current' : 'text-slate-500 group-hover:text-emerald-700'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-violet-500/15 p-3">
        <button
          type="button"
          onClick={async () => {
            await logout();
          }}
          className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer"
        >
          <LogOut className="h-4 w-4 shrink-0 text-slate-400" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <dialog ref={drawer} id="workspace-navigation" aria-label="Workspace navigation"
      onCancel={event => { event.preventDefault(); onClose?.(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose?.(); }}
      className="fixed inset-y-0 left-0 right-auto m-0 h-[100dvh] max-h-none w-64 max-w-[90vw] bg-white p-0 shadow-2xl backdrop:bg-black/55 open:animate-drawer-slide motion-reduce:animate-none no-print">
      {sidebarContent}
    </dialog>
  );
}
