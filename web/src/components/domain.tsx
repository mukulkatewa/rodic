import clsx from 'clsx';
import { PauseCircle } from 'lucide-react';
import type { Status } from '../lib/types';
import { statusLabel, levelName } from '../lib/format';

const statusTone: Record<Status, string> = {
  SUBMITTED: 'bg-asphalt/8 text-asphalt ring-asphalt/15',
  ACKNOWLEDGED: 'bg-survey-soft text-survey ring-survey/20',
  UNDER_REVIEW: 'bg-survey-soft text-survey ring-survey/20',
  AWAITING_CONTRACTOR: 'bg-milestone-soft text-[#7a5b00] ring-milestone/40',
  RESOLVED: 'bg-signal-soft text-signal ring-signal/25',
  REOPENED: 'bg-[#fdeee2] text-[#9a4a12] ring-[#e7a06b]/40',
  CLOSED: 'bg-asphalt/5 text-muted ring-asphalt/10',
};

export function StatusBadge({ status, breached }: { status: Status; breached?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className={clsx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-medium ring-1 ring-inset whitespace-nowrap', statusTone[status])}>
        {status === 'AWAITING_CONTRACTOR' && <PauseCircle className="size-3.5" aria-hidden />}
        {statusLabel[status]}
      </span>
      {breached && <span className="rounded-full bg-hazard px-2.5 py-0.5 text-sm font-medium text-white">Breached</span>}
    </span>
  );
}

export function LevelBadge({ level }: { level: number }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-sm" title={levelName(level)}>
      <span className="grid size-5 place-items-center rounded bg-asphalt font-display text-xs font-semibold text-white">L{level}</span>
      <span className="hidden text-muted xl:inline">{levelName(level)}</span>
    </span>
  );
}

/** The level ladder: who holds the grievance at each level. */
export function LevelLadder({ levels, current, breached }: { levels: { level: number; name: string; designation: string | null }[]; current: number; breached: boolean }) {
  return (
    <ol className="space-y-2" aria-label="Escalation levels">
      {[1, 2, 3].map((l) => {
        const who = levels.find((x) => x.level === l);
        const state = l < current ? 'past' : l === current ? 'now' : 'next';
        return (
          <li key={l} className={clsx('rounded-md border px-3 py-2',
            state === 'now' ? (breached ? 'border-hazard bg-hazard-soft' : 'border-asphalt bg-white') : state === 'past' ? 'border-line bg-paper text-muted' : 'border-dashed border-line text-muted')}>
            <div className="flex items-center gap-2">
              <span className={clsx('grid size-5 shrink-0 place-items-center rounded font-display text-xs font-semibold', state === 'now' ? 'bg-asphalt text-white' : 'bg-asphalt/10')}>L{l}</span>
              <span className="text-sm">{levelName(l)}</span>
              <span className={clsx('ml-auto truncate text-sm', state === 'now' && 'font-medium text-asphalt')}>{who?.name ?? '—'}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
