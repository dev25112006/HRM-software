'use client';

import { FormEvent, Suspense, useEffect, useState } from 'react';
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');

function ActivationForm() {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const fragment = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
    const params = new URLSearchParams(fragment);
    const value = params.get('token') ?? new URLSearchParams(window.location.search).get('token') ?? '';
    setToken(value);
    window.history.replaceState({}, document.title, '/activate');
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault(); setMessage('');
    if (password !== confirmation) { setMessage('Passwords do not match.'); return; }
    setBusy(true);
    try {
      const response = await fetch(`${API}/auth/activate`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, password, confirmPassword: confirmation }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? 'Activation failed.');
      setMessage('Your account is active. Opening your workspace…');
      setPassword('');
      setConfirmation('');
      const redirect = data.role === 'platform_admin'
        ? '/platform'
        : data.organization
          ? '/dashboard'
          : '/login';
      window.setTimeout(() => window.location.assign(redirect), 300);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Activation failed.'); }
    finally { setBusy(false); }
  }
  return <main className="min-h-screen bg-slate-50 px-5 py-14"><meta name="referrer" content="no-referrer" /><form onSubmit={submit} className="mx-auto max-w-md rounded-2xl border bg-white p-7 shadow-sm"><h1 className="text-2xl font-bold text-slate-900">Set your password</h1><p className="mt-2 text-sm text-slate-600">Choose a password with at least 12 characters to activate your workspace account.</p>
    <label className="mt-6 grid gap-1 text-sm">Password<input type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} className="rounded-md border p-2" /></label>
    <label className="mt-4 grid gap-1 text-sm">Confirm password<input type="password" autoComplete="new-password" minLength={12} required value={confirmation} onChange={(e) => setConfirmation(e.target.value)} className="rounded-md border p-2" /></label>
    {message && <p role="status" className="mt-4 text-sm text-slate-700">{message}</p>}
    <button disabled={!token || busy} className="mt-6 w-full rounded-lg bg-blue-700 px-4 py-3 font-medium text-white disabled:opacity-50">{busy ? 'Activating…' : 'Activate account'}</button>
  </form></main>;
}

export default function ActivatePage() { return <Suspense fallback={<main className="p-8">Loading activation…</main>}><ActivationForm /></Suspense>; }
