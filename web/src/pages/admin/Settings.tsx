import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { fmtMoney, moneyWords } from '../../lib/format';
import { Button, ErrorBox, Input, PageHeader, Spinner, useToast } from '../../components/ui';

type Rules = { variantA: boolean; variantAThreshold: number; variantB: boolean; variantC: boolean; variantD: boolean };

const VARIANTS: { key: keyof Rules; name: string; text: string }[] = [
  { key: 'variantA', name: 'Large claims start at Level 2', text: 'A grievance with an amount above the threshold skips the Package Engineer and goes straight to the Project Director with 5 working days.' },
  { key: 'variantB', name: 'Count in working hours', text: 'Deadlines are counted in office hours, 09:30 to 18:00 on working days, instead of whole working days. One working day = 8.5 hours.' },
  { key: 'variantC', name: 'Reopen only once', text: 'A contractor can dispute a resolution once. A second dispute goes straight to the Chief Engineer (Level 3) with 3 working days.' },
  { key: 'variantD', name: 'Officer leave and alternates', text: 'If the officer is on leave when a grievance arrives or escalates, it goes to their named alternate. The history shows both names.' },
];

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={clsx('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors', on ? 'bg-signal' : 'bg-asphalt/25')}>
      <span className={clsx('inline-block size-5 rounded-full bg-white shadow transition-transform', on ? 'translate-x-5.5' : 'translate-x-0.5')} />
    </button>
  );
}

export default function AdminSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin-settings'], queryFn: () => api<Rules>('/admin/settings') });
  const [threshold, setThreshold] = useState('');
  useEffect(() => { if (q.data) setThreshold(String(q.data.variantAThreshold)); }, [q.data]);
  const save = useMutation({
    mutationFn: (patch: Partial<Rules>) => api<Rules>('/admin/settings', { method: 'PUT', json: patch }),
    onSuccess: (r) => { qc.setQueryData(['admin-settings'], r); qc.invalidateQueries({ queryKey: ['clock'] }); toast('Saved. It applies to grievances raised from now on.'); },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const r = q.data!;
  const t = Number(threshold);
  return (
    <div className="max-w-3xl">
      <PageHeader title="Rules and variants" subtitle="Switch each case-study variant on or off. Every grievance keeps the rules that were in force when it was raised, so changes here never rewrite existing deadlines." />
      <ul className="divide-y divide-line rounded-lg border border-line bg-white">
        {VARIANTS.map((v, i) => (
          <li key={v.key} className="flex gap-4 px-5 py-4">
            <span className="grid size-7 shrink-0 place-items-center rounded bg-asphalt font-display font-semibold text-white">{'ABCD'[i]}</span>
            <div className="flex-1">
              <p className="font-medium">{v.name}</p>
              <p className="text-muted">{v.text}</p>
              {v.key === 'variantA' && (
                <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ variantAThreshold: t }); }}>
                  <label htmlFor="th" className="text-sm">Threshold (₹)</label>
                  <Input id="th" inputMode="numeric" className="w-40" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
                  <span className="text-sm text-muted">{Number.isFinite(t) && t > 0 ? `${fmtMoney(t)} (${moneyWords(t) || 'under 1 lakh'})` : ''}</span>
                  <Button size="sm" variant="secondary" type="submit" disabled={!Number.isFinite(t) || t <= 0 || t === r.variantAThreshold}>Save threshold</Button>
                </form>
              )}
            </div>
            <Switch on={r[v.key] as boolean} label={v.name} onChange={(on) => save.mutate({ [v.key]: on })} />
          </li>
        ))}
      </ul>
    </div>
  );
}
