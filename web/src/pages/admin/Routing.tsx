import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { CATEGORIES } from '../../lib/types';
import { levelName } from '../../lib/format';
import { ErrorBox, PageHeader, Select, Spinner, useToast } from '../../components/ui';
import { useOfficers, usePackages } from './hooks';

type Rule = { packageId: number; packageCode: string; category: string; level: number; officerId: number; officer: string };

export default function AdminRouting() {
  const qc = useQueryClient();
  const toast = useToast();
  const pk = usePackages();
  const officers = useOfficers();
  const rules = useQuery({ queryKey: ['admin-routing'], queryFn: () => api<Rule[]>('/admin/routing') });
  const [pkgId, setPkgId] = useState<number | null>(null);
  const save = useMutation({
    mutationFn: (b: { packageId: number; category: string; level: number; officerId: number }) => api('/admin/routing', { method: 'PUT', json: b }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['admin-routing'] }); toast('Routing saved. It applies to grievances raised from now on.'); },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  if (pk.isLoading || rules.isLoading || officers.isLoading) return <Spinner />;
  if (rules.error) return <ErrorBox error={rules.error} />;
  const current = pkgId ?? pk.data?.[0]?.id ?? null;
  const get = (cat: string, level: number) => rules.data?.find((r) => r.packageId === current && r.category === cat && r.level === level);

  return (
    <div>
      <PageHeader title="Routing table" subtitle="Who receives a grievance at each level, by package and category. Changes apply only to new grievances; existing ones keep their officers." />
      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        {pk.data?.map((p) => (
          <button key={p.id} role="tab" aria-selected={p.id === current} onClick={() => setPkgId(p.id)}
            className={`rounded-md border px-3 py-1.5 ${p.id === current ? 'border-asphalt bg-asphalt text-white' : 'border-line bg-white hover:border-asphalt/40'}`}>
            {p.code} <span className={p.id === current ? 'text-white/70' : 'text-muted'}>{p.contractor}</span>
          </button>
        ))}
      </div>
      <div className="rtable-wrap overflow-x-auto rounded-lg border border-line bg-white">
        <table className="rtable w-full min-w-[760px] text-left">
          <thead className="border-b border-line bg-paper/70 text-sm text-muted">
            <tr><th className="px-4 py-2.5 font-medium">Category</th>{[1, 2, 3].map((l) => <th key={l} className="px-4 py-2.5 font-medium">Level {l}: {levelName(l)}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {CATEGORIES.map((c) => (
              <tr key={c.value}>
                <td className="rt-head px-4 py-2.5 font-medium">{c.label}</td>
                {[1, 2, 3].map((l) => {
                  const r = get(c.value, l);
                  return (
                    <td key={l} data-label={`Level ${l}: ${levelName(l)}`} className="rt-full px-4 py-2">
                      <Select value={r?.officerId ?? ''} aria-label={`${c.label}, level ${l}`} onChange={(e) => current && save.mutate({ packageId: current, category: c.value, level: l, officerId: Number(e.target.value) })}>
                        {!r && <option value="">Not set</option>}
                        {officers.data?.filter((o) => o.officerLevel === l || o.id === r?.officerId).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                      </Select>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
