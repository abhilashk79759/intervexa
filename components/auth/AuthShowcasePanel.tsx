'use client';

import React from 'react';
import { Check, Info } from 'lucide-react';
import { HeroRobot3D } from '@/components/ui/Robot3D';
import { PROJECT_DISPLAY_NAME, PROJECT_PRACTICE_TAGLINE } from '@/config/appConfig';

const HIGHLIGHTS = [
  'AI Voice Interviewer (Gemini)',
  'ML-Based Skill Evaluation (Random Forest)',
  'Resume-Based Question Generation',
  'Detailed Performance Reports & Feedback',
];

export default function AuthShowcasePanel() {
  return (
    <section className="w-full lg:w-[54%] flex flex-col justify-center space-y-6">
      {/* Top Hero Row: 3D Robot + Brand Heading */}
      <div className="flex flex-col sm:flex-row items-center gap-5 sm:gap-6 text-center sm:text-left">
        <div className="shrink-0">
          <HeroRobot3D />
        </div>

        <div className="space-y-2 max-w-md">
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white leading-[1.15]">
            {PROJECT_DISPLAY_NAME}
          </h1>
          <p className="text-sm sm:text-base font-medium text-violet-200/90">
            {PROJECT_PRACTICE_TAGLINE}
          </p>
        </div>
      </div>

      {/* About Our Website Glass Panel */}
      <div className="glass-panel rounded-2xl p-6 sm:p-7 space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-500/20 border border-violet-400/40 text-violet-300">
            <Info className="h-4 w-4" />
          </div>
          <h2 className="text-base sm:text-lg font-bold text-white">
            About Our Website
          </h2>
        </div>

        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
          An AI-powered platform to practice mock interviews, get real-time feedback and evaluate your skills using Machine Learning.
        </p>

        <ul className="space-y-2.5 pt-1">
          {HIGHLIGHTS.map((item) => (
            <li key={item} className="flex items-center gap-2.5 text-xs sm:text-sm text-slate-200 font-medium">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-500/20 border border-violet-400/40 text-violet-300">
                <Check className="h-3 w-3" />
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
