'use client';

import { type FormEvent, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';

type PlatformSettings = { companyName?: string; companySlug?: string; timezone?: string; locale?: string; features?: Record<string, boolean>; securityPolicy?: string };
const featureNames = ['attendance', 'leave', 'payroll', 'recruitment', 'reports'];

async function parseResponse<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : 'Could not save platform configuration.');
  return body as T;
}

export default function PlatformSettingsPage() {
  const [values, setValues] = useState<PlatformSettings>({ features: {} });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { let active = true; void apiFetch('/settings/platform').then(parseResponse<PlatformSettings>).then((data) => { if (active) setValues({ ...data, features: data.features ?? {} }); }).catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : 'Unable to load platform settings.'); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, []);
  const save = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setSaving(true); setMessage(''); setError(''); try { setValues(await parseResponse<PlatformSettings>(await apiFetch('/settings/platform', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) }))); setMessage('Platform settings saved.'); } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save settings.'); } finally { setSaving(false); } };

  return <div className="w-full min-w-0 space-y-6"><header><p className="text-sm font-medium text-blue-700">Platform administration</p><h1 className="mt-1 text-2xl font-bold">Platform Settings</h1><p className="mt-1 text-sm text-slate-500">Global profile, feature availability and security policy configuration.</p></header>
    {message && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}{error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {loading ? <div className="h-64 animate-pulse rounded-2xl bg-slate-200" /> : <form onSubmit={(e) => void save(e)} className="space-y-6"><section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6"><div><h2 className="font-semibold">Platform profile and branding</h2><p className="mt-1 text-sm text-slate-500">Values are saved as platform configuration.</p></div><div className="grid gap-4 sm:grid-cols-2"><TextField label="Platform name" value={values.companyName ?? ''} onChange={(companyName) => setValues({ ...values, companyName })} /><TextField label="Platform slug" value={values.companySlug ?? ''} onChange={(companySlug) => setValues({ ...values, companySlug })} /><TextField label="Default time zone" value={values.timezone ?? 'UTC'} onChange={(timezone) => setValues({ ...values, timezone })} /><TextField label="Default locale" value={values.locale ?? 'en'} onChange={(locale) => setValues({ ...values, locale })} /></div></section>
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6"><div><h2 className="font-semibold">Global feature availability</h2><p className="mt-1 text-sm text-slate-500">These are platform availability flags, not organization plan entitlements.</p></div><div className="grid gap-3 sm:grid-cols-2">{featureNames.map((feature) => <label key={feature} className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3 text-sm capitalize">{feature}<input type="checkbox" checked={values.features?.[feature] ?? false} onChange={(e) => setValues({ ...values, features: { ...values.features, [feature]: e.target.checked } })} className="h-4 w-4 accent-blue-600" /></label>)}</div></section>
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6"><div><h2 className="font-semibold">Global security policy</h2><p className="mt-1 text-sm text-slate-500">Do not put credentials, keys or secrets in this description.</p></div><textarea rows={4} maxLength={4000} value={values.securityPolicy ?? ''} onChange={(e) => setValues({ ...values, securityPolicy: e.target.value })} className="w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:ring-2 focus:ring-blue-500" placeholder="Document the platform's published policy…" /></section>
      <div className="flex justify-end"><button disabled={saving} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save platform settings'}</button></div></form>}
    <aside className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600"><strong className="text-slate-900">Administrative modules:</strong> Manage platform users, organizations, plans, billing and audit records from their existing dedicated sections. SMTP and PayU credentials are configured in the API service environment.</aside>
  </div>;
}

function TextField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) { return <label className="block text-sm font-medium text-slate-700">{label}<input value={value} maxLength={160} onChange={(e) => onChange(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:ring-2 focus:ring-blue-500" /></label>; }
