'use client';

import React from 'react';

/**
 * Subtle ambient background glow & floating particles (pure CSS, lightweight on mobile).
 */
export function AmbientParticles() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden -z-10">
      <div className="absolute -top-28 -left-24 h-80 w-80 rounded-full bg-violet-600/15 blur-[110px]" />
      <div className="absolute top-1/3 -right-24 h-80 w-80 rounded-full bg-blue-600/12 blur-[120px]" />
      <div className="absolute -bottom-24 left-1/3 h-72 w-72 rounded-full bg-fuchsia-600/10 blur-[110px]" />
      <span className="hidden sm:block absolute top-20 left-[14%] h-1.5 w-1.5 rounded-full bg-violet-400/50 animate-pulse" />
      <span className="hidden sm:block absolute top-40 right-[18%] h-1.5 w-1.5 rounded-full bg-cyan-400/45 animate-pulse" />
      <span className="hidden sm:block absolute bottom-28 left-[28%] h-1 w-1 rounded-full bg-fuchsia-400/50 animate-pulse" />
      <span className="hidden sm:block absolute bottom-20 right-[24%] h-1.5 w-1.5 rounded-full bg-indigo-400/45 animate-pulse" />
    </div>
  );
}

/**
 * 3D AI Robot Illustration for Login / Sign Up landing page.
 */
export function HeroRobot3D() {
  return (
    <div className="relative flex items-center justify-center w-44 h-44 sm:w-52 sm:h-52 select-none">
      {/* Ground halo */}
      <div className="absolute bottom-2 h-10 w-36 rounded-full bg-violet-600/35 blur-xl" />
      <div className="absolute inset-4 rounded-full bg-gradient-to-tr from-violet-600/20 via-indigo-500/15 to-cyan-400/20 blur-xl" />

      {/* Floating code chip badge matching reference */}
      <div className="hidden sm:flex absolute right-0 bottom-8 z-20 h-9 w-11 items-center justify-center rounded-xl border border-cyan-400/40 bg-slate-900/90 shadow-[0_0_20px_rgba(34,211,238,0.35)] text-cyan-300 font-mono text-xs font-bold animate-float-slow">
        &lt;/&gt;
      </div>

      {/* 3D Stylized Bot SVG */}
      <svg
        viewBox="0 0 220 220"
        className="relative z-10 w-full h-full drop-shadow-[0_14px_28px_rgba(88,28,135,0.55)] animate-float-slow"
        role="img"
        aria-label="3D AI Interview Assistant Robot"
      >
        <defs>
          <linearGradient id="heroHeadShell" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="55%" stopColor="#d8e4ff" />
            <stop offset="100%" stopColor="#94a3f8" />
          </linearGradient>
          <linearGradient id="heroVisor" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1e1b4b" />
            <stop offset="100%" stopColor="#09071a" />
          </linearGradient>
          <linearGradient id="heroBodyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#e2e8f0" />
            <stop offset="100%" stopColor="#818cf8" />
          </linearGradient>
          <linearGradient id="heroEarNeon" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#a855f7" />
            <stop offset="100%" stopColor="#3b82f6" />
          </linearGradient>
          <filter id="neonEyeGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Antenna */}
        <line x1="110" y1="24" x2="110" y2="42" stroke="#93c5fd" strokeWidth="4" strokeLinecap="round" />
        <circle cx="110" cy="20" r="6" fill="#38bdf8" filter="url(#neonEyeGlow)" />

        {/* Left & Right glowing headphones */}
        <rect x="28" y="76" width="22" height="52" rx="11" fill="url(#heroEarNeon)" />
        <rect x="170" y="76" width="22" height="52" rx="11" fill="url(#heroEarNeon)" />
        <rect x="34" y="88" width="6" height="28" rx="3" fill="#67e8f9" opacity="0.9" />
        <rect x="180" y="88" width="6" height="28" rx="3" fill="#67e8f9" opacity="0.9" />

        {/* Rounded 3D Head */}
        <rect x="44" y="42" width="132" height="106" rx="44" fill="url(#heroHeadShell)" />
        {/* Headtop specular highlight */}
        <ellipse cx="95" cy="54" rx="34" ry="8" fill="#ffffff" opacity="0.65" />

        {/* Dark Glass Visor */}
        <rect x="58" y="66" width="104" height="62" rx="26" fill="url(#heroVisor)" stroke="#6366f1" strokeWidth="2.5" />

        {/* Glowing Cyan Eyes */}
        <ellipse cx="89" cy="95" rx="10" ry="13" fill="#38bdf8" filter="url(#neonEyeGlow)" />
        <ellipse cx="131" cy="95" rx="10" ry="13" fill="#38bdf8" filter="url(#neonEyeGlow)" />
        <circle cx="86" cy="90" r="3" fill="#e0f2fe" />
        <circle cx="128" cy="90" r="3" fill="#e0f2fe" />

        {/* Friendly digital smile */}
        <path d="M 98 112 Q 110 120 122 112" stroke="#38bdf8" strokeWidth="3.5" strokeLinecap="round" fill="none" />

        {/* Shoulders / Torso */}
        <path d="M 64 152 Q 110 144 156 152 L 166 196 Q 110 206 54 196 Z" fill="url(#heroBodyGrad)" />
        {/* Chest core glow */}
        <circle cx="110" cy="176" r="11" fill="#1e1b4b" stroke="#38bdf8" strokeWidth="2.5" />
        <circle cx="110" cy="176" r="5" fill="#38bdf8" filter="url(#neonEyeGlow)" />
      </svg>
    </div>
  );
}

