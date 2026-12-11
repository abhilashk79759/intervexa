'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import AuthLanding from '@/components/auth/AuthLanding';
import { useAuth } from '@/context/AuthContext';
import DashboardLoading from '@/components/dashboard/DashboardLoading';

const RecruiterDashboard = dynamic(() => import('@/app/recruiter/page'), {
  loading: () => <DashboardLoading label="Loading your dashboard…" />,
});
const CandidateDashboard = dynamic(() => import('@/app/candidate/page'), {
  loading: () => <DashboardLoading label="Loading your dashboard…" />,
});

export default function HomePage() {
  const { user, isLoading } = useAuth();
  if (!user) return <AuthLanding />;
  if (isLoading) return <DashboardLoading label="Loading your dashboard…" />;

  if (user.role === 'candidate') {
    return <CandidateDashboard />;
  }

  return <RecruiterDashboard />;
}
