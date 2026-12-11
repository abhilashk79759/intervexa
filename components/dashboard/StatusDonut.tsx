import React from 'react';

interface StatusDonutProps {
  completed: number;
  inProgress: number;
  notStarted: number;
  className?: string;
}

export default function StatusDonut({
  completed,
  inProgress,
  notStarted,
  className = '',
}: StatusDonutProps) {
  const total = completed + inProgress + notStarted;

  // SVG parameters
  const size = 160;
  const strokeWidth = 20;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  // Calculate percentages and stroke offsets
  const completedPct = total > 0 ? completed / total : 0;
  const inProgressPct = total > 0 ? inProgress / total : 0;
  const notStartedPct = total > 0 ? notStarted / total : 0;

  const completedDash = completedPct * circumference;
  const inProgressDash = inProgressPct * circumference;
  const notStartedDash = notStartedPct * circumference;

  // Offsets
  // Completed starts at -90 deg (top)
  const completedOffset = 0;
  const inProgressOffset = -completedDash;
  const notStartedOffset = -(completedDash + inProgressDash);

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-white p-5 shadow-xs ${className}`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <h3 className="text-sm font-semibold text-slate-900">Interview Status</h3>
        <span className="text-xs font-medium text-slate-500">{total} Total</span>
      </div>

      <div className="mt-4 flex flex-col items-center justify-between gap-6 sm:flex-row">
        {/* SVG Donut */}
        <div className="relative flex shrink-0 items-center justify-center">
          <svg
            width={size}
            height={size}
            className="-rotate-90 transform"
            viewBox={`0 0 ${size} ${size}`}
          >
            {/* Background ring */}
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="transparent"
              stroke="#f1f5f9"
              strokeWidth={strokeWidth}
            />

            {total === 0 ? (
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="transparent"
                stroke="#e2e8f0"
                strokeWidth={strokeWidth}
              />
            ) : (
              <>
                {/* Completed (Emerald) */}
                {completed > 0 && (
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="transparent"
                    stroke="#10b981"
                    strokeWidth={strokeWidth}
                    strokeDasharray={`${completedDash} ${circumference}`}
                    strokeDashoffset={completedOffset}
                    strokeLinecap="round"
                    className="transition-all duration-500"
                  />
                )}

                {/* In Progress (Amber) */}
                {inProgress > 0 && (
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="transparent"
                    stroke="#f59e0b"
                    strokeWidth={strokeWidth}
                    strokeDasharray={`${inProgressDash} ${circumference}`}
                    strokeDashoffset={inProgressOffset}
                    strokeLinecap="round"
                    className="transition-all duration-500"
                  />
                )}

                {/* Not Started (Sky) */}
                {notStarted > 0 && (
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="transparent"
                    stroke="#0ea5e9"
                    strokeWidth={strokeWidth}
                    strokeDasharray={`${notStartedDash} ${circumference}`}
                    strokeDashoffset={notStartedOffset}
                    strokeLinecap="round"
                    className="transition-all duration-500"
                  />
                )}
              </>
            )}
          </svg>

          {/* Center text */}
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
            <span className="text-2xl font-bold tracking-tight text-slate-900">
              {total}
            </span>
            <span className="text-[11px] font-medium text-slate-500">Interviews</span>
          </div>
        </div>

        {/* Legend */}
        <div className="w-full space-y-2.5 sm:w-auto sm:min-w-[130px]">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              <span className="text-slate-600">Completed</span>
            </div>
            <span className="font-semibold text-slate-900">{completed}</span>
          </div>

          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
              <span className="text-slate-600">In progress</span>
            </div>
            <span className="font-semibold text-slate-900">{inProgress}</span>
          </div>

          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
              <span className="text-slate-600">Not started</span>
            </div>
            <span className="font-semibold text-slate-900">{notStarted}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
