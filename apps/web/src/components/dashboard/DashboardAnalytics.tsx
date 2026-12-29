'use client';

import { Component, Fragment, useEffect, useMemo, useRef, useState, type ErrorInfo } from 'react';
import Link from 'next/link';
import {
  Briefcase,
  Calendar,
  ClipboardCheck,
  Filter,
  Download,
  UserCheck,
  UserPlus,
  Users,
  Umbrella,
} from 'lucide-react';
import { apiFetch } from '@/lib/http';
import { standardDepartmentOptions } from '@/lib/employees';
import type { AuthUser } from '@/lib/auth';
import { PrivateImage } from '@/components/PrivateImage';
import { resolveAvatarUrl } from '@/lib/http';
import { dashboardAttendanceOverview, dashboardAttendancePoints } from '@/lib/dashboard-attendance';
import { dashboardWidgetUrl } from '@/lib/dashboard-widget-request';

type Point = { label: string; value: number };
type Workforce = { total: number; active: number; inactive: number; joiners: number; recentJoiners: Array<{ employeeId: string; hireDate: string; user: { id: string; firstName: string; lastName: string; avatarUrl: string | null }; department: { name: string } | null; designation: { name: string } | null }>; byStatus: Array<{ status: string; count: number }>; byDepartment: Array<{ departmentId: string | null; name: string; count: number }>; byEmploymentType: Array<{ type: string; count: number }>; joinersByMonth: Array<{ month: string; count: number }> };
type Attendance = { totalRecords: number; present: number; absent: number; late: number; attendancePercent: number; byStatus: Array<{ status: string; count: number }>; history: Array<{ date: string; status: string; checkInAt: string | null; checkOutAt: string | null; employeeId: string; firstName: string; lastName: string; designation: string; department: string }>; byDepartment: Array<{ department: string; count: number }>; trend: Array<{ date: string; count: number }> };
type Leave = { total: number; onLeaveToday?: number; byStatus: Array<{ status: string; count: number }>; byType: Array<{ type: string; count: number }>; recentApplications: Array<{ status: string; startDate: string; endDate: string; daysRequested: number; createdAt: string; leaveType: string; employeeId: string; firstName: string; lastName: string; department: string; designation: string }> };
type AttendanceSummary = { date: string; totalEmployees: number; present: number; late: number; absent: number; onLeave: number; incomplete: number; halfDay: number; earlyLeave: number; notCheckedIn: number };
type Recruitment = { openJobs: number; openPositions?: number; applicants: number; interviews: number };
type Application = { id: string; stage: string; appliedAt: string; candidate: { firstName: string; lastName: string; experienceYears: number | null }; jobOpening: { title: string } };
type DirectoryEmployee = { employeeId: string; hireDate: string; user: { id: string; firstName: string; lastName: string; avatarUrl: string | null }; department: { name: string } | null; designation: { name: string } | null };
type Birthday = { id: string; employeeName: string; department: string; date: string; daysUntil: number };
type Notification = { id: string; title: string; message: string; eventType: string; createdAt: string; readAt: string | null };
type ShiftAssignment = { id: string; effectiveFrom: string; effectiveTo: string | null; shift: { name: string; startTime: string; endTime: string }; employeeProfile: { employeeId: string; user: { firstName: string; lastName: string } }; department: { name: string } | null };
type Documents = { completion: { pending: number; missing: number; rejected: number } };
type Payroll = { totals: { processedRecords: number }; byStatus: Array<{ status: string; count: number }> };
type ProjectRecord = { id: string; code: string; name: string; status: string; priority: string; manager: { firstName: string; lastName: string } | null; members: Array<{ user: { id: string; firstName: string; lastName: string } }>; estimatedHours: number; progress: number; taskCount: number; completedCount: number };
type ProjectTask = { id: string; title: string; status: string; priority: string; dueDate: string | null; project: { id: string; name: string } };
type VendorFinancials = { purchases: { count: number; totalAmount: number }; note: string };
type LoadState<T> = { value: T | null; error: string; loading: boolean };

class DashboardWidgetBoundary extends Component<{ name: string; children: React.ReactNode }, { error: Error | null; retryKey: number }> {
  override state = { error: null as Error | null, retryKey: 0 };

  static getDerivedStateFromError(error: Error) { return { error }; }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[dashboard-widget-error]', {
      widget: this.props.name,
      message: error.message,
      stack: error.stack,
      componentStack: info.componentStack,
    });
  }

  override render() {
    if (this.state.error) return <div role="alert" className="flex min-h-36 flex-col items-center justify-center gap-3 rounded-lg border border-danger/30 bg-danger/5 p-4 text-center text-sm"><span>{this.props.name} could not be displayed. Other dashboard sections remain available.</span><button type="button" onClick={() => this.setState((state) => ({ error: null, retryKey: state.retryKey + 1 }))} className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted">Retry section</button></div>;
    return <Fragment key={this.state.retryKey}>{this.props.children}</Fragment>;
  }
}

const employmentStatusColors: Record<string, string> = {
  ACTIVE: 'var(--success)',
  PROBATION: 'var(--info)',
  LEAVE_WITHOUT_PAY: 'var(--warning)',
  NOTICE_PERIOD: 'var(--accent)',
  TERMINATED: 'var(--danger)',
  RESIGNED: 'var(--danger)',
  RETIRED: 'var(--muted-foreground)',
  INACTIVE: 'var(--muted-foreground)',
};
const attendanceStatusColors: Record<string, string> = {
  PRESENT: 'var(--success)',
  LATE: 'var(--warning)',
  ABSENT: 'var(--danger)',
  ON_LEAVE: 'var(--info)',
  HALF_DAY: 'var(--accent)',
  EARLY_LEAVE: 'var(--muted-foreground)',
};

async function fetchReport<T>(path: string, query: string): Promise<T> {
  const response = await apiFetch(dashboardWidgetUrl(path, query));
  if (!response.ok) throw new Error('Dashboard data could not be loaded. Check access and retry in a moment.');
  return await response.json() as T;
}

