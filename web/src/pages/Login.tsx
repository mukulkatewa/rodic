import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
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

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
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

      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <h2 className="font-display text-3xl font-semibold">Sign in</h2>
          <p className="mt-1 text-muted">Use your work email.</p>
          <form onSubmit={submit} className="mt-8 space-y-4">
            <Field label="Email" htmlFor="email">
              <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password" htmlFor="password">
              <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {error != null && <ErrorBox error={error} />}
            <Button type="submit" loading={busy} className="w-full">Sign in</Button>
          </form>

          <div className="mt-10 border-t border-line pt-6">
            <p className="font-medium">Demo accounts</p>
            <p className="text-sm text-muted">Password for all: <code className="rounded bg-asphalt/5 px-1">Rodic@123</code>. Pick one to fill the form.</p>
            <div className="mt-4 space-y-4">
              {DEMO.map((g) => (
                <div key={g.group}>
                  <p className="mb-1.5 text-sm text-muted">{g.group}</p>
                  <ul className="space-y-1">
                    {g.people.map((p) => (
                      <li key={p.email}>
                        <button
                          type="button"
                          onClick={() => { setEmail(p.email); setPassword('Rodic@123'); }}
                          className="flex w-full items-baseline justify-between gap-3 rounded-md border border-line bg-white px-3 py-2 text-left hover:border-survey"
                        >
                          <span className="font-medium">{p.who}</span>
                          <span className="truncate text-sm text-muted">{p.role}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