/**
 * Central 3D Interviewer Illustration for Live Interview stage (Page 04).
 */
export function InterviewerRobot3D({
  state,
}: {
  state: 'speaking' | 'listening' | 'processing' | 'idle';
}) {
  const isSpeaking = state === 'speaking';
  const isListening = state === 'listening';
  const isProcessing = state === 'processing';

  return (
    <div className="overflow-hidden rounded-full bg-gradient-to-b from-emerald-100 to-emerald-300">
        <svg
          viewBox="14 20 192 192"
          className="h-full w-full"
          role="img"
          aria-label="3D Interviewer Avatar"
        >
          <defs>
            <linearGradient id="stageHeadShell" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="55%" stopColor="#dbeafe" />
              <stop offset="100%" stopColor="#a4c4cf" />
            </linearGradient>
            <linearGradient id="stageVisor" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#10314a" />
              <stop offset="100%" stopColor="#081525" />
            </linearGradient>
            <linearGradient id="stageEar" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#008d55" />
              <stop offset="100%" stopColor="#16cb87" />
            </linearGradient>
          </defs>

          {/* Headphones */}
          <rect x="28" y="70" width="22" height="54" rx="11" fill="url(#stageEar)" />
          <rect x="170" y="70" width="22" height="54" rx="11" fill="url(#stageEar)" />
          <circle cx="39" cy="97" r="6" fill={isListening ? '#34d399' : '#20f292'} />
          <circle cx="181" cy="97" r="6" fill={isListening ? '#34d399' : '#20f292'} />

          {/* Head */}
          <rect x="44" y="38" width="132" height="106" rx="44" fill="url(#stageHeadShell)" />
          <ellipse cx="96" cy="50" rx="34" ry="7" fill="#ffffff" opacity="0.7" />

          {/* Visor */}
          <rect
            x="58"
            y="62"
            width="104"
            height="62"
            rx="26"
            fill="url(#stageVisor)"
            stroke={isListening ? '#34d399' : '#2f8b72'}
            strokeWidth="2.5"
          />

          {/* Expressive glowing eyes */}
          <ellipse
            cx="89"
            cy="90"
            rx="10"
            ry={isProcessing ? 6 : 13}
            fill={isListening ? '#34d399' : '#20f292'}
          />
          <ellipse
            cx="131"
            cy="90"
            rx="10"
            ry={isProcessing ? 6 : 13}
            fill={isListening ? '#34d399' : '#20f292'}
          />
          <circle cx="86" cy="85" r="3" fill="#f0f9ff" />
          <circle cx="128" cy="85" r="3" fill="#f0f9ff" />

          {/* Animated smile / mouth bar */}
          {isSpeaking ? (
            <rect x="94" y="106" width="32" height="8" rx="4" fill="#008d55" />
          ) : (
            <path d="M 97 109 Q 110 116 123 109" stroke="#20f292" strokeWidth="3.5" strokeLinecap="round" fill="none" />
          )}

          {/* Torso */}
          <path d="M 68 148 Q 110 140 152 148 L 160 190 Q 110 198 60 190 Z" fill="url(#stageHeadShell)" />
          <rect x="96" y="162" width="28" height="14" rx="7" fill="#10314a" stroke="#20f292" strokeWidth="2" />
          <circle cx="110" cy="169" r="3.5" fill={isListening ? '#34d399' : '#008d55'} />
        </svg>
    </div>
  );
}

/**
 * Glowing 3D Profile Orb & Silhouette Stand for Page 09 (Profile, Credits & Settings).
 */
export function ProfileAvatarOrb3D() {
  return (
    <div className="relative flex flex-col items-center justify-center py-4 select-none">
      <div className="relative h-28 w-28 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-violet-600/35 to-cyan-400/30 blur-xl" />
        <svg viewBox="0 0 120 120" className="relative z-10 h-28 w-28 animate-float-slow">
          <defs>
            <linearGradient id="orbAvatarGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#6366f1" />
            </linearGradient>
          </defs>
          <ellipse cx="60" cy="102" rx="44" ry="9" fill="#8b5cf6" opacity="0.25" stroke="#a855f7" strokeWidth="1.5" />
          <circle cx="60" cy="40" r="17" fill="url(#orbAvatarGrad)" />
          <path d="M 32 94 C 32 70, 88 70, 88 94 Z" fill="url(#orbAvatarGrad)" />
        </svg>
      </div>
    </div>
  );
}
