import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { ErrorBox, PageHeader, Spinner } from '../../components/ui';

type Row = { id: number; channel: string; subject: string; body: string; createdAt: string; to: string; email: string; grievanceNumber: string | null };

export default function AdminOutbox() {
  const q = useQuery({ queryKey: ['admin-outbox'], queryFn: () => api<{ items: Row[] }>('/admin/outbox') });
  const rows = q.data?.items.filter((r) => r.channel === 'EMAIL') ?? [];
  return (
    <div>
      <PageHeader title="Email outbox" subtitle="Emails written for every status change and escalation, in the same transaction as the change. A mail service would send these; no real email leaves this demo." />
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-white">
          {rows.map((r) => (
            <li key={r.id} className="px-5 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">{r.subject}</p>
                <p className="text-sm text-muted">{fmtDateTime(r.createdAt)}</p>
              </div>
              <p className="text-sm text-muted">To {r.to} &lt;{r.email}&gt;</p>
              <p className="mt-1 line-clamp-2">{r.body}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
