import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { Button, Empty, ErrorBox, PageHeader, Spinner } from '../components/ui';

type N = { id: number; subject: string; body: string; createdAt: string; readAt: string | null; grievanceId: number | null; grievanceNumber: string | null };

export default function Notifications() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: N[]; unread: number }>('/notifications'), refetchInterval: 20000 });
  const readAll = useMutation({ mutationFn: () => api('/notifications/read-all', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const readOne = useMutation({ mutationFn: (id: number) => api(`/notifications/${id}/read`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Notifications"
        subtitle="Every status change and escalation on your grievances. The same messages are queued as emails."
        actions={q.data?.unread ? <Button variant="secondary" loading={readAll.isPending} onClick={() => readAll.mutate()}>Mark all as read</Button> : undefined}
      />
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : !q.data?.items.length ? (
        <Empty title="No notifications yet">You will be told here when a grievance you are part of changes.</Empty>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-white">
          {q.data.items.map((n) => (
            <li key={n.id} className={clsx('flex gap-3 px-5 py-4', !n.readAt && 'bg-survey-soft/40')}>
              <span className={clsx('mt-2 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-survey')} aria-label={n.readAt ? undefined : 'Unread'} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {n.grievanceId ? <Link to={`/grievances/${n.grievanceId}`} onClick={() => !n.readAt && readOne.mutate(n.id)} className="hover:underline">{n.subject}</Link> : n.subject}
                </p>
                <p className="mt-0.5 line-clamp-2 text-muted">{n.body}</p>
                <p className="mt-1 text-sm text-muted">{fmtDateTime(n.createdAt)}</p>
              </div>
              {!n.readAt && <button className="self-start text-sm text-survey" onClick={() => readOne.mutate(n.id)}>Mark read</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
