import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, ChevronDown, FileDown, Link2, Lock, Paperclip, Star } from 'lucide-react';
import { api, ApiError, download } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Attachment, Grievance, HistoryRow } from '../lib/types';
import { fileSize, fmtDate, fmtDateTime, fmtDay, fmtMoney, levelName, moneyWords, statusLabel } from '../lib/format';
import { Button, Dialog, Empty, ErrorBox, Field, Panel, Spinner, Textarea, useToast } from '../components/ui';
import { LevelLadder, StatusBadge } from '../components/domain';
import { Milestone } from '../components/Milestone';
import { FilePicker } from '../components/FilePicker';

// ------------------------------------------------------------------ actions

type ActionCfg = { label: string; title: string; variant?: 'primary' | 'secondary' | 'success' | 'danger'; message?: 'required' | 'optional'; files?: boolean; rating?: boolean; help?: string; placeholder?: string };
const ACTIONS: Record<string, ActionCfg> = {
  acknowledge: { label: 'Acknowledge', title: 'Acknowledge this grievance', message: 'optional', help: 'The contractor is told that you have received it. The resolve deadline keeps running.' },
  'start-review': { label: 'Start review', title: 'Start review', variant: 'secondary' },
  'request-info': { label: 'Ask for information', title: 'Ask the contractor for information', variant: 'secondary', message: 'required', files: true, help: 'The deadline clock stops until the contractor replies. The days it waits are added back to the deadline.', placeholder: 'What exactly do you need?' },
  'withdraw-request': { label: 'Withdraw request', title: 'Withdraw your request', variant: 'secondary', message: 'optional', help: 'The clock restarts now and the waiting days are added back.' },
  resolve: { label: 'Resolve', title: 'Resolve with a written reply', variant: 'success', message: 'required', files: true, help: 'The contractor has 10 working days to accept or dispute. With no reply it closes by itself.', placeholder: 'What was done, with dates and references' },
  reply: { label: 'Reply', title: 'Reply to the officer', message: 'required', files: true, help: 'Your reply restarts the officer’s clock.', placeholder: 'Your answer, and attach any documents asked for' },
  accept: { label: 'Accept and close', title: 'Accept the resolution', variant: 'success', message: 'optional', rating: true, help: 'The grievance will be closed.' },
  dispute: { label: 'Dispute', title: 'Dispute the resolution', variant: 'danger', message: 'required', files: true, help: 'The grievance reopens with a fresh deadline.', placeholder: 'Why the resolution is not acceptable' },
};

