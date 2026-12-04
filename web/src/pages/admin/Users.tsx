import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import { Button, Dialog, ErrorBox, Field, Input, PageHeader, Select, Spinner, useToast } from '../../components/ui';
import { useUsers } from './hooks';

const ROLE: Record<string, string> = { CONTRACTOR: 'Contractor', OFFICER: 'Officer', ADMIN: 'Admin' };

export default function AdminUsers() {
  const qc = useQueryClient();
  const toast = useToast();
  const users = useUsers();
  const companies = useQuery({ queryKey: ['admin-companies'], queryFn: () => api<{ id: number; name: string; type: string }[]>('/admin/companies') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', email: '', password: '', role: 'CONTRACTOR', companyId: '', designation: '', officerLevel: '1' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const create = useMutation({
    mutationFn: () => api('/admin/users', { method: 'POST', json: {
      name: f.name, email: f.email, password: f.password, role: f.role, designation: f.designation || undefined,
      companyId: f.companyId ? Number(f.companyId) : undefined, officerLevel: f.role === 'OFFICER' ? Number(f.officerLevel) : undefined,
    } }),
    onSuccess: () => { setOpen(false); qc.invalidateQueries({ queryKey: ['admin-users'] }); toast('User created.'); },
    onError: (e: Error) => { if (e instanceof ApiError && e.fields) setErrs(e.fields); else toast(e.message, 'error'); },
  });
  const toggle = useMutation({
    mutationFn: (u: { id: number; active: boolean }) => api(`/admin/users/${u.id}`, { method: 'PATCH', json: { active: u.active } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-users'] }),
  });

  return (
    <div>
      <PageHeader title="Users" subtitle="Contractor staff, officers at each level, and administrators." actions={<Button onClick={() => { setErrs({}); setOpen(true); }}>Add user</Button>} />
      {users.isLoading ? <Spinner /> : users.error ? <ErrorBox error={users.error} /> : (
        <div className="rtable-wrap overflow-x-auto rounded-lg border border-line bg-white">
          <table className="rtable w-full min-w-[720px] text-left">
            <thead className="border-b border-line bg-paper/70 text-sm text-muted">
              <tr><th className="px-4 py-2.5 font-medium">Name</th><th className="px-4 py-2.5 font-medium">Role</th><th className="px-4 py-2.5 font-medium">Organisation</th><th className="px-4 py-2.5 font-medium">Status</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {users.data!.map((u) => (
                <tr key={u.id} className={u.active ? '' : 'text-muted'}>
                  <td className="rt-head px-4 py-2.5"><p className="font-medium">{u.name}</p><p className="text-sm text-muted">{u.email}</p></td>
                  <td data-label="Role" className="px-4 py-2.5">{ROLE[u.role]}{u.officerLevel && <span className="text-muted">, Level {u.officerLevel}</span>}</td>
                  <td data-label="Organisation" className="px-4 py-2.5">{u.role === 'CONTRACTOR' ? u.company : u.designation}</td>
                  <td data-label="Status" className="px-4 py-2.5">{u.active ? 'Active' : 'Deactivated'}</td>
                  <td className="px-4 py-2.5 text-right"><Button className="max-md:mt-1 max-md:w-full max-md:border max-md:border-line" size="sm" variant="ghost" onClick={() => toggle.mutate({ id: u.id, active: !u.active })}>{u.active ? 'Deactivate' : 'Reactivate'}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title="Add user" footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} onClick={() => create.mutate()}>Add user</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" htmlFor="un" error={errs.name}><Input id="un" value={f.name} onChange={set('name')} /></Field>
          <Field label="Email" htmlFor="ue" error={errs.email}><Input id="ue" type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="Temporary password" htmlFor="up" error={errs.password} hint="At least 8 characters"><Input id="up" type="password" value={f.password} onChange={set('password')} /></Field>
          <Field label="Role" htmlFor="ur"><Select id="ur" value={f.role} onChange={set('role')}>{Object.entries(ROLE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Organisation" htmlFor="uc" error={errs.companyId}>
            <Select id="uc" value={f.companyId} onChange={set('companyId')}>
              <option value="">Choose…</option>
              {companies.data?.filter((c) => (f.role === 'CONTRACTOR' ? c.type === 'CONTRACTOR' : c.type === 'CLIENT')).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          {f.role === 'OFFICER' && (
            <Field label="Level" htmlFor="ul"><Select id="ul" value={f.officerLevel} onChange={set('officerLevel')}><option value="1">1: Package Engineer</option><option value="2">2: Project Director</option><option value="3">3: Chief Engineer</option></Select></Field>
          )}
          <div className="sm:col-span-2"><Field label="Designation (optional)" htmlFor="ud"><Input id="ud" value={f.designation} onChange={set('designation')} /></Field></div>
        </div>
      </Dialog>
    </div>
  );
}
