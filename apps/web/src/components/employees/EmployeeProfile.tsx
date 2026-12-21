'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatCurrency } from '@/lib/currency';
import { useParams } from 'next/navigation';
import { fetchEmployee, updateEmployeeStatus, type Employee, type EmploymentStatus } from '@/lib/employees';
import { fetchEmployeePayrollProfile, type EmployeePayrollProfile } from '@/lib/payroll';
import { fetchMe } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { resolveAvatarUrl } from '@/lib/http';
import { ErrorState } from '@/components/ui/EmptyState';

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'default'> = {
  ACTIVE: 'success',
  PROBATION: 'warning',
  LEAVE_WITHOUT_PAY: 'warning',
  NOTICE_PERIOD: 'warning',
  TERMINATED: 'danger',
  RESIGNED: 'danger',
  RETIRED: 'default',
  INACTIVE: 'default',
};

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  PROBATION: 'Probation',
  LEAVE_WITHOUT_PAY: 'On Leave',
  NOTICE_PERIOD: 'Notice Period',
  TERMINATED: 'Terminated',
  RESIGNED: 'Resigned',
  RETIRED: 'Retired',
  INACTIVE: 'Inactive',
};

const formatDate = (iso?: string | null): string => {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
};

const valueOrDash = (value?: string | number | null) => value == null || value === '' ? '—' : String(value);

