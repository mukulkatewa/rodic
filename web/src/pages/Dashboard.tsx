import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api';
import { CATEGORIES } from '../lib/types';
import { ErrorBox, PageHeader, Panel, Spinner } from '../components/ui';

interface Dash {
  now: string;
  totals: { open: number; breached: number; dueToday: number; awaitingContractor: number; resolvedThisMonth: number; closed: number };
  openByLevelCategory: { level: number; category: string; count: number }[];
  ageing: Record<'0-7' | '8-15' | '16-30' | '30+', number>;
  breachByOfficer: { officerId: number; name: string; designation: string | null; handled: number; breached: number; rate: number }[];
  avgResolutionDays: number | null;
}

// Levels are ordered, so they use one hue from light to dark (sequential), not three unrelated colours.
const LEVEL_COLORS = ['#9cb9e6', '#4f7cc6', '#1d3f7a'];
const INK = '#1E252B';
const MUTED = '#5d6870';
const GRID = '#e6e8e3';

function Tile({ label, value, note, to, tone }: { label: string; value: string | number; note?: string; to?: string; tone?: 'hazard' }) {
  const body = (
    <div className="h-full rounded-lg border border-line bg-white px-5 py-4 transition-colors hover:border-asphalt/30">
      <p className="text-muted">{label}</p>
      <p className={`mt-1 font-display text-4xl font-semibold tabular-nums ${tone === 'hazard' && Number(value) > 0 ? 'text-hazard' : ''}`}>{value}</p>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
    </div>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

function ChartTip({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  const total = payload.reduce((s, p) => s + (p.value || 0), 0);
  return (
    <div className="rounded-md border border-line bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium">{label}</p>
      {payload.filter((p) => p.value).map((p) => (
        <p key={p.name} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: p.color }} />{p.name}</span>
          <span className="tabular-nums">{p.value}</span>
        </p>
      ))}
      {payload.length > 1 && <p className="mt-1 flex justify-between border-t border-line pt-1 text-muted"><span>Total</span><span className="tabular-nums">{total}</span></p>}
    </div>
  );
}

export default function Dashboard() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dash>('/dashboard'), refetchInterval: 20000 });
  const [asTable, setAsTable] = useState(false);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;

  const byCat = CATEGORIES.map((c) => {
    const row: Record<string, string | number> = { category: c.label };
    for (const l of [1, 2, 3]) row[`Level ${l}`] = d.openByLevelCategory.find((x) => x.category === c.value && x.level === l)?.count ?? 0;
    return row;
  }).filter((r) => [1, 2, 3].some((l) => Number(r[`Level ${l}`]) > 0));
  const levelTotals = [1, 2, 3].map((l) => d.openByLevelCategory.filter((x) => x.level === l).reduce((s, x) => s + x.count, 0));
  const ageing = (['0-7', '8-15', '16-30', '30+'] as const).map((k) => ({ bucket: `${k} days`, Grievances: d.ageing[k] }));

  return (
    <div>
      <PageHeader title="Dashboard" subtitle="Open grievances, how old they are, and which officers are missing deadlines. Ages and times are in working days." />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile label="Open grievances" value={d.totals.open} note={`${d.totals.awaitingContractor} waiting for contractors`} to="/grievances" />
        <Tile label="Breached at Level 3" value={d.totals.breached} note="Missed every deadline" to="/grievances?breached=1" tone="hazard" />
        <Tile label="Due today" value={d.totals.dueToday} note="Current deadline ends today" />
        <Tile label="Average resolution" value={d.avgResolutionDays === null ? '—' : d.avgResolutionDays} note="Working days from raising to resolution" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="Open grievances by level and category" action={
          <button className="text-sm text-survey" onClick={() => setAsTable((t) => !t)}>{asTable ? 'Show chart' : 'Show as table'}</button>
        }>
          <div className="mb-3 flex flex-wrap gap-4 text-sm" aria-label="Legend">
            {[1, 2, 3].map((l) => (
              <span key={l} className="inline-flex items-center gap-1.5">
                <span className="size-3 rounded-sm" style={{ background: LEVEL_COLORS[l - 1] }} />
                Level {l} <span className="text-muted">({levelTotals[l - 1]})</span>
              </span>
            ))}
          </div>
          {byCat.length === 0 ? <p className="py-8 text-center text-muted">No open grievances.</p> : asTable ? (
            <table className="w-full text-left text-sm">
              <thead className="text-muted"><tr><th className="py-1 font-medium">Category</th>{[1, 2, 3].map((l) => <th key={l} className="py-1 text-right font-medium">Level {l}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {byCat.map((r) => <tr key={r.category}><td className="py-1.5">{r.category}</td>{[1, 2, 3].map((l) => <td key={l} className="py-1.5 text-right tabular-nums">{r[`Level ${l}`]}</td>)}</tr>)}
              </tbody>
            </table>
          ) : (
            <div style={{ height: Math.max(180, byCat.length * 44 + 40) }}>
              <ResponsiveContainer>
                <BarChart data={byCat} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }} barCategoryGap={10}>
                  <CartesianGrid horizontal={false} stroke={GRID} />
                  <XAxis type="number" allowDecimals={false} tick={{ fill: MUTED, fontSize: 13 }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="category" width={170} tick={{ fill: INK, fontSize: 13 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(30,37,43,0.04)' }} />
                  {[1, 2, 3].map((l) => (
                    <Bar key={l} dataKey={`Level ${l}`} stackId="a" fill={LEVEL_COLORS[l - 1]} stroke="#fff" strokeWidth={2}
                      shape={(p: unknown) => <Rectangle {...(p as object)} radius={l === 3 ? [0, 4, 4, 0] : 0} />} maxBarSize={22} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel title="How old open grievances are">
          <p className="mb-3 text-sm text-muted">Working days since each open grievance was raised.</p>
          <div className="h-56">
            <ResponsiveContainer>
              <BarChart data={ageing} margin={{ left: -16, right: 8, top: 16, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis dataKey="bucket" tick={{ fill: INK, fontSize: 13 }} axisLine={{ stroke: GRID }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: MUTED, fontSize: 13 }} axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(30,37,43,0.04)' }} />
                <Bar dataKey="Grievances" fill={INK} radius={[4, 4, 0, 0]} maxBarSize={48}
                  label={{ position: 'top', fill: INK, fontSize: 13 }} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <Panel title="Breach rate by officer" className="mt-6">
        <p className="mb-4 text-sm text-muted">Share of the grievances an officer held that escalated away from them because a deadline passed.</p>
        {d.breachByOfficer.length === 0 ? <p className="text-muted">No officer has handled a grievance yet.</p> : (
          <div className="rtable-wrap overflow-x-auto">
            <table className="rtable w-full min-w-[560px] text-left">
              <thead className="text-sm text-muted">
                <tr><th className="pb-2 font-medium">Officer</th><th className="pb-2 text-right font-medium">Held</th><th className="pb-2 text-right font-medium">Missed</th><th className="w-2/5 pb-2 pl-6 font-medium">Breach rate</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {[...d.breachByOfficer].sort((a, b) => b.rate - a.rate).map((o) => (
                  <tr key={o.officerId}>
                    <td className="rt-head py-2.5"><p className="font-medium">{o.name}</p><p className="text-sm text-muted">{o.designation}</p></td>
                    <td data-label="Grievances held" className="py-2.5 text-right tabular-nums">{o.handled}</td>
                    <td data-label="Deadlines missed" className="py-2.5 text-right tabular-nums">{o.breached}</td>
                    <td data-label="Breach rate" className="rt-full py-2.5 pl-6">
                      <div className="flex items-center gap-3" title={`${o.breached} of ${o.handled}`}>
                        <div className="h-2.5 flex-1 rounded-full bg-asphalt/8">
                          <div className="h-full rounded-full" style={{ width: `${Math.max(o.rate * 100, o.rate ? 3 : 0)}%`, background: o.rate >= 0.5 ? '#c2362b' : INK }} />
                        </div>
                        <span className="w-12 text-right tabular-nums">{Math.round(o.rate * 100)}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
