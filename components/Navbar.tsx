'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { 
  BrainCircuit, 
  Mic, 
  LogOut, 
  PlusCircle, 
  Sparkles, 
  BookOpen, 
  Menu, 
  X, 
  LayoutDashboard, 
  ClipboardList, 
  CreditCard, 
  UserCheck, 
  LogIn, 
  UserPlus,
  GraduationCap,
  Play
} from 'lucide-react';
import { APP_HEADER_NAME, APP_FULL_NAME, APP_SHORT_NAME } from '@/config/appConfig';

export default function Navbar() {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);

  // Close menu on pressing Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Prevent background scrolling while slide-out drawer is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  // Recruiter navigation items in exact requested order with matching icons
  const recruiterNavItems = [
    { label: 'Dashboard', href: '/recruiter', icon: LayoutDashboard },
    { label: 'New Interview', href: '/recruiter/create', icon: PlusCircle },
    { label: 'All Interviews', href: '/recruiter/interviews', icon: ClipboardList },
    { label: 'Billing', href: '/recruiter/billing', icon: CreditCard },
  ];

  // Candidate navigation items
  const candidateNavItems = [
    { label: 'Dashboard', href: '/candidate', icon: LayoutDashboard },
    { label: 'Practice Interview', href: '/interview/practice', icon: Play },
  ];

  // Helper to determine active link
  const isRouteActive = (href: string) => {
    if (href === '/recruiter') {
      return pathname === '/recruiter' || pathname === '/recruiter/dashboard';
    }
    if (href === '/candidate') {
      return pathname === '/candidate' || pathname === '/candidate/dashboard';
    }
    return pathname.startsWith(href);
  };

  // Hide global top navbar on auth pages, live interview room, and all DashboardShell routes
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
    <>
      <header className="sticky top-0 z-40 w-full border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          {/* Top-Left Cluster: Single Hamburger Icon + App Logo + "Interview System" */}
          <div className="flex items-center gap-3">
            {/* 1. Only One Clean Hamburger Button in Top-Left */}
            <button
              type="button"
              onClick={() => setIsOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={isOpen}
              aria-controls="nav-drawer-overlay"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200/90 bg-white text-slate-700 shadow-sm transition-colors hover:bg-slate-100 hover:text-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-indigo-400"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* App Logo with Mic + Brain Motif and "Interview System" label */}
            <Link href="/" className="flex items-center gap-2.5 no-underline transition-opacity hover:opacity-90">
              <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-indigo-600 via-violet-600 to-cyan-500 shadow-md shadow-indigo-500/20 text-white">
                <BrainCircuit className="h-5 w-5" />
                <Mic className="absolute bottom-1 right-1 h-3 w-3 text-cyan-300" />
              </div>
              <div className="flex items-center">
                <span className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                  {APP_HEADER_NAME}
                </span>
                <span className="hidden md:inline-block ml-2 text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/80 dark:text-indigo-300 border border-indigo-200/50">
                  NLP & Embeddings
                </span>
              </div>
            </Link>
          </div>

          {/* Right-Side Header Elements (ML link, Credits/Role badge, User email & Logout) */}
          <div className="flex items-center gap-3 sm:gap-5">
            <Link
              href="/model-overview"
              className="hidden lg:flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg text-slate-600 hover:text-indigo-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 no-underline transition-colors"
            >
              <BookOpen className="h-3.5 w-3.5 text-indigo-500" />
              <span>ML Architecture</span>
            </Link>

            {user ? (
              <>
                {/* Role Specific Badges */}
                {user.role === 'recruiter' ? (
                  <Link
                    href="/recruiter/billing"
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r from-indigo-50 to-blue-50 dark:from-indigo-950/60 dark:to-blue-950/60 border border-indigo-200/70 dark:border-indigo-800 text-xs font-semibold text-indigo-700 dark:text-indigo-300 shadow-sm hover:shadow no-underline transition-all group"
                    title="Click to purchase more credits"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-amber-500 fill-amber-500 animate-pulse" />
                    <span>
                      <strong className="text-sm font-bold text-indigo-900 dark:text-indigo-100">{user.credits}</strong>{' '}
                      Credit{user.credits === 1 ? '' : 's'}
                    </span>
                    <span className="text-[10px] ml-0.5 text-indigo-500 underline group-hover:text-indigo-700 dark:group-hover:text-indigo-200">
                      +Add
                    </span>
                  </Link>
                ) : (
                  <Link
                    href="/candidate"
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/70 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300 shadow-sm hover:shadow no-underline transition-all"
                  >
                    <GraduationCap className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Candidate Portal</span>
                  </Link>
                )}

                {/* User email badge & Logout */}
                <div className="flex items-center gap-2 border-l border-slate-200 pl-3 dark:border-slate-800">
                  <div className="hidden sm:flex flex-col text-right">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 max-w-[140px] truncate">
                      {user.email}
                    </span>
                    <span className="text-[10px] uppercase font-bold text-slate-400 capitalize">
                      {user.role}
                    </span>
                  </div>
                  <button
                    onClick={logout}
                    className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                    title="Log out"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-3">
                <Link
                  href="/login"
                  className="text-sm font-medium text-slate-700 hover:text-indigo-600 dark:text-slate-200 px-3 py-1.5 no-underline"
                >
                  Sign In
                </Link>
                <Link
                  href="/signup"
                  className="text-sm font-medium px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm shadow-indigo-500/20 no-underline transition-all"
                >
                  Get Started
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* OVERLAY DRAWER: Rendered cleanly as a fixed overlay when open */}
      {isOpen && (
        <div id="nav-drawer-overlay" className="fixed inset-0 z-50 flex">
          {/* Semi-transparent Dark Backdrop */}
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm animate-backdrop-fade transition-opacity"
            onClick={() => setIsOpen(false)}
            aria-hidden="true"
          />

          {/* Drawer Panel (Fixed on top of page content) */}
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation Menu"
            className="relative z-10 flex h-full w-[300px] max-w-[85vw] flex-col bg-white shadow-2xl border-r border-slate-200/90 dark:border-slate-800 dark:bg-slate-900 animate-drawer-slide"
          >
            {/* Header row: app icon + "Interview System" label, with "X" close button top-right */}
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200/80 px-5 dark:border-slate-800">
              <Link
                href="/"
                onClick={() => setIsOpen(false)}
                className="flex items-center gap-2.5 no-underline transition-opacity hover:opacity-90"
              >
                <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-tr from-indigo-600 via-violet-600 to-cyan-500 shadow-sm text-white">
                  <BrainCircuit className="h-4 w-4" />
                  <Mic className="absolute bottom-0.5 right-0.5 h-2 w-2 text-cyan-300" />
                </div>
                <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                  {APP_HEADER_NAME}
                </span>
              </Link>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Scrollable Navigation Body */}
            <div className="flex-1 overflow-y-auto px-4 py-5 space-y-6">
              {/* Section 1: ROLE-SPECIFIC NAVIGATION */}
              {user?.role === 'candidate' ? (
                <div>
                  <h3 className="px-3 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">
                    CANDIDATE NAVIGATION
                  </h3>
                  <nav className="space-y-1">
                    {candidateNavItems.map((item) => {
                      const active = isRouteActive(item.href);
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setIsOpen(false)}
                          className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm no-underline transition-colors ${
                            active
                              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 font-semibold border-l-4 border-indigo-600 shadow-sm'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white font-medium'
                          }`}
                        >
                          <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'}`} />
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </nav>
                </div>
              ) : (
                <div>
                  <h3 className="px-3 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">
                    RECRUITER NAVIGATION
                  </h3>
                  <nav className="space-y-1">
                    {recruiterNavItems.map((item) => {
                      const active = isRouteActive(item.href);
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setIsOpen(false)}
                          className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm no-underline transition-colors ${
                            active
                              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 font-semibold border-l-4 border-indigo-600 shadow-sm'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white font-medium'
                          }`}
                        >
                          <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'}`} />
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </nav>
                </div>
              )}

              {/* Divider Line */}
              <hr className="border-slate-200/80 dark:border-slate-800 my-2" />

              {/* Section 2: ACADEMIC & RESOURCES */}
              <div>
                <h3 className="px-3 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">
                  ACADEMIC & RESOURCES
                </h3>
                <nav className="space-y-1">
                  <Link
                    href="/model-overview"
                    onClick={() => setIsOpen(false)}
                    className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm no-underline transition-colors ${
                      pathname === '/model-overview'
                        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 font-semibold border-l-4 border-indigo-600 shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white font-medium'
                    }`}
                  >
                    <BookOpen className="h-4 w-4 shrink-0 text-indigo-500" />
                    <span>ML Architecture</span>
                  </Link>

                  {user ? (
                    <>
                      {user.role === 'recruiter' && (
                        <Link
                          href="/candidate"
                          onClick={() => setIsOpen(false)}
                          className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm no-underline transition-colors ${
                            pathname === '/candidate' || pathname === '/candidate/dashboard'
                              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 font-semibold border-l-4 border-indigo-600 shadow-sm'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white font-medium'
                          }`}
                        >
                          <UserCheck className="h-4 w-4 shrink-0 text-emerald-500" />
                          <span>Candidate Portal Preview</span>
                        </Link>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setIsOpen(false);
                          logout();
                        }}
                        className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                      >
                        <LogOut className="h-4 w-4 shrink-0 text-red-500" />
                        <span>Sign Out ({user.email.split('@')[0]})</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <Link
                        href="/candidate"
                        onClick={() => setIsOpen(false)}
                        className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm no-underline transition-colors ${
                          pathname === '/candidate'
                            ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 font-semibold border-l-4 border-indigo-600 shadow-sm'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white font-medium'
                        }`}
                      >
                        <GraduationCap className="h-4 w-4 shrink-0 text-emerald-500" />
                        <span>Candidate Portal</span>
                      </Link>

                      <Link
                        href="/login"
                        onClick={() => setIsOpen(false)}
                        className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm no-underline transition-colors ${
                          pathname === '/login'
                            ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 font-semibold border-l-4 border-indigo-600 shadow-sm'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white font-medium'
                        }`}
                      >
                        <LogIn className="h-4 w-4 shrink-0 text-slate-400" />
                        <span>Sign In</span>
                      </Link>

                      <Link
                        href="/signup"
                        onClick={() => setIsOpen(false)}
                        className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm no-underline transition-colors ${
                          pathname === '/signup'
                            ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 font-semibold border-l-4 border-indigo-600 shadow-sm'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white font-medium'
                        }`}
                      >
                        <UserPlus className="h-4 w-4 shrink-0 text-indigo-500" />
                        <span>Get Started</span>
                      </Link>
                    </>
                  )}
                </nav>
              </div>
            </div>

            {/* Footer Area at bottom of the drawer */}
            <div className="shrink-0 border-t border-slate-200/80 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-950/60 p-4 text-center">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                {APP_FULL_NAME} ({APP_SHORT_NAME})
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                Machine Learning & NLP Academic Project
              </span>
              <Link
                href="/model-overview"
                onClick={() => setIsOpen(false)}
                className="text-[11px] text-indigo-600 dark:text-indigo-400 font-medium hover:underline inline-block mt-2 no-underline"
              >
                ML Methodology
              </Link>
              <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5">
                TF-IDF Keyword Extraction • Cosine Vector Similarity
              </span>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
