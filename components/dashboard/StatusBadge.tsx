import React from 'react';

export type StatusType =
  | 'completed'
  | 'selected'
  | 'in-progress'
  | 'in_progress'
  | 're-evaluate'
  | 'not-started'
  | 'not_started'
  | 'created'
  | 'under-review'
  | 'under_review'
  | 'pending'
  | 'failed'
  | 'rejected'
  | string;

interface StatusBadgeProps {
  status: StatusType;
  label?: string;
  className?: string;
}

export default function StatusBadge({ status, label, className = '' }: StatusBadgeProps) {
  const normalized = (status || '').toLowerCase().trim();

  let colorClasses = 'bg-slate-500/15 text-slate-200 border-slate-400/30';
  let defaultLabel = status;

  switch (normalized) {
    case 'completed':
    case 'selected':
      colorClasses = 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35';
      defaultLabel = normalized === 'selected' ? 'Selected' : 'Completed';
      break;

    case 'in-progress':
    case 'in_progress':
    case 're-evaluate':
      colorClasses = 'bg-amber-500/15 text-amber-300 border-amber-400/35';
      defaultLabel = normalized === 're-evaluate' ? 'In Review' : 'In Progress';
      break;

    case 'not-started':
    case 'not_started':
    case 'created':
      colorClasses = 'bg-sky-500/15 text-sky-300 border-sky-400/35';
      defaultLabel = 'Not Started';
      break;

    case 'under-review':
    case 'under_review':
    case 'pending':
      colorClasses = 'bg-violet-500/15 text-violet-300 border-violet-400/35';
      defaultLabel = 'Under Review';
      break;

    case 'failed':
    case 'rejected':
      colorClasses = 'bg-rose-500/15 text-rose-300 border-rose-400/35';
      defaultLabel = normalized === 'rejected' ? 'Rejected' : 'Failed';
      break;

    default:
      colorClasses = 'bg-slate-500/15 text-slate-200 border-slate-400/30';
      defaultLabel = status;
      break;
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${colorClasses} ${className}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-85" />
      {label || defaultLabel}
    </span>
  );
}
