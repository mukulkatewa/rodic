import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import { Button, ErrorBox, Field, Input, PageHeader, Panel, Select, Spinner, useToast } from '../../components/ui';
import { usePackages } from './hooks';

export default function AdminPackages() {
  const qc = useQueryClient();
  const toast = useToast();
  const pk = usePackages();
  const companies = useQuery({ queryKey: ['admin-companies'], queryFn: () => api<{ id: number; name: string; type: string }[]>('/admin/companies') });
  const [f, setF] = useState({ code: '', name: '', companyId: '', chainageFrom: '', chainageTo: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const add = useMutation({
    mutationFn: () => api('/admin/packages', { method: 'POST', json: { code: f.code, name: f.name, companyId: Number(f.companyId), chainageFrom: f.chainageFrom || undefined, chainageTo: f.chainageTo || undefined } }),
    onSuccess: () => { setF({ code: '', name: '', companyId: '', chainageFrom: '', chainageTo: '' }); setErrs({}); qc.invalidateQueries({ queryKey: ['admin-packages'] }); toast('Package added. Fill its routing table next.'); },
    onError: (e: Error) => { if (e instanceof ApiError && e.fields) setErrs(e.fields); toast(e.message, 'error'); },
  });
  return (
    <div>
      <PageHeader title="Packages" subtitle="Each package is one contract, usually a stretch of road given to one contractor." />
      {pk.isLoading ? <Spinner /> : pk.error ? <ErrorBox error={pk.error} /> : (
        <div className="rtable-wrap overflow-x-auto rounded-lg border border-line bg-white">
          <table className="rtable w-full min-w-[640px] text-left">
            <thead className="border-b border-line bg-paper/70 text-sm text-muted"><tr><th className="px-4 py-2.5 font-medium">Code</th><th className="px-4 py-2.5 font-medium">Name</th><th className="px-4 py-2.5 font-medium">Chainage</th><th className="px-4 py-2.5 font-medium">Contractor</th></tr></thead>
            <tbody className="divide-y divide-line">
              {pk.data!.map((p) => (
                <tr key={p.id}><td className="rt-head px-4 py-2.5 font-medium">{p.code}</td><td data-label="Name" className="px-4 py-2.5">{p.name}</td><td data-label="Chainage" className="px-4 py-2.5 tabular-nums">{p.chainageFrom ? `${p.chainageFrom} to ${p.chainageTo}` : '—'}</td><td data-label="Contractor" className="px-4 py-2.5">{p.contractor}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Panel title="Add a package" className="mt-6">
        <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <Field label="Code" htmlFor="pc" error={errs.code}><Input id="pc" required value={f.code} onChange={set('code')} placeholder="PKG-04" /></Field>
          <div className="lg:col-span-2"><Field label="Name" htmlFor="pn" error={errs.name}><Input id="pn" required value={f.name} onChange={set('name')} /></Field></div>
          <Field label="Contractor" htmlFor="pco"><Select id="pco" required value={f.companyId} onChange={set('companyId')}><option value="">Choose…</option>{companies.data?.filter((c) => c.type === 'CONTRACTOR').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label="From (km+m)" htmlFor="pf" error={errs.chainageFrom}><Input id="pf" value={f.chainageFrom} onChange={set('chainageFrom')} placeholder="0+000" /></Field>
          <Field label="To (km+m)" htmlFor="pt" error={errs.chainageTo}><Input id="pt" value={f.chainageTo} onChange={set('chainageTo')} placeholder="18+750" /></Field>
          <div className="lg:col-span-6 flex justify-end"><Button type="submit" loading={add.isPending}>Add package</Button></div>
        </form>
      </Panel>
    </div>
  );
}
