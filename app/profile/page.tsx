'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import DashboardShell from '@/components/ui/DashboardShell';
import { supabase } from '@/services/supabaseClient';
import { toast } from 'sonner';

const tabs = ['profile', 'account', 'notifications', 'preferences'] as const;
type Tab = typeof tabs[number];

export default function ProfileSettingsPage() {
  return <Suspense fallback={null}><Settings /></Suspense>;
}

function Settings() {
  const router = useRouter();
  const query = useSearchParams().get('tab');
  const active = tabs.find(tab => tab === query) || 'profile';
  const { user, isLoading, resetPassword, refreshCredits } = useAuth();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [avatar, setAvatar] = useState('');
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [compact, setCompact] = useState(false);
  const [profileReady, setProfileReady] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace('/login');
  }, [isLoading, user, router]);

  const userEmail = user?.email;
  useEffect(() => {
    if (!userEmail || !supabase) return;
    let active = true;
    setProfileReady(false);
    void supabase.auth.getUser().then(({ data, error }) => {
      if (!active) return;
      if (error || !data.user) {
        toast.error('Could not load your account profile.');
        return;
      }
      const metadata = data.user.user_metadata;
      let previousName = '';
      try { previousName = localStorage.getItem(`profile_display_name_${userEmail}`) || ''; } catch {}
      setName(String(metadata.full_name || metadata.name || previousName || userEmail.split('@')[0]));
      setPhone(String(metadata.profile_phone || ''));
      const image = metadata.avatar_url || metadata.picture;
      setAvatar(typeof image === 'string' && image.startsWith('https://') ? image : '');
      try { setCompact(localStorage.getItem(`workspace-compact:${userEmail}`) === 'true'); } catch {}
      setProfileReady(true);
    });
    return () => { active = false; };
  }, [userEmail]);

  if (!user) return null;

  const billing = user.role === 'recruiter' || user.role === 'admin';
  const memberDate = user.created_at && !Number.isNaN(Date.parse(user.created_at))
    ? new Date(user.created_at).toLocaleDateString() : '—';

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase || !name.trim() || saving || !profileReady) return;
    setSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({
        data: { full_name: name.trim(), profile_phone: phone.trim() },
      });
      if (error) throw error;
      setName(name.trim());
      setPhone(phone.trim());
      toast.success('Profile updated.');
    } catch {
      toast.error('Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }

  const fieldClass = 'w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm';
  return (
    <DashboardShell title="Profile & Settings" subtitle="Manage your profile and account.">
      <nav aria-label="Settings sections" className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {tabs.map(tab => (
          <Link href={tab === 'profile' ? '/profile' : `/profile?tab=${tab}`} key={tab}
            aria-current={active === tab ? 'page' : undefined}
            className={`rounded-lg px-4 py-2 text-xs font-semibold capitalize ${active === tab ? 'bg-emerald-50 text-emerald-800' : 'text-slate-600 hover:bg-white'}`}>
            {tab}
          </Link>
        ))}
      </nav>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(14rem,1fr)]">
        {active === 'profile' && (
          <form onSubmit={saveProfile} className="glass-panel space-y-4 rounded-2xl p-6">
            <div className="grid h-16 w-16 place-items-center overflow-hidden rounded-full bg-emerald-700 text-xl font-bold text-white">
              {avatar ? <Image src={avatar} width={64} height={64} unoptimized alt="Profile picture" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                : <span className="text-white" aria-label="Profile initials">{(name || user.email).charAt(0).toUpperCase()}</span>}
            </div>
            <label className="block space-y-1 text-xs font-semibold">Full Name
              <input type="text" required maxLength={100} value={name} onChange={event => setName(event.target.value)} className={fieldClass} />
            </label>
            <label className="block space-y-1 text-xs font-semibold">Email
              <input type="email" readOnly value={user.email} className={fieldClass} />
            </label>
            <label className="block space-y-1 text-xs font-semibold">Phone
              <input type="tel" maxLength={40} value={phone} onChange={event => setPhone(event.target.value)} className={fieldClass} />
            </label>
            <button type="submit" disabled={!profileReady || saving} className="dashboard-primary w-full rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50">
              {saving ? 'Saving…' : 'Update Profile'}
            </button>
          </form>
        )}
        {active === 'account' && (
          <section className="glass-panel space-y-4 rounded-2xl p-6">
            <h2 className="text-sm font-bold">Account</h2>
            <p className="text-sm text-slate-600">{user.email}</p>
            <button type="button" disabled={resetting} className="dashboard-primary rounded-lg px-4 py-2 text-xs font-semibold" onClick={async () => {
              setResetting(true);
              try {
                const result = await resetPassword(user.email);
                if (!result.success) throw new Error(result.error);
                toast.success('Password reset link sent.');
              } catch { toast.error('Could not send a password reset link.'); }
              finally { setResetting(false); }
            }}>{resetting ? 'Sending…' : 'Send password reset link'}</button>
          </section>
        )}
        {active === 'notifications' && (
          <section className="glass-panel space-y-3 rounded-2xl p-6">
            <h2 className="text-sm font-bold">Notifications</h2>
            <p className="text-sm text-slate-600">Check interview history for invitations and reviewed results.</p>
            <Link className="font-semibold text-emerald-700" href={billing ? '/recruiter/interviews' : '/history'}>Open interview history</Link>
          </section>
        )}
        {active === 'preferences' && (
          <section className="glass-panel space-y-3 rounded-2xl p-6">
            <h2 className="text-sm font-bold">Preferences</h2>
            <label className="flex items-center gap-3 text-sm">
              <input type="checkbox" checked={compact} onChange={event => {
                const value = event.target.checked;
                setCompact(value);
                try {
                  localStorage.setItem(`workspace-compact:${user.email}`, String(value));
                  window.dispatchEvent(new Event('workspace-preferences'));
                } catch { toast.error('This browser could not save the preference.'); }
              }} />
              Compact dashboard spacing on this device
            </label>
          </section>
        )}
        <aside className="glass-panel self-start space-y-4 rounded-2xl p-6">
          <h2 className="text-sm font-bold">Account Information</h2>
          <dl className="space-y-3 text-sm">
            <div><dt className="text-xs text-slate-500">Member since</dt><dd>{memberDate}</dd></div>
            <div><dt className="text-xs text-slate-500">Role</dt><dd className="capitalize">{user.role}</dd></div>
            <div><dt className="text-xs text-slate-500">Billing</dt><dd>{billing ? 'Credit balance' : 'Managed by organizer'}</dd></div>
            <div><dt className="text-xs text-slate-500">Available Credits</dt><dd className="text-lg font-bold">{user.credits ?? 0}</dd></div>
          </dl>
          <div className="flex flex-wrap gap-3 text-xs font-semibold">
            {billing && <Link href="/recruiter/billing" className="text-emerald-700">Manage Credits</Link>}
            <button type="button" disabled={refreshing} className="text-emerald-700" onClick={async () => {
              setRefreshing(true);
              try { await refreshCredits(); }
              finally { setRefreshing(false); }
            }}>{refreshing ? 'Refreshing…' : 'Refresh balance'}</button>
          </div>
        </aside>
      </div>
    </DashboardShell>
  );
}