export default function EmployeeProfile() {
  const params = useParams<{ id: string | undefined }>();
  const employeeId = params?.id;
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [payroll, setPayroll] = useState<EmployeePayrollProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payrollError, setPayrollError] = useState('');
  const [statusChanging, setStatusChanging] = useState(false);
  const [statusChangeError, setStatusChangeError] = useState<string | null>(null);
  const [statusChangeNotice, setStatusChangeNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (!employeeId) throw new Error('Employee ID is required');
      const [profile, currentUser] = await Promise.all([fetchEmployee(employeeId), fetchMe()]);
      setEmployee(profile);
      setPermissions(currentUser.permissions);
      if (currentUser.permissions.includes('payroll.view')) {
        try {
          setPayroll(await fetchEmployeePayrollProfile(employeeId));
        } catch (cause) {
          setPayrollError(cause instanceof Error ? cause.message : 'Unable to load payroll information.');
        }
      } else {
        setPayroll(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to load employee');
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => { void load(); }, [load]);

  const handleStatusChange = async (status: EmploymentStatus) => {
    if (!employee || statusChanging) return;
    if (status === 'INACTIVE' && !window.confirm('Deactivate this employee’s employment? Sign-in access is managed separately.')) return;
    if (status === 'ACTIVE' && !window.confirm('Reactivate this employee’s employment? Sign-in access will remain unchanged.')) return;
    const reason = status === 'INACTIVE' ? window.prompt('Reason for deactivation (required):')?.trim() : undefined;
    if (status === 'INACTIVE' && (!reason || reason.length < 3)) {
      setStatusChangeError('Enter a deactivation reason of at least 3 characters.');
      return;
    }
    setStatusChanging(true);
    setStatusChangeError(null);
    setStatusChangeNotice(null);
    try {
      const updatedEmployee = await updateEmployeeStatus(employee.id, status, reason);
      setEmployee((current) => current ? { ...current, ...updatedEmployee } : current);
      setStatusChangeNotice(status === 'INACTIVE' ? 'Employment deactivated. Sign-in access remains managed separately.' : 'Employment reactivated. Sign-in access was not changed.');
    } catch (cause) {
      setStatusChangeError(cause instanceof Error ? cause.message : 'Failed to update employee status');
    } finally {
      setStatusChanging(false);
    }
  };

  if (loading) return <div aria-busy="true" className="space-y-4"><div className="h-28 animate-pulse rounded-2xl bg-muted" /><div className="h-64 animate-pulse rounded-2xl bg-muted" /></div>;
  if (error || !employee) return <ErrorState title="Unable to load employee" description={error ?? 'Employee not found'} onRetry={() => void load()} className="max-w-md mx-auto" />;

  const fullName = `${employee.user.firstName} ${employee.user.lastName}`;
  const details = employee.profileDetails;
  const managerName = employee.manager?.user
    ? `${employee.manager.user.firstName} ${employee.manager.user.lastName}`
    : '—';
  const latestPayroll = payroll?.latestFinalizedPayroll;
  const canEdit = permissions.includes('employees.update');
  const canDeactivate = permissions.includes('employees.deactivate');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employee Profile"
        description="Personal, employment, organization, and payroll information."
        breadcrumbs={
          <nav aria-label="Breadcrumb" className="text-xs text-muted-foreground">
            <Link href="/dashboard" className="transition-colors hover:text-foreground">Home</Link>{' / '}
            <Link href="/employees" className="transition-colors hover:text-foreground">Employees</Link>{' / '}
            <span className="font-medium text-foreground">Profile</span>
          </nav>
        }
      />

      {statusChangeError && <div className="rounded-xl border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger" role="alert">{statusChangeError}</div>}
      {statusChangeNotice && <div className="rounded-xl border border-emerald-600/20 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{statusChangeNotice}</div>}
      <div className="grid items-start gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
      <Card className="overflow-hidden rounded-md border-[#e5e7eb] p-0 shadow-[0_1px_1px_rgba(15,23,42,.08)]">
        <div className="h-24 bg-gradient-to-r from-[#ed4a0b] via-[#ffb51a] to-[#f05a10]" />
        <div className="-mt-12 flex flex-col gap-4 px-5 pb-5">
          <div className="flex flex-col items-center gap-3">
            <Avatar name={fullName} src={resolveAvatarUrl(employee.user.avatarUrl, employee.user.id) ?? null} size="xl" />
            <div className="space-y-1 text-center">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">{fullName}</h1>
              <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start"><Badge variant={STATUS_VARIANT[employee.employmentStatus] ?? 'default'}>{STATUS_LABEL[employee.employmentStatus] ?? employee.employmentStatus}</Badge><span className="rounded bg-[#e9f1f4] px-2 py-1 text-xs text-[#135368]">{employee.designation?.name ?? 'Employee'}</span><span className="rounded bg-[#f1f2f4] px-2 py-1 text-xs text-[#435267]">{employee.employmentType.replaceAll('_', ' ')}</span></div>
              <p className="text-sm text-muted-foreground">{employee.employeeId} · {employee.department?.name ?? employee.organization?.name ?? 'Organization'}</p>
            </div>
          </div>
          <dl className="space-y-3 border-t border-[#e8eaed] pt-4 text-sm">
            <InfoRow label="Phone" value={valueOrDash(employee.user.phone)} />
            <InfoRow label="Email" value={employee.user.email} />
            <InfoRow label="Team" value={valueOrDash(employee.department?.name)} />
            <InfoRow label="Date of join" value={formatDate(employee.hireDate)} />
            <InfoRow label="Report Office" value={managerName} />
          </dl>
          <div className="grid grid-cols-2 gap-2 border-b border-[#e8eaed] pb-5">
            {canEdit && <Link href={`/employees/${employee.id}/edit`}><Button variant="solid" size="sm" className="w-full bg-[#111827] hover:bg-[#273449]">Edit Info</Button></Link>}
            <a href={`mailto:${employee.user.email}`}><Button variant="solid" size="sm" className="w-full bg-[#fb6120] hover:bg-[#e95313]">Message</Button></a>
            {canDeactivate && ['ACTIVE', 'INACTIVE'].includes(employee.employmentStatus) && <Button
              variant={employee.employmentStatus === 'ACTIVE' ? 'danger' : 'solid'}
              size="sm"
              disabled={statusChanging}
              onClick={() => void handleStatusChange(employee.employmentStatus === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE')}
            >{statusChanging ? 'Updating…' : employee.employmentStatus === 'ACTIVE' ? 'Deactivate' : employee.employmentStatus === 'INACTIVE' ? 'Reactivate' : 'Separated'}</Button>}
          </div>
        </div>
      </Card>

      <div className="min-w-0 space-y-5">
      <nav aria-label="Employee profile sections" className="flex flex-wrap gap-2 rounded-md border border-[#e5e7eb] bg-card p-2">
        {[['overview', 'About Employee'], ['personal', 'Personal Information'], ['employment', 'Employment'], ['organization', 'Organization'], ['payroll', 'Payroll']].map(([id, label]) => <a key={id} href={`#employee-${id}`} className="rounded px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-[#fff1e9] hover:text-[#f15a1b]">{label}</a>)}
      </nav>

      <Card id="employee-overview" title="About Employee" className="rounded-md border-[#e5e7eb] shadow-[0_1px_1px_rgba(15,23,42,.08)]">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><InfoRow label="Designation" value={valueOrDash(employee.designation?.name)} /><InfoRow label="Department" value={valueOrDash(employee.department?.name)} /><InfoRow label="Employee ID" value={employee.employeeId} /><InfoRow label="Date of join" value={formatDate(employee.hireDate)} /><InfoRow label="Reporting manager" value={managerName} /><InfoRow label="Work location" value={valueOrDash(details?.workLocation)} /><InfoRow label="Organization" value={valueOrDash(employee.organization?.name)} /><InfoRow label="Employment status" value={STATUS_LABEL[employee.employmentStatus] ?? employee.employmentStatus} /></dl>
      </Card>

      <Card id="employee-personal" title="Personal Information" className="rounded-md border-[#e5e7eb] shadow-[0_1px_1px_rgba(15,23,42,.08)]">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <InfoRow label="First name" value={employee.user.firstName} />
          <InfoRow label="Last name" value={employee.user.lastName} />
          <InfoRow label="Work email" value={employee.user.email} />
          <InfoRow label="Personal email" value={valueOrDash(details?.personalEmail)} />
          <InfoRow label="Phone number" value={valueOrDash(employee.user.phone)} />
          <InfoRow label="Alternate phone" value={valueOrDash(details?.alternatePhone)} />
          <InfoRow label="Date of birth" value={formatDate(employee.dateOfBirth)} />
          <InfoRow label="Gender" value={employee.gender?.replaceAll('_', ' ') ?? '—'} />
          <InfoRow label="Nationality" value={valueOrDash(employee.nationality)} />
          <InfoRow label="Marital status" value={valueOrDash(details?.maritalStatus)} />
          <InfoRow label="Blood group" value={valueOrDash(details?.bloodGroup)} />
          <InfoRow label="Current address" value={valueOrDash(details?.currentAddress)} />
          <InfoRow label="Permanent address" value={valueOrDash(details?.permanentAddress)} />
          <InfoRow label="City" value={valueOrDash(details?.city)} />
          <InfoRow label="State" value={valueOrDash(details?.state)} />
          <InfoRow label="Country" value={valueOrDash(details?.country)} />
          <InfoRow label="Postal code" value={valueOrDash(details?.postalCode)} />
        </dl>
        <div className="mt-5 border-t border-border pt-5">
          <h3 className="mb-3 text-sm font-semibold">Emergency contact</h3>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <InfoRow label="Name" value={valueOrDash(details?.emergencyContactName)} />
            <InfoRow label="Relationship" value={valueOrDash(details?.emergencyContactRelationship)} />
            <InfoRow label="Phone" value={valueOrDash(details?.emergencyContactPhone)} />
            <InfoRow label="Email" value={valueOrDash(details?.emergencyContactEmail)} />
          </dl>
        </div>
      </Card>

      <Card id="employee-employment" title="Employment Details" className="rounded-md border-[#e5e7eb] shadow-[0_1px_1px_rgba(15,23,42,.08)]">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <InfoRow label="Employee ID" value={employee.employeeId} />
          <InfoRow label="Employment type" value={employee.employmentType.replaceAll('_', ' ')} />
          <InfoRow label="Employment status" value={STATUS_LABEL[employee.employmentStatus] ?? employee.employmentStatus} />
          <InfoRow label="Hire date / joining date" value={formatDate(employee.hireDate)} />
          <InfoRow label="Probation end date" value={formatDate(details?.probationEndDate)} />
          <InfoRow label="Confirmation date" value={formatDate(details?.confirmationDate)} />
          <InfoRow label="Work shift" value={valueOrDash(employee.workShift?.name)} />
          <InfoRow label="Notice period" value={details?.noticePeriodDays == null ? '—' : `${details.noticePeriodDays} days`} />
          <InfoRow label="Contract start date" value={formatDate(details?.contractStartDate)} />
          <InfoRow label="Contract end date" value={formatDate(details?.contractEndDate)} />
          <InfoRow label="Exit date" value={formatDate(details?.exitDate)} />
          <InfoRow label="Exit reason" value={valueOrDash(details?.exitReason)} />
        </dl>
      </Card>

      <Card id="employee-organization" title="Organization Details" className="rounded-md border-[#e5e7eb] shadow-[0_1px_1px_rgba(15,23,42,.08)]">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <InfoRow label="Organization" value={valueOrDash(employee.organization?.name)} />
          <InfoRow label="Organization ID" value={employee.organizationId} />
          <InfoRow label="Branch" value={valueOrDash(employee.branch?.name)} />
          <InfoRow label="Business unit" value={valueOrDash(details?.businessUnit)} />
          <InfoRow label="Department" value={valueOrDash(employee.department?.name)} />
          <InfoRow label="Team" value={valueOrDash(details?.team)} />
          <InfoRow label="Designation" value={valueOrDash(employee.designation?.name)} />
          <InfoRow label="Reporting manager" value={managerName} />
          <InfoRow label="Employee role" value={valueOrDash(employee.employeeRole)} />
          <InfoRow label="Work email" value={employee.user.email} />
          <InfoRow label="Work location" value={valueOrDash(details?.workLocation)} />
          <InfoRow label="Cost center" value={valueOrDash(details?.costCenter)} />
          <InfoRow label="Employee category" value={valueOrDash(details?.employeeCategory)} />
        </dl>
      </Card>

      <Card id="employee-payroll" title="Payroll" className="rounded-md border-[#e5e7eb] shadow-[0_1px_1px_rgba(15,23,42,.08)]">
        {!permissions.includes('payroll.view') ? (
          <p className="text-sm text-muted-foreground">Payroll information is restricted to users with payroll viewing permission.</p>
        ) : (
          <>
            {payrollError && <p role="alert" className="mb-4 rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{payrollError}</p>}
            {latestPayroll ? (
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <InfoRow label="Latest finalized period" value={`${formatDate(latestPayroll.payrollPeriod.startDate)} – ${formatDate(latestPayroll.payrollPeriod.endDate)}`} />
                <InfoRow label="Gross salary" value={formatCurrency(latestPayroll.grossEarnings, latestPayroll.currency)} />
                <InfoRow label="Deductions" value={formatCurrency(latestPayroll.totalDeductions, latestPayroll.currency)} />
                <InfoRow label="Net salary" value={formatCurrency(latestPayroll.netPay, latestPayroll.currency)} />
              </dl>
            ) : <p className="text-sm text-muted-foreground">No finalized payroll record is available.</p>}
            {payroll?.assignments[0] && <dl className="mt-5 grid gap-4 border-t border-border pt-5 sm:grid-cols-2 lg:grid-cols-4">
              <InfoRow label="Salary structure" value={payroll.assignments[0].salaryStructure.name} />
              <InfoRow label="Salary type" value={payroll.assignments[0].salaryType} />
              <InfoRow label="Basic monthly amount" value={formatCurrency(payroll.assignments[0].monthlyBaseSalaryOverride ?? payroll.assignments[0].salaryStructure.monthlyBaseSalary, payroll.assignments[0].salaryStructure.currency)} />
              <InfoRow label="CTC (informational)" value={payroll.assignments[0].annualCtc ? formatCurrency(payroll.assignments[0].annualCtc, payroll.assignments[0].salaryStructure.currency) : '—'} />
            </dl>}
            {payroll?.privateDetails && <dl className="mt-5 grid gap-4 border-t border-border pt-5 sm:grid-cols-2 lg:grid-cols-4">
              <InfoRow label="Bank account holder" value={valueOrDash(payroll.privateDetails.accountHolderName)} />
              <InfoRow label="Bank name" value={valueOrDash(payroll.privateDetails.bankName)} />
              <InfoRow label="Account number" value={valueOrDash(payroll.privateDetails.accountNumber)} />
              <InfoRow label="IFSC code" value={valueOrDash(payroll.privateDetails.ifscCode)} />
              <InfoRow label="UAN" value={valueOrDash(payroll.privateDetails.uan)} />
              <InfoRow label="PAN" value={valueOrDash(payroll.privateDetails.pan)} />
              <InfoRow label="Tax regime" value={valueOrDash(payroll.privateDetails.taxRegime)} />
            </dl>}
            {permissions.includes('payroll.manage.salary') && <div className="mt-5 border-t border-border pt-4"><Link href={`/employees/${employee.id}/edit`} className="text-sm font-semibold text-primary hover:underline">Edit payroll information</Link></div>}
          </>
        )}
      </Card>
      </div>
      </div>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><dt className="text-xs font-medium text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words text-sm text-foreground">{value}</dd></div>;
}
