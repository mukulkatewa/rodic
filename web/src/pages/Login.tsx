import { useState, type FormEvent, type ReactNode } from 'react';
import clsx from 'clsx';
import { ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useAuth, type Registration } from '../lib/auth';
import { ApiError } from '../lib/api';
import { Button, ErrorBox, Field, Input } from '../components/ui';

const DEMO = [
  { group: 'Contractors', people: [
    { email: 'contractor@sahyadri.in', who: 'Rohan Deshmukh', role: 'Sahyadri Roadways' },
    { email: 'contractor@narmada.in', who: 'Priya Patel', role: 'Narmada Infra Projects' },
  ] },
  { group: 'Officers', people: [
    { email: 'pe1@demo.in', who: 'Amit Kulkarni', role: 'Level 1, PKG-01' },
    { email: 'pd1@demo.in', who: 'Rajesh Iyer', role: 'Level 2, Project Director' },
    { email: 'ce@demo.in', who: 'S. K. Bhatia', role: 'Level 3, Chief Engineer' },
  ] },
  { group: 'Administration', people: [{ email: 'admin@demo.in', who: 'Grievance Cell', role: 'Admin and test clock' }] },
];

/** The login page carries the one illustration in the app: a road with its kilometre stones. */
function RoadArt() {
  return (
    <svg viewBox="0 0 400 220" className="w-full max-w-md" aria-hidden>
      <path d="M0 170 C 120 150, 260 120, 400 60" stroke="#2b343c" strokeWidth="46" fill="none" />
      <path d="M0 170 C 120 150, 260 120, 400 60" stroke="#F2B705" strokeWidth="3" strokeDasharray="14 12" fill="none" />
      {[[70, 128, 'km 12'], [210, 98, 'km 13'], [330, 52, 'km 14']].map(([x, y, t]) => (
        <g key={t as string} transform={`translate(${x} ${y})`}>
          <path d="M0 40 V12 a14 14 0 0 1 28 0 V40 z" fill="#fff" stroke="#0f1418" strokeWidth="1.5" />
          <path d="M1 12 a13 13 0 0 1 26 0 z" fill="#F2B705" />
          <text x="14" y="31" textAnchor="middle" fontFamily="Barlow Semi Condensed" fontWeight="700" fontSize="8" fill="#1E252B">{t}</text>
        </g>
      ))}
    </svg>
  );
}

type Mode = 'signin' | 'register';

function PasswordInput({ id, value, onChange, autoComplete, invalid }: { id: string; value: string; onChange(v: string): void; autoComplete: string; invalid?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} required value={value} aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)} className="w-full pr-11" />
      <button type="button" onClick={() => setShow((x) => !x)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}
        className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-md text-muted hover:text-asphalt">
        {show ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
      </button>
    </div>
  );
}