function Card({ title, subtitle, action, children, className = '' }: { title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <article className={`min-w-0 overflow-hidden rounded-md border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,.12)] ${className}`}><div className="flex min-h-14 items-center justify-between gap-3 border-b border-border px-5 py-3"><div><h2 className="text-sm font-semibold">{title}</h2>{subtitle && <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>}</div>{action}</div><div className="p-5"><DashboardWidgetBoundary name={title}>{children}</DashboardWidgetBoundary></div></article>;
}

function ReferenceEmpty({ children }: { children: React.ReactNode }) { return <div className="flex min-h-36 items-center justify-center rounded-md border border-dashed border-border bg-muted/20 px-5 py-6 text-center text-sm text-muted-foreground">{children}</div>; }

function EmptyChart({ text }: { text: string }) { return <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-border px-4 text-center text-sm text-muted-foreground">{text}</div>; }

const departmentChartColors = ['#e11d48', '#0f766e', '#2563eb', '#ea580c', '#9333ea', '#4d7c0f', '#0891b2', '#c026d3'];

function DepartmentBars({ points }: { points: Point[] }) {
  const data = points.flatMap((point) => {
    const label = typeof point.label === 'string' ? point.label.trim() : '';
    return label ? [{ ...point, label }] : [];
  });
  if (!data.length) return <EmptyChart text="No department employee records are available." />;
  const width = 720;
  const height = 300;
  const left = 42;
  const right = 16;
  const top = 18;
  const bottom = 94;
  const chartWidth = width - left - right;
  const chartHeight = height - top - bottom;
  const max = Math.max(1, ...data.map((point) => point.value));
  const x = (index: number) => left + (data.length === 1 ? chartWidth / 2 : index * chartWidth / (data.length - 1));
  const y = (value: number) => top + chartHeight - value / max * chartHeight;
  const line = data.map((point, index) => `${index ? 'L' : 'M'} ${x(index)} ${y(point.value)}`).join(' ');
  const area = `${line} L ${x(data.length - 1)} ${top + chartHeight} L ${x(0)} ${top + chartHeight} Z`;
  const ticks = [0, Math.ceil(max / 2), max];
  return <div className="min-w-0 overflow-hidden" role="img" aria-label={`Employee counts by department: ${data.map((point) => `${point.label}, ${point.value}`).join('; ')}`}>
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full overflow-visible" aria-hidden="true">
      <defs><linearGradient id="department-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#f97316" stopOpacity=".28"/><stop offset="100%" stopColor="#f97316" stopOpacity=".02"/></linearGradient></defs>
      {ticks.map((tick, index) => <g key={`${tick}-${index}`}><line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="currentColor" className="text-border" strokeDasharray="3 4"/><text x={left - 8} y={y(tick) + 4} textAnchor="end" fill="currentColor" className="text-muted-foreground" fontSize="20">{tick}</text></g>)}
      <path d={area} fill="url(#department-area)"/>
      {data.slice(1).map((point, index) => <path key={`segment-${point.label}-${index}`} d={`M ${x(index)} ${y(data[index]!.value)} L ${x(index + 1)} ${y(point.value)}`} fill="none" stroke={departmentChartColors[index % departmentChartColors.length]} strokeWidth="5" strokeLinecap="round"/>)}
      {data.map((point, index) => <g key={`${point.label}-${index}`}><circle cx={x(index)} cy={y(point.value)} r="8" fill={departmentChartColors[index % departmentChartColors.length]} stroke="white" strokeWidth="3"><title>{point.label}: {point.value} employees</title></circle><text x={x(index)} y={top + chartHeight + 25} textAnchor="middle" fill="currentColor" className="text-muted-foreground" fontSize="18">{point.label.length > 16 ? `${point.label.slice(0, 14)}…` : point.label}<title>{point.label}</title></text></g>)}
      <text x={10} y={top + chartHeight / 2} transform={`rotate(-90 10 ${top + chartHeight / 2})`} textAnchor="middle" fill="currentColor" className="text-muted-foreground" fontSize="20">Employees</text>
    </svg>
  </div>;
}

function StatusDonut({ points, colors }: { points: Point[]; colors: Record<string, string> }) {
  const data = points.filter((point) => point.value > 0);
  const total = data.reduce((sum, point) => sum + point.value, 0);
  if (!total) return <EmptyChart text="No records in this period." />;
  let offset = 0;
  const stops = data.map((point) => {
    const color = colors[point.label] ?? 'var(--muted-foreground)';
    const start = offset / total * 100;
    offset += point.value;
    return `${color} ${start}% ${offset / total * 100}%`;
  }).join(', ');
  return (
    <div className="flex min-h-48 flex-wrap items-center justify-center gap-6">
      <div role="img" aria-label={`Status distribution: ${data.map((point) => `${point.label.replaceAll('_', ' ')} ${point.value}`).join(', ')}`} className="grid h-40 w-40 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(${stops})` }}>
        <div className="grid h-24 w-24 place-items-center rounded-full bg-card text-center"><span><strong className="block text-2xl tabular-nums">{total}</strong><small className="text-muted-foreground">total</small></span></div>
      </div>
      <ul className="space-y-2 text-sm">{data.map((point) => <li key={point.label} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: colors[point.label] ?? 'var(--muted-foreground)' }} />{point.label.replaceAll('_', ' ').toLowerCase()}<strong className="ml-2 tabular-nums">{point.value}</strong></li>)}</ul>
    </div>
  );
}

function EmployeeStatus({ workforce }: { workforce: Workforce }) {
  const rows = workforce.byStatus.filter((item) => item.count > 0);
  const total = rows.reduce((sum, item) => sum + item.count, 0);
  if (!total) return <EmptyChart text="No employee status records are available." />;
  return (
    <div>
      <div role="img" aria-label={`Employee status distribution across ${total} employees`} className="flex h-4 overflow-hidden rounded-full bg-muted">
        {rows.map((item) => <span key={item.status} title={`${item.status.replaceAll('_', ' ')}: ${item.count}`} style={{ width: `${item.count / total * 100}%`, backgroundColor: employmentStatusColors[item.status] ?? 'var(--muted-foreground)' }} />)}
      </div>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {rows.map((item) => <li key={item.status} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
          <span className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: employmentStatusColors[item.status] ?? 'var(--muted-foreground)' }} /><span className="truncate capitalize">{item.status.replaceAll('_', ' ').toLowerCase()}</span></span>
          <span className="shrink-0 text-right"><strong className="tabular-nums">{item.count}</strong><small className="ml-2 text-muted-foreground">{Math.round(item.count / total * 100)}%</small></span>
        </li>)}
      </ul>
    </div>
  );
}

