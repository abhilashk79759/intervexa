'use client';

import { UserRound } from 'lucide-react';

export default function CandidateNameField({ value, onChange, readOnly }: {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}) {
  return (
    <>
      <label htmlFor="voice-full-name">Full Name <span aria-hidden="true">*</span></label>
      <div className="voice-name-input">
        <UserRound size={18} aria-hidden="true" />
        <input id="voice-full-name" required type="text" autoComplete="name" value={value}
          placeholder="e.g. Abhilash K" onChange={event => onChange(event.target.value)} maxLength={150} readOnly={readOnly} />
      </div>
    </>
  );
}
