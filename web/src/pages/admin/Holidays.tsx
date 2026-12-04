import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDay } from '../../lib/format';
import { Button, ErrorBox, Field, Input, PageHeader, Panel, Spinner, useToast } from '../../components/ui';

export default function AdminHolidays() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin-holidays'], queryFn: () => api<{ date: string; name: string }[]>('/admin/holidays') });
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const done = (verb: string) => (r: { recomputed: number }) => {
    qc.invalidateQueries();
    toast(`Holiday ${verb}. Deadlines of ${r.recomputed} open grievance${r.recomputed === 1 ? '' : 's'} were recalculated.`);
  };
  const add = useMutation({ mutationFn: () => api<{ recomputed: number }>('/admin/holidays', { method: 'POST', json: { date, name } }), onSuccess: (r) => { setDate(''); setName(''); done('added')(r); }, onError: (e: Error) => toast(e.message, 'error') });
  const del = useMutation({ mutationFn: (d: string) => api<{ recomputed: number }>(`/admin/holidays/${d}`, { method: 'DELETE' }), onSuccess: done('removed'), onError: (e: Error) => toast(e.message, 'error') });

  return (
    <div className="max-w-3xl">
      <PageHeader title="Holidays" subtitle="Holidays do not count as working days. Sundays and the 2nd and 4th Saturdays are skipped automatically." />
      <Panel title="Add a holiday">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <Field label="Date" htmlFor="hd"><Input id="hd" type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <div className="min-w-56 flex-1"><Field label="Name" htmlFor="hn"><Input id="hn" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Diwali" /></Field></div>
          <Button type="submit" loading={add.isPending}>Add holiday</Button>
        </form>
        <p className="mt-3 text-sm text-muted">Open grievances are recalculated straight away. Escalations that already happened are not undone.</p>
      </Panel>
      <div className="mt-6">
        {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-white">
            {q.data!.map((h) => (
              <li key={h.date} className="flex items-center justify-between px-5 py-3">
                <span><strong className="font-medium">{fmtDay(h.date)} {h.date.slice(0, 4)}</strong> <span className="text-muted">{h.name}</span></span>
                <Button variant="ghost" size="sm" onClick={() => del.mutate(h.date)} aria-label={`Remove ${h.name}`}><Trash2 className="size-4" /> Remove</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
