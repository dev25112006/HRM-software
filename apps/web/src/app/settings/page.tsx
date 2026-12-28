'use client';

import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/http';
import { AuthUser, fetchMe } from '@/lib/auth';
import { ProfilePhotoUpload } from '@/components/ProfilePhotoUpload';
import { COMMON_CURRENCIES } from '@/lib/currency';
import { WebsiteSettingsPanel } from './WebsiteSettingsPanel';
import { AppearanceSettingsPanel, AuthenticationSettingsPanel, LocalizationSettingsPanel, PreferencesSettingsPanel } from './WebsiteSettingsExtras';
import { AISettingsPanel } from './AISettingsPanel';
import { EmailTemplatesPanel } from './EmailTemplatesPanel';
import { NotificationsSettingsPanel } from './NotificationsSettingsPanel';
import { MfaSettingsPanel } from './MfaSettingsPanel';

type SettingsValues = Record<string, unknown>;
type SessionInfo = { id: string; ipAddress: string | null; userAgent: string | null; createdAt: string; expiresAt: string; isCurrent: boolean };
type SecurityActivity = { id: string; action: string; entityType: string; createdAt: string; ipAddress: string | null; userAgent: string | null };
const labels: Record<string, string> = {
  branchManagement: 'Branch management', departmentManagement: 'Department management', designationManagement: 'Designation management', employeeConfiguration: 'Employee configuration', workSchedules: 'Work schedules', shiftManagement: 'Shift management', attendancePolicies: 'Attendance policies', leavePolicies: 'Leave policies', holidayCalendar: 'Holiday calendar', payrollConfiguration: 'Payroll configuration', recruitmentConfiguration: 'Recruitment configuration', userInvitations: 'User invitations', rolePermissionManagement: 'Role and permission management', notificationConfiguration: 'Organization notifications', organizationSecurity: 'Organization security', subscriptionBilling: 'Subscription and billing', auditLogs: 'Organization audit history',
};
type SettingsEntry = { name: string; anchor?: string; href?: string; scope?: 'personal' | 'organization'; permission?: string | string[]; module?: string };
const settingsGroups: { name: string; accent: string; entries: SettingsEntry[] }[] = [
  { name: 'General Settings', accent: 'bg-orange-50 text-orange-700 dark:bg-orange-950/30 dark:text-orange-300', entries: [
    { name: 'Profile Settings', scope: 'personal' }, { name: 'Security Settings', scope: 'personal' },
    { name: 'Notifications', scope: 'organization', permission: 'settings.hr.manage' }, { name: 'Connected Apps', scope: 'organization', permission: ['employees.view', 'attendance.view', 'leave.view', 'reports.view'] },
  ] },
  { name: 'Website Settings', accent: 'bg-sky-50 text-sky-700 dark:bg-sky-950/30 dark:text-sky-300', entries: [
    { name: 'Business Settings', anchor: 'business-settings', scope: 'organization', permission: 'settings.organization.view' }, { name: 'SEO Settings', scope: 'organization', permission: 'settings.hr.manage' },
    { name: 'Localization', scope: 'organization', permission: 'settings.hr.manage' }, { name: 'Prefixes', scope: 'organization', permission: 'settings.hr.manage' },
    { name: 'Preferences', scope: 'organization', permission: 'settings.hr.manage' }, { name: 'Appearance', scope: 'personal' },
    { name: 'Language', scope: 'organization', permission: 'settings.hr.manage' }, { name: 'Authentication Settings', scope: 'organization', permission: 'settings.hr.manage' },
    { name: 'AI Settings', scope: 'organization', permission: 'ai.chat', module: 'ai-reporting' },
  ] },
  { name: 'App Settings', accent: 'bg-violet-50 text-violet-700 dark:bg-violet-950/30 dark:text-violet-300', entries: [
    { name: 'Salary Settings', scope: 'organization', permission: 'payroll.manage.salary' }, { name: 'Approval Settings', scope: 'organization', permission: 'settings.hr.manage' },
    { name: 'Leave Type', scope: 'organization', permission: 'leave.manage.types' },
    { name: 'Custom Fields', scope: 'organization', permission: 'employees.update' },
  ] },
  { name: 'System Settings', accent: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300', entries: [
    { name: 'Role and permission management', href: '/settings/roles', scope: 'organization', permission: ['roles.manage', 'settings.roles.manage'] },
    { name: 'Email Settings', href: '/settings/email', scope: 'organization', permission: 'settings.hr.manage' }, { name: 'Email Templates', scope: 'organization', permission: 'settings.hr.manage' },
    { name: 'SMS Settings', scope: 'organization', permission: 'settings.hr.manage' }, { name: 'SMS Templates', scope: 'organization', permission: 'settings.hr.manage' },
    { name: 'OTP', scope: 'organization', permission: 'settings.hr.manage' }, { name: 'GDPR Cookies', scope: 'organization', permission: 'settings.hr.manage' },
    { name: 'Maintenance Mode', scope: 'organization', permission: 'settings.hr.manage' },
  ] },
  { name: 'Financial Settings', accent: 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300', entries: [
    { name: 'Payment Gateways', scope: 'organization', permission: 'subscription.manage' }, { name: 'Tax Rates', scope: 'organization', permission: 'payroll.manage.salary' },
    { name: 'Currencies', scope: 'organization', permission: 'payroll.manage.salary' },
  ] },
];

