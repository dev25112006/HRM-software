'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';

type MfaStatus = { enabled: boolean; recoveryCodesRemaining: number };
type Enrollment = { secret: string; otpauthUrl: string };

export function MfaSettingsPanel() {
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await apiFetch('/auth/mfa/status');
      if (!response.ok) throw new Error('Unable to load multi-factor settings.');
      setStatus(await response.json() as MfaStatus);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load multi-factor settings.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const post = async (path: string, body?: unknown) => {
    const response = await apiFetch(path, { method: 'POST', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    const result: unknown = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result && typeof result === 'object' && 'message' in result ? String(result.message) : 'Multi-factor update failed.');
    return result as Record<string, unknown>;
  };

  const begin = async () => {
    setBusy(true); setError(''); setNotice('');
    try { setEnrollment(await post('/auth/mfa/enroll') as unknown as Enrollment); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to begin enrollment.'); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await post('/auth/mfa/confirm', { code });
      setCodes(Array.isArray(result.recoveryCodes) ? result.recoveryCodes.map(String) : []);
      setEnrollment(null); setCode(''); setNotice('Multi-factor authentication is enabled. Save these recovery codes now; they are shown only once.');
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to confirm enrollment.'); }
    finally { setBusy(false); }
  };
  const disable = async () => {
    setBusy(true); setError(''); setNotice('');
    try { await post('/auth/mfa/disable', { code }); setCode(''); setCodes([]); setNotice('Multi-factor authentication is disabled. Other sessions were signed out.'); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to disable multi-factor authentication.'); }
    finally { setBusy(false); }
  };

  return <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="mfa-title">
    <div><h2 id="mfa-title" className="font-semibold">Two factor authentication</h2><p className="mt-1 text-sm text-muted-foreground">Use a time based authenticator code at sign in. Recovery codes work once each.</p></div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {codes.length > 0 && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3"><p className="text-sm font-medium">Recovery codes</p><ul className="mt-2 grid grid-cols-2 gap-2 font-mono text-sm">{codes.map((value) => <li key={value}>{value}</li>)}</ul><button type="button" onClick={() => setCodes([])} className="mt-3 text-xs underline">I saved these codes</button></div>}
    {status?.enabled ? <><p className="text-sm text-emerald-700">Enabled · {status.recoveryCodesRemaining} recovery codes remaining</p><label className="block text-sm">Verify to disable<input value={code} onChange={(event) => setCode(event.target.value)} maxLength={32} autoComplete="one-time-code" className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label><button type="button" disabled={busy || !code.trim()} onClick={() => void disable()} className="rounded-lg border border-rose-300 px-3 py-2 text-sm font-medium text-rose-700 disabled:opacity-50">{busy ? 'Saving…' : 'Disable two factor authentication'}</button></> : enrollment ? <><p className="text-sm">Add this account in an authenticator app using the URI or secret:</p><a className="break-all text-sm text-primary underline" href={enrollment.otpauthUrl}>Open authenticator setup</a><code className="block break-all rounded bg-muted p-3 text-sm">{enrollment.secret}</code><label className="block text-sm">Enter the six digit code<input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label><button type="button" disabled={busy || !/^\d{6}$/.test(code)} onClick={() => void confirm()} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Verifying…' : 'Verify and enable'}</button></> : <button type="button" disabled={busy} onClick={() => void begin()} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Set up two factor authentication</button>}
  </section>;
}
