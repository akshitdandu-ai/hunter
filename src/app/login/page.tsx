'use client';
import { Radar } from 'lucide-react';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, Card, Input } from '@/components/ui/primitives';

function LoginForm() {
  const next = useSearchParams().get('next') ?? '/radar';
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState<{ auth: boolean } | null>(null);
  useEffect(() => { fetch('/api/health').then((r) => r.json()).then(setCfg).catch(() => null); }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { location.href = next.startsWith('/') && !next.startsWith('//') ? next : '/radar'; return; }
    setErr(d.error ?? 'Sign-in failed'); setBusy(false);
  };
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <Card className="w-full max-w-sm p-6">
        <div className="mb-5 flex items-center gap-2"><span className="grid size-7 place-items-center rounded-md bg-accent text-accent-fg"><Radar className="size-4" /></span><h1 className="text-base font-semibold">GTM Radar</h1></div>
        {cfg && !cfg.auth && <div role="alert" className="mb-4 rounded-md border border-warn/40 bg-warn-soft p-3 text-xs text-warn">Authentication is not configured on this server. Set <code>APP_PASSWORD</code> and a 32+ character <code>SESSION_SECRET</code>, then restart.</div>}
        <form onSubmit={submit} className="space-y-3">
          <label className="block space-y-1"><span className="text-xs font-medium text-muted">Password</span>
            <Input type="password" autoFocus autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required aria-describedby={err ? 'login-err' : undefined} /></label>
          {err && <div id="login-err" role="alert" className="text-xs text-bad">{err}</div>}
          <Button type="submit" variant="primary" className="w-full" loading={busy}>Sign in</Button>
        </form>
        <p className="mt-4 text-[11px] text-faint">Private application. Single user.</p>
      </Card>
    </main>
  );
}
export default function LoginPage() { return <Suspense><LoginForm /></Suspense>; }
