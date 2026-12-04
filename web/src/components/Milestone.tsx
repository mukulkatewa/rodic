import clsx from 'clsx';
import { fmtDate, fmtDateTime } from '../lib/format';

type Tone = 'ok' | 'soon' | 'overdue' | 'paused' | 'done';

const capColor: Record<Tone, string> = {
  ok: 'bg-milestone',
  soon: 'bg-[#e8890c]',
  overdue: 'bg-hazard',
  paused: 'bg-[#9aa3a9]',
  done: 'bg-signal',
};

/**
 * The deadline as an Indian highway kilometre stone: a white stone with a coloured cap.
 * The big figure is the working time left; the cap colour says how urgent it is.
 */
export function Milestone({ value, unit, label, due, mode, tone: forced, caption }: {
  value: number | null; unit: 'days' | 'minutes'; label: string; due: string | null; mode: 'DAYS' | 'HOURS'; tone?: Tone; caption?: string;
}) {
  const tone: Tone = forced ?? (value === null ? 'done' : value < 0 ? 'overdue' : value <= (unit === 'days' ? 1 : 510) ? 'soon' : 'ok');
  let big = '—';
  let small = '';
  if (value !== null) {
    if (unit === 'days') {
      big = String(Math.abs(value));
      small = value < 0 ? `working day${Math.abs(value) === 1 ? '' : 's'} overdue` : value === 0 ? 'due today' : `working day${value === 1 ? '' : 's'} left`;
      if (value === 0) big = '0';
    } else {
      const h = Math.floor(Math.abs(value) / 60);
      const m = Math.abs(value) % 60;
      big = `${h}h${m ? ` ${m}m` : ''}`;
      small = value < 0 ? 'working hours overdue' : 'working hours left';
    }
  }
  return (
    <figure className="flex items-center gap-4">
      <div
        className="relative w-24 shrink-0 overflow-hidden border-2 border-asphalt bg-white text-center"
        style={{ borderRadius: '48px 48px 6px 6px' }}
        aria-hidden
      >
        <div className={clsx('h-9', capColor[tone])} />
        <div className="px-1 pb-2 pt-1">
          <div className="font-display text-3xl leading-none font-bold tabular-nums">{big}</div>
          <div className="mt-1 h-0.5 bg-asphalt/80 mx-3" />
        </div>
      </div>
      <figcaption className="min-w-0">
        <p className="text-sm text-muted">{label}</p>
        <p className="font-display text-xl font-semibold">{tone === 'paused' ? 'Clock paused' : tone === 'done' ? caption ?? 'Done' : small}</p>
        <p className="text-sm">
          {due ? (mode === 'DAYS' ? <>By end of <strong>{fmtDate(due)}</strong></> : <>By <strong>{fmtDateTime(due)}</strong> IST</>) : '—'}
        </p>
        {caption && tone !== 'done' && <p className="text-sm text-muted">{caption}</p>}
      </figcaption>
    </figure>
  );
}
