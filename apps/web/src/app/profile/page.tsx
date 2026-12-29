'use client';

import { formatCurrency } from '@/lib/currency';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/http';
import { ProfilePhotoUpload } from '@/components/ProfilePhotoUpload';
import { fetchMe, type AuthUser } from '@/lib/auth';
import { fetchEmployeePayrollProfile, type EmployeePayrollProfile } from '@/lib/payroll';

type PersonalSettings = {
  firstName: string;
  lastName: string;
  phone: string;
  timeZone: string;
  locale: string;
  profilePhoto: string | null;
};
type EmployeeDetails = {
  id: string;
  organizationId: string;
  employeeId: string;
  hireDate: string;
  employmentType: string;
  employmentStatus: string;
  dateOfBirth: string | null;
  gender: string | null;
  nationality: string | null;
  department: { name: string } | null;
  designation: { name: string } | null;
  branch: { name: string; city: string | null } | null;
  manager: { employeeId: string; user: { firstName: string; lastName: string } } | null;
  organization: { id: string; name: string };
  workShift: { id: string; name: string } | null;
  profileDetails: {
    personalEmail: string | null; alternatePhone: string | null; maritalStatus: string | null; bloodGroup: string | null;
    currentAddress: string | null; permanentAddress: string | null; city: string | null; state: string | null;
    country: string | null; postalCode: string | null; emergencyContactName: string | null;
    emergencyContactRelationship: string | null; emergencyContactPhone: string | null; emergencyContactEmail: string | null;
    probationEndDate: string | null; confirmationDate: string | null; workLocation: string | null;
    businessUnit: string | null; team: string | null; costCenter: string | null; employeeCategory: string | null;
    noticePeriodDays: number | null; contractStartDate: string | null; contractEndDate: string | null;
    exitDate: string | null; exitReason: string | null;
  } | null;
};
type Draft = Pick<PersonalSettings, 'firstName' | 'lastName' | 'phone'>;

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = Array.isArray(body.message) ? body.message.join(', ') : typeof body.message === 'string' ? body.message : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return body as T;
}

