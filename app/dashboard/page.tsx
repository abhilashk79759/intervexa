'use client';

import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import RecruiterDashboard from '@/app/recruiter/page';
import CandidateDashboard from '@/app/candidate/page';

export default function DirectDashboardPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [user, isLoading, router]);

  if (isLoading || !user) {
    return <DashboardLoading label="Loading your dashboard…" />;
  }

  if (user.role === 'candidate') {
    return <CandidateDashboard />;
  }

  return <RecruiterDashboard />;
}
