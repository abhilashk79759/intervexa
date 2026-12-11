import React from 'react';
import Link from 'next/link';
import { LucideIcon } from 'lucide-react';

interface StatCardProps {
  title: string;
  value: string | number | React.ReactNode;
  icon: LucideIcon;
  subtitle?: string;
  linkText?: string;
  linkHref?: string;
  isLoading?: boolean;
  className?: string;
  accent?: 'violet' | 'blue' | 'emerald';
}

export default function StatCard({
  title,
  value,
  icon: Icon,
  subtitle,
  linkText,
  linkHref,
  isLoading = false,
  className = '',
  accent = 'violet',
}: StatCardProps) {
  const iconTone =
    accent === 'emerald'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
      : accent === 'blue'
      ? 'bg-blue-500/15 text-cyan-300 border-blue-400/30'
      : 'bg-violet-500/15 text-violet-300 border-violet-400/30';

  return (
    <div
      className={`glass-panel glass-card-hover rounded-2xl p-3 sm:p-5 ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`flex h-8 w-8 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl border ${iconTone}`}>
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            {isLoading ? (
              <div className="h-7 w-20 animate-pulse rounded-md bg-white/10" />
            ) : (
              <div className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
                {value}
              </div>
            )}
            <span className="block text-[11px] sm:text-xs font-medium text-slate-300">
              {title}
            </span>
          </div>
        </div>
      </div>

      {(subtitle || (linkText && linkHref)) && (
        <div className="mt-3 pt-2.5 border-t border-white/10 flex items-center justify-between text-xs">
          {subtitle && <span className="text-slate-400">{subtitle}</span>}
          {linkText && linkHref && (
            <Link
              href={linkHref}
              className="font-semibold text-violet-300 hover:text-violet-200 hover:underline inline-flex items-center gap-0.5"
            >
              {linkText}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
