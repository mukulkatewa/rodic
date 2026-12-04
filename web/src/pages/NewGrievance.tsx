import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { CATEGORIES, type Grievance } from '../lib/types';
import { fmtDate, fmtMoney, moneyWords, statusLabel } from '../lib/format';
import { Button, Dialog, Empty, ErrorBox, Field, Input, PageHeader, Panel, Select, Textarea, useToast } from '../components/ui';
import { FilePicker } from '../components/FilePicker';

type Pkg = { id: number; code: string; name: string; chainageFrom: string | null; chainageTo: string | null };
type Dup = { id: number; number: string; subject: string; status: string; submittedAt: string; similarity: number };

export default function NewGrievance() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const pkgs = useQuery({ queryKey: ['packages'], queryFn: () => api<Pkg[]>('/packages') });
  const clock = useQuery({ queryKey: ['clock'], queryFn: () => api<{ rules: { variantA: boolean; variantAThreshold: number; variantB: boolean } }>('/clock') });

  const [form, setForm] = useState({ packageId: '', category: '', subject: '', description: '', amount: '', reference: '' });
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [dups, setDups] = useState<Dup[] | null>(null);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const amount = Number(form.amount.replace(/,/g, ''));
  const rules = clock.data?.rules;
  const skipsL1 = !!rules?.variantA && form.amount !== '' && amount > rules.variantAThreshold;

  async function create(linkedGrievanceId?: number) {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      for (const [k, v] of Object.entries(form)) if (v.trim()) fd.append(k, k === 'amount' ? String(amount) : v.trim());
      if (linkedGrievanceId) fd.append('linkedGrievanceId', String(linkedGrievanceId));
      for (const f of files) fd.append('files', f);
      const g = await api<Grievance>('/grievances', { method: 'POST', form: fd });
      qc.invalidateQueries({ queryKey: ['grievances'] });
      toast(`${g.number} raised. Acknowledgement is due by ${fmtDate(g.ackDueAt ?? g.currentDueAt)}.`);
      nav(`/grievances/${g.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setError(e);
      setDups(null);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.packageId) errs.packageId = 'Choose the package';
    if (!form.category) errs.category = 'Choose a category';
    if (form.subject.trim().length < 3) errs.subject = 'Write a short subject (at least 3 characters)';
    if (!form.description.trim()) errs.description = 'Describe the problem';
    if (form.amount && (!Number.isFinite(amount) || amount < 0)) errs.amount = 'Enter the amount in rupees, numbers only';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    // Same company + package + category + similar subject in the last 30 days?
    setBusy(true);
    try {
      const r = await api<{ matches: Dup[] }>('/grievances/duplicate-check', { method: 'POST', json: { packageId: Number(form.packageId), category: form.category, subject: form.subject.trim() } });
      if (r.matches.length) { setDups(r.matches); setBusy(false); return; }
    } catch { /* the check is advisory; carry on */ }
    await create();
  }

  const pkg = pkgs.data?.find((p) => String(p.id) === form.packageId);

  return (
    <div className="max-w-3xl">
      <PageHeader title="Raise a grievance" subtitle="Tell the client what is holding up your work. You will get a grievance number and a deadline straight away." />
      {pkgs.data && pkgs.data.length === 0 ? (
        <Empty title="Your company is not linked to a package yet">
          A grievance is always raised against a contract package. The Grievance Cell has been told about your new account and will link your company to its package. After that, you can raise grievances here.
        </Empty>
      ) : (
      <form onSubmit={submit} noValidate>
        <Panel>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Package" htmlFor="pkg" error={errors.packageId} hint={pkg?.chainageFrom ? `Chainage ${pkg.chainageFrom} to ${pkg.chainageTo}` : undefined}>
              <Select id="pkg" value={form.packageId} onChange={set('packageId')} aria-invalid={!!errors.packageId}>
                <option value="">Choose…</option>
                {pkgs.data?.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
              </Select>
            </Field>
            <Field label="Category" htmlFor="cat" error={errors.category}>
              <Select id="cat" value={form.category} onChange={set('category')} aria-invalid={!!errors.category}>
                <option value="">Choose…</option>
                {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Field label="Subject" htmlFor="subject" error={errors.subject} hint="One line, for example: RA Bill No. 7 unpaid for 64 days">
                <Input id="subject" maxLength={200} value={form.subject} onChange={set('subject')} aria-invalid={!!errors.subject} />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Description" htmlFor="desc" error={errors.description} hint="What happened, since when, and what you need from the client.">
                <Textarea id="desc" rows={6} maxLength={5000} value={form.description} onChange={set('description')} aria-invalid={!!errors.description} />
              </Field>
            </div>
            <Field label="Amount involved (optional)" htmlFor="amount" error={errors.amount}
              hint={form.amount && Number.isFinite(amount) && amount > 0 ? `${fmtMoney(amount)}${moneyWords(amount) ? `, ${moneyWords(amount)}` : ''}` : 'In rupees'}>
              <Input id="amount" inputMode="numeric" value={form.amount} onChange={set('amount')} placeholder="e.g. 1850000" aria-invalid={!!errors.amount} />
            </Field>
            <Field label="Related reference (optional)" htmlFor="ref" hint="Bill number or RFI number">
              <Input id="ref" maxLength={100} value={form.reference} onChange={set('reference')} placeholder="e.g. RA-07 or RFI-1123" />
            </Field>
            {skipsL1 && (
              <p className="flex gap-2 rounded-md bg-survey-soft px-3 py-2 text-survey sm:col-span-2">
                <Info className="mt-0.5 size-4 shrink-0" />
                Claims above {fmtMoney(rules!.variantAThreshold)} go straight to the Project Director (Level 2), who has 5 working days.
              </p>
            )}
            <div className="sm:col-span-2">
              <FilePicker files={files} onChange={setFiles} error={errors.files} />
            </div>
          </div>
        </Panel>
        {error != null && <div className="mt-4"><ErrorBox error={error} /></div>}
        <div className="mt-4 flex items-center justify-end gap-2">
          <Link to="/grievances" className="px-3 text-muted hover:text-asphalt">Cancel</Link>
          <Button type="submit" loading={busy}>Raise grievance</Button>
        </div>
      </form>
      )}

      <Dialog
        open={!!dups}
        onClose={() => setDups(null)}
        title="You raised something similar recently"
        width="max-w-xl"
        footer={<>
          <Button variant="ghost" onClick={() => setDups(null)}>Edit my grievance</Button>
          <Button variant="secondary" loading={busy} onClick={() => create()}>Raise as new anyway</Button>
        </>}
      >
        <p>Within the last 30 days you raised a grievance on the same package and category with a similar subject. You can follow up on that one, or link your new grievance to it.</p>
        <ul className="space-y-2">
          {dups?.map((d) => (
            <li key={d.id} className="rounded-md border border-line p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link to={`/grievances/${d.id}`} className="font-medium text-survey hover:underline">{d.number}</Link>
                <span className="text-sm text-muted">{statusLabel[d.status]}, raised {fmtDate(d.submittedAt)}</span>
              </div>
              <p className="mt-1">{d.subject}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => nav(`/grievances/${d.id}`)}>Open {d.number}</Button>
                <Button size="sm" loading={busy} onClick={() => create(d.id)}>Raise and link to {d.number}</Button>
              </div>
            </li>
          ))}
        </ul>
      </Dialog>
    </div>
  );
}
