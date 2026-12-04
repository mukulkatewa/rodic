import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { fmtDay } from '../../lib/format';
import { Button, Empty, ErrorBox, Field, Input, PageHeader, Panel, Select, Spinner, useToast } from '../../components/ui';
import { useOfficers } from './hooks';

type Leave = { id: number; officerId: number; officer: string; fromDate: string; toDate: string; alternate: string; reason: string | null };

export default function AdminLeave() {
  const qc = useQueryClient();
  const toast = useToast();
  const officers = useOfficers();
  const q = useQuery({ queryKey: ['admin-leave'], queryFn: () => api<Leave[]>('/admin/leave') });
  const [f, setF] = useState({ officerId: '', fromDate: '', toDate: '', alternateOfficerId: '', reason: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const add = useMutation({
    mutationFn: () => api('/admin/leave', { method: 'POST', json: { officerId: Number(f.officerId), fromDate: f.fromDate, toDate: f.toDate, alternateOfficerId: Number(f.alternateOfficerId), reason: f.reason || undefined } }),
    onSuccess: () => { setF({ officerId: '', fromDate: '', toDate: '', alternateOfficerId: '', reason: '' }); setErrs({}); qc.invalidateQueries({ queryKey: ['admin-leave'] }); toast('Leave recorded.'); },
    onError: (e: Error) => { if (e instanceof ApiError && e.fields) setErrs(e.fields); toast(e.message, 'error'); },
  });
  const del = useMutation({ mutationFn: (id: number) => api(`/admin/leave/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-leave'] }) });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const officer = officers.data?.find((o) => String(o.id) === f.officerId);

  return (
    <div>
      <PageHeader title="Officer leave" subtitle="A grievance that arrives or escalates while an officer is on leave goes to the named alternate. Its history shows both names." />
      <Panel title="Record leave">
        <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <Field label="Officer" htmlFor="lo">
            <Select id="lo" required value={f.officerId} onChange={set('officerId')}>
              <option value="">Choose…</option>
              {officers.data?.map((o) => <option key={o.id} value={o.id}>{o.name} (L{o.officerLevel})</option>)}
            </Select>
          </Field>
          <Field label="From" htmlFor="lf"><Input id="lf" type="date" required value={f.fromDate} onChange={set('fromDate')} /></Field>
          <Field label="To" htmlFor="lt" error={errs.toDate}><Input id="lt" type="date" required value={f.toDate} onChange={set('toDate')} /></Field>
          <Field label="Alternate" htmlFor="la" error={errs.alternateOfficerId}>
            <Select id="la" required value={f.alternateOfficerId} onChange={set('alternateOfficerId')}>
              <option value="">Choose…</option>
              {officers.data?.filter((o) => o.id !== officer?.id && (!officer || o.officerLevel === officer.officerLevel)).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </Field>
          <Button type="submit" loading={add.isPending}>Record leave</Button>
        </form>
      </Panel>
      <div className="mt-6">
        {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : !q.data?.length ? <Empty title="No leave recorded" /> : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-white">
            {q.data.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                <span><strong className="font-medium">{l.officer}</strong> is away {fmtDay(l.fromDate)} to {fmtDay(l.toDate)}; <strong className="font-medium">{l.alternate}</strong> covers.</span>
                <Button variant="ghost" size="sm" onClick={() => del.mutate(l.id)}><Trash2 className="size-4" /> Remove</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
