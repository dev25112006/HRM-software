'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LayoutGrid, List, Users, UserCheck, UserX, UserPlus, MoreVertical, Filter, Trash2 } from 'lucide-react';
import {
  fetchDepartments,
  fetchBranches,
  fetchDesignations,
  fetchEmployeeStats,
  fetchEmployees,
  updateEmployeeStatus,
  archiveEmployee,
  restoreEmployee,
  deleteEmployeePermanently,
  type Employee,
  type EmployeeStats,
  type EmploymentStatus,
} from '@/lib/employees';
import { EMPLOYMENT_STATUSES } from '@/lib/employeeMockData';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { resolveAvatarUrl } from '@/lib/http';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/EmptyState';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { Dropdown } from '@/components/ui/Dropdown';
import { IconUser, IconSearch, IconX } from '@/components/ui/icons';
import { EmployeeCsvImport } from './EmployeeCsvImport';
import { isCurrentEmployeeSearchRequest } from '@/lib/employee-search-state';
import { fetchMe } from '@/lib/auth';
import { canManageEmployeeRecords } from '@/lib/route-access';

function IconEye({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function IconEdit({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="m15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4Z" />
    </svg>
  );
}

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'danger'> = {
  ACTIVE: 'success',
  LEAVE_WITHOUT_PAY: 'warning',
  TERMINATED: 'danger',
  RESIGNED: 'danger',
  RETIRED: 'danger',
};

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  LEAVE_WITHOUT_PAY: 'On Leave',
  TERMINATED: 'Terminated',
  RESIGNED: 'Resigned',
  RETIRED: 'Retired',
};

function labelFor(options: { id: string; label: string }[], value: string): string {
  return options.find((o) => o.id === value)?.label || value;
}

type EmployeeSortKey = 'name' | 'employeeId' | 'email' | 'department' | 'designation' | 'branch' | 'hireDate' | 'status';

const PAGE_SIZE = 10;

export default function EmployeeDirectory() {
  const router = useRouter();
  const [data, setData] = useState<Employee[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 1 });
  const [stats, setStats] = useState<EmployeeStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [designations, setDesignations] = useState<{ id: string; name: string }[]>([]);
  const [statusActionError, setStatusActionError] = useState<string | null>(null);
  const [statusActionNotice, setStatusActionNotice] = useState<string | null>(null);
  const [canManageLifecycle, setCanManageLifecycle] = useState(false);
  const [canDeleteEmployees, setCanDeleteEmployees] = useState(false);
  const [canCreateEmployees, setCanCreateEmployees] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);
  const [deleteIdentity, setDeleteIdentity] = useState('');
  const [deleteChecked, setDeleteChecked] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [archivedView, setArchivedView] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [branch, setBranch] = useState('');
  const [designation, setDesignation] = useState('');
  const [employmentStatus, setEmploymentStatus] = useState('');
  const [sortBy, setSortBy] = useState<EmployeeSortKey>('hireDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<{ id: string; to: EmploymentStatus; label: string } | null>(null);
  const requestVersion = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    setError(null);
    try {
      const result = await fetchEmployees({
        search: debouncedSearch || undefined,
        departmentId: department && department !== '__unassigned__' ? department : undefined,
        unassignedDepartment: department === '__unassigned__',
        branchId: branch || undefined,
        designationId: designation || undefined,
        status: employmentStatus || undefined,
        archived: archivedView,
        sortBy,
        sortDir,
        page: meta.page,
        pageSize: meta.pageSize,
      });
      if (!isCurrentEmployeeSearchRequest(version, requestVersion.current)) return;
      setData(result.data);
      setMeta(result.meta);
    } catch (err) {
      if (isCurrentEmployeeSearchRequest(version, requestVersion.current)) setError(err instanceof Error ? err.message : 'Failed to load employees');
    } finally {
      if (isCurrentEmployeeSearchRequest(version, requestVersion.current)) setLoading(false);
    }
  }, [debouncedSearch, department, branch, designation, employmentStatus, archivedView, sortBy, sortDir, meta.page, meta.pageSize]);

  const loadStats = useCallback(async () => {
    try {
      setStats(await fetchEmployeeStats());
      setStatsError(null);
    } catch (err) {
      setStats(null);
      setStatsError(err instanceof Error ? err.message : 'Unable to load employee statistics.');
    }
  }, []);

  const handleSort = (key: EmployeeSortKey) => {
    setSortDir(sortBy === key && sortDir === 'asc' ? 'desc' : 'asc');
    setSortBy(key);
  };

  const resetFilters = () => {
    setSearch('');
    setDepartment('');
    setBranch('');
    setDesignation('');
    setEmploymentStatus('');
    setSortBy('hireDate');
    setSortDir('desc');
    setMeta((m) => ({ ...m, page: 1 }));
  };
  const activeFilterCount = Number(Boolean(search.trim())) + Number(Boolean(department)) + Number(Boolean(branch)) + Number(Boolean(designation)) + Number(Boolean(employmentStatus));

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    let active = true;
    void fetchMe().then((user) => { if (active) { setCanManageLifecycle(user.permissions.includes('employees.deactivate')); setCanDeleteEmployees(user.role === 'org_admin' || user.permissions.includes('employees.delete')); setCanCreateEmployees(canManageEmployeeRecords(user.role, user.permissions)); } }).catch(() => { if (active) { setCanManageLifecycle(false); setCanDeleteEmployees(false); setCanCreateEmployees(false); } });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([fetchDepartments(), fetchBranches(), fetchDesignations()])
      .then(([departmentRows, branchRows, designationRows]) => {
        if (active) { setDepartments(departmentRows); setBranches(branchRows); setDesignations(designationRows); }
      })
      .catch((err: unknown) => {
        if (active) {
          setReferenceError(
            err instanceof Error ? err.message : 'Unable to load department filters.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleStatusUpdate = async () => {
    if (!confirmTarget) return;
    setStatusActionError(null);
    try {
      const reason = confirmTarget.to === 'INACTIVE' ? window.prompt('Reason for deactivation (required):')?.trim() : undefined;
      if (confirmTarget.to === 'INACTIVE' && (!reason || reason.length < 3)) {
        setStatusActionError('Enter a deactivation reason of at least 3 characters.');
        return;
      }
      await updateEmployeeStatus(confirmTarget.id, confirmTarget.to, reason);
      setStatusActionNotice(confirmTarget.to === 'INACTIVE' ? 'Employment deactivated. Organization sign-in access remains controlled separately in Manage Account Access.' : 'Employment status updated. Organization sign-in access was not changed.');
      setConfirmOpen(false);
      setConfirmTarget(null);
      await Promise.all([load(), loadStats()]);
    } catch (err) {
      setStatusActionError(
        err instanceof Error ? err.message : 'Unable to update employee status.',
      );
    }
  };

  const handleArchive = async (id: string) => {
    const reason = window.prompt('Archive reason (required):')?.trim();
    if (!reason || reason.length < 3) { setStatusActionError('Enter an archive reason of at least 3 characters.'); return; }
    if (!window.confirm('Archive this employee record? Historical records will be retained.')) return;
    try { setStatusActionError(null); await archiveEmployee(id, reason); setStatusActionNotice('Employee archived. Historical records were retained.'); await load(); }
    catch (cause) { setStatusActionError(cause instanceof Error ? cause.message : 'Employee could not be archived.'); }
  };

  const handleRestore = async (id: string) => {
    if (!window.confirm('Restore this employee record? Employment status and sign-in access will remain unchanged.')) return;
    try { setStatusActionError(null); await restoreEmployee(id); setStatusActionNotice('Employee record restored. Employment status and sign-in access were not changed.'); await load(); }
    catch (cause) { setStatusActionError(cause instanceof Error ? cause.message : 'Employee could not be restored.'); }
  };

  const deleteIdentityMatches = Boolean(deleteTarget && deleteIdentity.trim().toLocaleLowerCase() === `${deleteTarget.user.firstName} ${deleteTarget.user.lastName} ${deleteTarget.user.email}`.toLocaleLowerCase());
  const handlePermanentDelete = async () => {
    if (!deleteTarget || !deleteIdentityMatches || !deleteChecked || deleteLoading) return;
    setDeleteLoading(true);
    setStatusActionError(null);
    try {
      const result = await deleteEmployeePermanently(deleteTarget.id);
      setData((current) => current.filter((employee) => employee.id !== deleteTarget.id));
      setMeta((current) => ({ ...current, total: Math.max(0, current.total - 1), totalPages: Math.max(1, Math.ceil(Math.max(0, current.total - 1) / current.pageSize)) }));
      setDeleteTarget(null);
      setDeleteIdentity('');
      setDeleteChecked(false);
      setStatusActionNotice(result.fileCleanupPending ? `Employee deleted. Cleanup remains pending for ${result.fileCleanupPending} private file${result.fileCleanupPending === 1 ? '' : 's'}.` : 'Employee permanently deleted.');
      await Promise.all([load(), loadStats()]);
    } catch (cause) {
      setStatusActionError(cause instanceof Error ? cause.message : 'Employee could not be permanently deleted.');
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employee"
        description="Home  ›  Employee  ›  Employee List"
        actions={
          <div className="flex items-center gap-2">
            <div className="relative">
              <Button type="button" variant="outline" size="sm" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}><Filter className="mr-2 h-4 w-4"/>Filter{activeFilterCount > 0 ? <span className="ml-2 rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{activeFilterCount}</span> : null}</Button>
              {filtersOpen && <div className="absolute right-0 top-full z-30 mt-2 grid w-[min(22rem,calc(100vw-2rem))] gap-4 rounded-xl border border-border bg-card p-4 shadow-xl">
                <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Employee filters</h2><button type="button" aria-label="Close filters" onClick={() => setFiltersOpen(false)} className="rounded p-1 text-muted-foreground hover:bg-muted"><IconX className="h-4 w-4"/></button></div>
                <Select label="Department" placeholder="All departments" value={department} onChange={(e) => { setDepartment(e.target.value); setMeta((m) => ({ ...m, page: 1 })); }} options={[{ value: '__unassigned__', label: 'Unassigned' }, ...departments.map((d) => ({ value: d.id, label: d.name }))]}/>
                <Select label="Branch / location" placeholder="All locations" value={branch} onChange={(e) => { setBranch(e.target.value); setMeta((m) => ({ ...m, page: 1 })); }} options={branches.map((item) => ({ value: item.id, label: item.name }))}/>
                <Select label="Designation" placeholder="All designations" value={designation} onChange={(e) => { setDesignation(e.target.value); setMeta((m) => ({ ...m, page: 1 })); }} options={designations.map((item) => ({ value: item.id, label: item.name }))}/>
                <Select label="Employment status" placeholder="All statuses" value={employmentStatus} onChange={(e) => { setEmploymentStatus(e.target.value); setMeta((m) => ({ ...m, page: 1 })); }} options={EMPLOYMENT_STATUSES.map((s) => ({ value: s.id, label: s.label }))}/>
                <div className="flex justify-between gap-2"><Button type="button" variant="outline" size="sm" onClick={resetFilters}>Clear filters</Button><Button type="button" size="sm" onClick={() => setFiltersOpen(false)}>Apply filters</Button></div>
              </div>}
            </div>
            <div className="inline-flex rounded-md border border-border bg-card p-1" aria-label="Employee view">
              <button type="button" onClick={() => setViewMode('list')} aria-label="List view" aria-pressed={viewMode === 'list'} className={`grid h-8 w-8 place-items-center rounded ${viewMode === 'list' ? 'bg-[#fb6120] text-white' : 'text-muted-foreground hover:bg-muted'}`}><List className="h-4 w-4"/></button>
              <button type="button" onClick={() => setViewMode('grid')} aria-label="Grid view" aria-pressed={viewMode === 'grid'} className={`grid h-8 w-8 place-items-center rounded ${viewMode === 'grid' ? 'bg-[#fb6120] text-white' : 'text-muted-foreground hover:bg-muted'}`}><LayoutGrid className="h-4 w-4"/></button>
            </div>
            {canCreateEmployees && <EmployeeCsvImport onComplete={() => { void Promise.all([load(), loadStats()]); }} />}
            {canManageLifecycle && <Button type="button" size="sm" variant="outline" aria-pressed={archivedView} onClick={() => { setArchivedView((v) => !v); setMeta((m) => ({ ...m, page: 1 })); }}>{archivedView ? 'View active records' : 'View archived records'}</Button>}
            {canCreateEmployees && <Link href="/employees/new">
              <Button size="sm" className="bg-[#fb6120] hover:bg-[#e95313]">Add Employee</Button>
            </Link>}
          </div>
        }
      />

      {error && data.length === 0 && (
        <ErrorState title="Unable to load employees" description={error} onRetry={load} className="max-w-md mx-auto" />
      )}
      {error && data.length > 0 && <div className="rounded-xl border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger" role="alert">Refresh failed: {error} <button type="button" className="ml-2 font-semibold underline" onClick={() => void load()}>Retry</button></div>}

      {statusActionError && (
        <div className="rounded-xl border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger" role="alert">
          {statusActionError}
        </div>
      )}
      {statusActionNotice && <div role="status" className="rounded-xl border border-emerald-600/20 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{statusActionNotice}</div>}

      {referenceError && (
        <div className="rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-sm text-warning" role="status">
          Department filters are unavailable: {referenceError}
        </div>
      )}

      {statsError && (
        <div className="rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-sm text-warning" role="status">
          Employee statistics are unavailable: {statsError}
        </div>
      )}

      {loading && !error && data.length === 0 && (
        <div className="space-y-4" role="status" aria-label="Employee list" aria-busy="true">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-hidden="true">
            {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-24 rounded-md" />)}
          </div>
          <Skeleton className="h-11 w-full rounded-md" />
          <section className="overflow-hidden rounded-md border border-border bg-card p-4" aria-hidden="true">
            <div className="flex items-center justify-between gap-4"><Skeleton className="h-5 w-36" /><Skeleton className="h-4 w-28" /></div>
            <div className="mt-4 space-y-3">
              {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}
            </div>
          </section>
        </div>
      )}

      {(!loading || data.length > 0) && (!error || data.length > 0) && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Total Employee', value: stats?.total ?? 'Unavailable', icon: Users, color: '#202528', badge: 'bg-[#f3def6] text-[#b842c9]' },
              { label: 'Active', value: stats?.active ?? 'Unavailable', icon: UserCheck, color: '#00c861', badge: 'bg-[#fff0e8] text-[#fb6120]' },
              { label: 'Inactive', value: stats ? Math.max(0, stats.total - stats.active - stats.onLeave) : 'Unavailable', icon: UserX, color: '#ed1111', badge: 'bg-[#e9eaec] text-[#465468]' },
              { label: 'New Joiners', value: stats?.newJoiners ?? 'Unavailable', icon: UserPlus, color: '#2488ff', badge: 'bg-[#e8f4f6] text-[#0e5262]' },
            ].map((card) => (
              <Card key={card.label} className="rounded-md border-[#e6e7e9] p-3 shadow-[0_1px_1px_rgba(15,23,42,.08)]">
                <div className="flex items-center gap-3">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: card.color }}><card.icon className="h-4 w-4"/></div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-[#65758a]">{card.label}</p>
                    <p className="mt-0.5 text-lg font-bold tracking-tight text-[#13294b]">{card.value}</p>
                  </div>
                </div>
              </Card>
            ))}
          </div>

          <div className="rounded-md border border-[#e6e7e9] bg-white p-4 shadow-[0_1px_1px_rgba(15,23,42,.08)]">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1">
                <IconSearch className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => { requestVersion.current += 1; setSearch(e.target.value); setLoading(true); setMeta((m) => ({ ...m, page: 1 })); }}
                  placeholder="Search by name, email, employee ID…"
                  aria-label="Search employees"
                  className="pl-10"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#e6e7e9] bg-white px-5 py-4"><h2 className="font-semibold text-[#13294b]">{viewMode === 'grid' ? 'Employees Grid' : 'Employee List'}</h2><span className="text-xs text-[#718096]">Showing {data.length} of {meta.total}</span></div>
          {!loading && !error && data.length === 0 ? <EmptyState title="No employees found" description="No employees match the current search and filters." action={<Button onClick={resetFilters}>Reset filters</Button>} className="max-w-md mx-auto" /> : null}
          {viewMode === 'grid' ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{data.map((emp) => {
            const name = `${emp.user.firstName} ${emp.user.lastName}`;
            const isActive = emp.employmentStatus === 'ACTIVE';
            return <article key={emp.id} className="relative rounded-md border border-[#e5e7eb] bg-white p-5 text-center shadow-[0_1px_1px_rgba(15,23,42,.08)]">
              <span className="absolute right-3 top-3"><Dropdown trigger={<Button variant="ghost" size="icon" aria-label={`Actions for ${name}`}><MoreVertical className="h-4 w-4"/></Button>} items={[
                ...(!archivedView ? [{ id: 'view', label: 'View employee', icon: <IconEye className="h-4 w-4"/>, onClick: () => router.push(`/employees/${emp.id}`) }, { id: 'edit', label: 'Edit employee', icon: <IconEdit className="h-4 w-4"/>, onClick: () => router.push(`/employees/${emp.id}/edit`) }] : []),
                ...(canManageLifecycle && !archivedView && isActive ? [{ id: 'deactivate', label: 'Deactivate employment', danger: true, icon: <IconX className="h-4 w-4"/>, onClick: () => { setConfirmTarget({ id: emp.id, to: 'INACTIVE', label: 'Deactivate' }); setConfirmOpen(true); } }] : []),
                ...(canManageLifecycle && !archivedView && emp.employmentStatus === 'INACTIVE' ? [{ id: 'activate', label: 'Reactivate employment', icon: <IconX className="h-4 w-4"/>, onClick: () => { setConfirmTarget({ id: emp.id, to: 'ACTIVE', label: 'Reactivate' }); setConfirmOpen(true); } }] : []),
                ...(canManageLifecycle && !archivedView && ['INACTIVE', 'TERMINATED', 'RESIGNED', 'RETIRED'].includes(emp.employmentStatus) ? [{ id: 'archive', label: 'Archive record', danger: true, icon: <IconX className="h-4 w-4"/>, onClick: () => void handleArchive(emp.id) }] : []),
                ...(canDeleteEmployees ? [{ id: 'delete', label: 'Delete Employee', danger: true, icon: <Trash2 className="h-4 w-4"/>, onClick: () => { setDeleteTarget(emp); setDeleteIdentity(''); setDeleteChecked(false); setStatusActionError(null); } }] : []),
                ...(canManageLifecycle && archivedView ? [{ id: 'restore', label: 'Restore record', icon: <IconX className="h-4 w-4"/>, onClick: () => void handleRestore(emp.id) }] : []),
              ]}/></span>
              <button type="button" onClick={() => router.push(`/employees/${emp.id}`)} className="mx-auto block rounded-full border border-[#fb6120] p-1"><span className="relative block"><Avatar name={name} src={resolveAvatarUrl(emp.user.avatarUrl, emp.user.id)} size="lg"/><i className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white ${isActive ? 'bg-[#00c861]' : 'bg-[#ed1111]'}`}/></span></button>
              <h3 className="mt-3 text-sm font-semibold text-[#12294a]">{name}</h3><p className="mt-1 inline-block rounded bg-[#f9eefa] px-2 py-1 text-xs text-[#ad35c1]">{emp.designation?.name ?? emp.department?.name ?? 'Employee'}</p>
              <div className="mt-5 grid grid-cols-2 gap-3 text-left text-xs"><div><p className="text-[#718096]">Employee ID</p><p className="mt-1 font-medium text-[#13294b]">{emp.employeeId}</p></div><div><p className="text-[#718096]">Department</p><p className="mt-1 truncate font-medium text-[#13294b]">{emp.department?.name ?? '—'}</p></div><div><p className="text-[#718096]">Joining date</p><p className="mt-1 font-medium text-[#13294b]">{new Date(emp.hireDate).toLocaleDateString()}</p></div><div><p className="text-[#718096]">Status</p><p className="mt-1 font-medium text-[#13294b]">{STATUS_LABEL[emp.employmentStatus] ?? labelFor(EMPLOYMENT_STATUSES, emp.employmentStatus)}</p></div></div>
              <div className="mt-4 truncate border-t border-[#eceef0] pt-3 text-left text-xs text-[#52657b]">{emp.user.email}</div>
            </article>;
          })}</div> : <div className="mt-4 overflow-x-auto rounded-md border border-[#e5e7eb] bg-card">
            <table className="min-w-[1050px] w-full divide-y divide-[#e5e7eb] text-sm">
              <thead className="bg-[#f1f2f4] text-[#111827]">
                <tr>
                  <th scope="col" onClick={() => handleSort('employeeId')} className="cursor-pointer px-4 py-3 text-left">Emp ID {sortBy === 'employeeId' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}</th>
                  <th scope="col" onClick={() => handleSort('name')} className="cursor-pointer px-4 py-3 text-left">Name <span className="ml-1 text-slate-500">{sortBy === 'name' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}</span></th>
                  <th scope="col" onClick={() => handleSort('email')} className="cursor-pointer px-4 py-3 text-left">
                    Email <span className={`ml-1 text-xs ${sortBy === 'email' ? (sortDir === 'asc' ? '↑' : '↓') : ''}`} />
                  </th>
                  <th scope="col" className="px-4 py-3 text-left">Phone</th>
                  <th scope="col" onClick={() => handleSort('department')} className="cursor-pointer px-4 py-3 text-left">Department {sortBy === 'department' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}</th>
                  <th scope="col" onClick={() => handleSort('designation')} className="cursor-pointer px-4 py-3 text-left">
                    Designation <span className={`ml-1 text-xs ${sortBy === 'designation' ? (sortDir === 'asc' ? '↑' : '↓') : ''}`} />
                  </th>
                  <th scope="col" onClick={() => handleSort('hireDate')}>
                    Joining Date <span className={`ml-1 text-xs ${sortBy === 'hireDate' ? (sortDir === 'asc' ? '↑' : '↓') : ''}`} />
                  </th>
                  <th scope="col" onClick={() => handleSort('status')} className="cursor-pointer px-4 py-3 text-left">Status {sortBy === 'status' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.map((emp) => {
                  const statusVariant = STATUS_VARIANT[emp.employmentStatus] ?? 'default';
                  const isActive = emp.employmentStatus === 'ACTIVE';
                  const name = `${emp.user.firstName} ${emp.user.lastName}`;
                  return (
                    <tr key={emp.id} className="transition-colors hover:bg-muted/50">
                      <td className="px-4 py-3 text-sm text-[#13294b]">{emp.employeeId}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={name} src={resolveAvatarUrl(emp.user.avatarUrl, emp.user.id)} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-foreground truncate">{name}</p>
                            <p className="text-xs text-muted-foreground truncate">{emp.designation?.name ?? emp.department?.name ?? 'Employee'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-foreground">{emp.user.email}</td>
                      <td className="px-4 py-3 text-sm text-foreground">{emp.user.phone ?? '—'}</td>
                      <td className="px-4 py-3 text-sm text-foreground">{emp.department?.name ?? '—'}</td>
                      <td className="px-4 py-3 text-sm text-foreground">{emp.designation?.name ?? '—'}</td>
                      <td className="px-4 py-3 text-sm text-foreground">{new Date(emp.hireDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                      <td className="px-4 py-3">
                        <Badge variant={statusVariant}>{STATUS_LABEL[emp.employmentStatus] ?? emp.employmentStatus}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <span className="relative inline-block">
                          <Dropdown
                            trigger={<Button variant="ghost" size="icon" aria-label={`Actions for ${name}`}><IconUser className="h-4 w-4" /></Button>}
                            items={[
                              ...(!archivedView ? [{ id: 'view', label: 'View', icon: <IconEye className="h-4 w-4" />, onClick: () => router.push(`/employees/${emp.id}`) }, { id: 'edit', label: 'Edit', icon: <IconEdit className="h-4 w-4" />, onClick: () => router.push(`/employees/${emp.id}/edit`) }] : []),
                              ...(canManageLifecycle && !archivedView && isActive ? [{ id: 'deactivate', label: 'Deactivate employment', danger: true, icon: <IconX className="h-4 w-4" />, onClick: () => { setConfirmTarget({ id: emp.id, to: 'INACTIVE', label: 'Deactivate' }); setConfirmOpen(true); } }] : []),
                              ...(canManageLifecycle && !archivedView && emp.employmentStatus === 'INACTIVE' ? [{ id: 'activate', label: 'Reactivate employment', icon: <IconX className="h-4 w-4" />, onClick: () => { setConfirmTarget({ id: emp.id, to: 'ACTIVE', label: 'Reactivate' }); setConfirmOpen(true); } }] : []),
                              ...(canManageLifecycle && !archivedView && ['INACTIVE', 'TERMINATED', 'RESIGNED', 'RETIRED'].includes(emp.employmentStatus) ? [{ id: 'archive', label: 'Archive record', danger: true, icon: <IconX className="h-4 w-4" />, onClick: () => void handleArchive(emp.id) }] : []),
                              ...(canDeleteEmployees ? [{ id: 'delete', label: 'Delete Employee', danger: true, icon: <Trash2 className="h-4 w-4" />, onClick: () => { setDeleteTarget(emp); setDeleteIdentity(''); setDeleteChecked(false); setStatusActionError(null); } }] : []),
                              ...(canManageLifecycle && archivedView ? [{ id: 'restore', label: 'Restore record', icon: <IconX className="h-4 w-4" />, onClick: () => void handleRestore(emp.id) }] : []),
                            ]}
                          />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>}

          <Pagination
            page={meta.page}
            pageSize={meta.pageSize}
            total={meta.total}
            onPageChange={(page) => setMeta((m) => ({ ...m, page }))}
            onPageSizeChange={(size) => setMeta((m) => ({ ...m, pageSize: size, page: 1 }))}
          />

        </>
      )}

      {confirmOpen && (
        <ConfirmDialog
          open={confirmOpen}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => { void handleStatusUpdate(); }}
          title={`Confirm ${confirmTarget?.label}`}
          description={`Are you sure you want to ${confirmTarget?.label.toLowerCase()} this employee?`}
          danger={confirmTarget?.to === 'INACTIVE'}
          confirmLabel={confirmTarget?.label}
        />
      )}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => { if (!deleteLoading) setDeleteTarget(null); }}
        title="Permanently delete employee?"
        size="md"
        footer={<><Button variant="ghost" disabled={deleteLoading} onClick={() => setDeleteTarget(null)}>Cancel</Button><Button variant="danger" disabled={!deleteIdentityMatches || !deleteChecked || deleteLoading} onClick={() => void handlePermanentDelete()}>{deleteLoading ? 'Deleting…' : 'Permanently delete'}</Button></>}
      >
        {deleteTarget && <div className="space-y-4">
          <p className="text-sm font-medium text-red-700">This action permanently deletes this employee and their associated HRM records. This cannot be undone.</p>
          <div className="rounded-lg bg-muted p-3 text-sm"><p className="font-semibold">{deleteTarget.user.firstName} {deleteTarget.user.lastName}</p><p className="text-muted-foreground">{deleteTarget.user.email}</p></div>
          <label className="block space-y-1 text-sm font-medium">Type the employee name and email to confirm
            <Input value={deleteIdentity} onChange={(event) => setDeleteIdentity(event.target.value)} placeholder="Full name and email" aria-label="Employee name and email confirmation" />
          </label>
          <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={deleteChecked} onChange={(event) => setDeleteChecked(event.target.checked)} /><span>I understand this permanently removes the employee and eligible associated records.</span></label>
          {statusActionError && <p role="alert" className="text-sm text-red-700">{statusActionError}</p>}
        </div>}
      </Dialog>
    </div>
  );
}
