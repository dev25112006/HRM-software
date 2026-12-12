'use client';

import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/http';
import { AuthUser, fetchMe } from '@/lib/auth';
import { useTheme, type ThemeMode } from '@/app/theme-provider';
import { DepartmentManagement } from './department-management';
import { ShiftManagement } from '@/components/attendance/ShiftManagement';
import { AttendancePolicySettings } from '@/components/attendance/AttendancePolicySettings';
import { HolidayManagement } from './HolidayManagement';
import { ProfilePhotoUpload } from '@/components/ProfilePhotoUpload';
import { COMMON_CURRENCIES } from '@/lib/currency';

type SettingsValues = Record<string, string | boolean | null | undefined>;
type SessionInfo = { id: string; ipAddress: string | null; userAgent: string | null; createdAt: string; expiresAt: string; isCurrent: boolean };
const labels: Record<string, string> = {
  branchManagement: 'Branch management', departmentManagement: 'Department management', designationManagement: 'Designation management', employeeConfiguration: 'Employee configuration', workSchedules: 'Work schedules', shiftManagement: 'Shift management', attendancePolicies: 'Attendance policies', leavePolicies: 'Leave policies', holidayCalendar: 'Holiday calendar', payrollConfiguration: 'Payroll configuration', recruitmentConfiguration: 'Recruitment configuration', userInvitations: 'User invitations', rolePermissionManagement: 'Role and permission management', notificationConfiguration: 'Organization notifications', organizationSecurity: 'Organization security', subscriptionBilling: 'Subscription and billing', auditLogs: 'Organization audit history',
};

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
  const [sessionBusy, setSessionBusy] = useState(false);
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const isOrgAdmin = user?.role === 'org_admin';
  const isHr = user?.role === 'hr_manager';
  const isEmployee = user?.role === 'employee';
  const canManagePayrollSettings = isOrgAdmin || Boolean(user?.permissions.some((permission) => ['payroll.manage.salary', 'settings.payroll.manage'].includes(permission)));
  const timeZoneOptions = useMemo(() => {
    const supported = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return ['UTC', ...supported.filter((value) => value !== 'UTC')];
  }, []);
  const allowedOrgFields = useMemo(() => Object.keys(savedValues).filter((key) => key in labels), [savedValues]);
  const connectedModules = useMemo(() => {
    if (!user) return [];
    const modules = [
      { label: 'Employees', detail: 'Employee records, departments, and reporting assignments.', href: '/employees', permission: 'employees.view' },
      { label: 'Attendance', detail: 'Organization attendance activity and corrections.', href: '/attendance', permission: 'attendance.view' },
      { label: 'Leave', detail: 'Leave requests, approvals, and configured leave types.', href: '/leave', permission: 'leave.view' },
      { label: 'Payroll', detail: 'Payroll records under the existing payroll permissions.', href: '/payroll', permission: 'payroll.view' },
      { label: 'Recruitment', detail: 'Job openings and candidate workflow.', href: '/recruitment', permission: 'recruitment.view.dashboard' },
      { label: 'Reports', detail: 'Organization reports available to your role.', href: '/reports', permission: 'reports.view' },
      { label: 'Documents', detail: 'Employee document requirements and reviews.', href: '/documents', permission: 'documents.view' },
      { label: 'Roles and permissions', detail: 'Existing organization RBAC management.', href: '/settings/roles', permission: 'roles.manage' },
      { label: 'Onboarding & offboarding', detail: 'Employee lifecycle workflows and clearances.', href: '/lifecycle', permission: 'lifecycle.view', module: 'onboarding-offboarding' },
      { label: 'Engagement & culture', detail: 'Company announcements, celebrations, and birthdays.', href: '/engagement', permission: 'engagement.view', module: 'employee-engagement' },
    ];
    return modules.filter((item) => (!item.module || user.planModules?.includes(item.module)) && (isOrgAdmin || user.permissions.includes(item.permission) || (item.permission === 'roles.manage' && user.permissions.includes('settings.roles.manage'))));
  }, [user, isOrgAdmin]);

  useEffect(() => { void fetchMe().then((me) => { setUser(me); setScope(me.role === 'employee' ? 'personal' : me.role === 'hr_manager' ? 'organization' : 'personal'); }).catch(() => setError('Please sign in to manage your settings.')); }, []);
  useEffect(() => {
    if (!user) return;
    let active = true; setLoading(true); setError(''); setMessage('');
    void apiFetch(scope === 'organization' ? '/settings/organization' : '/settings/personal')
      .then((response) => responseData<SettingsValues>(response))
      .then((data) => { if (active) { setValues(data); setSavedValues(data); } })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'Unable to load settings.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [scope, user]);

  useEffect(() => {
    if (!user || scope !== 'personal') return;
    let active = true; setSessionsLoading(true); setSessionsError('');
    void apiFetch('/settings/personal/sessions').then((response) => responseData<SessionInfo[]>(response))
      .then((result) => { if (active) setSessions(result); })
      .catch((cause) => { if (active) setSessionsError(cause instanceof Error ? cause.message : 'Unable to load sessions.'); })
      .finally(() => { if (active) setSessionsLoading(false); });
    return () => { active = false; };
  }, [scope, user]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError(''); setMessage('');
    try {
      const payload: SettingsValues = {};
      for (const [key, value] of Object.entries(values)) {
        if (key === 'organizationId' || key === 'companyLogoRef') continue;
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

  if (!user) return <div className="rounded-xl border border-border bg-card p-8 text-sm text-muted-foreground">{error || 'Checking your accountâ€¦'}</div>;
  if (user.role === 'platform_admin') return <section className="rounded-2xl border border-border bg-card p-8"><h1 className="text-2xl font-bold">Platform settings</h1><p className="mt-2 text-muted-foreground">Platform-wide configuration is managed in the platform administration area.</p><Link href="/platform/settings" className="mt-4 inline-flex rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Open platform settings</Link></section>;

  const title = scope === 'personal' ? 'Personal settings' : isOrgAdmin ? 'Organization settings' : 'HR settings';
  const sectionDescription = scope === 'personal' ? 'Manage your profile and personal preferences.' : isOrgAdmin ? 'Manage configuration for your organization.' : 'Manage HR operations only where your role has an assigned permission.';
  return <div className="w-full min-w-0 space-y-6">
    <header><h1 className="text-2xl font-bold tracking-tight">Settings</h1><p className="mt-1 text-sm text-muted-foreground">Your available settings depend on your organization role and permissions.</p></header>
    {(isOrgAdmin || isHr) && <Link href="/settings/account-access" className="inline-flex rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium hover:bg-muted">Manage employee account access</Link>}
    {(isOrgAdmin || (isHr && user.permissions.includes('settings.hr.manage'))) && <Link href="/settings/email" className="ml-2 inline-flex rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium hover:bg-muted">Email management</Link>}
    <div className="flex flex-wrap gap-2 border-b border-border pb-3" role="tablist" aria-label="Settings scope">
      <button role="tab" aria-selected={scope === 'personal'} onClick={() => setScope('personal')} className={`rounded-lg px-4 py-2 text-sm font-medium ${scope === 'personal' ? 'bg-blue-600 text-white' : 'border border-border hover:bg-muted'}`}>My profile & security</button>
      {(isOrgAdmin || isHr) && <button role="tab" aria-selected={scope === 'organization'} onClick={() => setScope('organization')} className={`rounded-lg px-4 py-2 text-sm font-medium ${scope === 'organization' ? 'bg-blue-600 text-white' : 'border border-border hover:bg-muted'}`}>{isOrgAdmin ? 'Organization' : 'HR operations'}</button>}
    </div>
    {scope === 'organization' && <><nav aria-label="Organization settings categories" className="flex flex-wrap gap-2 text-sm"><a href="#organization-settings" className="rounded-full border border-border px-3 py-1.5 text-muted-foreground hover:bg-muted">Company and regional settings</a><a href="#organization-controls" className="rounded-full border border-border px-3 py-1.5 text-muted-foreground hover:bg-muted">Authorized configuration</a><a href="#department-management" className="rounded-full border border-border px-3 py-1.5 text-muted-foreground hover:bg-muted">Department management</a><a href="#connected-hr-modules" className="rounded-full border border-border px-3 py-1.5 text-muted-foreground hover:bg-muted">Connected HR modules</a></nav><section id="connected-hr-modules" className="space-y-3 rounded-2xl border border-border bg-card p-5"><div><h3 className="font-semibold">Connected HR modules</h3><p className="mt-1 text-sm text-muted-foreground">Open the existing organization-scoped modules. Each module enforces its own permission checks.</p></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{connectedModules.map((item) => <Link key={item.href} href={item.href} className="rounded-xl border border-border p-4 transition-colors hover:bg-muted"><span className="font-medium">{item.label}</span><span className="mt-1 block text-xs text-muted-foreground">{item.detail}</span><span className="mt-3 block text-xs font-semibold text-amber-600">Open module</span></Link>)}</div>{!connectedModules.length && <p className="text-sm text-muted-foreground">No connected modules are available to this account.</p>}</section></>}
    {scope === 'personal' && <nav aria-label="Personal settings navigation" className="flex flex-wrap gap-2 text-sm">{[['personal-details', 'Personal details'], ['password-security', 'Password'], ['active-sessions', 'Devices'], ['appearance-preferences', 'Appearance'], ['integration-status', 'Notifications and calendar']].map(([id, label]) => <a key={id} href={`#${id}`} className="rounded-full border border-border px-3 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">{label}</a>)}</nav>}
    <div><h2 className="text-xl font-semibold">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{sectionDescription}</p></div>
    {message && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">{message}</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{error}</p>}
    {loading ? <div className="space-y-3 rounded-2xl border border-border bg-card p-6">{[1, 2, 3].map((i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-muted" />)}</div> : <form id={scope === 'personal' ? 'personal-details' : 'organization-settings'} onSubmit={(e) => void save(e)} className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
      {scope === 'personal' ? <div className="grid gap-4 sm:grid-cols-2">
        <SettingField label="First name"><input required maxLength={100} value={String(values.firstName ?? '')} onChange={(e) => setValues({ ...values, firstName: e.target.value })} /></SettingField>
        <SettingField label="Last name"><input required maxLength={100} value={String(values.lastName ?? '')} onChange={(e) => setValues({ ...values, lastName: e.target.value })} /></SettingField>
        <SettingField label="Phone"><input type="tel" maxLength={40} value={String(values.phone ?? '')} onChange={(e) => setValues({ ...values, phone: e.target.value })} /></SettingField>
        <SettingField label="Time zone"><input maxLength={80} value={String(values.timeZone ?? 'UTC')} onChange={(e) => setValues({ ...values, timeZone: e.target.value })} /></SettingField>
        <div className="sm:col-span-2"><p className="mb-1 text-sm font-medium">Profile photo</p><ProfilePhotoUpload userId={user.id} value={typeof values.profilePhoto === 'string' ? values.profilePhoto : null} uploadPath="/settings/personal/photo" removePath="/settings/personal/photo" onChange={(profilePhoto) => setValues((current) => ({ ...current, profilePhoto }))} /></div>
      </div> : <div className="space-y-5">
        <div id="company-profile-settings" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><SettingField label="Organization name"><input required disabled={!isOrgAdmin} maxLength={160} value={String(values.companyName ?? '')} onChange={(e) => setValues({ ...values, companyName: e.target.value })} /></SettingField><SettingField label="Company contact email"><input type="email" disabled={!isOrgAdmin} maxLength={254} value={String(values.companyEmail ?? '')} onChange={(e) => setValues({ ...values, companyEmail: e.target.value })} /></SettingField><SettingField label="Company phone"><input type="tel" disabled={!isOrgAdmin} maxLength={40} value={String(values.companyPhone ?? '')} onChange={(e) => setValues({ ...values, companyPhone: e.target.value })} /></SettingField><SettingField label="Website"><input type="url" disabled={!isOrgAdmin} maxLength={300} value={String(values.companyWebsite ?? '')} onChange={(e) => setValues({ ...values, companyWebsite: e.target.value })} /></SettingField><SettingField label="City"><input disabled={!isOrgAdmin} maxLength={100} value={String(values.companyCity ?? '')} onChange={(e) => setValues({ ...values, companyCity: e.target.value })} /></SettingField><SettingField label="State / province"><input disabled={!isOrgAdmin} maxLength={100} value={String(values.companyState ?? '')} onChange={(e) => setValues({ ...values, companyState: e.target.value })} /></SettingField><SettingField label="Country"><input disabled={!isOrgAdmin} maxLength={100} value={String(values.companyCountry ?? '')} onChange={(e) => setValues({ ...values, companyCountry: e.target.value })} /></SettingField><SettingField label="Postal / PIN code"><input disabled={!isOrgAdmin} maxLength={20} value={String(values.companyPostalCode ?? '')} onChange={(e) => setValues({ ...values, companyPostalCode: e.target.value })} /></SettingField><SettingField label="Time zone"><input list="organization-time-zones" disabled={!canManagePayrollSettings} maxLength={80} value={String(values.timezone ?? 'UTC')} onChange={(e) => setValues({ ...values, timezone: e.target.value })} /><datalist id="organization-time-zones">{timeZoneOptions.map((zone) => <option key={zone} value={zone} />)}</datalist></SettingField>{'currency' in values && <SettingField label="Payroll currency"><select disabled={!canManagePayrollSettings} value={String(values.currency ?? 'USD')} onChange={(e) => setValues({ ...values, currency: e.target.value })}>{COMMON_CURRENCIES.map(({ code, symbol, name }) => <option key={code} value={code}>{symbol ?? code} — {name}</option>)}</select></SettingField>}<label className="text-sm font-medium sm:col-span-2 lg:col-span-3">Company address<textarea disabled={!isOrgAdmin} maxLength={500} rows={2} value={String(values.companyAddress ?? '')} onChange={(e) => setValues({ ...values, companyAddress: e.target.value })} className="mt-1.5 w-full rounded-lg border border-border bg-background p-3 disabled:opacity-60" /></label><div className="sm:col-span-2 lg:col-span-3"><p className="mb-2 text-sm font-medium">Company logo</p><ProfilePhotoUpload value={typeof values.companyLogoRef === 'string' ? values.companyLogoRef : null} previewPath="/settings/organization/logo" resourceLabel="Company logo" uploadPath="/settings/organization/logo" removePath="/settings/organization/logo" disabled={!isOrgAdmin} onChange={(companyLogoRef) => { setValues((current) => ({ ...current, companyLogoRef })); setSavedValues((current) => ({ ...current, companyLogoRef })); }} /></div></div>
        <div id="organization-controls"><h3 className="font-semibold">{isOrgAdmin ? 'Organization configuration' : 'Assigned HR configuration'}</h3><p className="mt-1 text-sm text-muted-foreground">Only settings returned by your authorized API scope are shown.</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{allowedOrgFields.map((key) => <label key={key} className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm"><span>{labels[key]}</span><input type="checkbox" checked={Boolean(values[key])} disabled={!isOrgAdmin && !hrFieldAllowed(key, user.permissions)} onChange={(e) => setValues({ ...values, [key]: e.target.checked })} className="h-4 w-4 accent-blue-600" /></label>)}</div></div>
      </div>}
      <div className="flex justify-end gap-3 border-t border-border pt-4"><button type="button" onClick={() => setValues(savedValues)} className="rounded-xl border border-border px-4 py-2.5 text-sm">Cancel</button><button disabled={saving} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Savingâ€¦' : 'Save changes'}</button></div>
    </form>}
    {scope === 'organization' && (isOrgAdmin || isHr) && <DepartmentManagement />}
    {scope === 'organization' && user && (isOrgAdmin || user.permissions.some((permission) => ['leave.manage.types', 'leave.manage'].includes(permission))) && <HolidayManagement />}
    {scope === 'organization' && (isOrgAdmin || user.permissions.includes('attendance.manage')) && <ShiftManagement />}
    {scope === 'organization' && (isOrgAdmin || user.permissions.some((permission) => ['attendance.manage', 'settings.attendance.manage'].includes(permission))) && <AttendancePolicySettings />}
    {scope === 'organization' && (isOrgAdmin || user.permissions.includes('roles.manage') || user.permissions.includes('settings.roles.manage')) && <Link href="/settings/roles" className="inline-flex rounded-xl border border-border bg-card px-4 py-3 text-sm font-semibold hover:bg-muted">Manage organization roles and permissions â†’</Link>}
    {scope === 'personal' && <form id="password-security" onSubmit={(e) => void changePassword(e)} className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7"><div><h2 className="text-lg font-semibold">Password and security</h2><p className="mt-1 text-sm text-muted-foreground">Use at least 12 characters, including lower-case, upper-case, number, and symbol characters.</p></div><div className="grid gap-4 sm:grid-cols-3"><SettingField label="Current password"><input type="password" autoComplete="current-password" required value={password.currentPassword} onChange={(e) => setPassword({ ...password, currentPassword: e.target.value })} /></SettingField><SettingField label="New password"><input type="password" autoComplete="new-password" minLength={12} required value={password.newPassword} onChange={(e) => setPassword({ ...password, newPassword: e.target.value })} /></SettingField><SettingField label="Confirm new password"><input type="password" autoComplete="new-password" minLength={12} required value={password.confirmPassword} onChange={(e) => setPassword({ ...password, confirmPassword: e.target.value })} /></SettingField></div><div className="flex justify-end"><button disabled={saving} className="rounded-xl border border-border px-5 py-2.5 text-sm font-semibold disabled:opacity-60">{saving ? 'Savingâ€¦' : 'Change password'}</button></div></form>}
    {isEmployee && <p className="text-xs text-muted-foreground">Organization policy, payroll, permissions, and other employeesâ€™ settings are not available from your employee account.</p>}
    {scope === 'personal' && <>
      <section id="appearance-preferences" className="rounded-2xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Appearance</h2><p className="mt-1 text-sm text-muted-foreground">Theme preference is saved in this browser and follows your system setting when selected.</p><label className="mt-4 block max-w-sm text-sm font-medium">Theme<select value={themeMode} onChange={(event) => setThemeMode(event.target.value as ThemeMode)} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label></section>
      <section id="active-sessions" className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Active sessions and devices</h2><p className="mt-1 text-sm text-muted-foreground">Login time and device details from active server sessions. Last activity time is not recorded.</p></div><button type="button" disabled={sessionBusy || !sessions.some((session) => !session.isCurrent)} onClick={() => void revokeOtherSessions()} className="rounded-lg border border-border px-3 py-2 text-sm font-semibold disabled:opacity-50">Sign out other devices</button></div>{sessionsError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{sessionsError}</p>}{sessionsLoading ? <div aria-busy="true" className="h-24 animate-pulse rounded-lg bg-muted" /> : sessions.length ? <ul className="divide-y divide-border">{sessions.map((session) => <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="min-w-0"><p className="break-all text-sm font-medium">{session.userAgent || 'Unknown browser or device'} {session.isCurrent && <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">This device</span>}</p><p className="mt-1 text-xs text-muted-foreground">Signed in {new Date(session.createdAt).toLocaleString()} Â· IP {session.ipAddress || 'not recorded'} Â· expires {new Date(session.expiresAt).toLocaleDateString()}</p></div><button type="button" disabled={sessionBusy} onClick={() => void revokeSession(session)} className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-50">{session.isCurrent ? 'Sign out' : 'Revoke'}</button></li>)}</ul> : <p className="py-4 text-sm text-muted-foreground">No active sessions were found.</p>}</section>
      <section id="integration-status" className="grid gap-4 lg:grid-cols-2"><article className="rounded-2xl border border-border bg-card p-5"><h2 className="font-semibold">Two-factor authentication</h2><p className="mt-2 text-sm text-muted-foreground">Authenticator setup, recovery codes, and verification are not implemented in this deployment. Two-factor authentication is not enabled.</p></article><article className="rounded-2xl border border-border bg-card p-5"><h2 className="font-semibold">Notifications</h2><p className="mt-2 text-sm text-muted-foreground">Personal notification preferences are unavailable because no preference store or delivery channels are configured.</p></article><article className="rounded-2xl border border-border bg-card p-5 lg:col-span-2"><h2 className="font-semibold">Calendar and connected apps</h2><p className="mt-2 text-sm text-muted-foreground">No Google or Microsoft calendar OAuth integration is configured. No calendars are connected.</p></article></section>
    </>}
  </div>;
}

function hrFieldAllowed(key: string, permissions: string[]) {
  const required: Record<string, string[]> = { workSchedules: ['attendance.manage', 'settings.attendance.manage'], shiftManagement: ['attendance.manage', 'settings.attendance.manage'], attendancePolicies: ['attendance.manage', 'settings.attendance.manage'], leavePolicies: ['leave.manage', 'settings.leave.manage'], holidayCalendar: ['leave.manage', 'settings.leave.manage'], payrollConfiguration: ['payroll.manage.salary', 'settings.payroll.manage'], recruitmentConfiguration: ['recruitment.manage.job-openings', 'settings.hr.manage'] };
  return required[key]?.some((permission) => permissions.includes(permission)) ?? true;
}

function SettingField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm font-medium">{label}<div className="mt-1.5 [&>input]:h-10 [&>input]:w-full [&>input]:rounded-lg [&>input]:border [&>input]:border-border [&>input]:bg-background [&>input]:px-3 [&>input]:text-sm [&>input]:outline-none [&>input]:focus:ring-2 [&>input]:focus:ring-blue-500 [&>input:disabled]:cursor-not-allowed [&>input:disabled]:opacity-60">{children}</div></label>;
}
