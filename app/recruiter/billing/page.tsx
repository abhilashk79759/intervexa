'use client';

import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { getClientAuthHeaders } from '@/services/authClient';
import { 
  Sparkles, 
  CreditCard, 
  PlusCircle, 
  Clock, 
  CheckCircle2, 
  AlertCircle, 
  RefreshCw,
  FileText,
  ShieldCheck,
  ArrowUpRight,
  ArrowDownLeft,
  Info
} from 'lucide-react';
import { toast } from 'sonner';
import confetti from 'canvas-confetti';
import moment from 'moment';
import Link from 'next/link';
import DashboardShell from '@/components/ui/DashboardShell';
import StatCard from '@/components/dashboard/StatCard';
import { CreditTransaction } from '@/types/database';

export default function BillingPage() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading, updateUserCredits, refreshCredits } = useAuth();
  
  const [transactions, setTransactions] = useState<CreditTransaction[]>([]);
  const [isLoadingLedger, setIsLoadingLedger] = useState(false);
  const [isProcessingTopUp, setIsProcessingTopUp] = useState(false);
  const isDemoTopupEnabled = process.env.NEXT_PUBLIC_ALLOW_DEMO_TOPUP === 'true';

  const fetchTransactions = useCallback(async () => {
    if (!user?.email) return;
    try {
      setIsLoadingLedger(true);
      const authHeaders = await getClientAuthHeaders();
      const res = await fetch(`/api/billing/transactions?email=${encodeURIComponent(user.email)}`, {
        headers: authHeaders,
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setTransactions(data.transactions || []);
        if (typeof data.balance === 'number') {
          updateUserCredits(data.balance);
        }
      }
    } catch (err) {
      console.error('Error fetching ledger:', err);
    } finally {
      setIsLoadingLedger(false);
    }
  }, [user?.email, updateUserCredits]);

  useEffect(() => {
    if (!isAuthLoading) {
      if (!user) {
        router.replace('/login');
      } else if (user.role !== 'recruiter' && user.role !== 'admin') {
        router.replace('/candidate');
      } else if (user.email) {
        fetchTransactions();
      }
    }
  }, [user, isAuthLoading, router, fetchTransactions]);

  const handleDemoTopUp = async (amount: number) => {
    if (!user?.email) return;
    setIsProcessingTopUp(true);

    try {
      const authHeaders = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/billing/purchase', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          email: user.email,
          credits: amount,
          packageId: 'demo-pack',
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        updateUserCredits(data.newCredits);
        confetti({
          particleCount: 60,
          spread: 60,
          origin: { y: 0.6 },
        });
        toast.success(`Demo Top-Up: Credited ${amount} interviews! New Balance: ${data.newCredits}`);
        fetchTransactions();
      } else {
        toast.error(data.error || 'Failed to apply demo top-up');
      }
    } catch {
      toast.error('Network error executing demo top-up');
    } finally {
      setIsProcessingTopUp(false);
    }
  };

  const formatReason = (reason: string) => {
    switch (reason) {
      case 'interview_started':
        return { label: 'Interview Started', color: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
      case 'refund_failed_call':
        return { label: 'Failed Call Refund', color: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
      case 'top_up':
        return { label: 'Credit Top-Up', color: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
      case 'signup_bonus':
        return { label: 'Signup Bonus', color: 'bg-violet-500/15 text-violet-300 border-violet-500/30' };
      case 'admin_adjustment':
        return { label: 'Admin Adjustment', color: 'bg-white/[0.08] text-slate-200 border-white/15' };
      default:
        return { label: reason, color: 'bg-white/[0.08] text-slate-200 border-white/15' };
    }
  };

  if (isAuthLoading || !user || (user.role !== 'recruiter' && user.role !== 'admin')) {
    return <DashboardLoading label="Loading billing…" />;
  }

  const activeBalance = user.credits ?? 0;
  const usedCredits = transactions.reduce((total, entry) => total + (entry.amount < 0 ? -entry.amount : 0), 0);

  return (
    <DashboardShell
      title="Credits & Billing"
      subtitle="Manage your credits and view billing history."
      actionButton={
        <button
          onClick={() => {
            refreshCredits();
            fetchTransactions();
          }}
          disabled={isLoadingLedger}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] text-xs font-semibold text-white transition-colors"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-violet-300 ${isLoadingLedger ? 'animate-spin' : ''}`} />
          <span>Refresh Balance</span>
        </button>
      }
    >
      <div className="space-y-6">
        {/* Cards Grid: Balance & Demo Top-Up */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <StatCard title="Available Credits" value={activeBalance} icon={CreditCard} accent="emerald" />
          <StatCard title="Total Credits Used" value={usedCredits} icon={ArrowDownLeft} accent="blue" isLoading={isLoadingLedger} />
          <StatCard title="Subscription Plan" value="Credit-based" icon={Sparkles} />
        </div>
        <div className="grid gap-5">
          {/* Demo Top-Up Section */}
          <div className="glass-panel rounded-2xl border border-white/10 p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                    Demo Credit Top-Up
                  </h3>
                </div>
              </div>

              <p className="text-xs text-slate-300 mb-5 leading-relaxed">
                {isDemoTopupEnabled ? 'Demo credits use the existing credit ledger. Online payments are unavailable.' : 'Online payments and demo top-ups are unavailable.'}
              </p>

              {/* Preset Top-Up Buttons */}
              <div className="grid grid-cols-3 gap-3">
                {[5, 10, 25].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    disabled={isProcessingTopUp || !isDemoTopupEnabled}
                    onClick={() => handleDemoTopUp(amt)}
                    className="p-4 rounded-xl border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/20 hover:border-violet-400/50 text-center transition-all group disabled:opacity-50"
                  >
                    <span className="block text-xl font-extrabold text-white group-hover:scale-105 transition-transform">
                      +{amt}
                    </span>
                    <span className="text-[11px] font-semibold text-violet-300">
                      Credits
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Security Footer */}
            <div className="mt-6 pt-4 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-400">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>No card or payment details are collected or stored</span>
              </div>
              <Link
                href="/profile"
                className="text-violet-300 hover:text-violet-200 text-xs font-semibold underline"
              >
                Back to Profile & Settings
              </Link>
            </div>
          </div>
        </div>

        {/* Transaction Ledger Table */}
        <div className="glass-panel rounded-2xl border border-white/10 overflow-hidden">
          <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-white">Billing History</h2>
              <p className="text-xs text-slate-400">Append-only audit trail of credit deductions, top-ups, and refunds</p>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-white/[0.06] border border-white/10 text-slate-300">
              {transactions.length} {transactions.length === 1 ? 'Record' : 'Records'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-white/[0.03] border-b border-white/10 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3.5 px-6">Date & Time</th>
                  <th className="py-3.5 px-6">Reason</th>
                  <th className="py-3.5 px-6">Interview Reference</th>
                  <th className="py-3.5 px-6 text-right">Amount</th>
                  <th className="py-3.5 px-6 text-right">Balance After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-400">
                      No transactions recorded yet in the credit ledger.
                    </td>
                  </tr>
                ) : (
                  transactions.map((tx) => {
                    const reasonInfo = formatReason(tx.reason);
                    const isPositive = tx.amount > 0;
                    return (
                      <tr key={tx.id} className="hover:bg-white/[0.04] transition-colors">
                        <td className="py-3.5 px-6 whitespace-nowrap text-slate-300 font-medium">
                          {moment(tx.created_at).format('MMM D, YYYY h:mm A')}
                        </td>
                        <td className="py-3.5 px-6 whitespace-nowrap">
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${reasonInfo.color}`}>
                            {reasonInfo.label}
                          </span>
                        </td>
                        <td className="py-3.5 px-6 whitespace-nowrap font-mono text-[11px] text-slate-400">
                          {tx.interview_id ? (
                            <Link
                              href={`/recruiter/interviews/${tx.interview_id}`}
                              className="text-violet-300 hover:text-violet-200 hover:underline flex items-center gap-1"
                            >
                              <span>{tx.interview_id.substring(0, 13)}...</span>
                              <ArrowUpRight className="h-3 w-3" />
                            </Link>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-6 whitespace-nowrap text-right font-bold text-sm">
                          <span className={isPositive ? 'text-emerald-400' : 'text-rose-400'}>
                            {isPositive ? `+${tx.amount}` : tx.amount}
                          </span>
                        </td>
                        <td className="py-3.5 px-6 whitespace-nowrap text-right font-black text-white text-sm">
                          {tx.balance_after ?? '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
