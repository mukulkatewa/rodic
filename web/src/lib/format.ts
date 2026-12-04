const tz = 'Asia/Kolkata';

export const fmtDateTime = (s?: string | null) =>
  s ? new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(s)) : '—';

export const fmtDate = (s?: string | null) =>
  s ? new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(s)) : '—';

export const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short' }).format(new Date(iso + 'T00:00:00Z'));

export const fmtClock = (s: string | Date) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(s));

/** ₹ with Indian grouping, and a lakh/crore hint for big amounts. */
export function fmtMoney(n?: number | null): string {
  if (n === null || n === undefined) return '—';
  return '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n);
}
export function moneyWords(n: number): string {
  if (n >= 1e7) return `${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} crore`;
  if (n >= 1e5) return `${(n / 1e5).toFixed(2).replace(/\.?0+$/, '')} lakh`;
  return '';
}

export const statusLabel: Record<string, string> = {
  SUBMITTED: 'Submitted', ACKNOWLEDGED: 'Acknowledged', UNDER_REVIEW: 'Under review', AWAITING_CONTRACTOR: 'Awaiting contractor',
  RESOLVED: 'Resolved', REOPENED: 'Reopened', CLOSED: 'Closed',
};

export const levelName = (l: number) => (l === 1 ? 'Package Engineer' : l === 2 ? 'Project Director' : 'Chief Engineer');

export const fileSize = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