export default function ProfilePage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [personal, setPersonal] = useState<PersonalSettings | null>(null);
  const [employment, setEmployment] = useState<EmployeeDetails | null>(null);
  const [payroll, setPayroll] = useState<EmployeePayrollProfile | null>(null);
  const [payrollError, setPayrollError] = useState('');
  const [draft, setDraft] = useState<Draft>({ firstName: '', lastName: '', phone: '' });
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [currentUser, settings] = await Promise.all([
        fetchMe(),
        apiFetch('/settings/personal').then(readJson<PersonalSettings>),
      ]);
      const employeeResponse = await apiFetch('/employees/me');
      const employee = employeeResponse.status === 404 ? null : await readJson<EmployeeDetails>(employeeResponse);
      setUser(currentUser);
      setPersonal(settings);
      setEmployment(employee);
      if (employee && currentUser.permissions.includes('payroll.view')) {
        try {
          setPayroll(await fetchEmployeePayrollProfile(employee.id));
          setPayrollError('');
        } catch (cause) {
          setPayrollError(cause instanceof Error ? cause.message : 'Unable to load payroll information.');
        }
      } else {
        setPayroll(null);
      }
      setDraft({
        firstName: settings.firstName,
        lastName: settings.lastName,
        phone: settings.phone ?? '',
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load your profile.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft.firstName.trim() || !draft.lastName.trim()) {
      setError('First name and last name are required.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const updated = await readJson<PersonalSettings>(await apiFetch('/settings/personal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, firstName: draft.firstName.trim(), lastName: draft.lastName.trim() }),
      }));
      setPersonal(updated);
      setDraft({ firstName: updated.firstName, lastName: updated.lastName, phone: updated.phone ?? '' });
      setUser((previous) => previous ? { ...previous, firstName: updated.firstName, lastName: updated.lastName } : previous);
      setEditing(false);
      setNotice('Profile changes saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save profile changes.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div aria-busy="true" className="space-y-4"><div className="h-32 animate-pulse rounded-2xl bg-muted" /><div className="h-56 animate-pulse rounded-2xl bg-muted" /></div>;
  if (!user || !personal) return <section className="rounded-2xl border border-border bg-card p-6"><h1 className="text-2xl font-bold">My Profile</h1><p role="alert" className="mt-3 text-sm text-red-700">{error || 'Profile unavailable.'}</p><button type="button" onClick={() => void load()} className="mt-4 rounded-lg border border-border px-3 py-2 text-sm">Retry</button></section>;

  const fullName = `${personal.firstName} ${personal.lastName}`.trim();
  const details = employment?.profileDetails;
  const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleDateString() : '—';
  const latest = payroll?.latestFinalizedPayroll;
  return <div className="w-full min-w-0 space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm font-medium text-amber-600">{user.role?.replaceAll('_', ' ') ?? 'Member'} profile</p><h1 className="mt-1 text-2xl font-bold tracking-tight">My Profile</h1><p className="mt-1 text-sm text-muted-foreground">Personal details are editable; employment, organization, and payroll details follow your existing permissions.</p></div>{!editing && <button type="button" onClick={() => { setNotice(''); setError(''); setEditing(true); }} className="rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700">Edit profile</button>}</header>
    {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <form onSubmit={save} className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
      <h2 className="mb-4 text-lg font-semibold">Personal Information</h2>
      <div className="flex flex-wrap items-center gap-4 border-b border-border pb-5"><div><h3 className="font-semibold">{fullName}</h3><p className="text-sm text-muted-foreground">{user.email}</p></div><ProfilePhotoUpload userId={user.id} value={personal.profilePhoto} uploadPath="/settings/personal/photo" removePath="/settings/personal/photo" onChange={(profilePhoto) => { setPersonal((previous) => previous ? { ...previous, profilePhoto } : previous); setUser((previous) => previous ? { ...previous, avatarUrl: profilePhoto } : previous); }} /></div>
      {editing ? <div className="grid gap-4 pt-5 sm:grid-cols-2"><label className="text-sm font-medium">First name<input required maxLength={100} value={draft.firstName} onChange={(event) => setDraft({ ...draft, firstName: event.target.value })} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="text-sm font-medium">Last name<input required maxLength={100} value={draft.lastName} onChange={(event) => setDraft({ ...draft, lastName: event.target.value })} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="text-sm font-medium">Phone<input type="tel" maxLength={40} value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3" /></label><p className="sm:col-span-2 text-xs text-muted-foreground">Email changes require verification. Address and emergency contact fields are managed through authorized HR workflows.</p><div className="sm:col-span-2 flex justify-end gap-2 border-t border-border pt-4"><button type="button" disabled={saving} onClick={() => { setDraft({ firstName: personal.firstName, lastName: personal.lastName, phone: personal.phone ?? '' }); setEditing(false); setError(''); }} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button><button type="submit" disabled={saving} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving...' : 'Save changes'}</button></div></div> : <dl className="grid gap-4 pt-5 sm:grid-cols-2 lg:grid-cols-3"><Detail label="Work email" value={user.email} /><Detail label="Personal email" value={details?.personalEmail ?? '—'} /><Detail label="Phone" value={personal.phone || '—'} /><Detail label="Alternate phone" value={details?.alternatePhone ?? '—'} /><Detail label="Date of birth" value={employment?.dateOfBirth ? dateLabel(employment.dateOfBirth) : '—'} /><Detail label="Gender" value={employment?.gender?.replaceAll('_', ' ') ?? '—'} /><Detail label="Nationality" value={employment?.nationality ?? '—'} /><Detail label="Marital status" value={details?.maritalStatus ?? '—'} /><Detail label="Blood group" value={details?.bloodGroup ?? '—'} /><Detail label="Current address" value={details?.currentAddress ?? '—'} /><Detail label="Permanent address" value={details?.permanentAddress ?? '—'} /><Detail label="City" value={details?.city ?? '—'} /><Detail label="State" value={details?.state ?? '—'} /><Detail label="Country" value={details?.country ?? '—'} /><Detail label="Postal code" value={details?.postalCode ?? '—'} /></dl>}
      {details && <div className="mt-5 border-t border-border pt-5"><h3 className="mb-3 text-sm font-semibold">Emergency contact</h3><dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Detail label="Name" value={details.emergencyContactName ?? '—'} /><Detail label="Relationship" value={details.emergencyContactRelationship ?? '—'} /><Detail label="Phone" value={details.emergencyContactPhone ?? '—'} /><Detail label="Email" value={details.emergencyContactEmail ?? '—'} /></dl></div>}
    </form>
    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Employment Details</h2>{employment ? <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><Detail label="Employee ID" value={employment.employeeId} /><Detail label="Employment type" value={employment.employmentType.replaceAll('_', ' ')} /><Detail label="Employment status" value={employment.employmentStatus.replaceAll('_', ' ')} /><Detail label="Joining date" value={dateLabel(employment.hireDate)} /><Detail label="Probation end date" value={dateLabel(details?.probationEndDate)} /><Detail label="Confirmation date" value={dateLabel(details?.confirmationDate)} /><Detail label="Work shift" value={employment.workShift?.name ?? '—'} /><Detail label="Notice period" value={details?.noticePeriodDays == null ? '—' : `${details.noticePeriodDays} days`} /><Detail label="Contract start" value={dateLabel(details?.contractStartDate)} /><Detail label="Contract end" value={dateLabel(details?.contractEndDate)} /><Detail label="Exit date" value={dateLabel(details?.exitDate)} /><Detail label="Exit reason" value={details?.exitReason ?? '—'} /></dl> : <p className="mt-2 text-sm text-muted-foreground">No employee record is linked to this account.</p>}</section>
    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Organization Details</h2><dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><Detail label="Organization" value={user.organization?.name ?? 'Not assigned'} /><Detail label="Organization ID" value={user.organization?.id ?? 'Not available'} /><Detail label="Branch" value={employment?.branch?.name ?? '—'} /><Detail label="Business unit" value={details?.businessUnit ?? '—'} /><Detail label="Department" value={employment?.department?.name ?? '—'} /><Detail label="Team" value={details?.team ?? '—'} /><Detail label="Designation" value={employment?.designation?.name ?? '—'} /><Detail label="Reporting manager" value={employment?.manager ? `${employment.manager.user.firstName} ${employment.manager.user.lastName}` : '—'} /><Detail label="Employee role" value={user.role?.replaceAll('_', ' ') ?? 'Member'} /><Detail label="Work email" value={user.email} /><Detail label="Work location" value={details?.workLocation ?? '—'} /><Detail label="Cost center" value={details?.costCenter ?? '—'} /><Detail label="Employee category" value={details?.employeeCategory ?? '—'} /></dl></section>
    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Payroll</h2>{!user.permissions.includes('payroll.view') ? <p className="mt-2 text-sm text-muted-foreground">Payroll information is restricted to users with payroll viewing permission.</p> : payrollError ? <p role="alert" className="mt-2 text-sm text-danger">{payrollError}</p> : latest ? <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Detail label="Latest finalized period" value={`${dateLabel(latest.payrollPeriod.startDate)} – ${dateLabel(latest.payrollPeriod.endDate)}`} /><Detail label="Gross salary" value={formatCurrency(latest.grossEarnings, latest.currency)} /><Detail label="Deductions" value={formatCurrency(latest.totalDeductions, latest.currency)} /><Detail label="Net salary" value={formatCurrency(latest.netPay, latest.currency)} /></dl> : <p className="mt-2 text-sm text-muted-foreground">No finalized payroll record is available.</p>}{user.permissions.includes('payroll.manage.salary') && <Link className="mt-4 inline-block text-sm font-semibold text-primary hover:underline" href="/payroll">Manage payroll</Link>}</section>
  </div>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs font-medium uppercase text-muted-foreground">{label}</dt><dd className="mt-1 break-words text-sm font-medium">{value}</dd></div>;
}