function Avatar({ user, name }: { user: { id: string; avatarUrl: string | null }; name: string }) {
  const source = resolveAvatarUrl(user.avatarUrl, user.id);
  return <span className="relative grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/10 text-xs font-semibold text-primary">
    {name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()}
    {source && <PrivateImage src={source} alt="" className="absolute inset-0 h-full w-full object-cover" />}
  </span>;
}

function TrendChart({ points, area = false }: { points: Point[]; area?: boolean }) {
  const data = points.slice(-24);
  if (!data.some((point) => point.value > 0)) return <EmptyChart text="No records in this period." />;
  const width = 600; const height = 170; const pad = 12; const max = Math.max(1, ...data.map((point) => point.value));
  const coords = data.map((point, index) => [pad + (data.length < 2 ? (width - 2 * pad) / 2 : index * (width - 2 * pad) / (data.length - 1)), height - pad - (point.value / max) * (height - 2 * pad)] as const);
  const line = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const fill = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;
  return <div><svg role="img" aria-label={`${area ? 'Area' : 'Line'} chart: ${data.map((p) => `${p.label} ${p.value}`).join(', ')}`} viewBox={`0 0 ${width} ${height}`} className="h-44 w-full overflow-visible"><line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="currentColor" opacity=".18" />{area && <polygon points={fill} fill="var(--primary)" opacity=".14" />}<polyline points={line} fill="none" stroke="var(--primary)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />{coords.map(([x, y], index) => <circle key={`${x}-${index}`} cx={x} cy={y} r="3.5" fill="var(--primary)"><title>{`${data[index]?.label}: ${data[index]?.value}`}</title></circle>)}</svg><div className="flex justify-between gap-2 text-[10px] text-muted-foreground"><span>{data[0]?.label}</span><span>{data[Math.floor(data.length / 2)]?.label}</span><span>{data[data.length - 1]?.label}</span></div></div>;
}

function useWidget<T>(path: string, query: string, enabled = true, waiting = false) {
  const [state, setState] = useState<LoadState<T>>({ value: null, error: '', loading: enabled || waiting });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { let active = true; if (!enabled) { setState({ value: null, error: '', loading: waiting }); return () => { active = false; }; } setState((old) => ({ ...old, loading: true, error: '' })); void fetchReport<T>(path, query).then((value) => { if (active) setState({ value, error: '', loading: false }); }).catch((cause) => { if (active) setState({ value: null, error: cause instanceof Error ? cause.message : 'Unable to load report', loading: false }); }); return () => { active = false; }; }, [path, query, enabled, waiting, attempt]);
  return { ...state, retry: () => setAttempt((value) => value + 1) };
}

function useDeferredWidget<T>(path: string, query: string, eligible: boolean, ready: boolean) {
  return useWidget<T>(path, query, eligible && ready, eligible && !ready);
}

function WidgetContent<T>({ state, children }: { state: LoadState<T> & { retry?: () => void }; children: (value: T) => React.ReactNode }) {
  if (state.loading) return <div aria-busy="true" className="h-48 animate-pulse rounded-lg bg-muted" />;
  if (state.error) return <div role="alert" className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-lg border border-border bg-muted/50 p-4 text-center text-sm text-muted-foreground"><span>This report could not be loaded. Your other dashboard sections are still available.</span><button type="button" onClick={state.retry} className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted">Retry report</button></div>;
  return state.value ? <>{children(state.value)}</> : <EmptyChart text="No data available." />;
}

function WidgetError({ retry }: { retry: () => void }) {
  return <div role="alert" className="flex min-h-36 flex-col items-center justify-center gap-3 rounded-md border border-border bg-muted/50 p-4 text-center text-sm text-muted-foreground"><span>Dashboard data could not be loaded. Check access and retry in a moment.</span><button type="button" onClick={retry} className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted">Retry widget</button></div>;
}

function PendingLeaveList({ applications }: { applications: Leave['recentApplications'] }) {
  const pending = applications.filter((item) => item.status === 'PENDING');
  if (!pending.length) return <EmptyChart text="No pending leave requests in this period." />;
  return (
    <ul className="divide-y divide-border">
      {pending.slice(0, 5).map((item, index) => (
        <li key={`${item.employeeId}-${item.createdAt}-${index}`} className="flex items-center justify-between gap-3 py-3 text-sm">
          <div className="min-w-0">
            <p className="truncate font-medium">{item.firstName} {item.lastName} · {item.leaveType}</p>
            <p className="text-xs text-muted-foreground">{new Date(item.startDate).toLocaleDateString()} – {new Date(item.endDate).toLocaleDateString()} · {item.daysRequested} days</p>
          </div>
          <span className="shrink-0 rounded-full bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning">Pending</span>
        </li>
      ))}
    </ul>
  );
}

