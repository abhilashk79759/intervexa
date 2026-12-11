import React from 'react';
import Link from 'next/link';
import { LucideIcon, PlusCircle, Inbox } from 'lucide-react';

export interface Column<T> {
  header: string;
  accessorKey?: keyof T;
  render?: (item: T) => React.ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  title?: string;
  description?: string;
  headerAction?: React.ReactNode;
  columns: Column<T>[];
  data: T[];
  isLoading?: boolean;
  emptyState?: {
    icon?: LucideIcon;
    title?: string;
    description?: string;
    actionLabel?: string;
    actionHref?: string;
    onAction?: () => void;
  };
  className?: string;
}

export default function DataTable<T extends { id?: string | number }>({
  title,
  description,
  headerAction,
  columns,
  data,
  isLoading = false,
  emptyState = {
    title: 'No interviews yet',
    description: 'Get started by creating your first mock interview session.',
    actionLabel: 'Create interview',
    actionHref: '/recruiter/create',
  },
  className = '',
}: DataTableProps<T>) {
  const EmptyIcon = emptyState.icon || Inbox;

  return (
    <div
      className={`glass-panel rounded-2xl overflow-hidden ${className}`}
    >
      {(title || headerAction) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-violet-500/20 px-6 py-4">
          <div>
            {title && (
              <h3 className="text-base font-semibold text-white">{title}</h3>
            )}
            {description && (
              <p className="mt-0.5 text-xs text-slate-400">{description}</p>
            )}
          </div>
          {headerAction && <div>{headerAction}</div>}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-violet-500/20 bg-white/[0.03] text-xs font-semibold text-slate-300 uppercase tracking-wider">
            <tr>
              {columns.map((col, idx) => (
                <th
                  key={idx}
                  scope="col"
                  className={`px-6 py-3.5 whitespace-nowrap ${col.className || ''}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>

          <tbody className="divide-y divide-white/5">
            {isLoading ? (
              Array.from({ length: 4 }).map((_, rIdx) => (
                <tr key={rIdx} className="animate-pulse">
                  {columns.map((_, cIdx) => (
                    <td key={cIdx} className="px-6 py-4 whitespace-nowrap">
                      <div className="h-4 w-3/4 rounded bg-white/10" />
                    </td>
                  ))}
                </tr>
              ))
            ) : data.length > 0 ? (
              data.map((item, rowIdx) => (
                <tr
                  key={item.id ?? rowIdx}
                  className="transition-colors hover:bg-violet-500/[0.06]"
                >
                  {columns.map((col, colIdx) => (
                    <td
                      key={colIdx}
                      className={`px-6 py-4 whitespace-nowrap text-xs text-slate-200 ${col.className || ''}`}
                    >
                      {col.render
                        ? col.render(item)
                        : col.accessorKey
                        ? (item[col.accessorKey] as React.ReactNode)
                        : null}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={columns.length} className="px-6 py-12 text-center">
                  <div className="mx-auto flex max-w-sm flex-col items-center justify-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-violet-500/15 border border-violet-400/30 text-violet-300">
                      <EmptyIcon className="h-6 w-6" />
                    </div>
                    <h4 className="mt-4 text-sm font-semibold text-white">
                      {emptyState.title}
                    </h4>
                    {emptyState.description && (
                      <p className="mt-1 text-xs text-slate-400">
                        {emptyState.description}
                      </p>
                    )}
                    {emptyState.actionLabel && emptyState.actionHref && (
                      <Link
                        href={emptyState.actionHref}
                        className="mt-5 inline-flex items-center gap-1.5 rounded-xl btn-violet-glow px-4 py-2 text-xs font-semibold text-white"
                      >
                        <PlusCircle className="h-4 w-4" />
                        <span>{emptyState.actionLabel}</span>
                      </Link>
                    )}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
