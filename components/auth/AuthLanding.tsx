'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { BarChart3, Bot, Brain, MessageCircle, Mic, ShieldCheck, UserRound, UsersRound, X } from 'lucide-react';
import type { UserRole } from '@/types/database';
import SignInForm from './SignInForm';
import SignUpForm from './SignUpForm';
import './auth.css';

type Mode = 'login' | 'signup';

function Brand({ hero = false }: { hero?: boolean }) {
  return (
    <span className={hero ? 'intervexa-brand intervexa-brand-hero' : 'intervexa-brand'}>
      <span className="intervexa-symbol" aria-hidden="true"><MessageCircle /><UsersRound /></span>
      <span>Interve<b>x</b>a</span>
    </span>
  );
}

const features = [
  { label: 'Voice Interviews', icon: Mic },
  { label: 'ML-Based Evaluation', icon: Brain },
  { label: 'Performance Insights', icon: BarChart3 },
  { label: 'Secure & Private', icon: ShieldCheck },
];

export default function AuthLanding({ initialMode = null, role = 'candidate' }: {
  initialMode?: Mode | null;
  role?: UserRole;
}) {
  const [mode, setMode] = useState<Mode | null>(initialMode);
  const [closing, setClosing] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open = mode !== null;

  useLayoutEffect(() => {
    if (!open || !dialog.current) return;
    const element = dialog.current;
    const overflow = document.body.style.overflow;
    if (!element.open) element.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      if (element.open) element.close();
      opener.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => {
      setMode(null);
      setClosing(false);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [closing]);

  function close() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setMode(null);
    } else {
      setClosing(true);
    }
  }

  function launch(next: Mode, element: HTMLElement) {
    opener.current = element;
    setMode(next);
  }

  function switchForm() {
    setMode(mode === 'login' ? 'signup' : 'login');
  }

  return (
    <div className="intervexa">
      <header className="intervexa-header">
        <a href="/" aria-label="Intervexa home"><Brand /></a>
        <div className="intervexa-actions">
          <form action="/login" onSubmit={event => { event.preventDefault(); launch('login', (event.nativeEvent as SubmitEvent).submitter as HTMLElement || event.currentTarget); }}>
            <button className="auth-secondary" type="submit">Sign In</button>
          </form>
          <form action="/signup" onSubmit={event => { event.preventDefault(); launch('signup', (event.nativeEvent as SubmitEvent).submitter as HTMLElement || event.currentTarget); }}>
            <button className="auth-primary" type="submit">Sign Up</button>
          </form>
        </div>
      </header>
      <main className="intervexa-main">
        <h1><Brand hero /></h1>
        <p className="intervexa-intro">Practice real interview questions, get instant feedback,<br className="intervexa-break" /> and improve your performance.</p>
        <div className="intervexa-scene">
          <Image src="/images/intervexa-interview.png" alt="A candidate practicing an interview with a friendly robot" fill priority sizes="(max-width: 980px) 100vw, 960px" />
          <div className="intervexa-chat">
            <p><Bot />Tell me about a project you built.</p>
            <p><UserRound />I built a project called....................</p>
            <div className="intervexa-wave" aria-hidden="true">
              {[5, 7, 11, 8, 17, 23, 13, 31, 22, 37, 17, 27, 14, 9, 15, 8, 5].map((height, index) => (
                <i key={index} style={{ height, animationDelay: `${index * -75}ms` }} />
              ))}
            </div>
          </div>
        </div>
        <ul className="intervexa-features">
          {features.map(({ label, icon: Icon }) => <li key={label}><Icon aria-hidden="true" /><span>{label}</span></li>)}
        </ul>
      </main>
      <dialog ref={dialog} className="intervexa-dialog" data-closing={closing || undefined}
        aria-labelledby="auth-card-heading" onCancel={event => { event.preventDefault(); close(); }}
        onClick={event => { if (event.target === event.currentTarget) close(); }}>
        {mode && <section className="intervexa-card">
          <button type="button" className="auth-close" aria-label="Close authentication" onClick={close}><X size={19} /></button>
          <div className="auth-card-brand"><Brand /></div>
          <div className="auth-form" key={mode}>
            {mode === 'login' ? <SignInForm role={role} onSwitch={switchForm} /> : <SignUpForm role={role} onSwitch={switchForm} />}
          </div>
        </section>}
      </dialog>
    </div>
  );
}
