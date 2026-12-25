'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatCurrency } from '@/lib/currency';
import { apiFetch, resolveAvatarUrl } from '@/lib/http';
import { ProfilePhotoUpload } from '@/components/ProfilePhotoUpload';
import { fetchMe } from '@/lib/auth';
import { fetchEmployeePayrollProfile, type EmployeePayrollProfile } from '@/lib/payroll';

type Profile = {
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
    personalEmail: string | null;
    alternatePhone: string | null;
    maritalStatus: string | null;
    bloodGroup: string | null;
    currentAddress: string | null;
    permanentAddress: string | null;
    city: string | null;
    state: string | null;
    country: string | null;
    postalCode: string | null;
    emergencyContactName: string | null;
    emergencyContactRelationship: string | null;
    emergencyContactPhone: string | null;
    emergencyContactEmail: string | null;
    probationEndDate: string | null;
    confirmationDate: string | null;
    workLocation: string | null;
    businessUnit: string | null;
    team: string | null;
    costCenter: string | null;
    employeeCategory: string | null;
    noticePeriodDays: number | null;
    contractStartDate: string | null;
    contractEndDate: string | null;
    exitDate: string | null;
    exitReason: string | null;
  } | null;
  user: { id: string; firstName: string; lastName: string; email: string; phone: string | null; avatarUrl: string | null };
};
type Draft = { firstName: string; lastName: string; phone: string; dateOfBirth: string; gender: string; nationality: string };
type TaxDeclaration = { taxRegime: 'OLD' | 'NEW' | ''; previousEmployerTaxableSalary: string; previousEmployerTds: string; annualProjectedTaxableIncome: string; declared80C: string; declared80D: string; annualRentPaid: string; housingLoanInterest: string };
const emptyTaxDeclaration: TaxDeclaration = { taxRegime: '', previousEmployerTaxableSalary: '', previousEmployerTds: '', annualProjectedTaxableIncome: '', declared80C: '', declared80D: '', annualRentPaid: '', housingLoanInterest: '' };
const emptyDraft: Draft = { firstName: '', lastName: '', phone: '', dateOfBirth: '', gender: '', nationality: '' };
const inputClass = 'h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-60';

async function readProfile(response: Response): Promise<Profile> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.message === 'string' ? body.message : `Request failed (${response.status})`);
  return body as Profile;
}

function toDraft(profile: Profile): Draft {
  return {
    firstName: profile.user.firstName,
    lastName: profile.user.lastName,
    phone: profile.user.phone ?? '',
    dateOfBirth: profile.dateOfBirth?.slice(0, 10) ?? '',
    gender: profile.gender ?? '',
    nationality: profile.nationality ?? '',
  };
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><dt className="text-xs font-medium uppercase text-muted-foreground">{label}</dt><dd className="mt-1 break-words text-sm font-medium">{value || '—'}</dd></div>;
}

function dateLabel(value?: string | null) {
  return value ? new Date(value).toLocaleDateString() : '—';
}

