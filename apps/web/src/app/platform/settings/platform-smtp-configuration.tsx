'use client';

import { type FormEvent, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';

type PlatformSmtp = { enabled: boolean; host: string; port: number; encryption: 'TLS' | 'SSL'; username: string; senderEmail: string; senderName: string; passwordConfigured: boolean; encryptionConfigured: boolean };
const empty: PlatformSmtp = { enabled: false, host: '', port: 587, encryption: 'TLS', username: '', senderEmail: '', senderName: '', passwordConfigured: false, encryptionConfigured: false };

async function parse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.message === 'string' ? body.message : 'Platform SMTP request failed.');
  return body as T;
}

export function PlatformSmtpConfiguration() {
  const [settings, setSettings] = useState<PlatformSmtp>(empty);
  const [password, setPassword] = useState('');
  const [recipient, setRecipient] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [testResult, setTestResult] = useState('');

  useEffect(() => {
    let active = true;
    void apiFetch('/api/v1/admin/platform-email/configuration').then(parse<PlatformSmtp>).then((value) => { if (active) setSettings(value); }).catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : 'Unable to load platform SMTP settings.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(''); setMessage(''); setTestResult('');
    try {
      const saved = await parse<PlatformSmtp>(await apiFetch('/api/v1/admin/platform-email/configuration', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...settings, password }) }));
      setSettings(saved); setPassword(''); setMessage('Platform SMTP configuration saved. The saved secret remains masked.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save platform SMTP settings.'); }
    finally { setSaving(false); }
  }

  async function sendTest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSending(true); setError(''); setTestResult('');
    try {
      const result = await parse<{ success: boolean; message: string }>(await apiFetch('/api/v1/admin/platform-email/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recipient }) }));
      setTestResult(result.message); if (!result.success) setError(result.message);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to send the platform SMTP test email.'); }
    finally { setSending(false); }
  }

  const textField = (label: string, key: 'host' | 'username' | 'senderEmail' | 'senderName') => <label className="text-sm font-medium text-slate-700">{label}<input required={key !== 'senderName'} type={key === 'senderEmail' ? 'email' : 'text'} maxLength={key === 'senderEmail' ? 254 : key === 'senderName' ? 120 : 255} value={settings[key]} onChange={(e) => setSettings({ ...settings, [key]: e.target.value })} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>;

  return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
    <div><h2 className="font-semibold">Platform SMTP Configuration</h2><p className="mt-1 text-sm text-slate-500">Used for platform generated invitations, password resets and transactional messages. Organization scoped email continues to use that organization’s configured provider.</p></div>
    {loading ? <div className="h-20 animate-pulse rounded-xl bg-slate-100" /> : <>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      <form onSubmit={(e) => void save(e)} className="grid gap-4 sm:grid-cols-2">
        {textField('SMTP Host', 'host')}
        <label className="text-sm font-medium text-slate-700">SMTP Port<input required type="number" min={1} max={65535} value={settings.port} onChange={(e) => setSettings({ ...settings, port: Number(e.target.value) })} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>
        <label className="text-sm font-medium text-slate-700">Encryption<select value={settings.encryption} onChange={(e) => setSettings({ ...settings, encryption: e.target.value as 'TLS' | 'SSL' })} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3"><option value="TLS">TLS / STARTTLS</option><option value="SSL">SSL / implicit TLS</option></select></label>
        {textField('SMTP Username', 'username')}
        {textField('Sender Email', 'senderEmail')}
        {textField('From Name', 'senderName')}
        <label className="text-sm font-medium text-slate-700">App Password / SMTP Secret<input type="password" autoComplete="new-password" maxLength={1024} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={settings.passwordConfigured ? '•••••• saved · leave blank to preserve' : 'Enter SMTP secret'} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3" /><span className="mt-1 block text-xs text-slate-500">{settings.passwordConfigured ? 'Saved secret is masked. Enter a value only to replace it.' : 'Secret is encrypted before storage.'}</span></label>
        <label className="flex items-center gap-3 self-end rounded-lg border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={settings.enabled} onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} />Enable platform SMTP</label>
        <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3"><span className="text-xs text-slate-500">Secret encryption: {settings.encryptionConfigured ? 'available' : 'unavailable'}</span><button disabled={saving} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save Configuration'}</button></div>
      </form>
      <form onSubmit={(e) => void sendTest(e)} className="flex flex-wrap items-end gap-3 border-t border-slate-100 pt-4"><label className="min-w-64 flex-1 text-sm font-medium text-slate-700">Send Test Email<input required type="email" maxLength={254} value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="Recipient email" className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3" /></label><button disabled={sending || !settings.enabled || !settings.passwordConfigured} className="rounded-xl border border-blue-600 px-5 py-2.5 text-sm font-semibold text-blue-700 disabled:opacity-50">{sending ? 'Sending…' : 'Send Test Email'}</button>{testResult && <p role="status" className="w-full text-sm text-slate-700">{testResult}</p>}</form>
    </>}
  </section>;
}
