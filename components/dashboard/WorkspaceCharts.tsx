'use client';

import { useState } from 'react';
import type { InterviewResult } from '@/types/database';
import { getCompletionEvaluation } from '@/services/completionEvaluation';

type Point = { label: string; value: number };

export function MetricTrend({ title, points, ceiling }: {
  title: string;
  points: Point[];
  ceiling?: number;
}) {
  const max = ceiling ?? Math.max(1, ...points.map(point => point.value));
  const positions = points.map((point, index) => ({
    ...point,
    x: points.length < 2 ? 50 : 5 + index * 90 / (points.length - 1),
    y: 92 - point.value / max * 83,
  }));
  return (
    <section className="glass-panel min-w-0 rounded-2xl p-5">
      <h2 className="text-sm font-bold">{title}</h2>
      {positions.length ? (
        <>
          <div className="workspace-chart mt-4 grid grid-cols-[2rem_1fr] gap-2">
            <div className="flex flex-col justify-between pb-1 text-right text-[10px] text-slate-500" aria-hidden="true">
              <span>{max}</span><span>{Math.round(max / 2)}</span><span>0</span>
            </div>
            <div className="relative h-36 border-b border-l border-slate-200 bg-[repeating-linear-gradient(to_bottom,#e5e7eb_0px,#e5e7eb_1px,transparent_1px,transparent_50%)]" role="img"
              aria-label={points.map(point => `${point.label}: ${point.value}`).join(', ')}>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
                <polygon points={`5,100 ${positions.map(point => `${point.x},${point.y}`).join(' ')} 95,100`} fill="#e8f8ef" />
                <polyline points={positions.map(point => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#059e50" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              </svg>
              {positions.map((point, index) => (
                <span key={index} title={`${point.label}: ${point.value}`} className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-emerald-600"
                  style={{ left: `${point.x}%`, top: `${point.y}%` }} />
              ))}
            </div>
          </div>
          <div className="ml-10 flex justify-between pt-2 text-[10px] text-slate-500" aria-hidden="true">
            {points.map((point, index) => <span key={index}>{point.label}</span>)}
          </div>
        </>
      ) : <p className="mt-5 text-sm text-slate-500">No data for this chart yet.</p>}
    </section>
  );
}

export function SkillPerformance({ skills }: { skills: { label: string; value: number }[] }) {
  return (
    <section className="glass-panel rounded-2xl p-5">
      <h2 className="text-sm font-bold">Skill Performance</h2>
      <div className="mt-4 space-y-3">
        {skills.map(skill => (
          <div key={skill.label}>
            <div className="mb-1 flex justify-between gap-2 text-xs"><span>{skill.label}</span><strong>{skill.value}%</strong></div>
            <div className="h-2 rounded-full bg-emerald-50">
              <div className="h-2 rounded-full bg-emerald-600" style={{ width: `${Math.min(100, Math.max(0, skill.value))}%` }} />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function getResultCounts(results: InterviewResult[]) {
  const completed = results.filter(result => result.fullname !== 'Evaluation Pending');
  const selected = completed.filter(result => getCompletionEvaluation(result).finalStatus === 'selected').length;
  return { completed: completed.length, selected, rejected: completed.length - selected };
}

export default function WorkspaceCharts({ dates, results }: { dates: (string | undefined)[]; results: InterviewResult[] }) {
  const [range, setRange] = useState(7);
  const { completed, selected, rejected } = getResultCounts(results);
  const unit = range === 7 ? 1 : 5;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const points = Array.from({ length: range / unit }, (_, index) => {
    const start = new Date(today);
    start.setDate(start.getDate() + 1 - range + index * unit);
    const end = new Date(start);
    end.setDate(start.getDate() + unit);
    return {
      label: start.toLocaleDateString(undefined, range === 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' }),
      value: dates.filter(date => date && new Date(date) >= start && new Date(date) < end).length,
    };
  });
  const share = completed ? selected / completed * 100 : 0;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="relative min-w-0">
        <select aria-label="Interview trend range" value={range} onChange={event => setRange(Number(event.target.value))}
          className="absolute right-5 top-4 rounded-lg border px-2 py-1 text-xs">
          <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option>
        </select>
        <MetricTrend title="Interview Trend" points={points} />
      </div>
      <section className="glass-panel rounded-2xl p-5">
        <h2 className="text-sm font-bold">Result Distribution</h2>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className="grid h-24 w-24 shrink-0 place-items-center rounded-full" aria-hidden="true" style={{
            background: completed ? `conic-gradient(#059e50 ${share}%, #e35065 ${share}%)` : '#e5e7eb',
          }}><span className="grid h-[4.3rem] w-[4.3rem] place-items-center rounded-full bg-white text-lg font-bold">{completed}</span></div>
          <ul className="space-y-1.5 text-xs">
            <li><span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-600" />Selected ({selected})</li>
            <li><span className="mr-2 inline-block h-2 w-2 rounded-full bg-rose-500" />Rejected ({rejected})</li>
          </ul>
        </div>
      </section>
    </div>
  );
}