export default function EmployeeProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [permissions, setPermissions] = useState<string[]>([]);
  const [employeeRole, setEmployeeRole] = useState('Employee');
  const [payroll, setPayroll] = useState<EmployeePayrollProfile | null>(null);
  const [payrollError, setPayrollError] = useState('');
  const [taxDeclaration, setTaxDeclaration] = useState<TaxDeclaration>(emptyTaxDeclaration);
  const [taxDeclarationError, setTaxDeclarationError] = useState('');
  const [taxDeclarationNotice, setTaxDeclarationNotice] = useState('');
  const [savingTaxDeclaration, setSavingTaxDeclaration] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [result, currentUser] = await Promise.all([
        apiFetch('/employees/me').then(readProfile),
        fetchMe(),
      ]);
      setProfile(result);
      setDraft(toDraft(result));
      setPermissions(currentUser.permissions);
      setEmployeeRole(currentUser.role ?? 'Employee');
      try {
        const declarationResponse = await apiFetch('/payroll/me/tax-declaration');
        const declaration = await declarationResponse.json().catch(() => ({}));
        if (!declarationResponse.ok) throw new Error(typeof declaration.message === 'string' ? declaration.message : 'Unable to load tax declaration.');
        setTaxDeclaration({ ...emptyTaxDeclaration, ...declaration, taxRegime: declaration.taxRegime ?? '' });
        setTaxDeclarationError('');
      } catch (cause) {
        setTaxDeclarationError(cause instanceof Error ? cause.message : 'Unable to load tax declaration.');
      }
      if (currentUser.permissions.includes('payroll.view')) {
        try {
          setPayroll(await fetchEmployeePayrollProfile(result.id));
          setPayrollError('');
        } catch (cause) {
          setPayrollError(cause instanceof Error ? cause.message : 'Unable to load payroll details.');
        }
      } else {
        setPayroll(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load your profile.');
    } finally {
      setLoading(false);
    }
  }, []);

  const saveTaxDeclaration = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingTaxDeclaration(true);
    setTaxDeclarationError('');
    setTaxDeclarationNotice('');
    try {
      const response = await apiFetch('/payroll/me/tax-declaration', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...taxDeclaration, taxRegime: taxDeclaration.taxRegime || null }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body.message === 'string' ? body.message : `Request failed (${response.status})`);
      setTaxDeclaration({ ...emptyTaxDeclaration, ...body, taxRegime: body.taxRegime ?? '' });
      setTaxDeclarationNotice('Tax declaration saved securely.');
    } catch (cause) {
      setTaxDeclarationError(cause instanceof Error ? cause.message : 'Unable to save tax declaration.');
    } finally {
      setSavingTaxDeclaration(false);
    }
  };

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
      const payload = {
        firstName: draft.firstName.trim(),
        lastName: draft.lastName.trim(),
        phone: draft.phone.trim() || null,
        dateOfBirth: draft.dateOfBirth || null,
        gender: draft.gender || null,
        nationality: draft.nationality.trim() || null,
      };
      const result = await readProfile(await apiFetch('/employees/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }));
      setProfile(result);
      setDraft(toDraft(result));
      setEditing(false);
      setNotice('Profile changes saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save profile changes.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div aria-busy="true" className="h-72 animate-pulse rounded-2xl bg-muted" />;
  if (!profile) return <section className="rounded-xl border border-border bg-card p-6"><h1 className="text-2xl font-bold">My Profile</h1><p role="alert" className="mt-3 text-sm text-red-700">{error || 'Profile unavailable.'}</p><button type="button" onClick={() => void load()} className="mt-4 rounded-lg border px-3 py-2 text-sm">Try again</button></section>;

  const details = profile.profileDetails;
  const managerName = profile.manager ? `${profile.manager.user.firstName} ${profile.manager.user.lastName}` : 'Not assigned';
  const latest = payroll?.latestFinalizedPayroll;

  return (
    <div className="w-full min-w-0 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-sm text-amber-600">Employee ID {profile.employeeId}</p><h1 className="text-2xl font-bold">My Profile</h1><p className="mt-1 text-sm text-muted-foreground">Personal information, employment, organization, and permitted payroll details.</p></div>
        {!editing && <button type="button" onClick={() => { setNotice(''); setError(''); setEditing(true); }} className="rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-700">Edit profile</button>}
      </header>
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      <form onSubmit={(event) => void save(event)} className="space-y-6">
        <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="flex flex-wrap items-center gap-4 border-b border-border pb-5">
            {profile.user.avatarUrl
              ? <img src={resolveAvatarUrl(profile.user.avatarUrl, profile.user.id) ?? undefined} alt="Profile" className="h-16 w-16 rounded-full object-cover ring-2 ring-amber-100" />
              : <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-amber-500 to-amber-500 text-xl font-bold text-white">{profile.user.firstName[0]}{profile.user.lastName[0]}</div>}
            <div><h2 className="text-lg font-semibold">Personal Information</h2><p className="text-sm text-muted-foreground">{profile.user.firstName} {profile.user.lastName} · {profile.user.email}</p></div>
          </div>
          {editing ? (
            <div className="grid gap-4 pt-5 sm:grid-cols-2">
              <label className="text-sm font-medium">First name<input className={inputClass} maxLength={100} required value={draft.firstName} onChange={(event) => setDraft({ ...draft, firstName: event.target.value })} /></label>
              <label className="text-sm font-medium">Last name<input className={inputClass} maxLength={100} required value={draft.lastName} onChange={(event) => setDraft({ ...draft, lastName: event.target.value })} /></label>
              <label className="text-sm font-medium">Phone<input className={inputClass} type="tel" maxLength={40} value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} /></label>
              <label className="text-sm font-medium">Date of birth<input className={inputClass} type="date" max={new Date().toISOString().slice(0, 10)} value={draft.dateOfBirth} onChange={(event) => setDraft({ ...draft, dateOfBirth: event.target.value })} /></label>
              <label className="text-sm font-medium">Gender<select className={inputClass} value={draft.gender} onChange={(event) => setDraft({ ...draft, gender: event.target.value })}><option value="">Not specified</option><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option><option value="PREFER_NOT_TO_SAY">Prefer not to say</option></select></label>
              <label className="text-sm font-medium">Nationality<input className={inputClass} maxLength={80} value={draft.nationality} onChange={(event) => setDraft({ ...draft, nationality: event.target.value })} /></label>
              <div className="sm:col-span-2"><ProfilePhotoUpload userId={profile.user.id} value={profile.user.avatarUrl} uploadPath="/settings/personal/photo" removePath="/settings/personal/photo" onChange={(avatarUrl) => setProfile((previous) => previous ? { ...previous, user: { ...previous.user, avatarUrl } } : previous)} /></div>
              <p className="sm:col-span-2 text-xs text-muted-foreground">Email, address, emergency contact, and employment fields are read-only in employee self-service.</p>
            </div>
          ) : (
            <dl className="grid gap-4 pt-5 sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="Work email" value={profile.user.email} />
              <Detail label="Personal email" value={details?.personalEmail ?? '—'} />
              <Detail label="Phone" value={profile.user.phone ?? '—'} />
              <Detail label="Alternate phone" value={details?.alternatePhone ?? '—'} />
              <Detail label="Date of birth" value={dateLabel(profile.dateOfBirth)} />
              <Detail label="Gender" value={profile.gender?.replaceAll('_', ' ') ?? '—'} />
              <Detail label="Nationality" value={profile.nationality ?? '—'} />
              <Detail label="Marital status" value={details?.maritalStatus ?? '—'} />
              <Detail label="Blood group" value={details?.bloodGroup ?? '—'} />
              <Detail label="Current address" value={details?.currentAddress ?? '—'} />
              <Detail label="Permanent address" value={details?.permanentAddress ?? '—'} />
              <Detail label="City" value={details?.city ?? '—'} />
              <Detail label="State" value={details?.state ?? '—'} />
              <Detail label="Country" value={details?.country ?? '—'} />
              <Detail label="Postal code" value={details?.postalCode ?? '—'} />
              <div className="border-t border-border pt-4 sm:col-span-2 lg:col-span-3"><h3 className="mb-3 text-sm font-semibold">Emergency contact</h3><dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Detail label="Name" value={details?.emergencyContactName ?? '—'} /><Detail label="Relationship" value={details?.emergencyContactRelationship ?? '—'} /><Detail label="Phone" value={details?.emergencyContactPhone ?? '—'} /><Detail label="Email" value={details?.emergencyContactEmail ?? '—'} /></dl></div>
            </dl>
          )}
        </section>

        {editing && <div className="flex justify-end gap-3"><button type="button" disabled={saving} onClick={() => { setDraft(toDraft(profile)); setEditing(false); setError(''); }} className="rounded-lg border border-border px-4 py-2.5 text-sm">Cancel</button><button type="submit" disabled={saving} className="rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save changes'}</button></div>}
      </form>

      <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <h2 className="font-semibold">Employment Details <span className="ml-2 text-xs font-normal text-muted-foreground">Read only</span></h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Detail label="Employee ID" value={profile.employeeId} />
          <Detail label="Employment type" value={profile.employmentType.replaceAll('_', ' ')} />
          <Detail label="Employment status" value={profile.employmentStatus.replaceAll('_', ' ')} />
          <Detail label="Joining date" value={dateLabel(profile.hireDate)} />
          <Detail label="Probation end date" value={dateLabel(details?.probationEndDate)} />
          <Detail label="Confirmation date" value={dateLabel(details?.confirmationDate)} />
          <Detail label="Work shift" value={profile.workShift?.name ?? 'Not assigned'} />
          <Detail label="Notice period" value={details?.noticePeriodDays == null ? '—' : `${details.noticePeriodDays} days`} />
          <Detail label="Contract start" value={dateLabel(details?.contractStartDate)} />
          <Detail label="Contract end" value={dateLabel(details?.contractEndDate)} />
          <Detail label="Exit date" value={dateLabel(details?.exitDate)} />
          <Detail label="Exit reason" value={details?.exitReason ?? '—'} />
        </dl>
      </section>

      <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <h2 className="font-semibold">Organization Details</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Detail label="Organization" value={profile.organization.name} />
          <Detail label="Organization ID" value={profile.organization.id} />
          <Detail label="Branch" value={profile.branch?.name ?? '—'} />
          <Detail label="Business unit" value={details?.businessUnit ?? '—'} />
          <Detail label="Department" value={profile.department?.name ?? '—'} />
          <Detail label="Team" value={details?.team ?? '—'} />
          <Detail label="Designation" value={profile.designation?.name ?? '—'} />
          <Detail label="Reporting manager" value={managerName} />
          <Detail label="Employee role" value={employeeRole.replaceAll('_', ' ')} />
          <Detail label="Work email" value={profile.user.email} />
          <Detail label="Work location" value={details?.workLocation ?? '—'} />
          <Detail label="Cost center" value={details?.costCenter ?? '—'} />
          <Detail label="Employee category" value={details?.employeeCategory ?? '—'} />
        </dl>
      </section>

      <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <h2 className="font-semibold">Tax declaration</h2>
        <p className="mt-2 text-sm text-muted-foreground">Submit your tax regime, annual projected taxable income, and declaration amounts for HR review. These details are encrypted. Submitting them does not calculate or change payroll deductions.</p>
        <form onSubmit={saveTaxDeclaration} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm">Tax regime<select className={inputClass} value={taxDeclaration.taxRegime} onChange={(event) => setTaxDeclaration({ ...taxDeclaration, taxRegime: event.target.value as TaxDeclaration['taxRegime'] })}><option value="">Select</option><option value="OLD">Old</option><option value="NEW">New</option></select></label>
          {([['annualProjectedTaxableIncome', 'Annual projected taxable income'], ['previousEmployerTaxableSalary', 'Previous employer taxable salary'], ['previousEmployerTds', 'Previous employer TDS'], ['declared80C', 'Section 80C declaration'], ['declared80D', 'Section 80D declaration'], ['annualRentPaid', 'Annual rent paid'], ['housingLoanInterest', 'Housing loan interest']] as const).map(([key, label]) => <label key={key} className="text-sm">{label}<input className={inputClass} inputMode="decimal" pattern="[0-9]{1,9}(\\.[0-9]{1,2})?" value={taxDeclaration[key]} onChange={(event) => setTaxDeclaration({ ...taxDeclaration, [key]: event.target.value })} /></label>)}
          <div className="sm:col-span-2 lg:col-span-3">{taxDeclarationError && <p role="alert" className="mb-2 text-sm text-danger">{taxDeclarationError}</p>}{taxDeclarationNotice && <p role="status" className="mb-2 text-sm text-emerald-700">{taxDeclarationNotice}</p>}<button disabled={savingTaxDeclaration} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{savingTaxDeclaration ? 'Saving…' : 'Save tax declaration'}</button></div>
        </form>
      </section>

      <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <h2 className="font-semibold">Payroll</h2>
        {!permissions.includes('payroll.view') ? <p className="mt-3 text-sm text-muted-foreground">Payroll information is restricted to users with payroll viewing permission.</p> : (
          <>
            {payrollError && <p role="alert" className="mt-3 text-sm text-danger">{payrollError}</p>}
            {latest ? <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Detail label="Latest finalized period" value={`${dateLabel(latest.payrollPeriod.startDate)} – ${dateLabel(latest.payrollPeriod.endDate)}`} /><Detail label="Gross salary" value={formatCurrency(latest.grossEarnings, latest.currency)} /><Detail label="Deductions" value={formatCurrency(latest.totalDeductions, latest.currency)} /><Detail label="Net salary" value={formatCurrency(latest.netPay, latest.currency)} /></dl> : <p className="mt-3 text-sm text-muted-foreground">No finalized payroll record is available.</p>}
            {payroll?.assignments[0] && <dl className="mt-5 grid gap-4 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-4"><Detail label="Salary structure" value={payroll.assignments[0].salaryStructure.name} /><Detail label="Salary type" value={payroll.assignments[0].salaryType} /><Detail label="Basic monthly amount" value={formatCurrency(payroll.assignments[0].monthlyBaseSalaryOverride ?? payroll.assignments[0].salaryStructure.monthlyBaseSalary, payroll.assignments[0].salaryStructure.currency)} /><Detail label="CTC (informational)" value={payroll.assignments[0].annualCtc ?? '—'} /></dl>}
            {permissions.includes('payroll.manage.salary') && <Link className="mt-5 inline-block text-sm font-semibold text-primary hover:underline" href="/payroll">Manage payroll</Link>}
          </>
        )}
      </section>
    </div>
  );
}
