import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { Button, ErrorBox, PageHeader, Select, Spinner } from '../../components/ui';

type Row = { id: number; at: string; atReal: string; entity: string; entityId: number; action: string; field: string | null; old: string | null; new: string | null; actor: string; grievanceNumber: string | null };

export default function AdminAudit() {
  const PAGE = 50;
  const [entity, setEntity] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const q = useQuery({
    queryKey: ['admin-audit', entity, limit],
    queryFn: () => api<{ items: Row[] }>(`/admin/audit?limit=${limit}${entity ? `&entity=${entity}` : ''}`),
    placeholderData: keepPreviousData,
  });
  const more = q.data && q.data.items.length >= limit && limit < 1000;
  return (
    <div>
      <PageHeader title="Audit trail" subtitle="Every change: who made it, what changed, the old and new values, and when (app time and real time)." actions={
        <Select value={entity} onChange={(e) => { setEntity(e.target.value); setLimit(PAGE); }} aria-label="Filter by record type" className="w-auto">
          <option value="">All records</option>
          {['grievance', 'internal_note', 'routing', 'holiday', 'leave', 'settings', 'user', 'package', 'clock'].map((e) => <option key={e} value={e}>{e.replace('_', ' ')}</option>)}
        </Select>
      } />
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : (
        <div className="rtable-wrap overflow-x-auto rounded-lg border border-line bg-white">
          <table className="rtable w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-line bg-paper/70 text-muted">
              <tr><th className="px-3 py-2 font-medium">When (app time)</th><th className="px-3 py-2 font-medium">Who</th><th className="px-3 py-2 font-medium">Record</th><th className="px-3 py-2 font-medium">Action</th><th className="px-3 py-2 font-medium">Field</th><th className="px-3 py-2 font-medium">Old</th><th className="px-3 py-2 font-medium">New</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {q.data!.items.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="rt-head whitespace-nowrap px-3 py-2"><span className="max-md:font-medium">{fmtDateTime(r.at)}</span><p className="text-muted">real {fmtDateTime(r.atReal)}</p></td>
                  <td data-label="Who" className="px-3 py-2">{r.actor}</td>
                  <td data-label="Record" className="whitespace-nowrap px-3 py-2">{r.grievanceNumber ? <Link className="text-survey hover:underline" to={`/grievances/${r.entityId}`}>{r.grievanceNumber}</Link> : `${r.entity.replace('_', ' ')}${r.entityId ? ` #${r.entityId}` : ''}`}</td>
                  <td data-label="Action" className="px-3 py-2">{r.action.replaceAll('_', ' ').toLowerCase()}</td>
                  <td data-label="Field" className="px-3 py-2">{r.field?.replaceAll('_', ' ') ?? ''}</td>
                  <td data-label="Old" className="max-w-48 break-words px-3 py-2 text-muted max-md:max-w-none">{r.old ?? ''}</td>
                  <td data-label="New" className="max-w-48 break-words px-3 py-2 max-md:max-w-none">{r.new ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-muted">
            <span>Showing the latest {q.data!.items.length} changes</span>
            {more && <Button size="sm" variant="secondary" loading={q.isFetching} onClick={() => setLimit((n) => n + PAGE * 2)}>Show more</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
