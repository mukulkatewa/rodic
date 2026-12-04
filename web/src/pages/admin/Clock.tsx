import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseBackup, RotateCcw } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtClock } from '../../lib/format';
import { Button, Dialog, ErrorBox, Field, Input, PageHeader, Panel, Spinner, useToast } from '../../components/ui';

type ClockState = { realNow: string; appNow: string; offsetMs: number; enabled: boolean; sweep?: { escalated: number; breached: number; closed: number } | null };

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export default function AdminClock() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin-clock'], queryFn: () => api<ClockState>('/admin/clock'), refetchInterval: 10000 });
  const [when, setWhen] = useState('2026-12-11T17:00');
  const [last, setLast] = useState<ClockState['sweep']>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const reset = useMutation({
    mutationFn: () => api('/admin/demo/reset', { method: 'POST', json: {} }),
    onSuccess: () => {
      setConfirmReset(false);
      setLast(null);
      qc.invalidateQueries();
      toast('Sample data is back to how it started, and the clock is on real time.');
    },
    onError: (e: Error) => toast(e.message, 'error'),
  });

  const move = useMutation({
    mutationFn: (body: object) => api<ClockState>('/admin/clock', { method: 'POST', json: body }),
    onSuccess: (r) => {
      setLast(r.sweep ?? null);
      qc.setQueryData(['admin-clock'], r);
      qc.invalidateQueries(); // every screen now reads the new "now"
      toast(`App time is now ${fmtClock(r.appNow)} IST.`);
    },
    onError: (e: Error) => toast(e.message, 'error'),
  });

  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const c = q.data!;
  const moved = Math.abs(c.offsetMs) > 60_000;

  return (
    <div className="max-w-3xl">
      <PageHeader title="Test clock" subtitle="Move the server's time to watch deadlines, escalations and auto-closing happen. Every deadline uses this clock." />
      {!c.enabled && <div className="mb-4"><ErrorBox error={new Error('The test clock is switched off on this server (DEV_CLOCK=false).')} /></div>}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-line bg-white px-5 py-4">
          <p className="text-muted">Real time</p>
          <p className="font-display text-2xl font-semibold">{fmtClock(c.realNow)}</p>
        </div>
        <div className={`rounded-lg border px-5 py-4 ${moved ? 'border-milestone bg-milestone-soft' : 'border-line bg-white'}`}>
          <p className="text-muted">App time {moved && <span>(moved {c.offsetMs > 0 ? 'ahead' : 'back'} by {Math.round(Math.abs(c.offsetMs) / DAY * 10) / 10} days)</span>}</p>
          <p className="font-display text-2xl font-semibold">{fmtClock(c.appNow)}</p>
        </div>
      </div>

      <Panel title="Jump ahead" className="mt-6">
        <div className="flex flex-wrap gap-2">
          {[['1 hour', HOUR], ['1 day', DAY], ['2 days', 2 * DAY], ['1 week', 7 * DAY], ['2 weeks', 14 * DAY]].map(([l, ms]) => (
            <Button key={l as string} variant="secondary" disabled={!c.enabled} loading={move.isPending && false} onClick={() => move.mutate({ advanceMs: ms })}>+ {l}</Button>
          ))}
        </div>
        <p className="mt-3 text-sm text-muted">After every change the escalation worker runs at once, so you do not have to wait for its next round.</p>
      </Panel>

      <Panel title="Set an exact time (IST)" className="mt-6">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); move.mutate({ set: `${when}:00+05:30` }); }}>
          <Field label="Date and time" htmlFor="when">
            <Input id="when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required />
          </Field>
          <Button type="submit" disabled={!c.enabled} loading={move.isPending}>Set time</Button>
          <Button type="button" variant="ghost" disabled={!c.enabled} onClick={() => move.mutate({ reset: true })}><RotateCcw className="size-4" /> Back to real time</Button>
        </form>
        <p className="mt-3 text-sm text-muted">
          Panel scenario: Friday 11 Dec 2026, 17:00. Monday 14 Dec is a holiday in the list, and Saturday 12 Dec is a 2nd Saturday.
        </p>
      </Panel>

      <Panel title="Start the demo again" className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="max-w-xl text-muted">
            After a run-through, put back the original sample data: every grievance, escalation, account and setting returns to how it started, and the clock goes back to real time.
          </p>
          <Button type="button" variant="danger" disabled={!c.enabled} onClick={() => setConfirmReset(true)}><DatabaseBackup className="size-4" /> Reset demo data</Button>
        </div>
      </Panel>

      <Dialog open={confirmReset} onClose={() => setConfirmReset(false)} title="Reset all demo data?"
        footer={<><Button variant="ghost" onClick={() => setConfirmReset(false)}>Cancel</Button><Button variant="danger" loading={reset.isPending} onClick={() => reset.mutate()}>Reset demo data</Button></>}>
        <p>This deletes everything added since the start, including grievances raised, accounts created and changes to routing, holidays and variants. The original sample data is then loaded again. It takes about 10 seconds.</p>
      </Dialog>

      {last && (
        <Panel title="What the worker did just now" className="mt-6">
          <dl className="grid grid-cols-3 gap-4 text-center">
            <div><dt className="text-muted">Escalated</dt><dd className="font-display text-3xl font-semibold">{last.escalated}</dd></div>
            <div><dt className="text-muted">Marked breached</dt><dd className="font-display text-3xl font-semibold">{last.breached}</dd></div>
            <div><dt className="text-muted">Closed automatically</dt><dd className="font-display text-3xl font-semibold">{last.closed}</dd></div>
          </dl>
        </Panel>
      )}
    </div>
  );
}