export function DashboardAnalytics({ user }: { user: AuthUser | null }) {
  const isAdmin = user?.role === 'org_admin';
  const can = (permission: string) => isAdmin || Boolean(user?.permissions.includes(permission));
  const hasPlanModule = (module: string) => user?.planModules == null || user.planModules.includes(module) || (module === 'employee-engagement' && user.planModules.includes('engagement'));
  const now = new Date();
  const [period, setPeriod] = useState('month');
  const initialStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [from, setFrom] = useState(initialStart.toISOString().slice(0, 10)); const [to, setTo] = useState(now.toISOString().slice(0, 10));
  const defaultRangeApplied = useRef(false);
  const [departmentId, setDepartmentId] = useState('');
  const [employmentType, setEmploymentType] = useState('');
  const [attendanceStatus, setAttendanceStatus] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [secondaryWidgetsReady, setSecondaryWidgetsReady] = useState(false);
  const secondaryWidgetsSentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = secondaryWidgetsSentinel.current;
    if (!node) return;
    if (!('IntersectionObserver' in window)) {
      setSecondaryWidgetsReady(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setSecondaryWidgetsReady(true);
      observer.disconnect();
    }, { rootMargin: '200px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const todayAttendance = useWidget<AttendanceSummary>('/attendance/summary', '', can('attendance.view') && hasPlanModule('attendance'));
  const summary = todayAttendance.value;
  const organizationToday = summary?.date ?? now.toISOString().slice(0, 10);
  const reportFrom = period === 'month' && summary?.date && !defaultRangeApplied.current ? `${summary.date.slice(0, 7)}-01` : from;
  const reportTo = period === 'month' && summary?.date && !defaultRangeApplied.current ? summary.date : to;
  const query = useMemo(() => new URLSearchParams({ from: reportFrom, to: reportTo, ...(departmentId ? { departmentId } : {}) }).toString(), [reportFrom, reportTo, departmentId]);
  const workforceQuery = useMemo(() => new URLSearchParams({ from: reportFrom, to: reportTo, ...(departmentId ? { departmentId } : {}), ...(employmentType ? { employmentType } : {}) }).toString(), [reportFrom, reportTo, departmentId, employmentType]);
  const attendanceQuery = useMemo(() => new URLSearchParams({ from: reportFrom, to: reportTo, ...(departmentId ? { departmentId } : {}), ...(attendanceStatus ? { status: attendanceStatus } : {}) }).toString(), [reportFrom, reportTo, departmentId, attendanceStatus]);
  const attendanceRangeReady = period !== 'month' || Boolean(summary?.date);
  const workforce = useWidget<Workforce>('/reports/workforce', workforceQuery, can('employees.view') && hasPlanModule('employees'));
  const departmentList = useWidget<Array<{ id: string; name: string }>>('/employees/departments', '', filtersOpen && can('employees.view') && hasPlanModule('employees'));
  const attendance = useWidget<Attendance>('/reports/attendance', attendanceQuery, can('attendance.view') && hasPlanModule('attendance') && attendanceRangeReady, can('attendance.view') && hasPlanModule('attendance') && !attendanceRangeReady);
  useEffect(() => {
    if (defaultRangeApplied.current || period !== 'month' || !summary?.date) return;
    defaultRangeApplied.current = true;
    setFrom(`${summary.date.slice(0, 7)}-01`);
    setTo(summary.date);
  }, [period, summary?.date]);
  const leave = useWidget<Leave>('/reports/leave', query, can('leave.view') && hasPlanModule('leave'));
  const recruitment = useWidget<Recruitment>('/reports/recruitment', query, can('recruitment.view.dashboard') && hasPlanModule('recruitment'));
  const applications = useDeferredWidget<Application[]>('/recruitment/applications', '', can('recruitment.view.applications') && hasPlanModule('recruitment'), secondaryWidgetsReady);
  const directory = useDeferredWidget<{ data: DirectoryEmployee[] }>('/employees', 'page=1&pageSize=5', can('employees.view') && hasPlanModule('employees'), secondaryWidgetsReady);
  const birthdays = useDeferredWidget<Birthday[]>('/engagement/birthdays', '', can('engagement.view') && hasPlanModule('employee-engagement'), secondaryWidgetsReady);
  const notifications = useDeferredWidget<Notification[]>('/notifications', '', true, secondaryWidgetsReady);
  const shiftAssignments = useDeferredWidget<ShiftAssignment[]>('/attendance/shift-assignments', '', can('attendance.view') && hasPlanModule('attendance'), secondaryWidgetsReady);
  const documents = useWidget<Documents>('/reports/documents', query, can('documents.view') && hasPlanModule('documents'));
  const payroll = useDeferredWidget<Payroll>('/reports/payroll', query, can('payroll.view') && hasPlanModule('payroll'), secondaryWidgetsReady);
  const vendorFinancials = useDeferredWidget<VendorFinancials>('/reports/vendors', query, can('vendors.view') && hasPlanModule('vendors'), secondaryWidgetsReady);
  const hasProjects = can('projects.view') && hasPlanModule('projects');
  const hideManagerTasks = ['org_admin', 'hr_manager'].includes(user?.role ?? '') && hasPlanModule('onboarding-offboarding');
  const projectStats = useWidget<{ projects: number }>('/projects/stats/summary', '', hasProjects);
  const projectList = useDeferredWidget<{ items: ProjectRecord[] }>('/projects?page=1&limit=5&sortBy=updatedAt&sortOrder=desc', '', hasProjects, secondaryWidgetsReady);
  const myTasksQuery = useMemo(() => user?.id ? new URLSearchParams({ assigneeId: user.id }).toString() : '', [user?.id]);
  const myAssignedTasks = useDeferredWidget<ProjectTask[]>('/projects/tasks', myTasksQuery, hasProjects && !hideManagerTasks && Boolean(user?.id), secondaryWidgetsReady);
  const weekDates = useMemo(() => {
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
  }, []);
  const weekTaskQuery = useMemo(() => new URLSearchParams({ dueFrom: weekDates.from, dueTo: weekDates.to, ...(isAdmin && user?.id ? { assigneeId: user.id } : {}) }).toString(), [weekDates, isAdmin, user?.id]);
  const weekTasks = useDeferredWidget<ProjectTask[]>('/projects/tasks', weekTaskQuery, hasProjects, secondaryWidgetsReady);
  const pendingDocs = documents.value?.completion.pending;
  const attendanceOverview = summary ? dashboardAttendanceOverview(summary) : null;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const hasEmployees = can('employees.view') && hasPlanModule('employees');
  const hasAttendance = can('attendance.view') && hasPlanModule('attendance');
  const hasRecruitment = can('recruitment.view.dashboard') && hasPlanModule('recruitment');
  const referenceKpis = [
    { label: 'Attendance Overview', value: attendanceOverview ? `${attendanceOverview.checkedIn}/${attendanceOverview.eligibleEmployeeDays}` : undefined, note: summary ? `${summary.late} late today` : 'Today’s attendance summary', icon: Calendar, color: '#F96324', href: '/attendance', state: todayAttendance },
    { label: 'Total Employees', value: workforce.value?.total, note: 'Employees in this organization', icon: Users, color: '#0B5265', href: '/employees', state: workforce },
    { label: 'Total No. of Projects', value: projectStats.value?.projects, note: 'Active projects in this organization', icon: Briefcase, color: '#2684FF', href: '/projects', state: projectStats },
    { label: 'Documents Pending', value: documents.value ? documents.value.completion.pending + documents.value.completion.missing + documents.value.completion.rejected : undefined, note: 'Missing, awaiting review, or resubmission required', icon: ClipboardCheck, color: '#F5368B', href: '/documents', state: documents },
    { label: 'Open Positions', value: recruitment.value?.openPositions, note: 'Active vacancies in this organization', icon: Briefcase, color: '#B841C7', href: '/recruitment/jobs', state: recruitment },
    { label: 'On Leave Today', value: leave.value?.onLeaveToday, note: 'Approved leave covering today', icon: Umbrella, color: '#E90012', href: '/leave', state: leave },
    { label: 'Job Applicants', value: recruitment.value?.applicants, note: hasRecruitment ? `${recruitment.value?.openJobs ?? 0} open positions` : 'Recruitment is not available', icon: UserPlus, color: '#00C95A', href: '/recruitment', state: recruitment },
    { label: 'New Hire', value: workforce.value?.joiners, note: `Hired ${from} – ${to}`, icon: UserCheck, color: '#202529', href: '/employees', state: workforce },
  ];
  const downloadReport = async () => {
    setExporting(true);
    setExportError('');
    try {
      const params = new URLSearchParams({ section: 'overview', format: 'csv', from, to });
      if (departmentId) params.set('departmentId', departmentId);
      const response = await apiFetch(`/reports/export?${params}`);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(typeof body.message === 'string' ? body.message : `Export failed (${response.status})`);
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'organization-dashboard.csv';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setExportError(cause instanceof Error ? cause.message : 'Dashboard export failed.');
    } finally {
      setExporting(false);
    }
  };
  const welcomeActions = [
    ...(can('attendance.manage') && hasPlanModule('attendance') ? [{ label: 'Add Schedule', href: '/attendance/shifts', icon: Calendar }] : []),
    ...(can('leave.approve') && hasPlanModule('leave') ? [{ label: 'Review Requests', href: '/leave/approvals', icon: ClipboardCheck }] : []),
  ];
  const directoryEmployees = directory.value?.data ?? [];
  const standardDepartments = standardDepartmentOptions(departmentList.value ?? []);
  const recentNotifications = notifications.value?.slice(0, 6) ?? [];
  const visibleApplications = applications.value?.slice(0, 4) ?? [];
  const activeShifts = (shiftAssignments.value ?? []).filter((item) => !item.effectiveTo).slice(0, 4);
  const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(new Date(`${from}T00:00:00`));
  return <section className="space-y-5 text-[13px]">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-2xl font-semibold tracking-tight">{user?.role === 'hr_manager' ? 'HR Dashboard' : 'Admin Dashboard'}</h1></div><div className="flex flex-wrap items-center gap-2">{can('reports.view') && <button type="button" onClick={() => void downloadReport()} disabled={exporting} className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-3 font-medium hover:bg-muted disabled:opacity-60"><Download className="h-4 w-4" aria-hidden="true" />{exporting ? 'Exporting…' : 'Export'}</button>}<div className="relative"><button type="button" aria-label="Choose dashboard month" aria-expanded={calendarOpen} onClick={() => setCalendarOpen((open) => !open)} className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-3 hover:bg-muted"><Calendar className="h-4 w-4"/><span>{monthLabel}</span></button>{calendarOpen && <div className="absolute right-0 z-20 mt-2 rounded-md border border-border bg-card p-3 shadow-lg"><label className="grid gap-1 text-xs text-muted-foreground">Month and year<input aria-label="Dashboard month and year" type="month" value={from.slice(0, 7)} onChange={(event) => { const selected = event.target.value; if (!selected) return; const parts = selected.split('-').map(Number); const year = parts[0] ?? new Date().getFullYear(); const month = parts[1] ?? new Date().getMonth() + 1; const lastDay = new Date(year, month, 0).getDate(); const isCurrent = selected === organizationToday.slice(0, 7); const currentDay = Number(organizationToday.slice(8, 10)); setPeriod('custom'); setFrom(`${selected}-01`); setTo(`${selected}-${String(isCurrent ? currentDay : lastDay).padStart(2, '0')}`); }} className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"/></label></div>}</div><select aria-label="Dashboard period" value={period} onChange={(event) => { const value = event.target.value; setPeriod(value); const date = new Date(`${organizationToday}T00:00:00.000Z`); let dateFrom: Date; if (value === 'month') dateFrom = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)); else if (value === 'quarter') dateFrom = new Date(Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3, 1)); else if (value === 'year') dateFrom = new Date(Date.UTC(date.getUTCFullYear(), 0, 1)); else { dateFrom = new Date(date); dateFrom.setUTCDate(dateFrom.getUTCDate() - 30); } setFrom(dateFrom.toISOString().slice(0, 10)); setTo(organizationToday); }} className="h-10 rounded-md bg-primary px-3 font-semibold text-primary-foreground"><option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option><option value="30days">Last 30 days</option><option value="custom">Custom range</option></select><button type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)} className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-3 font-medium hover:bg-muted"><Filter className="h-4 w-4"/>Filters</button></div>{exportError && <p role="alert" className="basis-full text-sm text-danger">{exportError}</p>}</div>

    <header className="flex flex-col gap-4 rounded-md border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,.12)] sm:flex-row sm:items-center sm:justify-between sm:px-5"><div className="flex min-w-0 items-center gap-3">{user && <Avatar user={{ id: user.id, avatarUrl: user.avatarUrl ?? null }} name={`${user.firstName} ${user.lastName}`} />}<div className="min-w-0"><h2 className="truncate text-lg font-semibold">Welcome Back, {user?.firstName ?? 'there'}</h2></div></div><div className="flex flex-wrap gap-2">{welcomeActions.map(({ label, href, icon: Icon }) => <Link key={href} href={href} className={`inline-flex h-10 items-center gap-2 rounded-md px-4 font-medium ${label === 'Review Requests' ? 'bg-primary text-primary-foreground' : 'border border-border bg-card hover:bg-muted'}`}><Icon className="h-4 w-4"/>{label}</Link>)}</div></header>

    {filtersOpen && <div className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-card p-3"><label><span className="sr-only">From</span><input aria-label="Start date" type="date" value={from} max={to} onChange={(event) => { setPeriod('custom'); setFrom(event.target.value); }} className="h-9 rounded-md border border-border bg-background px-2 text-xs"/></label><label><span className="sr-only">To</span><input aria-label="End date" type="date" value={to} min={from} max={organizationToday} onChange={(event) => { setPeriod('custom'); setTo(event.target.value); }} className="h-9 rounded-md border border-border bg-background px-2 text-xs"/></label>{hasEmployees && <label><span className="sr-only">Department filter</span><select aria-label="Department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className="h-9 rounded-md border border-border bg-background px-2 text-xs"><option value="">All Departments</option>{standardDepartments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}{hasEmployees && <label><span className="sr-only">Employment category</span><select aria-label="Employment category" value={employmentType} onChange={(event) => setEmploymentType(event.target.value)} className="h-9 rounded-md border border-border bg-background px-2 text-xs"><option value="">All employment types</option><option value="FULL_TIME">Full time</option><option value="PART_TIME">Part time</option><option value="CONTRACT">Contract</option><option value="INTERN">Intern</option><option value="SEASONAL">Seasonal</option></select></label>}{hasAttendance && <label><span className="sr-only">Attendance status</span><select aria-label="Attendance status" value={attendanceStatus} onChange={(event) => setAttendanceStatus(event.target.value)} className="h-9 rounded-md border border-border bg-background px-2 text-xs"><option value="">All statuses</option>{['PRESENT','LATE','ABSENT','ON_LEAVE','HALF_DAY','EARLY_LEAVE'].map((status) => <option key={status} value={status}>{status.replaceAll('_',' ')}</option>)}</select></label>}<button type="button" onClick={() => { setPeriod('month'); setFrom(`${organizationToday.slice(0, 7)}-01`); setTo(organizationToday); setDepartmentId(''); setEmploymentType(''); setAttendanceStatus(''); }} className="h-9 rounded-md border border-border px-3 text-xs hover:bg-muted">Reset</button></div>}

    <div className="grid gap-4 xl:grid-cols-12"><div className="grid gap-3 sm:grid-cols-2 xl:col-span-8 xl:grid-cols-4">{referenceKpis.map(({ label, value, note, icon: Icon, color, href, state }) => { const content = <><span className="grid h-10 w-10 place-items-center rounded-full text-white" style={{backgroundColor:color}}><Icon className="h-4 w-4" aria-hidden="true"/></span><p className="mt-2 truncate text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{state.loading ? <span aria-label="Loading" className="inline-block h-6 w-16 animate-pulse rounded bg-muted"/> : state.error ? <span className="text-sm text-muted-foreground">Unavailable</span> : value ?? <span className="text-sm font-medium text-muted-foreground">Unavailable</span>}</p><p className="mt-3 text-xs text-muted-foreground">{state.error ? 'Data could not be loaded' : note}</p></>; return href ? <Link key={label} href={href} className="min-h-40 rounded-md border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,.12)] transition-shadow hover:shadow-md">{content}</Link> : <article key={label} className="min-h-40 rounded-md border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,.12)]">{content}</article>; })}</div><Card title="Employees By Department" action={<span className="rounded-md border border-border px-2.5 py-1.5 text-xs">This Week</span>} className="xl:col-span-4">{hasEmployees ? <WidgetContent state={workforce}>{(data) => <><DepartmentBars points={data.byDepartment.map((item) => ({ label: item.name, value: item.count }))}/><p className="mt-4 text-xs text-muted-foreground">{data.total} employees across {data.byDepartment.length} departments</p></>}</WidgetContent> : <ReferenceEmpty>Employee reporting is not available for this role.</ReferenceEmpty>}</Card></div>

    <div ref={secondaryWidgetsSentinel} aria-hidden="true" className="h-px" />

    <div className="grid gap-4 xl:grid-cols-3">
      {hasEmployees ? <Card title="Employee Status" action={<span className="rounded-md border border-border px-2.5 py-1.5 text-xs">This Week</span>}><WidgetContent state={workforce}>{(data) => <EmployeeStatus workforce={data}/>}</WidgetContent></Card> : <Card title="Employee Status"><ReferenceEmpty>Employee reporting is not available.</ReferenceEmpty></Card>}
      {hasAttendance ? <Card title="Attendance Overview" action={<span className="rounded-md border border-border px-2.5 py-1.5 text-xs">Today</span>}><WidgetContent state={todayAttendance}>{(daily) => <StatusDonut points={dashboardAttendancePoints(daily)} colors={attendanceStatusColors}/>}</WidgetContent></Card> : <Card title="Attendance Overview"><ReferenceEmpty>Attendance reporting is not available.</ReferenceEmpty></Card>}
      <Card title="Clock-In/Out" action={hasAttendance ? <Link href="/attendance" className="text-xs text-primary">View Attendance</Link> : undefined}>
        {hasAttendance ? <WidgetContent state={attendance}>{(data) => { const clockIns = data.history.filter((row) => row.checkInAt); return clockIns.length ? <ul className="divide-y divide-border">{clockIns.slice(0,4).map((row,index) => { const name=`${row.firstName} ${row.lastName}`; return <li key={`${row.date}-${row.employeeId}-${index}`} className="flex items-center gap-3 py-3"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()}</span><div className="min-w-0 flex-1"><p className="truncate font-medium">{name}</p><p className="truncate text-xs text-muted-foreground">{row.designation || row.employeeId}</p></div><span className="rounded bg-success px-2 py-1 text-[10px] font-bold text-white">{new Date(row.checkInAt!).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</span></li>; })}</ul> : <ReferenceEmpty>No clock-in records for this period.</ReferenceEmpty>; }}</WidgetContent> : <ReferenceEmpty>Attendance records are not available.</ReferenceEmpty>}
      </Card>
    </div>

    <div className={`grid gap-4 ${hideManagerTasks ? 'xl:grid-cols-3' : 'xl:grid-cols-4'}`}><Card title="Top Performer" className="xl:col-span-1"><ReferenceEmpty>Performance reporting is unavailable because employee performance ratings are not configured.</ReferenceEmpty></Card><Card title="Job Applicants" action={hasRecruitment ? <Link href="/recruitment" className="text-xs text-primary">View All</Link> : undefined} className="xl:col-span-1">{hasRecruitment ? <WidgetContent state={recruitment}>{(data) => <><p className="text-3xl font-semibold tabular-nums">{data.applicants}</p><p className="mt-1 text-xs text-muted-foreground">Applicants · {data.openJobs} open jobs · {data.interviews} interviews</p>{applications.error ? <p role="status" className="mt-3 text-xs text-muted-foreground">Applicant details require recruitment.view.applications.</p> : applications.loading ? <div className="mt-3 h-16 animate-pulse rounded bg-muted"/> : visibleApplications.length ? <ul className="mt-3 divide-y divide-border">{visibleApplications.map((item)=><li key={item.id} className="py-2"><p className="font-medium">{item.candidate.firstName} {item.candidate.lastName}</p><p className="text-xs text-muted-foreground">{item.jobOpening.title} · {item.stage.toLowerCase()}</p></li>)}</ul> : <ReferenceEmpty>No applications are available for this period.</ReferenceEmpty>}</>}</WidgetContent> : <ReferenceEmpty>Recruitment data is unavailable for this role or plan.</ReferenceEmpty>}</Card><Card title="Employees" action={hasEmployees ? <Link href="/employees" className="text-xs text-primary">View All</Link> : undefined} className="xl:col-span-1">{!hasEmployees ? <ReferenceEmpty>Employee directory is not available.</ReferenceEmpty> : directory.loading ? <div aria-busy="true" className="h-40 animate-pulse rounded bg-muted"/> : directory.error ? <WidgetError retry={directory.retry}/> : directoryEmployees.length ? <ul className="divide-y divide-border">{directoryEmployees.map((employee)=><li key={employee.employeeId} className="flex items-center gap-3 py-2.5"><Avatar user={employee.user} name={`${employee.user.firstName} ${employee.user.lastName}`}/><div className="min-w-0"><p className="truncate font-medium">{employee.user.firstName} {employee.user.lastName}</p><p className="truncate text-xs text-muted-foreground">{employee.designation?.name ?? employee.department?.name ?? 'Employee'}</p></div><span className="ml-auto rounded bg-muted px-2 py-1 text-[10px]">{employee.department?.name ?? 'Unassigned'}</span></li>)}</ul> : <ReferenceEmpty>No employee records are available.</ReferenceEmpty>}</Card>{!hideManagerTasks && <Card title="My Tasks" action={hasProjects ? <Link href="/projects/tasks" className="text-xs text-primary">View All</Link> : undefined} className="xl:col-span-1">{!hasProjects ? <ReferenceEmpty>Task reporting is not available for this role or plan.</ReferenceEmpty> : myAssignedTasks.loading ? <div aria-busy="true" className="h-40 animate-pulse rounded bg-muted"/> : myAssignedTasks.error ? <ReferenceEmpty>Assigned tasks could not be loaded: {myAssignedTasks.error}</ReferenceEmpty> : myAssignedTasks.value?.length ? <ul className="divide-y divide-border">{myAssignedTasks.value.slice(0,5).map((task)=><li key={task.id} className="py-2.5"><Link href={`/projects/${task.project.id}`} className="font-medium hover:text-primary">{task.title}</Link><p className="mt-1 text-xs text-muted-foreground">{task.project.name} · {task.status.replaceAll('_',' ')}{task.dueDate ? ` · Due ${new Date(task.dueDate).toLocaleDateString()}` : ' · No due date'}</p></li>)}</ul> : <ReferenceEmpty>No tasks are assigned to you.</ReferenceEmpty>}</Card>}</div>

    <div className="grid gap-4 xl:grid-cols-12"><Card title="Vendor Purchases" subtitle="Recorded vendor expenses" className="xl:col-span-7">{!can('vendors.view') || !hasPlanModule('vendors') ? <ReferenceEmpty>Financial records are unavailable for this role or plan.</ReferenceEmpty> : vendorFinancials.loading ? <div aria-busy="true" className="h-32 animate-pulse rounded bg-muted"/> : vendorFinancials.error ? <ReferenceEmpty>Vendor expenses could not be loaded: {vendorFinancials.error}</ReferenceEmpty> : vendorFinancials.value ? <div className="rounded-lg border border-border bg-muted/30 p-4"><p className="text-xs text-muted-foreground">Recorded vendor purchases ({from} – {to})</p><p className="mt-2 text-2xl font-semibold tabular-nums">{vendorFinancials.value.purchases.totalAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p><p className="mt-1 text-xs text-muted-foreground">{vendorFinancials.value.purchases.count} valid purchase records; organization currency not specified on purchase records</p></div> : <ReferenceEmpty>No vendor purchases were recorded in this period.</ReferenceEmpty>}</Card></div>

    <div className="grid gap-4 xl:grid-cols-12"><Card title="Projects" action={hasProjects ? <Link href="/projects" className="text-xs text-primary">View all projects</Link> : undefined} className="xl:col-span-8">{!hasProjects ? <ReferenceEmpty>Project reporting is not available for this role or plan.</ReferenceEmpty> : projectList.loading ? <div aria-busy="true" className="h-40 animate-pulse rounded bg-muted"/> : projectList.error ? <ReferenceEmpty>Project data could not be loaded: {projectList.error}</ReferenceEmpty> : projectList.value?.items.length ? <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs"><thead className="bg-muted/60"><tr>{['Code','Project','Team','Hours','Tasks','Priority','Status / progress'].map((title)=><th key={title} className="px-3 py-3">{title}</th>)}</tr></thead><tbody>{projectList.value.items.map((project)=><tr key={project.id} className="border-t border-border"><td className="px-3 py-3">{project.code}</td><td className="px-3 py-3"><Link href={`/projects/${project.id}`} className="font-medium hover:text-primary">{project.name}</Link></td><td className="max-w-40 px-3 py-3" title={project.members.map(({ user }) => `${user.firstName} ${user.lastName}`).join(', ')}>{project.members.length ? <span className="block truncate">{project.members.slice(0, 2).map(({ user }) => `${user.firstName} ${user.lastName}`).join(', ')}{project.members.length > 2 ? ` +${project.members.length - 2}` : ''}</span> : project.manager ? `${project.manager.firstName} ${project.manager.lastName}` : '—'}</td><td className="px-3 py-3">{project.estimatedHours || '—'}</td><td className="px-3 py-3">{project.completedCount}/{project.taskCount}</td><td className="px-3 py-3">{project.priority}</td><td className="px-3 py-3"><span>{project.status.replaceAll('_',' ')}</span><div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:`${project.progress}%`}}/></div></td></tr>)}</tbody></table></div> : <ReferenceEmpty>No active projects.</ReferenceEmpty>}</Card><Card title="Tasks Statistics" action={<span className="rounded-md border border-border px-2 py-1 text-xs">This Week</span>} className="xl:col-span-4">{!hasProjects ? <ReferenceEmpty>Task reporting is not available for this role or plan.</ReferenceEmpty> : weekTasks.loading ? <div aria-busy="true" className="h-40 animate-pulse rounded bg-muted"/> : weekTasks.error ? <ReferenceEmpty>Task records could not be loaded: {weekTasks.error}</ReferenceEmpty> : <div><div className="flex items-end justify-between"><span className="text-3xl font-semibold tabular-nums">{weekTasks.value?.length ?? 0}</span><span className="text-xs text-muted-foreground">due this week</span></div><ul className="mt-4 space-y-2 text-sm">{['TODO','IN_PROGRESS','IN_REVIEW','BLOCKED','COMPLETED'].map((status)=><li key={status} className="flex justify-between border-t border-border pt-2"><span>{status.replaceAll('_',' ')}</span><strong>{weekTasks.value?.filter((task)=>task.status===status).length ?? 0}</strong></li>)}</ul>{weekTasks.value?.length===0&&<p className="mt-3 text-xs text-muted-foreground">No tasks have due dates this week.</p>}</div>}</Card></div>

    <div className="grid gap-4 xl:grid-cols-3"><Card title="Schedules" action={can('attendance.view') && hasPlanModule('attendance') ? <Link href="/attendance/shifts" className="text-xs text-primary">View All</Link> : undefined}>{shiftAssignments.error ? <ReferenceEmpty>Shift schedule data is unavailable.</ReferenceEmpty> : shiftAssignments.loading ? <div className="h-40 animate-pulse rounded bg-muted"/> : activeShifts.length ? <ul className="divide-y divide-border">{activeShifts.map((item)=><li key={item.id} className="py-3"><p className="font-semibold">{item.shift.name}</p><p className="text-xs text-muted-foreground">{item.employeeProfile.user.firstName} {item.employeeProfile.user.lastName} <span aria-hidden="true">·</span> {item.department?.name ?? 'Unassigned'}</p><p className="mt-1 text-xs">{item.shift.startTime} – {item.shift.endTime}</p></li>)}</ul> : <ReferenceEmpty>No active shift assignments.</ReferenceEmpty>}</Card><Card title="Recent Activities" subtitle="Notifications for your account">{notifications.error ? <ReferenceEmpty>Notifications are unavailable.</ReferenceEmpty> : notifications.loading ? <div className="h-40 animate-pulse rounded bg-muted"/> : recentNotifications.length ? <ul className="divide-y divide-border">{recentNotifications.map((item)=><li key={item.id} className="py-3"><p className="font-medium">{item.title}</p><p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{item.message}</p><time className="mt-1 block text-[10px] text-muted-foreground">{new Date(item.createdAt).toLocaleString()}</time></li>)}</ul> : <ReferenceEmpty>No recent notifications.</ReferenceEmpty>}</Card><Card title="Birthdays" subtitle="Upcoming this month" action={can('engagement.view') && hasPlanModule('employee-engagement') ? <Link href="/engagement" className="text-xs text-primary">View All</Link> : undefined}>{birthdays.error ? <ReferenceEmpty>Birthday data is unavailable.</ReferenceEmpty> : birthdays.loading ? <div className="h-40 animate-pulse rounded bg-muted"/> : birthdays.value?.length ? <ul className="divide-y divide-border">{birthdays.value.slice(0,5).map((item)=><li key={item.id} className="flex justify-between gap-3 py-3"><div><p className="font-medium">{item.employeeName}</p><p className="text-xs text-muted-foreground">{item.department}</p></div><span className="rounded bg-primary/10 px-2 py-1 text-xs text-primary">{item.daysUntil===0?'Today':item.daysUntil===1?'Tomorrow':new Date(item.date).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</span></li>)}</ul> : <ReferenceEmpty>{hasPlanModule('employee-engagement') ? 'No upcoming birthdays are available.' : 'Employee engagement is not in this plan.'}</ReferenceEmpty>}</Card></div>

    <div className="grid gap-4 xl:grid-cols-2"><Card title="Attendance Trend" subtitle="Daily attendance records in the selected period">{hasAttendance ? <WidgetContent state={attendance}>{(data)=><TrendChart area points={data.trend.map((item)=>({label:item.date,value:item.count}))}/>}</WidgetContent> : <ReferenceEmpty>Attendance reporting is not available.</ReferenceEmpty>}</Card><Card title="Leave Requests" subtitle="Recent requests awaiting a decision" action={can('leave.approve') ? <Link className="text-sm font-semibold text-primary hover:underline" href="/leave/approvals">View requests</Link> : undefined}>{can('leave.view') ? <WidgetContent state={leave}>{(data)=><PendingLeaveList applications={data.recentApplications}/>}</WidgetContent> : <ReferenceEmpty>Leave reporting is not available.</ReferenceEmpty>}</Card></div>
    <div className="grid gap-4 xl:grid-cols-2"><Card title="Documents" subtitle="Required employee document follow-up" action={can('documents.view') ? <Link href="/documents" className="text-xs text-primary">View documents</Link> : undefined}>{can('documents.view') && hasPlanModule('documents') ? <WidgetContent state={documents}>{(data)=><div><p className="text-3xl font-semibold tabular-nums">{pendingDocs ?? 0}</p><p className="mt-1 text-xs text-muted-foreground">Documents pending review</p><ul className="mt-4 space-y-2 text-sm">{[['Missing',data.completion.missing],['Rejected',data.completion.rejected]].map(([label,count])=><li key={label} className="flex justify-between border-t border-border pt-2"><span>{label}</span><strong>{count}</strong></li>)}</ul></div>}</WidgetContent> : <ReferenceEmpty>Document reporting is not available.</ReferenceEmpty>}</Card><Card title="Payroll processing" subtitle="Payroll records in the selected period" action={can('payroll.view') ? <Link href="/payroll" className="text-xs text-primary">Open payroll</Link> : undefined}>{can('payroll.view') && hasPlanModule('payroll') ? <WidgetContent state={payroll}>{(data)=><div><p className="text-3xl font-semibold tabular-nums">{data.totals.processedRecords}</p><p className="mt-1 text-xs text-muted-foreground">Processed employee records</p><ul className="mt-4 space-y-2 text-sm">{data.byStatus.map((item)=><li key={item.status} className="flex justify-between border-t border-border pt-2"><span className="capitalize">{item.status.replaceAll('_',' ').toLowerCase()}</span><strong>{item.count}</strong></li>)}</ul></div>}</WidgetContent> : <ReferenceEmpty>Payroll reporting is not available.</ReferenceEmpty>}</Card></div>
    {can('payroll.view') && hasPlanModule('payroll') && payroll.value && <p className="text-xs text-muted-foreground">Payroll reports remain available from Payroll; dashboard reporting omits salary amounts.</p>}
  </section>;
}