async function responseData<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : 'Settings request failed.');
  return body as T;
}

export default function SettingsPage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [scope, setScope] = useState<'personal' | 'organization'>('personal');
  const [values, setValues] = useState<SettingsValues>({});
  const [savedValues, setSavedValues] = useState<SettingsValues>({});
  const [password, setPassword] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState('');
  const [securityActivity, setSecurityActivity] = useState<SecurityActivity[]>([]);
  const [lastPasswordChangedAt, setLastPasswordChangedAt] = useState<string | null>(null);
  const [securityActivityError, setSecurityActivityError] = useState('');
  const [sessionBusy, setSessionBusy] = useState(false);
  const [activeGroup, setActiveGroup] = useState('General Settings');
  const [activeSetting, setActiveSetting] = useState('Profile Settings');
  const settingsArea: 'personal' | 'organization' = ['Profile Settings', 'Security Settings'].includes(activeSetting) ? 'personal' : 'organization';
  const hasUnsavedChanges = JSON.stringify(values) !== JSON.stringify(savedValues);
  const isOrgAdmin = user?.role === 'org_admin';
  const isHr = user?.role === 'hr_manager';
  const canManagePayrollSettings = isOrgAdmin || Boolean(user?.permissions.some((permission) => ['payroll.manage.salary', 'settings.payroll.manage'].includes(permission)));
  const canManageAttendanceSettings = isOrgAdmin || Boolean(user?.permissions.some((permission) => ['attendance.manage', 'settings.attendance.manage'].includes(permission)));
  const attendancePolicy = values.attendancePolicy && typeof values.attendancePolicy === 'object' && !Array.isArray(values.attendancePolicy) ? values.attendancePolicy as Record<string, unknown> : {};
  const timeZoneOptions = useMemo(() => {
    const supported = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return ['UTC', ...supported.filter((value) => value !== 'UTC')];
  }, []);
  const allowedOrgFields = useMemo(() => Object.keys(savedValues).filter((key) => key in labels), [savedValues]);
  useEffect(() => { void fetchMe().then((me) => { const anchor = decodeURIComponent(window.location.hash.slice(1)); const entry = settingsGroups.flatMap((group) => group.entries).find((item) => item.anchor === anchor); setUser(me); if (entry) { setActiveSetting(entry.name); setScope(entry.scope ?? 'organization'); } }).catch(() => setError('Please sign in to manage your settings.')); }, []);
  useEffect(() => {
    if (!user) return;
    if (activeSetting === 'Notifications' || activeSetting === 'Connected Apps' || activeSetting === 'Appearance') { setLoading(false); return; }
    let active = true; setLoading(true); setError(''); setMessage('');
    void apiFetch(scope === 'organization' ? '/settings/organization' : '/settings/personal')
      .then((response) => responseData<SettingsValues>(response))
      .then((data) => { if (active) { setValues(data); setSavedValues(data); } })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'Unable to load settings.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [activeSetting, scope, user]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warnBeforeLeave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warnBeforeLeave);
    return () => window.removeEventListener('beforeunload', warnBeforeLeave);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (!user || scope !== 'personal') return;
    let active = true; setSessionsLoading(true); setSessionsError('');
    void apiFetch('/settings/personal/sessions').then((response) => responseData<SessionInfo[]>(response))
      .then((result) => { if (active) setSessions(result); })
      .catch((cause) => { if (active) setSessionsError(cause instanceof Error ? cause.message : 'Unable to load sessions.'); })
      .finally(() => { if (active) setSessionsLoading(false); });
    return () => { active = false; };
  }, [scope, user]);

  useEffect(() => {
    if (!user || settingsArea !== 'personal' || activeSetting !== 'Security Settings') return;
    let active = true;
    setSecurityActivityError('');
    void apiFetch('/settings/personal/security-activity')
      .then((response) => responseData<{ lastPasswordChangedAt: string | null; events: SecurityActivity[] }>(response))
      .then((data) => { if (active) { setSecurityActivity(data.events); setLastPasswordChangedAt(data.lastPasswordChangedAt); } })
      .catch((cause) => { if (active) setSecurityActivityError(cause instanceof Error ? cause.message : 'Unable to load security activity.'); });
    return () => { active = false; };
  }, [activeSetting, settingsArea, user]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError(''); setMessage('');
    try {
      const payload: SettingsValues = {};
      for (const [key, value] of Object.entries(values)) {
        if (key === 'organizationId' || key === 'companyLogoRef') continue;
        if (scope === 'personal' && !['firstName', 'lastName', 'phone', 'currentAddress', 'city', 'state', 'country', 'postalCode'].includes(key)) continue;
        if (scope === 'organization' && isHr && ['companyName', 'companyEmail', 'companyPhone', 'companyWebsite', 'companyCity', 'companyState', 'companyCountry', 'companyPostalCode', 'companyAddress', 'locale'].includes(key)) continue;
        if (scope === 'organization' && isHr && !canManagePayrollSettings && ['timezone', 'currency'].includes(key)) continue;
        payload[key] = value;
      }
      const response = await apiFetch(scope === 'organization' ? '/settings/organization' : '/settings/personal', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const updated = await responseData<SettingsValues>(response); setValues(updated); setSavedValues(updated); setMessage('Settings saved successfully.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save settings.'); }
    finally { setSaving(false); }
  };

  const changePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError(''); setMessage('');
    if (password.newPassword.length < 12 || !/[a-z]/.test(password.newPassword) || !/[A-Z]/.test(password.newPassword) || !/\d/.test(password.newPassword) || !/[^A-Za-z\d]/.test(password.newPassword)) { setError('Use 12 or more characters with lower-case, upper-case, number, and symbol characters.'); return; }
    if (password.newPassword !== password.confirmPassword) { setError('The new password entries do not match.'); return; }
    setSaving(true);
    try { await responseData(await apiFetch('/settings/personal/password', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: password.currentPassword, newPassword: password.newPassword }) })); setPassword({ currentPassword: '', newPassword: '', confirmPassword: '' }); setSessions((current) => current.filter((session) => session.isCurrent)); setMessage('Password changed. Other active sessions have been signed out.'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to change password.'); }
    finally { setSaving(false); }
  };

  const revokeSession = async (session: SessionInfo) => {
    if (!window.confirm(session.isCurrent ? 'Sign out this device now?' : 'Revoke this device session?')) return;
    setSessionBusy(true); setSessionsError('');
    try { await responseData(await apiFetch(`/settings/personal/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' })); if (session.isCurrent) window.location.assign('/login'); else setSessions((current) => current.filter((item) => item.id !== session.id)); }
    catch (cause) { setSessionsError(cause instanceof Error ? cause.message : 'Unable to revoke this session.'); }
    finally { setSessionBusy(false); }
  };

  const revokeOtherSessions = async () => {
    if (!window.confirm('Sign out all other active devices?')) return;
    setSessionBusy(true); setSessionsError('');
    try { const result = await responseData<{ revokedCount: number }>(await apiFetch('/settings/personal/sessions/revoke-others', { method: 'POST' })); setSessions((current) => current.filter((session) => session.isCurrent)); setMessage(`${result.revokedCount} other session${result.revokedCount === 1 ? '' : 's'} signed out.`); }
    catch (cause) { setSessionsError(cause instanceof Error ? cause.message : 'Unable to revoke other sessions.'); }
    finally { setSessionBusy(false); }
  };

  const canSeeSetting = (entry: SettingsEntry) => {
    if (entry.scope === 'personal') return true;
    if (!user || user.role === 'employee') return false;
    if (entry.module && !user.planModules?.includes(entry.module)) return false;
    if (entry.permission === 'ai.chat' && !user.permissions.includes('ai.chat')) return false;
    if (user.role === 'org_admin') return true;
    const required = Array.isArray(entry.permission) ? entry.permission : entry.permission ? [entry.permission] : [];
    return required.length > 0 && required.some((permission) => user.permissions.includes(permission));
  };
  const openSetting = (entry: SettingsEntry) => {
    if (hasUnsavedChanges && !window.confirm('Discard your unsaved settings changes?')) return;
    const group = settingsGroups.find((item) => item.entries.some((candidate) => candidate.name === entry.name));
    if (group) setActiveGroup(group.name);
    setActiveSetting(entry.name);
    if (entry.scope) setScope(entry.scope);
    if (entry.href) { window.location.assign(entry.href); return; }
    if (entry.anchor) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${entry.anchor}`);
      window.setTimeout(() => document.getElementById(entry.anchor!)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    }
  };

  if (!user) return <div className="rounded-xl border border-border bg-card p-8 text-sm text-muted-foreground">{error || 'Checking your account…'}</div>;
  if (user.role === 'platform_admin') return <section className="rounded-2xl border border-border bg-card p-8"><h1 className="text-2xl font-bold">Platform settings</h1><p className="mt-2 text-muted-foreground">Platform-wide configuration is managed in the platform administration area.</p><Link href="/platform/settings" className="mt-4 inline-flex rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Open platform settings</Link></section>;

  const isWebsiteFeature = ['SEO Settings', 'Prefixes', 'Language', 'Localization', 'Preferences', 'Appearance', 'Authentication Settings', 'AI Settings'].includes(activeSetting);
  const isIntegratedFeature = isWebsiteFeature || activeSetting === 'Email Templates';

  const title = activeSetting;
  const sectionDescription = activeSetting === 'Profile Settings' ? 'Manage your profile information.' : activeSetting === 'Security Settings' ? 'Manage your password and signed-in devices.' : activeSetting === 'Notifications' ? 'Choose delivery preferences for supported notifications.' : activeSetting === 'Connected Apps' ? 'Review external services available to connect.' : 'Manage settings for your organization.';
  return <div className="w-full min-w-0 space-y-5">
    <header className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6"><div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-600">Workspace</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Settings</h1><p className="mt-1 text-sm text-muted-foreground">Organization configuration and account preferences in one workspace.</p></div></div></header>
    <section aria-label="Settings categories" className="rounded-xl border border-border bg-card px-3 pt-2 shadow-sm sm:px-5">
      <div role="tablist" aria-label="Settings categories" className="flex gap-1 overflow-x-auto">{settingsGroups.filter((group) => group.entries.some(canSeeSetting)).map((group) => <button key={group.name} type="button" role="tab" aria-selected={activeGroup === group.name} onClick={() => { if (group.name === 'System Settings') setActiveGroup(group.name); else { const first = group.entries.find(canSeeSetting); if (first) openSetting(first); } }} className={`shrink-0 rounded-t-lg px-3 py-3 text-sm font-semibold transition-colors ${activeGroup === group.name ? 'border-b-2 border-orange-500 bg-orange-50 text-orange-800 dark:bg-orange-950/30 dark:text-orange-200' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>{group.name}</button>)}</div>
    </section>
    <div className={activeGroup === 'Website Settings' ? 'grid min-w-0 gap-4 lg:grid-cols-[230px_minmax(0,1fr)]' : 'min-w-0 space-y-4'}>
    {activeGroup === 'Website Settings' ? <aside aria-label={`${activeGroup} navigation`} className="h-fit rounded-xl border border-border bg-card p-3 shadow-sm"><div className="space-y-1">{settingsGroups.find((group) => group.name === activeGroup)?.entries.filter(canSeeSetting).map((entry) => <button key={entry.name} type="button" aria-current={activeSetting === entry.name ? 'page' : undefined} onClick={() => openSetting(entry)} className={`flex w-full items-center rounded-md px-3 py-2.5 text-left text-sm transition-colors ${activeSetting === entry.name ? 'bg-orange-50 font-semibold text-orange-800 dark:bg-orange-950/30 dark:text-orange-200' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>{entry.name}</button>)}</div></aside> : <nav aria-label={`${activeGroup} navigation`} className="flex min-w-0 flex-wrap gap-2 rounded-xl border border-border bg-card p-3 shadow-sm">{settingsGroups.find((group) => group.name === activeGroup)?.entries.filter(canSeeSetting).map((entry) => <button key={entry.name} type="button" aria-current={activeSetting === entry.name ? 'page' : undefined} onClick={() => openSetting(entry)} className={`rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${activeSetting === entry.name ? 'bg-orange-100 font-semibold text-orange-900 dark:bg-orange-950/50 dark:text-orange-200' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>{entry.name}</button>)}</nav>}
    <main className="min-w-0 space-y-5">
    {activeGroup === 'System Settings' ? <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7"><h2 className="text-xl font-semibold">System Settings</h2><p className="mt-1 text-sm text-muted-foreground">Choose a system setting to manage.</p><div className="mt-5 grid gap-3 sm:grid-cols-2">{settingsGroups.find((group) => group.name === activeGroup)?.entries.filter(canSeeSetting).map((entry) => entry.href ? <Link key={entry.name} href={entry.href} className="rounded-xl border border-border p-4 transition-colors hover:bg-muted"><span className="font-semibold">{entry.name}</span><span className="mt-1 block text-sm text-muted-foreground">Open {entry.name.toLowerCase()}</span></Link> : <button key={entry.name} type="button" onClick={() => openSetting(entry)} className="rounded-xl border border-border p-4 text-left transition-colors hover:bg-muted"><span className="font-semibold">{entry.name}</span><span className="mt-1 block text-sm text-muted-foreground">Open {entry.name.toLowerCase()}</span></button>)}</div></section> : <>
    {isIntegratedFeature ? activeSetting === 'AI Settings' ? <AISettingsPanel /> : activeSetting === 'Email Templates' ? <EmailTemplatesPanel /> : activeSetting === 'Appearance' ? <AppearanceSettingsPanel /> : activeSetting === 'Authentication Settings' ? <AuthenticationSettingsPanel /> : activeSetting === 'Localization' ? <LocalizationSettingsPanel canManage={user.role === 'org_admin' || user.permissions.includes('settings.hr.manage')} canManageCurrency={user.role === 'org_admin' || user.permissions.some((permission) => ['payroll.manage.salary', 'settings.payroll.manage'].includes(permission))} /> : activeSetting === 'Preferences' ? <PreferencesSettingsPanel canManage={user.role === 'org_admin' || user.permissions.includes('settings.hr.manage')} /> : <WebsiteSettingsPanel panel={activeSetting as 'SEO Settings' | 'Prefixes' | 'Language'} canManage={user.role === 'org_admin' || user.permissions.includes('settings.hr.manage')} /> : <>
    {activeSetting === 'Connected Apps' && <section id="connected-apps" className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6"><header className="border-b border-border pb-3"><h2 className="text-lg font-semibold">Connected Apps</h2><p className="mt-1 text-sm text-muted-foreground">Connection status reflects integrations configured for this organization.</p></header><div className="grid gap-3 sm:grid-cols-2">{([
      ['Slack', 'Team communication platform with channels for group discussions and direct messaging.'],
      ['Google Calendar', 'A web-based scheduling tool for creating, managing, and sharing events.'],
      ['Gmail', 'Google email service for sending and receiving messages.'],
      ['GitHub', 'A web-based platform for hosting and reviewing code.'],
    ] as const).map(([name, description]) => <article key={name} className="flex min-h-28 items-start gap-3 rounded-xl border border-border bg-muted/50 p-4"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-card text-sm font-bold text-orange-700 shadow-sm">{name === 'Google Calendar' ? '31' : name.slice(0, 1)}</span><div className="min-w-0 flex-1"><h3 className="font-semibold">{name}</h3><p className="mt-1 text-sm text-muted-foreground">{description}</p><p className="mt-3 inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Unavailable · No integration configured</p></div></article>)}</div></section>}
    {activeSetting === 'Notifications' && <NotificationsSettingsPanel />}
    {!['Connected Apps', 'Notifications'].includes(activeSetting) && <>
    <div><h2 className="text-xl font-semibold">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{sectionDescription}</p></div>
    {message && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">{message}</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{error}</p>}
    {loading && !['Connected Apps', 'Notifications'].includes(activeSetting) ? <div aria-busy="true" className="space-y-3 rounded-2xl border border-border bg-card p-6">{[1, 2, 3].map((i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-muted" />)}</div> : (activeSetting === 'Profile Settings' || activeSetting === 'Business Settings') && !['Connected Apps', 'Notifications'].includes(activeSetting) ? <form id={activeSetting === 'Profile Settings' ? 'personal-details' : 'organization-settings'} onSubmit={(e) => void save(e)} className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
      {scope === 'personal' ? <div className="grid gap-4 sm:grid-cols-2">
        <SettingField label="First name"><input required maxLength={100} value={String(values.firstName ?? '')} onChange={(e) => setValues({ ...values, firstName: e.target.value })} /></SettingField>
        <SettingField label="Last name"><input required maxLength={100} value={String(values.lastName ?? '')} onChange={(e) => setValues({ ...values, lastName: e.target.value })} /></SettingField>
        <SettingField label="Email address"><input type="email" disabled value={String(values.email ?? user.email)} /></SettingField>
        <SettingField label="Phone"><input type="tel" maxLength={40} value={String(values.phone ?? '')} onChange={(e) => setValues({ ...values, phone: e.target.value })} /></SettingField>
        <div className="sm:col-span-2"><h3 className="border-t border-border pt-4 font-semibold">Address Information</h3></div>
        {!values.employeeProfileAddressAvailable && <p className="text-xs text-muted-foreground sm:col-span-2">Address details are editable when your account is linked to an active employee profile in this organization.</p>}
        <SettingField label="Address"><input disabled={!values.employeeProfileAddressAvailable} maxLength={1000} value={String(values.currentAddress ?? '')} onChange={(e) => setValues({ ...values, currentAddress: e.target.value })} /></SettingField>
        <SettingField label="Country"><input disabled={!values.employeeProfileAddressAvailable} maxLength={120} value={String(values.country ?? '')} onChange={(e) => setValues({ ...values, country: e.target.value })} /></SettingField>
        <SettingField label="State"><input disabled={!values.employeeProfileAddressAvailable} maxLength={120} value={String(values.state ?? '')} onChange={(e) => setValues({ ...values, state: e.target.value })} /></SettingField>
        <SettingField label="City"><input disabled={!values.employeeProfileAddressAvailable} maxLength={120} value={String(values.city ?? '')} onChange={(e) => setValues({ ...values, city: e.target.value })} /></SettingField>
        <SettingField label="Postal Code"><input disabled={!values.employeeProfileAddressAvailable} maxLength={24} value={String(values.postalCode ?? '')} onChange={(e) => setValues({ ...values, postalCode: e.target.value })} /></SettingField>
        <div className="sm:col-span-2"><p className="mb-1 text-sm font-medium">Profile photo</p><ProfilePhotoUpload userId={user.id} value={typeof values.profilePhoto === 'string' ? values.profilePhoto : null} uploadPath="/settings/personal/photo" removePath="/settings/personal/photo" onChange={(profilePhoto) => { setValues((current) => ({ ...current, profilePhoto })); setSavedValues((current) => ({ ...current, profilePhoto })); }} /></div>
      </div> : <div className="space-y-5">
        <div id="company-profile-settings" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><SettingField label="Organization name"><input required disabled={!isOrgAdmin} maxLength={160} value={String(values.companyName ?? '')} onChange={(e) => setValues({ ...values, companyName: e.target.value })} /></SettingField><SettingField label="Company contact email"><input type="email" disabled={!isOrgAdmin} maxLength={254} value={String(values.companyEmail ?? '')} onChange={(e) => setValues({ ...values, companyEmail: e.target.value })} /></SettingField><SettingField label="Company phone"><input type="tel" disabled={!isOrgAdmin} maxLength={40} value={String(values.companyPhone ?? '')} onChange={(e) => setValues({ ...values, companyPhone: e.target.value })} /></SettingField><SettingField label="Website"><input type="url" disabled={!isOrgAdmin} maxLength={300} value={String(values.companyWebsite ?? '')} onChange={(e) => setValues({ ...values, companyWebsite: e.target.value })} /></SettingField><SettingField label="City"><input disabled={!isOrgAdmin} maxLength={100} value={String(values.companyCity ?? '')} onChange={(e) => setValues({ ...values, companyCity: e.target.value })} /></SettingField><SettingField label="State / province"><input disabled={!isOrgAdmin} maxLength={100} value={String(values.companyState ?? '')} onChange={(e) => setValues({ ...values, companyState: e.target.value })} /></SettingField><SettingField label="Country"><input disabled={!isOrgAdmin} maxLength={100} value={String(values.companyCountry ?? '')} onChange={(e) => setValues({ ...values, companyCountry: e.target.value })} /></SettingField><SettingField label="Postal / PIN code"><input disabled={!isOrgAdmin} maxLength={20} value={String(values.companyPostalCode ?? '')} onChange={(e) => setValues({ ...values, companyPostalCode: e.target.value })} /></SettingField><SettingField label="Time zone"><input list="organization-time-zones" disabled={!canManagePayrollSettings} maxLength={80} value={String(values.timezone ?? 'Asia/Kolkata')} onChange={(e) => setValues({ ...values, timezone: e.target.value })} /><datalist id="organization-time-zones">{timeZoneOptions.map((zone) => <option key={zone} value={zone} />)}</datalist></SettingField>{'currency' in values && <SettingField label="Payroll currency"><select disabled={!canManagePayrollSettings} value={String(values.currency ?? 'INR')} onChange={(e) => setValues({ ...values, currency: e.target.value })}>{COMMON_CURRENCIES.map(({ code, symbol, name }) => <option key={code} value={code}>{symbol ?? code} — {name}</option>)}</select></SettingField>}<label className="text-sm font-medium sm:col-span-2 lg:col-span-3">Company address<textarea disabled={!isOrgAdmin} maxLength={500} rows={2} value={String(values.companyAddress ?? '')} onChange={(e) => setValues({ ...values, companyAddress: e.target.value })} className="mt-1.5 w-full rounded-lg border border-border bg-background p-3 disabled:opacity-60" /></label><div className="sm:col-span-2 lg:col-span-3"><p className="mb-2 text-sm font-medium">Company logo</p><ProfilePhotoUpload value={typeof values.companyLogoRef === 'string' ? values.companyLogoRef : null} previewPath="/settings/organization/logo" resourceLabel="Company logo" uploadPath="/settings/organization/logo" removePath="/settings/organization/logo" disabled={!isOrgAdmin} onChange={(companyLogoRef) => { setValues((current) => ({ ...current, companyLogoRef })); setSavedValues((current) => ({ ...current, companyLogoRef })); }} /></div></div>
        <div id="organization-controls"><h3 className="font-semibold">{isOrgAdmin ? 'Organization configuration' : 'Assigned HR configuration'}</h3><p className="mt-1 text-sm text-muted-foreground">Only settings returned by your authorized API scope are shown.</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{allowedOrgFields.map((key) => <label key={key} className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm"><span>{labels[key]}</span><input type="checkbox" checked={Boolean(values[key])} disabled={!isOrgAdmin && !hrFieldAllowed(key, user.permissions)} onChange={(e) => setValues({ ...values, [key]: e.target.checked })} className="h-4 w-4 accent-blue-600" /></label>)}</div></div>
        {canManageAttendanceSettings && <section className="rounded-xl border border-border p-4"><h3 className="font-semibold">Attendance evidence policy</h3><p className="mt-1 text-sm text-muted-foreground">Office coordinates and radius are managed under Locations. Server-side checks apply when geofencing is enabled.</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{([
          ['geofenceRequired', 'Require an in-radius office location for every punch'],
          ['allowAdminQuickPunchWithReason', 'Allow Admin/HR quick punches with a required audit reason'],
          ['allowImageUploadFallback', 'Allow image upload when camera capture is unavailable'],
        ] as const).map(([key, label]) => <label key={key} className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm"><span>{label}</span><input type="checkbox" checked={attendancePolicy[key] === true} onChange={(event) => setValues({ ...values, attendancePolicy: { ...attendancePolicy, [key]: event.target.checked } })} className="h-4 w-4 accent-blue-600" /></label>)}</div><label className="mt-3 block max-w-sm text-sm font-medium">Maximum accepted GPS accuracy (metres)<input type="number" min={1} max={10000} value={String(attendancePolicy.maxGpsAccuracyMeters ?? 200)} onChange={(event) => setValues({ ...values, attendancePolicy: { ...attendancePolicy, maxGpsAccuracyMeters: Number(event.target.value) } })} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3" /></label></section>}
      </div>}
      <div className="flex justify-end gap-3 border-t border-border pt-4"><button type="button" onClick={() => setValues(savedValues)} className="rounded-xl border border-border px-4 py-2.5 text-sm">Cancel</button><button disabled={saving} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save changes'}</button></div>
    </form> : null}
    {settingsArea === 'personal' && activeSetting === 'Security Settings' && <section className="divide-y divide-border rounded-2xl border border-border bg-card px-5 shadow-sm sm:px-7"><SecurityStatusRow title="Two Factor Authentication" detail="Additional login verification" status="Unavailable · No two-factor authentication provider is configured."/><SecurityStatusRow title="Google Authentication" detail="Sign in with Google" status="Unavailable · Google authentication is not configured."/><SecurityStatusRow title="Phone Number Verification" detail={String(values.phone || 'No phone number is associated with this account.')} status="Unavailable · Phone verification is not configured."/><SecurityStatusRow title="Email Verification" detail={String(values.email ?? user.email)} status={values.emailVerified === true ? 'Verified' : 'Not verified'} good={values.emailVerified === true}/><div className="py-4"><form id="password-security" onSubmit={(e) => void changePassword(e)} className="space-y-4"><div><h2 className="font-semibold">Password</h2><p className="mt-1 text-sm text-muted-foreground">Use at least 12 characters with lower-case, upper-case, a number, and a symbol.</p><p className="mt-1 text-xs text-muted-foreground">Last changed: {lastPasswordChangedAt ? new Date(lastPasswordChangedAt).toLocaleString() : 'No password change event is recorded.'}</p></div><div className="grid gap-4 sm:grid-cols-3"><SettingField label="Current password"><input type="password" autoComplete="current-password" required value={password.currentPassword} onChange={(e) => setPassword({ ...password, currentPassword: e.target.value })} /></SettingField><SettingField label="New password"><input type="password" autoComplete="new-password" minLength={12} required value={password.newPassword} onChange={(e) => setPassword({ ...password, newPassword: e.target.value })} /></SettingField><SettingField label="Confirm new password"><input type="password" autoComplete="new-password" minLength={12} required value={password.confirmPassword} onChange={(e) => setPassword({ ...password, confirmPassword: e.target.value })} /></SettingField></div><div className="flex justify-end"><button disabled={saving} className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : 'Change password'}</button></div></form></div><div className="py-4"><h2 className="font-semibold">Device Management</h2><p className="mt-1 text-sm text-muted-foreground">Manage current signed-in devices and sessions.</p></div><div className="py-4"><h2 className="font-semibold">Account Activity</h2><p className="mt-1 text-sm text-muted-foreground">Security events recorded for this account.</p>{securityActivityError && <p role="alert" className="mt-2 rounded-lg bg-red-50 p-3 text-sm text-red-800">{securityActivityError}</p>}{securityActivity.length ? <ul className="mt-2 divide-y divide-border">{securityActivity.map((event) => <li key={event.id} className="py-3"><p className="text-sm font-medium">{event.action.replace(/[._]/g, ' ')}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(event.createdAt).toLocaleString()} · {event.ipAddress || 'IP not recorded'} · {event.userAgent || 'device not recorded'}</p></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">No security activity records are available.</p>}</div><SecurityStatusRow title="Deactivate Account" detail="Account deactivation is not available from this settings page." status="Unavailable"/><SecurityStatusRow title="Delete Account" detail="Account deletion requires a platform-managed process." status="Unavailable"/></section>}
    {settingsArea === 'personal' && activeSetting === 'Security Settings' && <div className="space-y-4"><section id="active-sessions" className="space-y-3 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Device Management</h2><p className="mt-1 text-sm text-muted-foreground">Manage active sessions associated with this account.</p></div><button type="button" disabled={sessionBusy || !sessions.some((session) => !session.isCurrent)} onClick={() => void revokeOtherSessions()} className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Sign out other devices</button></div>{sessionsError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{sessionsError}</p>}{sessionsLoading ? <div aria-busy="true" className="h-24 animate-pulse rounded-lg bg-muted" /> : sessions.length ? <ul className="divide-y divide-border">{sessions.map((session) => <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="break-all text-sm font-medium">{session.userAgent || 'Unknown browser or device'} {session.isCurrent && <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">This device</span>}</p><p className="mt-1 text-xs text-muted-foreground">Signed in {new Date(session.createdAt).toLocaleString()} · IP {session.ipAddress || 'not recorded'} · expires {new Date(session.expiresAt).toLocaleDateString()}</p></div><button type="button" disabled={sessionBusy} onClick={() => void revokeSession(session)} className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-50">{session.isCurrent ? 'Sign out' : 'Revoke'}</button></li>)}</ul> : <p className="py-2 text-sm text-muted-foreground">No active sessions were found.</p>}</section></div>}
    </>}
    </>}
    </>}
    </main>
    </div>
  </div>;
}

function hrFieldAllowed(key: string, permissions: string[]) {
  const required: Record<string, string[]> = { workSchedules: ['attendance.manage', 'settings.attendance.manage'], shiftManagement: ['attendance.manage', 'settings.attendance.manage'], attendancePolicies: ['attendance.manage', 'settings.attendance.manage'], leavePolicies: ['leave.manage', 'settings.leave.manage'], holidayCalendar: ['leave.manage', 'settings.leave.manage'], payrollConfiguration: ['payroll.manage.salary', 'settings.payroll.manage'], recruitmentConfiguration: ['recruitment.manage.job-openings', 'settings.hr.manage'] };
  return required[key]?.some((permission) => permissions.includes(permission)) ?? true;
}

function SettingField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm font-medium">{label}<div className="mt-1.5 [&>input]:h-10 [&>input]:w-full [&>input]:rounded-lg [&>input]:border [&>input]:border-border [&>input]:bg-background [&>input]:px-3 [&>input]:text-sm [&>input]:outline-none [&>input]:focus:ring-2 [&>input]:focus:ring-blue-500 [&>input:disabled]:cursor-not-allowed [&>input:disabled]:opacity-60">{children}</div></label>;
}

function SecurityStatusRow({ title, detail, status, good = false }: { title: string; detail: string; status: string; good?: boolean }) {
  if (title === 'Two Factor Authentication') return <MfaSettingsPanel />;
  return <div className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="min-w-0"><h2 className="font-semibold">{title}</h2><p className="mt-1 break-words text-sm text-muted-foreground">{detail}</p></div><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${good ? 'bg-emerald-100 text-emerald-800' : 'bg-muted text-muted-foreground'}`}>{status}</span></div>;
}
