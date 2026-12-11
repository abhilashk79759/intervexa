'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Briefcase, ChevronDown, Search } from 'lucide-react';

const JOB_ROLES = [
  'Machine Learning Engineer', 'AI Engineer', 'Data Scientist', 'Data Analyst',
  'Backend Developer', 'Frontend Developer', 'Full Stack Developer', 'Software Engineer',
  'DevOps Engineer', 'Cloud Engineer', 'Cybersecurity Engineer', 'Database Administrator',
  'Product Manager', 'Business Analyst', 'Project Manager', 'UI/UX Designer',
  'Mobile App Developer', 'QA / Test Engineer', 'System Engineer', 'Site Reliability Engineer',
  'Data Engineer', 'AI Research Engineer', 'Python Developer', 'Java Developer',
  'Software Tester', 'Network Engineer', 'Android Developer', 'iOS Developer',
  'Blockchain Developer', 'Technical Lead',
];

export default function JobRoleSelect({ value, onChange }: { value: string; onChange: (role: string) => void }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const custom = query.trim();
  const term = custom.toLowerCase();
  const matches = JOB_ROLES.filter(role => role.toLowerCase().includes(term));
  const canAdd = custom.length >= 2 && !matches.some(role => role.toLowerCase() === term);
  const options = canAdd ? [...matches, custom] : matches;

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  useEffect(() => {
    const option = list.current?.children[active];
    option?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function show() {
    setQuery('');
    setActive(-1);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function select(role: string) {
    onChange(role);
    close();
  }

  return (
    <div ref={root} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <label id={`${id}-label`} htmlFor={`${id}-trigger`} className="mb-1.5 block text-xs font-semibold">Job Role <span className="text-rose-700">*</span></label>
      <button ref={trigger} id={`${id}-trigger`} type="button" aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined} aria-labelledby={`${id}-label ${id}-value`}
        onClick={() => open ? close() : show()}
        onKeyDown={event => {
          if (!open && event.key === 'ArrowDown') {
            event.preventDefault();
            show();
          }
        }}
        className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600">
        <Briefcase size={17} className="shrink-0 text-emerald-700" aria-hidden="true" />
        <span id={`${id}-value`} className={`min-w-0 flex-1 break-words ${value ? 'text-slate-900' : 'text-slate-500'}`}>{value || 'Search and select a job role'}</span>
        <ChevronDown size={16} className="shrink-0" aria-hidden="true" />
      </button>
      {open && (
        <div id={`${id}-panel`} className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-emerald-700" aria-hidden="true" />
            <input ref={search} role="combobox" aria-label="Search job roles" aria-autocomplete="list" aria-expanded="true"
              aria-controls={`${id}-roles`} aria-activedescendant={active >= 0 ? `${id}-role-${active}` : undefined}
              value={query} placeholder="Search job roles…" onChange={event => { setQuery(event.target.value); setActive(-1); }}
              onKeyDown={event => {
                if (event.key === 'Escape') { event.preventDefault(); close(); }
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  if (options.length) {
                    const step = event.key === 'ArrowDown' ? 1 : -1;
                    setActive(current => current < 0 && step < 0 ? options.length - 1 : (current + step + options.length) % options.length);
                  }
                }
                if (event.key === 'Enter') {
                  event.preventDefault();
                  const role = options[active] ?? options[0];
                  if (role) select(role);
                }
              }}
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm focus:border-emerald-600 focus:outline-none" />
          </div>
          {matches.length === 0 && <p role="status" className="px-2 py-1 text-sm text-slate-600">No matching job roles found.</p>}
          <ul ref={list} id={`${id}-roles`} role="listbox" aria-label="Job roles" className="max-h-56 space-y-1 overflow-y-auto overscroll-contain">
            {options.map((role, index) => (
              <li id={`${id}-role-${index}`} key={role} role="option" aria-selected={role === value}
                onMouseDown={event => event.preventDefault()} onClick={() => select(role)}
                className={`cursor-pointer break-words rounded-md px-3 py-2 text-sm ${index === active || role === value ? 'bg-emerald-100 text-emerald-900' : 'text-slate-800 hover:bg-emerald-50'}`}>
                {canAdd && index === matches.length ? `Use custom role “${role}”` : role}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
