'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LayoutGrid, List, Users, UserCheck, UserX, UserPlus, MoreVertical, Filter } from 'lucide-react';
import {
  fetchDepartments,
  fetchEmployeeStats,
  fetchEmployees,
  updateEmployeeStatus,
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
import { ConfirmDialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/EmptyState';
import { Pagination } from '@/components/ui/Pagination';
import { Dropdown } from '@/components/ui/Dropdown';
import { IconUser, IconSearch, IconX } from '@/components/ui/icons';
import { EmployeeCsvImport } from './EmployeeCsvImport';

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

type EmployeeSortKey = 'name' | 'email' | 'designation' | 'hireDate';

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
  const [statusActionError, setStatusActionError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [employmentStatus, setEmploymentStatus] = useState('');
  const [sortBy, setSortBy] = useState<EmployeeSortKey>('hireDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<{ id: string; to: EmploymentStatus; label: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setStatsError(null);
    try {
      const [employeesResult, statsResult] = await Promise.allSettled([
        fetchEmployees({
          search: search.trim() || undefined,
          departmentId: department || undefined,
          status: employmentStatus || undefined,
          page: meta.page,
          pageSize: meta.pageSize,
        }),
        fetchEmployeeStats(),
      ]);

      if (employeesResult.status === 'rejected') throw employeesResult.reason;
      setData(employeesResult.value.data);
      setMeta(employeesResult.value.meta);

      if (statsResult.status === 'fulfilled') {
        setStats(statsResult.value);
      } else {
        setStats(null);
        setStatsError(
          statsResult.reason instanceof Error
            ? statsResult.reason.message
            : 'Unable to load employee statistics.',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load employees');
    } finally {
      setLoading(false);
    }
  }, [search, department, employmentStatus, meta.page, meta.pageSize]);

  const handleSort = (key: EmployeeSortKey) => {
    setSortDir(sortBy === key && sortDir === 'asc' ? 'desc' : 'asc');
    setSortBy(key);
  };

  const resetFilters = () => {
    setSearch('');
    setDepartment('');
    setEmploymentStatus('');
    setSortBy('hireDate');
    setSortDir('desc');
    setMeta((m) => ({ ...m, page: 1 }));
  };
  const activeFilterCount = Number(Boolean(department)) + Number(Boolean(employmentStatus));

  const sortedData = useMemo(() => {
    const getSortValue = (employee: Employee): string => {
      switch (sortBy) {
        case 'name':
          return `${employee.user.firstName} ${employee.user.lastName}`;
        case 'email':
          return employee.user.email;
        case 'designation':
          return employee.designation?.name ?? '';
        case 'hireDate':
          return employee.hireDate;
      }
    };

    return [...data].sort((a, b) => {
      const comparison = getSortValue(a).localeCompare(getSortValue(b), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      return sortDir === 'asc' ? comparison : -comparison;
    });
  }, [data, sortBy, sortDir]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let active = true;
    fetchDepartments()
      .then((result) => {
        if (active) setDepartments(result);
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
      await updateEmployeeStatus(confirmTarget.id, confirmTarget.to);
      setConfirmOpen(false);
      setConfirmTarget(null);
      await load();
    } catch (err) {
      setStatusActionError(
        err instanceof Error ? err.message : 'Unable to update employee status.',
      );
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
                <Select label="Department" placeholder="All departments" value={department} onChange={(e) => { setDepartment(e.target.value); setMeta((m) => ({ ...m, page: 1 })); }} options={departments.map((d) => ({ value: d.id, label: d.name }))}/>
                <Select label="Employment status" placeholder="All statuses" value={employmentStatus} onChange={(e) => { setEmploymentStatus(e.target.value); setMeta((m) => ({ ...m, page: 1 })); }} options={EMPLOYMENT_STATUSES.map((s) => ({ value: s.id, label: s.label }))}/>
                <div className="flex justify-between gap-2"><Button type="button" variant="outline" size="sm" onClick={resetFilters}>Clear filters</Button><Button type="button" size="sm" onClick={() => setFiltersOpen(false)}>Apply filters</Button></div>
              </div>}
            </div>
            <div className="inline-flex rounded-md border border-border bg-card p-1" aria-label="Employee view">
              <button type="button" onClick={() => setViewMode('list')} aria-label="List view" aria-pressed={viewMode === 'list'} className={`grid h-8 w-8 place-items-center rounded ${viewMode === 'list' ? 'bg-[#fb6120] text-white' : 'text-muted-foreground hover:bg-muted'}`}><List className="h-4 w-4"/></button>
              <button type="button" onClick={() => setViewMode('grid')} aria-label="Grid view" aria-pressed={viewMode === 'grid'} className={`grid h-8 w-8 place-items-center rounded ${viewMode === 'grid' ? 'bg-[#fb6120] text-white' : 'text-muted-foreground hover:bg-muted'}`}><LayoutGrid className="h-4 w-4"/></button>
            </div>
            <EmployeeCsvImport onComplete={() => { void load(); }} />
            <Link href="/employees/new">
              <Button size="sm" className="bg-[#fb6120] hover:bg-[#e95313]">Add Employee</Button>
            </Link>
          </div>
        }
      />

      {error && (
        <ErrorState title="Unable to load employees" description={error} onRetry={load} className="max-w-md mx-auto" />
      )}

      {statusActionError && (
        <div className="rounded-xl border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger" role="alert">
          {statusActionError}
        </div>
      )}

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

      {loading && !error && (
        <div className="rounded-xl border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground" role="status" aria-live="polite">
          Loading employees…
        </div>
      )}

      {!loading && !error && (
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
                    onChange={(e) => { setSearch(e.target.value); setMeta((m) => ({ ...m, page: 1 })); }}
                  placeholder="Search by name, email, employee ID…"
                  aria-label="Search employees"
                  className="pl-10"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#e6e7e9] bg-white px-5 py-4"><h2 className="font-semibold text-[#13294b]">{viewMode === 'grid' ? 'Employees Grid' : 'Employee List'}</h2><span className="text-xs text-[#718096]">Showing {data.length} of {meta.total}</span></div>
          {!loading && !error && data.length === 0 ? <EmptyState title="No employees found" description="No employees match the current search and filters." action={<Button onClick={resetFilters}>Reset filters</Button>} className="max-w-md mx-auto" /> : null}
          {viewMode === 'grid' ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{sortedData.map((emp) => {
            const name = `${emp.user.firstName} ${emp.user.lastName}`;
            const isActive = emp.employmentStatus === 'ACTIVE';
            return <article key={emp.id} className="relative rounded-md border border-[#e5e7eb] bg-white p-5 text-center shadow-[0_1px_1px_rgba(15,23,42,.08)]">
              <span className="absolute right-3 top-3"><Dropdown trigger={<Button variant="ghost" size="icon" aria-label={`Actions for ${name}`}><MoreVertical className="h-4 w-4"/></Button>} items={[
                { id: 'view', label: 'View employee', icon: <IconEye className="h-4 w-4"/>, onClick: () => router.push(`/employees/${emp.id}`) },
                { id: 'edit', label: 'Edit employee', icon: <IconEdit className="h-4 w-4"/>, onClick: () => router.push(`/employees/${emp.id}/edit`) },
                { id: isActive ? 'deactivate' : 'activate', label: isActive ? 'Deactivate' : 'Activate', danger: isActive, icon: <IconX className="h-4 w-4"/>, onClick: () => { setConfirmTarget({ id: emp.id, to: isActive ? 'TERMINATED' : 'ACTIVE', label: isActive ? 'Deactivate' : 'Activate' }); setConfirmOpen(true); } },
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
                  <th scope="col" className="px-4 py-3 text-left">Emp ID</th>
                  <th scope="col" onClick={() => handleSort('name')} className="cursor-pointer px-4 py-3 text-left">Name <span className="ml-1 text-slate-500">↕</span></th>
                  <th scope="col" onClick={() => handleSort('email')} className="cursor-pointer px-4 py-3 text-left">
                    Email <span className={`ml-1 text-xs ${sortBy === 'email' ? (sortDir === 'asc' ? '↑' : '↓') : ''}`} />
                  </th>
                  <th scope="col" className="px-4 py-3 text-left">Phone</th>
                  <th scope="col" onClick={() => handleSort('designation')} className="cursor-pointer px-4 py-3 text-left">
                    Designation <span className={`ml-1 text-xs ${sortBy === 'designation' ? (sortDir === 'asc' ? '↑' : '↓') : ''}`} />
                  </th>
                  <th scope="col" onClick={() => handleSort('hireDate')}>
                    Joining Date <span className={`ml-1 text-xs ${sortBy === 'hireDate' ? (sortDir === 'asc' ? '↑' : '↓') : ''}`} />
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sortedData.map((emp) => {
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
                              { id: 'view', label: 'View', icon: <IconEye className="h-4 w-4" />, onClick: () => router.push(`/employees/${emp.id}`) },
                              { id: 'edit', label: 'Edit', icon: <IconEdit className="h-4 w-4" />, onClick: () => router.push(`/employees/${emp.id}/edit`) },
                              { id: isActive ? 'deactivate' : 'activate', label: isActive ? 'Deactivate' : 'Activate', danger: isActive, icon: <IconX className="h-4 w-4" />, onClick: () => { setConfirmTarget({ id: emp.id, to: isActive ? 'TERMINATED' : 'ACTIVE', label: isActive ? 'Deactivate' : 'Activate' }); setConfirmOpen(true); } },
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

          <div className="mt-2 text-xs text-muted-foreground">
            Sorting applies to the current page; the API does not expose server-side sorting.
          </div>
        </>
      )}

      {confirmOpen && (
        <ConfirmDialog
          open={confirmOpen}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => { void handleStatusUpdate(); }}
          title={`Confirm ${confirmTarget?.label}`}
          description={`Are you sure you want to ${confirmTarget?.label.toLowerCase()} this employee?`}
          danger={confirmTarget?.to === 'TERMINATED'}
          confirmLabel={confirmTarget?.label}
        />
      )}
    </div>
  );
}
