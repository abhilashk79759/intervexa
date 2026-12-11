'use client';

import React, { useState, useCallback, useEffect, Suspense } from 'react';
import { useAuth } from '@/context/AuthContext';
import AppSidebar from '@/components/dashboard/AppSidebar';
import TopBar from '@/components/dashboard/TopBar';
import '@/app/dashboard-theme.css';

interface DashboardShellProps {
  title: string;
  subtitle?: string;
  searchQuery?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  actionButton?: React.ReactNode;
  children: React.ReactNode;
}

export default function DashboardShell({
  title,
  subtitle,
  searchQuery,
  onSearchChange,
  searchPlaceholder,
  actionButton,
  children,
}: DashboardShellProps) {
  const { user } = useAuth();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const sync = () => {
      try { setCompact(localStorage.getItem(`workspace-compact:${user?.email}`) === 'true'); }
      catch { setCompact(false); }
    };
    sync();
    window.addEventListener('workspace-preferences', sync);
    return () => window.removeEventListener('workspace-preferences', sync);
  }, [user?.email]);

  const handleClose = useCallback(() => {
    setIsSidebarOpen(false);
  }, []);

  return (
    <div className="dashboard-theme min-h-screen flex relative">
      <Suspense fallback={null}>
        <AppSidebar
          role={user?.role}
          isOpen={isSidebarOpen}
          onClose={handleClose}
        />
      </Suspense>

      <div className="flex-1 flex flex-col min-w-0 print-reset">
        <TopBar
          title={title}
          subtitle={subtitle}
          onMenuClick={() => setIsSidebarOpen(true)}
          menuOpen={isSidebarOpen}
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
          searchPlaceholder={searchPlaceholder}
          actionButton={actionButton}
        />

        <main className={`flex-1 max-w-[92rem] w-full mx-auto ${compact ? "p-3 sm:p-4 space-y-4" : "p-4 sm:p-6 lg:p-8 space-y-6"}`}>
          {children}
        </main>
      </div>
    </div>
  );
}
