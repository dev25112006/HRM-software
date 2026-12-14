'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';

type EmailConfiguration = { configured: boolean; notificationSettings: Record<string, boolean> };
const modules = [
  { name: 'New Hire and Onboarding Notifications', description: 'Controls supported employee welcome email notifications.', emailKey: 'employeeWelcome' },
  { name: 'Time Off and Leave Requests', description: 'Notifications when leave requests are approved or rejected.' },
  { name: 'Employee Performance and Review Updates', description: 'Updates for employee reviews and performance workflows.' },
  { name: 'Payroll and Compensation', description: 'Controls supported payslip available email notifications.', emailKey: 'payslipNotifications' },
  { name: 'Job Applications and Recruitment', description: 'Controls supported interview workflow email notifications.', emailKey: 'interviewNotifications' },
] as const;

async function read<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : 'Notification settings request failed.');
  return body as T;
}

export function NotificationsSettingsPanel() {
  const [settings, setSettings] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    setLoading(true); setError('');
    try { const result = await apiFetch('/email-management/configuration').then(read<EmailConfiguration>); setSettings(result.notificationSettings ?? {}); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load notification settings.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const update = async (key: string, value: boolean) => {
    const previous = settings[key] !== false;
    setBusy(key); setError(''); setNotice(''); setSettings((current) => ({ ...current, [key]: value }));
    try {
      await apiFetch('/email-management/notification-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [key]: value }) }).then(read);
      setNotice('Notification settings saved.');
    } catch (cause) { setSettings((current) => ({ ...current, [key]: previous })); setError(cause instanceof Error ? cause.message : 'Unable to save notification settings.'); }
    finally { setBusy(''); }
  };

  return <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
    <header className="border-b border-border pb-3"><h2 className="text-lg font-semibold">Notifications</h2><p className="mt-1 text-sm text-muted-foreground">Preferences are saved to this organization. Channels without a configured delivery provider are unavailable.</p></header>
    {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {loading ? <div aria-busy="true" className="mt-5 h-44 animate-pulse rounded-lg bg-muted"/> : <div className="mt-5 overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[640px] border-collapse text-left"><thead className="bg-muted text-xs font-semibold"><tr><th className="px-4 py-3">Modules</th><th className="w-24 px-3 py-3 text-center">Push</th><th className="w-24 px-3 py-3 text-center">SMS</th><th className="w-24 px-3 py-3 text-center">Email</th></tr></thead><tbody className="divide-y divide-border">{modules.map((item) => <tr key={item.name}><th scope="row" className="px-4 py-3 text-left align-middle"><span className="block text-sm font-medium">{item.name}</span><span className="mt-1 block text-xs font-normal text-muted-foreground">{item.description}</span></th><td className="px-3 py-3 text-center"><UnavailableChannel /></td><td className="px-3 py-3 text-center"><UnavailableChannel /></td><td className="px-3 py-3 text-center">{'emailKey' in item ? <input aria-label={`${item.name} email`} type="checkbox" checked={settings[item.emailKey] !== false} disabled={Boolean(busy)} onChange={(event) => void update(item.emailKey, event.target.checked)} className="h-4 w-4 accent-orange-600"/> : <UnavailableChannel />}</td></tr>)}</tbody></table></div>}
    <p className="mt-3 text-xs text-muted-foreground">Push and SMS delivery are unavailable because no delivery providers are configured. Email controls apply only to the supported onboarding, payroll, and interview email workflows. Account access emails remain governed by the account security workflow.</p>
  </section>;
}

function UnavailableChannel() {
  return <span title="Delivery channel is not configured" className="inline-flex rounded-full bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">Unavailable</span>;
}
