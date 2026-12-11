'use client';

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, ChevronDown, Clock, FileText, MessageCircle, MessageSquare, Mic, MicOff, PhoneOff, UserRound, UsersRound, Wifi, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { supabase } from '@/services/supabaseClient';
import { InterviewerRobot3D } from '@/components/ui/Robot3D';
import type { ConversationMessage } from '@/app/interview/[id]/page';
import './voice-interview.css';

const ProfileNameContext = createContext('');
export const useVoiceProfileName = () => useContext(ProfileNameContext);

export function VoiceInterviewShell({ children, live = false, candidateName }: {
  children: React.ReactNode;
  live?: boolean;
  candidateName?: string;
}) {
  const { user } = useAuth();
  const email = user?.email;
  const [profile, setProfile] = useState<{ email: string; name: string } | null>(null);

  useEffect(() => {
    if (!email || !supabase) return;
    let active = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (!active || data.user?.email?.toLowerCase() !== email.toLowerCase()) return;
      const metadata = data.user.user_metadata;
      const name = metadata.full_name || metadata.name || localStorage.getItem(`profile_display_name_${email}`);
      if (typeof name === 'string') setProfile({ email, name: name.trim() });
    }).catch(() => {});
    return () => { active = false; };
  }, [email]);

  const profileName = profile && profile.email === email ? profile.name : '';
  const displayName = candidateName || profileName || email?.split('@')[0] || '';

  return (
    <ProfileNameContext.Provider value={profileName}>
      <div className={`voice-interview ${live ? 'voice-interview-live' : 'voice-interview-setup'}`}>
        <div className="voice-shell">
          <header className="voice-header">
            <Link href="/" className="voice-brand" aria-label="Intervexa home">
              <span className="voice-brand-mark" aria-hidden="true"><MessageCircle /><UsersRound /></span>
              <span><strong>Interve<span>x</span>a</strong><small>ML-Based Intelligent Mock Interview System</small></span>
            </Link>
            {displayName && (
              <div className="voice-profile">
                {user && <Link href={user.role === 'candidate' ? '/history' : '/recruiter/interviews'} aria-label="Recent activity"><Bell size={20} /></Link>}
                {user ? (
                  <details>
                    <summary><span className="voice-profile-initial">{displayName[0].toUpperCase()}</span><span className="voice-profile-name">{displayName}</span><ChevronDown size={15} /></summary>
                    <Link href="/profile">Profile &amp; Settings</Link>
                  </details>
                ) : <span className="voice-profile-initial" aria-label={displayName}>{displayName[0].toUpperCase()}</span>}
              </div>
            )}
          </header>
          {children}
        </div>
      </div>
    </ProfileNameContext.Provider>
  );
}

