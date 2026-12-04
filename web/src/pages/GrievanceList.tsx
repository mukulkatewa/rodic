import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, FilePlus2, PauseCircle, Search } from 'lucide-react';
import clsx from 'clsx';
import { api, download } from '../lib/api';
import { useAuth } from '../lib/auth';
import { CATEGORIES, type GrievanceListItem } from '../lib/types';
import { fmtDate, fmtMoney, statusLabel } from '../lib/format';
import { Button, Empty, ErrorBox, Input, PageHeader, Select, Spinner, useToast } from '../components/ui';
import { LevelBadge, StatusBadge } from '../components/domain';

export function useAppNow(): Date | null {
  const q = useQuery({ queryKey: ['clock'], queryFn: () => api<{ appNow: string }>('/clock'), refetchInterval: 15000 });
  return q.data ? new Date(q.data.appNow) : null;
}

function DueCell({ g, now }: { g: GrievanceListItem; now: Date | null }) {
  if (g.status === 'CLOSED' || g.status === 'RESOLVED') return <span className="text-muted">—</span>;
  if (g.breached) return <span className="font-medium text-hazard">All levels missed</span>;
  if (g.pausedAt) return <span className="inline-flex items-center gap-1 text-[#7a5b00]"><PauseCircle className="size-4" />Paused</span>;
  const due = g.status === 'SUBMITTED' && g.ackDueAt && (!g.currentDueAt || g.ackDueAt < g.currentDueAt) ? g.ackDueAt : g.currentDueAt;
  if (!due) return <span className="text-muted">—</span>;
  const overdue = now && new Date(due) < now;
  return (
    <span className={clsx('whitespace-nowrap', overdue && !g.breached && 'font-medium text-hazard')}>
      {fmtDate(due)}
      {due === g.ackDueAt && g.status === 'SUBMITTED' && <span className="block text-sm text-muted">acknowledge by</span>}
    </span>
  );
}

export default function GrievanceList() {
  const { user } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const now = useAppNow();
  const isContractor = user?.role === 'CONTRACTOR';

  const params = new URLSearchParams();
  for (const k of ['status', 'category', 'level', 'mine', 'breached', 'q']) if (sp.get(k)) params.set(k, sp.get(k)!);
  const list = useQuery({
    queryKey: ['grievances', params.toString()],
    queryFn: () => api<{ items: GrievanceListItem[]; total: number }>('/grievances?' + params.toString()),
    refetchInterval: 20000,
  });

  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v); else n.delete(k);
    setSp(n, { replace: true });
  };

  return (
    <div>
      <PageHeader
        title={isContractor ? 'My grievances' : user?.role === 'OFFICER' ? 'My queue' : 'All grievances'}
        subtitle={isContractor ? `Grievances raised by ${user?.company?.name}.` : 'Grievances routed to you at any level.'}
        actions={
          <>
            <Button variant="secondary" onClick={() => download('/exports/grievances.xlsx', 'grievance-register.xlsx').catch((e) => toast(e.message, 'error'))}>
              <Download className="size-4" /> Export to Excel
            </Button>
            {isContractor && <Button onClick={() => nav('/grievances/new')}><FilePlus2 className="size-4" /> Raise a grievance</Button>}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <form onSubmit={(e) => { e.preventDefault(); set('q', q.trim()); }} className="relative col-span-2 w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search number, subject, bill or RFI" className="pl-9" aria-label="Search" />
        </form>
        <Select value={sp.get('status') ?? ''} onChange={(e) => set('status', e.target.value)} className="w-full sm:w-auto" aria-label="Status">
          <option value="">Any status</option>
          {Object.entries(statusLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <Select value={sp.get('category') ?? ''} onChange={(e) => set('category', e.target.value)} className="w-full sm:w-auto" aria-label="Category">
          <option value="">Any category</option>
          {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Select value={sp.get('level') ?? ''} onChange={(e) => set('level', e.target.value)} className="w-full sm:w-auto" aria-label="Level">
          <option value="">Any level</option>
          <option value="1">Level 1</option><option value="2">Level 2</option><option value="3">Level 3</option>
        </Select>
        {!isContractor && (
          <label className="inline-flex h-10 items-center gap-2 rounded-md border border-line bg-white px-3">
            <input type="checkbox" checked={!!sp.get('mine')} onChange={(e) => set('mine', e.target.checked ? '1' : '')} />
            With me now
          </label>
        )}
        <label className="inline-flex h-10 items-center gap-2 rounded-md border border-line bg-white px-3">
          <input type="checkbox" checked={!!sp.get('breached')} onChange={(e) => set('breached', e.target.checked ? '1' : '')} />
          Breached only
        </label>
      </div>

      {list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} /> : !list.data?.items.length ? (
        <Empty
          title={sp.toString() ? 'No grievances match these filters' : isContractor ? 'You have not raised any grievances yet' : 'Nothing in your queue'}
          action={isContractor && !sp.toString() ? <Button onClick={() => nav('/grievances/new')}>Raise a grievance</Button> : undefined}
        >
          {sp.toString() ? 'Clear a filter to see more.' : isContractor ? 'When a bill is unpaid, an RFI is not inspected or land is not handed over, raise it here and track it to closure.' : 'New grievances routed to you will appear here.'}
        </Empty>
      ) : (
        <div className="rtable-wrap overflow-x-auto rounded-lg border border-line bg-white">
          <table className="rtable w-full text-left">
            <thead className="border-b border-line bg-paper/70 text-sm text-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Grievance</th>
                {!isContractor && <th className="px-4 py-2.5 font-medium">Contractor</th>}
                <th className="px-4 py-2.5 font-medium">Category</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Level</th>
                <th className="px-4 py-2.5 font-medium">Next deadline</th>
                <th className="px-4 py-2.5 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.items.map((g) => (
                <tr key={g.id} className={clsx('align-top hover:bg-paper/60', g.breached && 'bg-hazard-soft/40')}>
                  <td className="rt-head max-w-md px-4 py-3">
                    <Link to={`/grievances/${g.id}`} className="font-medium text-survey hover:underline">{g.number}</Link>
                    <p className="line-clamp-2">{g.subject}</p>
                    <p className="text-sm text-muted">Raised {fmtDate(g.submittedAt)} on {g.package.code}</p>
                  </td>
                  {!isContractor && <td data-label="Contractor" className="px-4 py-3">{g.company.name}</td>}
                  <td data-label="Category" className="px-4 py-3">{g.categoryLabel}</td>
                  <td data-label="Status" className="px-4 py-3"><StatusBadge status={g.status} breached={g.breached} /></td>
                  <td data-label="Level" className="px-4 py-3"><div><LevelBadge level={g.currentLevel} />{g.assignedOfficer && <p className="mt-0.5 text-sm text-muted">{g.assignedOfficer.name}</p>}</div></td>
                  <td data-label="Next deadline" className="px-4 py-3"><div><DueCell g={g} now={now} /></div></td>
                  <td data-label="Amount" className="px-4 py-3 text-right tabular-nums">{g.amount ? fmtMoney(g.amount) : <span className="text-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-line px-4 py-2 text-sm text-muted">{list.data.total} grievance{list.data.total === 1 ? '' : 's'}</p>
        </div>
      )}
    </div>
  );
}
