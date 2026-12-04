import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { ErrorBox, PageHeader, Select, Spinner } from '../../components/ui';

type Row = { id: number; at: string; atReal: string; entity: string; entityId: number; action: string; field: string | null; old: string | null; new: string | null; actor: string; grievanceNumber: string | null };

export default function AdminAudit() {
  const [entity, setEntity] = useState('');
  const q = useQuery({ queryKey: ['admin-audit', entity], queryFn: () => api<{ items: Row[] }>(`/admin/audit${entity ? `?entity=${entity}` : ''}`) });
  return (
    <div>
      <PageHeader title="Audit trail" subtitle="Every change: who made it, what changed, the old and new values, and when (app time and real time)." actions={
        <Select value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Filter by record type" className="w-auto">
          <option value="">All records</option>
          {['grievance', 'internal_note', 'routing', 'holiday', 'leave', 'settings', 'user', 'package', 'clock'].map((e) => <option key={e} value={e}>{e.replace('_', ' ')}</option>)}
        </Select>
      } />
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-line bg-paper/70 text-muted">
              <tr><th className="px-3 py-2 font-medium">When (app time)</th><th className="px-3 py-2 font-medium">Who</th><th className="px-3 py-2 font-medium">Record</th><th className="px-3 py-2 font-medium">Action</th><th className="px-3 py-2 font-medium">Field</th><th className="px-3 py-2 font-medium">Old</th><th className="px-3 py-2 font-medium">New</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {q.data!.items.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap px-3 py-2">{fmtDateTime(r.at)}<p className="text-muted">real {fmtDateTime(r.atReal)}</p></td>
                  <td className="px-3 py-2">{r.actor}</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.grievanceNumber ? <Link className="text-survey hover:underline" to={`/grievances/${r.entityId}`}>{r.grievanceNumber}</Link> : `${r.entity.replace('_', ' ')}${r.entityId ? ` #${r.entityId}` : ''}`}</td>
                  <td className="px-3 py-2">{r.action.replaceAll('_', ' ').toLowerCase()}</td>
                  <td className="px-3 py-2">{r.field?.replaceAll('_', ' ') ?? ''}</td>
                  <td className="max-w-48 break-words px-3 py-2 text-muted">{r.old ?? ''}</td>
                  <td className="max-w-48 break-words px-3 py-2">{r.new ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