function ActionDialog({ g, action, onClose }: { g: Grievance; action: string; onClose: () => void }) {
  const cfg = ACTIONS[action];
  const qc = useQueryClient();
  const toast = useToast();
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [rating, setRating] = useState(0);
  const [err, setErr] = useState<unknown>(null);
  const m = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      if (message.trim()) fd.append('message', message.trim());
      if (rating) fd.append('rating', String(rating));
      for (const f of files) fd.append('files', f);
      return api<Grievance>(`/grievances/${g.id}/actions/${action}`, { method: 'POST', form: fd });
    },
    onSuccess: (ng) => {
      qc.setQueryData(['grievance', String(g.id)], ng);
      qc.invalidateQueries({ queryKey: ['grievances'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(`${g.number}: ${statusLabel[ng.status].toLowerCase()}.`);
      onClose();
    },
    onError: setErr,
  });
  const secondDispute = action === 'dispute' && g.reopenCount >= 1 && g.rules.variantC === true;
  const fieldErr = err instanceof ApiError ? err.fields?.message : undefined;
  return (
    <Dialog open onClose={onClose} title={cfg.title} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant={cfg.variant === 'secondary' ? 'primary' : cfg.variant ?? 'primary'} loading={m.isPending}
        disabled={cfg.message === 'required' && !message.trim()} onClick={() => m.mutate()}>{cfg.label}</Button>
    </>}>
      {cfg.help && <p className="text-muted">{cfg.help}</p>}
      {secondDispute && (
        <p className="rounded-md bg-hazard-soft px-3 py-2 text-hazard">
          This is your second dispute. It goes straight to the Chief Engineer (Level 3), who has 3 working days.
        </p>
      )}
      {cfg.rating && (
        <div>
          <p className="mb-1.5 text-sm font-medium">How satisfied are you with the resolution? (optional)</p>
          <div className="flex gap-1" role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} of 5`} onClick={() => setRating(n)}>
                <Star className={clsx('size-7', n <= rating ? 'fill-milestone text-[#b88a00]' : 'text-line')} />
              </button>
            ))}
          </div>
        </div>
      )}
      {cfg.message && (
        <Field label={cfg.message === 'required' ? 'Message' : 'Message (optional)'} htmlFor="msg" error={fieldErr}>
          <Textarea id="msg" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={cfg.placeholder} autoFocus />
        </Field>
      )}
      {cfg.files && <FilePicker files={files} onChange={setFiles} />}
      {err != null && !fieldErr && <ErrorBox error={err} />}
    </Dialog>
  );
}

// ------------------------------------------------------------------ pieces

function Files({ items }: { items: Attachment[] }) {
  const toast = useToast();
  if (!items.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {items.map((a) => (
        <li key={a.id}>
          <button onClick={() => download(`/attachments/${a.id}`, a.filename).catch((e) => toast(e.message, 'error'))}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1 text-sm hover:border-survey">
            <Paperclip className="size-3.5" /> {a.filename} <span className="text-muted">{fileSize(a.size)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const kindLabel: Record<string, string> = {
  SUBMISSION: 'raised the grievance', ACKNOWLEDGEMENT: 'acknowledged', INFO_REQUEST: 'asked for information', CONTRACTOR_REPLY: 'replied',
  RESOLUTION: 'resolved', DISPUTE: 'disputed the resolution', ACCEPTANCE: 'accepted the resolution', UPDATE: 'posted an update',
};

function historyText(h: HistoryRow): string {
  const f = h.field;
  if (f === 'status') return `Status: ${h.old ? statusLabel[h.old] ?? h.old : 'new'} → ${statusLabel[h.new ?? ''] ?? h.new}`;
  if (f === 'current_level') return h.old ? `Level ${h.old} → Level ${h.new}` : `Started at Level ${h.new}`;
  if (f === 'current_due_at') return `Deadline ${h.old ? fmtDate(h.old) + ' → ' : ''}${fmtDate(h.new)}`;
  if (f === 'ack_due_at') return `Acknowledge-by ${fmtDate(h.old)} → ${fmtDate(h.new)}`;
  if (f === 'original_due_at') return `Original deadline ${fmtDate(h.old)} → ${fmtDate(h.new)}`;
  if (f === 'assigned_officer_id') return `Officer ${h.old ?? '—'} → ${h.new}`;
  if (f === 'breached') return 'Marked breached after the Level 3 deadline';
  if (f === 'paused_units') return `Paused total ${h.old} → ${h.new}`;
  const show = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}T/.test(v) ? fmtDateTime(v) : v ?? '—');
  if (f) return `${f.replaceAll('_', ' ')}: ${show(h.old)} → ${show(h.new)}`;
  return h.action.replaceAll('_', ' ').toLowerCase();
}

const actionWords: Record<string, string> = {
  CREATED: 'Raised', ACKNOWLEDGE: 'Acknowledged', START_REVIEW: 'Review started', REQUEST_INFO: 'Information requested', CONTRACTOR_REPLY: 'Contractor replied',
  WITHDRAW_REQUEST: 'Request withdrawn', RESOLVE: 'Resolved', ACCEPT: 'Accepted', DISPUTE: 'Disputed', ESCALATED: 'Escalated automatically',
  BREACHED: 'SLA breached', AUTO_CLOSED: 'Closed automatically', HOLIDAYS_CHANGED: 'Deadlines recalculated (holiday list changed)',
};

function History({ rows }: { rows: HistoryRow[] }) {
  // Group field changes that happened in one action.
  const groups: { at: string; action: string; actor: string; lines: string[] }[] = [];
  for (const r of rows) {
    const last = groups.at(-1);
    if (last && last.at === r.at && last.action === r.action) last.lines.push(historyText(r));
    else groups.push({ at: r.at, action: r.action, actor: r.actor, lines: [historyText(r)] });
  }
  return (
    <ol className="relative space-y-4 border-l-2 border-line pl-5">
      {groups.map((g, i) => (
        <li key={i} className="relative">
          <span className={clsx('absolute -left-[27px] top-1.5 size-3 rounded-full ring-4 ring-white',
            g.action === 'ESCALATED' || g.action === 'BREACHED' ? 'bg-hazard' : g.actor === 'System' ? 'bg-milestone' : 'bg-asphalt')} />
          <p className="font-medium">{actionWords[g.action] ?? g.action.replaceAll('_', ' ').toLowerCase()}<span className="font-normal text-muted"> by {g.actor}</span></p>
          <p className="text-sm text-muted">{fmtDateTime(g.at)}</p>
          <ul className="mt-1 text-sm">{g.lines.map((l, j) => <li key={j}>{l}</li>)}</ul>
        </li>
      ))}
    </ol>
  );
}

const reasonText: Record<string, string> = { SUNDAY: 'Sunday', SECOND_SATURDAY: '2nd Saturday', FOURTH_SATURDAY: '4th Saturday', HOLIDAY: 'Holiday' };

function DeadlinePanel({ g }: { g: Grievance }) {
  const [open, setOpen] = useState(false);
  const d = g.deadline;
  const paused = g.status === 'AWAITING_CONTRACTOR';
  const done = g.status === 'RESOLVED' || g.status === 'CLOSED';
  const unitWord = d.mode === 'DAYS' ? 'working day' : 'working minute';
  return (
    <Panel title="Deadline">
      <div className="space-y-5">
        {g.status === 'SUBMITTED' && g.ackDueAt && (
          <Milestone label="Acknowledgement" value={d.left.ack} unit={d.left.unit} due={g.ackDueAt} mode={d.mode} tone={g.breached ? 'overdue' : undefined} />
        )}
        <Milestone
          label={`Resolution at Level ${g.currentLevel}`}
          value={d.left.current} unit={d.left.unit} due={g.currentDueAt} mode={d.mode}
          tone={done ? 'done' : paused ? 'paused' : g.breached ? 'overdue' : undefined}
          caption={done ? (g.status === 'CLOSED' ? `Closed ${fmtDate(g.closedAt)}` : `Resolved ${fmtDate(g.resolvedAt)}`) : paused ? `Waiting for the contractor since ${fmtDateTime(g.pausedAt)}` : undefined}
        />
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line pt-4 text-sm">
          <dt className="text-muted">Original deadline</dt>
          <dd className="text-right">{d.mode === 'DAYS' ? fmtDate(g.originalDueAt) : fmtDateTime(g.originalDueAt)}</dd>
          <dt className="text-muted">Current deadline</dt>
          <dd className={clsx('text-right font-medium', g.originalDueAt !== g.currentDueAt && 'text-survey')}>{d.mode === 'DAYS' ? fmtDate(g.currentDueAt) : fmtDateTime(g.currentDueAt)}</dd>
          <dt className="text-muted">Clock paused</dt>
          <dd className="text-right">{d.paused} {unitWord}{d.paused === 1 ? '' : 's'}</dd>
          <dt className="text-muted">Counted in</dt>
          <dd className="text-right">{d.mode === 'DAYS' ? 'Working days' : 'Working hours, 09:30–18:00'}</dd>
        </dl>
        {d.mode === 'DAYS' && d.dayZero && (
          <div>
            <button onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 text-sm font-medium text-survey" aria-expanded={open}>
              <ChevronDown className={clsx('size-4 transition-transform', open && 'rotate-180')} /> How this deadline was counted
            </button>
            {open && (
              <div className="mt-3 text-sm">
                <p className="text-muted">
                  {d.anchorRule === 'EXACT' ? 'Counted from the day the previous level’s deadline ran out' : 'Counted from the day it was raised (after 18:00 it counts from the next working day)'}: day zero is <strong className="text-asphalt">{fmtDay(d.dayZero)}</strong>.
                  {' '}{d.length} working days{d.paused ? ` plus ${d.paused} paused` : ''}.
                </p>
                <ol className="mt-2 grid grid-cols-2 gap-1">
                  {d.steps.map((s) => (
                    <li key={s.day} className={clsx('flex justify-between rounded px-2 py-1', s.counted ? 'bg-paper' : 'text-muted line-through decoration-muted/50')}>
                      <span>{fmtDay(s.day)}</span>
                      <span>{"n" in s ? `day ${s.n}` : s.holidayName ?? reasonText[s.reason]}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}

function InternalNotes({ g }: { g: Grievance }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const m = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('body', body.trim());
      for (const f of files) fd.append('files', f);
      return api(`/grievances/${g.id}/internal-notes`, { method: 'POST', form: fd });
    },
    onSuccess: () => { setBody(''); setFiles([]); qc.invalidateQueries({ queryKey: ['grievance', String(g.id)] }); toast('Internal note added.'); },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  return (
    <Panel tone="internal" title={<span className="inline-flex items-center gap-2"><Lock className="size-4" /> Internal notes</span>}
      action={<span className="text-sm text-[#7a5b00]">Officers only. Never shown to the contractor.</span>}>
      {g.internalNotes?.length ? (
        <ul className="space-y-3">
          {g.internalNotes.map((n) => (
            <li key={n.id} className="rounded-md border border-milestone/40 bg-white p-3">
              <p className="text-sm text-muted"><strong className="text-asphalt">{n.author}</strong>, {fmtDateTime(n.createdAt)}</p>
              <p className="mt-1 whitespace-pre-wrap">{n.body}</p>
              <Files items={n.attachments} />
            </li>
          ))}
        </ul>
      ) : <p className="text-muted">No internal notes yet.</p>}
      <div className="mt-4 space-y-3">
        <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add a note for other officers" aria-label="New internal note" />
        <FilePicker files={files} onChange={setFiles} label="Internal attachments (optional)" />
        <div className="flex justify-end"><Button size="sm" disabled={!body.trim()} loading={m.isPending} onClick={() => m.mutate()}>Add internal note</Button></div>
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ page

export default function GrievanceDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [action, setAction] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['grievance', id], queryFn: () => api<Grievance>(`/grievances/${id}`), refetchInterval: 15000 });

  if (q.isLoading) return <Spinner />;
  if (q.error) {
    return q.error instanceof ApiError && q.error.status === 404
      ? <Empty title="Grievance not found" action={<Link className="text-survey" to="/grievances">Back to the list</Link>}>It may not exist, or it belongs to another company.</Empty>
      : <ErrorBox error={q.error} />;
  }
  const g = q.data!;
  const staff = user?.role !== 'CONTRACTOR';

  return (
    <div>
      <Link to="/grievances" className="mb-4 inline-flex items-center gap-1 text-muted hover:text-asphalt"><ArrowLeft className="size-4" /> Grievances</Link>

      <header className="mb-6">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-display text-lg font-semibold text-muted">{g.number}</span>
          <StatusBadge status={g.status} breached={g.breached} />
          {g.reopenCount > 0 && <span className="text-sm text-muted">Reopened {g.reopenCount}×</span>}
        </div>
        <h1 className="mt-1 max-w-4xl text-3xl font-semibold">{g.subject}</h1>
        <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
          <div><dt className="text-sm text-muted">Package</dt><dd>{g.package.code}{g.package.chainageFrom && <span className="text-muted">, Ch {g.package.chainageFrom} to {g.package.chainageTo}</span>}</dd></div>
          <div><dt className="text-sm text-muted">Category</dt><dd>{g.categoryLabel}</dd></div>
          {g.amount != null && <div><dt className="text-sm text-muted">Amount</dt><dd className="tabular-nums">{fmtMoney(g.amount)}{moneyWords(g.amount) && <span className="text-muted"> ({moneyWords(g.amount)})</span>}</dd></div>}
          {g.reference && <div><dt className="text-sm text-muted">Reference</dt><dd>{g.reference}</dd></div>}
          <div><dt className="text-sm text-muted">Raised by</dt><dd>{g.raisedBy.name}, {g.company.name}</dd></div>
          <div><dt className="text-sm text-muted">Raised on</dt><dd>{fmtDateTime(g.submittedAt)}</dd></div>
        </dl>
      </header>

      {g.allowedActions.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-2 rounded-lg border border-asphalt/15 bg-white px-4 py-3">
          <span className="mr-2 w-full text-muted sm:w-auto">{staff ? 'Your next step:' : 'Your response:'}</span>
          {g.allowedActions.map((a) => (
            <Button key={a} variant={ACTIONS[a]?.variant ?? 'primary'} onClick={() => setAction(a)}>{ACTIONS[a]?.label ?? a}</Button>
          ))}
          {g.status === 'RESOLVED' && g.autoCloseAt && !staff && <span className="text-sm text-muted">Closes by itself after {fmtDate(g.autoCloseAt)} if you do not respond.</span>}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          <Panel title="Conversation">
            <ol className="space-y-5">
              {g.messages.map((m) => (
                <li key={m.id} className={clsx('rounded-lg border p-4', m.author.role === 'CONTRACTOR' ? 'border-line bg-paper/50' : 'border-survey/20 bg-survey-soft/40')}>
                  <p className="text-sm text-muted"><strong className="text-asphalt">{m.author.name}</strong> {kindLabel[m.kind] ?? ''}, {fmtDateTime(m.createdAt)}</p>
                  <p className="mt-1.5 whitespace-pre-wrap leading-relaxed">{m.body}</p>
                  <Files items={m.attachments} />
                </li>
              ))}
            </ol>
          </Panel>

          {staff && <InternalNotes g={g} />}

          <Panel title="History">
            <History rows={g.history} />
          </Panel>
        </div>

        {/* On phones the deadline and owner come first: they answer "how late is it, and who has it?" */}
        <aside className="order-first space-y-6 lg:order-none">
          <DeadlinePanel g={g} />

          <Panel title="Who holds it">
            <LevelLadder levels={g.levels} current={g.currentLevel} breached={g.breached} />
            {g.assignedOfficer && (
              <p className="mt-3 text-sm">With <strong>{g.assignedOfficer.name}</strong>{g.assignedOfficer.designation && <span className="text-muted">, {g.assignedOfficer.designation}</span>}</p>
            )}
            {g.assignments?.some((a) => a.onLeaveHandover) && (
              <ul className="mt-3 space-y-1 text-sm">
                {g.assignments.filter((a) => a.onLeaveHandover).map((a, i) => (
                  <li key={i} className="rounded bg-milestone-soft px-2 py-1">Level {a.level}: {a.intended} was on leave, so {a.actual} took it ({fmtDate(a.at)}).</li>
                ))}
              </ul>
            )}
          </Panel>

          {staff && g.escalations && g.escalations.length > 0 && (
            <Panel title="Escalations">
              <ul className="space-y-3 text-sm">
                {g.escalations.map((e, i) => (
                  <li key={i}>
                    <p className="font-medium">{e.toLevel ? `Level ${e.fromLevel} → Level ${e.toLevel}` : `Level ${e.fromLevel} → Breached`}</p>
                    <p className="text-muted">{e.officer ?? 'Officer'} missed the deadline of {fmtDateTime(e.dueAtMissed)}. Processed by {e.instanceId ?? 'server'} at {fmtDateTime(e.processedAt)}.</p>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {g.linkedGrievance && (
            <Panel title="Linked grievance">
              <Link to={`/grievances/${g.linkedGrievance.id}`} className="inline-flex items-center gap-2 text-survey hover:underline"><Link2 className="size-4" />{g.linkedGrievance.number}</Link>
              <p className="text-sm">{g.linkedGrievance.subject}</p>
            </Panel>
          )}

          {g.rating && (
            <Panel title="Contractor rating">
              <div className="flex gap-0.5" aria-label={`${g.rating} of 5`}>
                {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={clsx('size-5', n <= g.rating! ? 'fill-milestone text-[#b88a00]' : 'text-line')} />)}
              </div>
              {g.ratingComment && <p className="mt-2 text-sm">“{g.ratingComment}”</p>}
            </Panel>
          )}

          {g.acknowledgedAt && (
            <Button variant="secondary" className="w-full" onClick={() => download(`/grievances/${g.id}/acknowledgement.pdf`, `${g.number}.pdf`).catch((e) => toast(e.message, 'error'))}>
              <FileDown className="size-4" /> Acknowledgement letter (PDF)
            </Button>
          )}
          <p className="text-sm text-muted">Levels: {[1, 2, 3].map(levelName).join(', then ')}. Each level has a fixed number of working days.</p>
        </aside>
      </div>

      {action && <ActionDialog g={g} action={action} onClose={() => setAction(null)} />}
    </div>
  );
}
