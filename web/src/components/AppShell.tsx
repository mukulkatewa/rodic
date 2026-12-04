import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Bell, CalendarOff, ClipboardList, Clock3, FilePlus2, FileSearch, Gauge, Mail, Menu, Network, Package, LogOut, Settings2, Users, UserX, X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtClock } from '../lib/format';

type Item = { to: string; label: string; icon: typeof Bell; end?: boolean };

function navFor(role: string): { heading?: string; items: Item[] }[] {
  if (role === 'CONTRACTOR') {
    return [{ items: [
      { to: '/grievances', label: 'My grievances', icon: ClipboardList, end: true },
      { to: '/grievances/new', label: 'Raise a grievance', icon: FilePlus2 },
      { to: '/notifications', label: 'Notifications', icon: Bell },
    ] }];
  }
  const main: Item[] = [
    { to: '/dashboard', label: 'Dashboard', icon: Gauge },
    { to: '/grievances', label: role === 'OFFICER' ? 'My queue' : 'All grievances', icon: ClipboardList, end: true },
    { to: '/notifications', label: 'Notifications', icon: Bell },
  ];
  if (role !== 'ADMIN') return [{ items: main }];
  return [
    { items: main },
    { heading: 'Administration', items: [
      { to: '/admin/clock', label: 'Test clock', icon: Clock3 },
      { to: '/admin/routing', label: 'Routing table', icon: Network },
      { to: '/admin/holidays', label: 'Holidays', icon: CalendarOff },
      { to: '/admin/leave', label: 'Officer leave', icon: UserX },
      { to: '/admin/users', label: 'Users', icon: Users },
      { to: '/admin/packages', label: 'Packages', icon: Package },
      { to: '/admin/settings', label: 'Rules and variants', icon: Settings2 },
      { to: '/admin/audit', label: 'Audit trail', icon: FileSearch },
      { to: '/admin/outbox', label: 'Email outbox', icon: Mail },
    ] },
  ];
}

/** Shows the app's notion of "now". Turns milestone-yellow when the test clock has been moved. */
function ClockPill({ isAdmin }: { isAdmin: boolean }) {
  const q = useQuery({ queryKey: ['clock'], queryFn: () => api<{ appNow: string; offsetMs: number; devClock: boolean }>('/clock'), refetchInterval: 15000 });
  if (!q.data) return null;
  const moved = Math.abs(q.data.offsetMs) > 60_000;
  const body = (
    <span className={clsx('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm',
      moved ? 'bg-milestone text-asphalt font-medium' : 'bg-asphalt/5 text-muted')}>
      <Clock3 className="size-4" aria-hidden />
      <span className="hidden sm:inline">{moved ? 'Test clock:' : 'IST'}</span> {fmtClock(q.data.appNow)}
    </span>
  );
  return isAdmin && q.data.devClock ? <Link to="/admin/clock" title="Open the test clock">{body}</Link> : body;
}

function Bellish() {
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ unread: number }>('/notifications'), refetchInterval: 20000 });
  const n = q.data?.unread ?? 0;
  return (
    <Link to="/notifications" className="relative rounded-md p-2 hover:bg-asphalt/5" aria-label={`Notifications, ${n} unread`}>
      <Bell className="size-5" />
      {n > 0 && <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-hazard px-1 text-xs font-semibold text-white">{n > 99 ? '99+' : n}</span>}
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  if (!user) return null;
  const groups = navFor(user.role);

  const sidebar = (
    <nav className="flex h-full flex-col bg-asphalt text-white/85" aria-label="Main">
      <Link to="/" className="flex items-center gap-3 px-5 py-5">
        <img src="/favicon.svg" alt="" className="size-8" />
        <span className="font-display text-lg font-semibold leading-tight text-white">Grievance<br />Redressal</span>
      </Link>
      <div className="flex-1 space-y-6 overflow-y-auto px-3 pb-6">
        {groups.map((g, i) => (
          <div key={i}>
            {g.heading && <p className="px-3 pb-2 text-sm text-white/45">{g.heading}</p>}
            <ul className="space-y-0.5">
              {g.items.map((it) => (
                <li key={it.to}>
                  <NavLink
                    to={it.to}
                    end={it.end}
                    onClick={() => setOpen(false)}
                    className={({ isActive }) => clsx('relative flex items-center gap-3 rounded-md px-3 py-2 transition-colors',
                      isActive ? 'bg-asphalt-2 text-white' : 'hover:bg-white/5 hover:text-white')}
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="lane-mark absolute left-0 top-1.5 bottom-1.5 w-[3px]" aria-hidden />}
                        <it.icon className="size-[18px] shrink-0" aria-hidden />
                        {it.label}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-white/10 px-5 py-4">
        <p className="truncate font-medium text-white">{user.name}</p>
        <p className="truncate text-sm text-white/55">{user.company?.type === 'CONTRACTOR' ? user.company.name : user.designation ?? user.role}</p>
        <button onClick={logout} className="mt-3 inline-flex items-center gap-2 text-sm text-white/70 hover:text-white">
          <LogOut className="size-4" /> Sign out
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_1fr]">
      <div className="hidden bg-asphalt lg:block"><aside className="sticky top-0 h-screen">{sidebar}</aside></div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-asphalt/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72">{sidebar}</aside>
        </div>
      )}
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-paper/90 px-4 py-3 backdrop-blur sm:px-8">
          <button className="rounded-md p-2 hover:bg-asphalt/5 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          <div className="flex-1" />
          <ClockPill isAdmin={user.role === 'ADMIN'} />
          <Bellish />
        </header>
        <main key={loc.pathname} className="mx-auto max-w-[1280px] px-4 py-8 sm:px-8">{children}</main>
      </div>
    </div>
  );
}