export function useBrowserOnline() {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

export function VoiceTimer({ children }: { children: React.ReactNode }) {
  return <div className="voice-timer"><span className="voice-chip"><Clock size={18} />{children}</span></div>;
}

const waveform = [3, 4, 6, 10, 18, 32, 46, 33, 19, 11, 17, 29, 38, 57, 68, 56, 38, 29, 16, 11, 19, 31, 43, 29, 17, 9, 5, 3, 3];

export function VoiceStage({ avatarState, status, connected, connectionPending, callEnded, micOn, micAvailable, micDisabled, audioActivity, question, answer, onMicrophoneClick }: {
  avatarState: 'speaking' | 'listening' | 'processing' | 'idle';
  status: string;
  connected: boolean;
  connectionPending: boolean;
  callEnded: boolean;
  micOn: boolean;
  micAvailable: boolean;
  micDisabled: boolean;
  audioActivity: 'candidate' | 'interviewer' | 'idle';
  question?: string | null;
  answer?: string;
  onMicrophoneClick: () => void;
}) {
  const online = useBrowserOnline();
  const micLive = connected && !connectionPending && micOn;
  const micLabel = callEnded ? 'Mic Off' : connectionPending ? 'Connecting mic…'
    : !micAvailable ? 'Mic unavailable · retry' : !connected ? 'Retry Audio' : micLive ? 'Mic On' : 'Mic Off';
  const connectionLabel = callEnded ? 'Call ended' : online === false ? 'Connection Problem'
    : connectionPending ? 'Connecting...' : connected ? 'Good Connection' : 'Connection Problem';
  return (
    <>
      <div className="voice-stage">
        <section className="voice-interviewer" aria-labelledby="voice-interviewer-title">
          <div className="voice-avatar" data-state={avatarState}><InterviewerRobot3D state={avatarState} /></div>
          <h1 id="voice-interviewer-title">Interviewer</h1>
          <p className="voice-chip voice-live-status" role="status" data-connected={connected}><i />{status}</p>
          <div className="voice-indicators">
            <button className="voice-mic" type="button" onClick={onMicrophoneClick} disabled={micDisabled || connectionPending} aria-pressed={connected && micAvailable ? !micLive : undefined}>
              {micLive ? <Mic size={19} /> : <MicOff size={19} />}{micLabel}
            </button>
            <span className="voice-health"><Wifi size={19} />{connectionLabel}</span>
          </div>
        </section>
        <div className="voice-conversation">
          <section className="voice-conversation-card" aria-labelledby="voice-question-title">
            <h2 id="voice-question-title"><MessageSquare size={21} />Current Question</h2>
            <p className="voice-question">{question || 'Waiting for the interviewer…'}</p>
          </section>
          <section className="voice-conversation-card" aria-labelledby="voice-answer-title">
            <h2 id="voice-answer-title"><UserRound size={21} />Your Answer</h2>
            <p className={`voice-answer ${answer ? '' : 'voice-answer-empty'}`}>{answer || 'Your transcript will appear here as you speak...'}</p>
          </section>
        </div>
      </div>
      <div className="voice-waveform" data-activity={audioActivity} aria-hidden="true">
        {waveform.map((height, index) => (
          <span key={index} style={{ '--bar-height': `${height}px`, '--bar-delay': `${index * -37}ms` } as React.CSSProperties} />
        ))}
      </div>
    </>
  );
}

export function VoiceActions({ entries, partialAnswer, ending, error, onEnd }: {
  entries: ConversationMessage[];
  partialAnswer: string;
  ending: boolean;
  error: boolean;
  onEnd: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const transcript = entries.filter(entry => entry.status !== 'interim' && entry.status !== 'thinking');

  return (
    <>
      {error && <p role="alert" className="voice-notice">The interview could not be saved. Try again.</p>}
      <div className="voice-actions">
        <button type="button" onClick={onEnd} disabled={ending}>
          <span className="voice-action-icon voice-end"><PhoneOff size={26} /></span>
          {ending ? 'Ending interview...' : error ? 'Retry End Interview' : 'End Interview'}
        </button>
        <button type="button" onClick={() => dialog.current?.showModal()}>
          <span className="voice-action-icon"><FileText size={25} /></span>Transcript
        </button>
      </div>
      <dialog ref={dialog} className="voice-transcript" aria-labelledby="voice-transcript-title" onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
        <div className="voice-transcript-body">
          <div className="voice-transcript-head">
            <h2 id="voice-transcript-title">Interview Transcript</h2>
            <button type="button" aria-label="Close transcript" onClick={() => dialog.current?.close()}><X size={20} /></button>
          </div>
          {!transcript.length && !partialAnswer && <p>The conversation will appear here as the interview progresses.</p>}
          {transcript.length > 0 && <ol>
            {transcript.map(entry => <li key={entry.id}><strong>{entry.speaker === 'ai' ? 'Interviewer' : 'You'}</strong><p>{entry.content}</p></li>)}
          </ol>}
          {partialAnswer && partialAnswer !== transcript.at(-1)?.content && <p><strong>You</strong><br />{partialAnswer}</p>}
        </div>
      </dialog>
    </>
  );
}