function SignInForm({ onSwitch }: { onSwitch(): void }) {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null); // 'form' or the demo email being signed in

  const signIn = async (e: string, p: string, who: string) => {
    setBusy(who);
    setError(null);
    try {
      await login(e, p);
    } catch (err) {
      setError(err);
      setBusy(null);
    }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void signIn(email.trim(), password, 'form'); };

  return (
    <>
      <form onSubmit={submit} className="space-y-4" noValidate={false}>
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" inputMode="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password">
          <PasswordInput id="password" autoComplete="current-password" value={password} onChange={setPassword} />
        </Field>
        {error != null && <ErrorBox error={error} />}
        <Button type="submit" loading={busy === 'form'} disabled={busy !== null && busy !== 'form'} className="w-full">Sign in</Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        New contractor? <button type="button" onClick={onSwitch} className="font-medium text-survey hover:underline">Create an account</button>
      </p>

      <div className="mt-8 border-t border-line pt-6">
        <p className="font-medium">Try a demo account</p>
        <p className="text-sm text-muted">One click signs you in. All demo accounts use the password <code className="rounded bg-asphalt/5 px-1">Rodic@123</code>.</p>
        <div className="mt-4 space-y-4">
          {DEMO.map((g) => (
            <div key={g.group}>
              <p className="mb-1.5 text-sm text-muted">{g.group}</p>
              <ul className="space-y-1.5">
                {g.people.map((p) => (
                  <li key={p.email}>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => { setEmail(p.email); setPassword('Rodic@123'); void signIn(p.email, 'Rodic@123', p.email); }}
                      className="group flex min-h-11 w-full items-center gap-3 rounded-md border border-line bg-white px-3 py-2 text-left transition-colors hover:border-survey hover:bg-survey-soft/40 focus-visible:outline-2 focus-visible:outline-survey disabled:cursor-wait disabled:opacity-60"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{p.who}</span>
                        <span className="block truncate text-sm text-muted">{p.role}</span>
                      </span>
                      {busy === p.email
                        ? <Loader2 className="size-4 shrink-0 animate-spin text-survey" aria-label="Signing in" />
                        : <ArrowRight className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-survey" aria-hidden />}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function RegisterForm({ onSwitch }: { onSwitch(): void }) {
  const { register } = useAuth();
  const [f, setF] = useState<Registration>({ name: '', companyName: '', email: '', password: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Registration) => (v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    // A field's error is about the old value: clear it as soon as the person edits that field.
    setErrs((e) => { const { [k]: _gone, ...rest } = e; return rest; });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (f.name.trim().length < 2) local.name = 'Enter your full name';
    if (f.companyName.trim().length < 2) local.companyName = 'Enter your company name';
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) local.email = 'Enter a valid email address';
    if (f.password.length < 8) local.password = 'Use at least 8 characters';
    setErrs(local);
    setError(null);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      await register({ ...f, name: f.name.trim(), companyName: f.companyName.trim(), email: f.email.trim() });
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrs(err.fields);
      else setError(err);
      setBusy(false);
    }
  };

  return (
    <>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name" htmlFor="r-name" error={errs.name}>
          <Input id="r-name" autoComplete="name" value={f.name} onChange={(e) => set('name')(e.target.value)} aria-invalid={!!errs.name || undefined} />
        </Field>
        <Field label="Company" htmlFor="r-company" error={errs.companyName} hint="The contractor company you work for">
          <Input id="r-company" autoComplete="organization" value={f.companyName} onChange={(e) => set('companyName')(e.target.value)} aria-invalid={!!errs.companyName || undefined} />
        </Field>
        <Field label="Work email" htmlFor="r-email" error={errs.email}>
          <Input id="r-email" type="email" inputMode="email" autoComplete="email" value={f.email} onChange={(e) => set('email')(e.target.value)} aria-invalid={!!errs.email || undefined} />
        </Field>
        <Field label="Password" htmlFor="r-password" error={errs.password} hint="At least 8 characters">
          <PasswordInput id="r-password" autoComplete="new-password" value={f.password} onChange={set('password')} invalid={!!errs.password} />
        </Field>
        {error != null && <ErrorBox error={error} />}
        <Button type="submit" loading={busy} className="w-full">Create account</Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        Already have an account? <button type="button" onClick={onSwitch} className="font-medium text-survey hover:underline">Sign in</button>
      </p>
      <div className="mt-8 rounded-md bg-asphalt/5 px-4 py-3 text-sm text-muted">
        Accounts here are for contractor companies. After you register, the Grievance Cell links your company to its contract package, and then you can raise grievances. Officers are added by the Grievance Cell.
      </div>
    </>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick}
      className={clsx('h-9 flex-1 rounded-md text-sm font-medium transition-colors', active ? 'bg-white text-asphalt shadow-sm' : 'text-muted hover:text-asphalt')}>
      {children}
    </button>
  );
}

export default function Login() {
  const [mode, setMode] = useState<Mode>(() => (location.pathname === '/register' ? 'register' : 'signin'));
  const go = (m: Mode) => {
    setMode(m);
    history.replaceState(null, '', m === 'register' ? '/register' : '/');
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="hidden flex-col justify-between bg-asphalt p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="size-9" />
          <span className="font-display text-xl font-semibold">Grievance Redressal Portal</span>
        </div>
        <div>
          <RoadArt />
          <h1 className="mt-10 max-w-lg font-display text-4xl font-semibold leading-tight">
            Every complaint on the road project, tracked to closure on a fixed clock.
          </h1>
          <p className="mt-4 max-w-md text-white/70">
            Officers get a set number of working days at each level. If a deadline passes, the grievance moves up to a senior officer by itself.
          </p>
        </div>
        <p className="text-sm text-white/50">All times are Indian Standard Time.</p>
      </section>

      <div className="flex flex-col">
        {/* On small screens the illustrated panel is hidden; keep the name visible. */}
        <header className="flex items-center gap-3 bg-asphalt px-5 py-4 text-white lg:hidden">
          <img src="/favicon.svg" alt="" className="size-8" />
          <span className="font-display text-lg font-semibold leading-tight">Grievance Redressal Portal</span>
        </header>
        <section className="flex flex-1 items-start justify-center px-5 py-8 sm:items-center sm:px-6 sm:py-12">
          <div className="w-full max-w-sm">
            <h2 className="font-display text-3xl font-semibold">{mode === 'signin' ? 'Sign in' : 'Create an account'}</h2>
            <p className="mt-1 text-muted">{mode === 'signin' ? 'Use your work email and password.' : 'Register your contractor company.'}</p>
            <div role="tablist" aria-label="Sign in or create an account" className="mt-6 mb-6 flex gap-1 rounded-lg bg-asphalt/5 p-1">
              <Tab active={mode === 'signin'} onClick={() => go('signin')}>Sign in</Tab>
              <Tab active={mode === 'register'} onClick={() => go('register')}>Create account</Tab>
            </div>
            {mode === 'signin' ? <SignInForm onSwitch={() => go('register')} /> : <RegisterForm onSwitch={() => go('signin')} />}
          </div>
        </section>
      </div>
    </div>
  );
}
