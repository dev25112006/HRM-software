'use client';

import { formatCurrency } from '@/lib/currency';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Clock3,
  FileText,
  RefreshCw,
  User,
} from 'lucide-react';
import { EngagementDashboardSection } from '@/components/engagement/EngagementDashboardSection';
import { EmployeeAttendanceQuickActions } from '@/components/attendance/EmployeeAttendanceQuickActions';
import { PrivateImage } from '@/components/PrivateImage';
import { apiFetch, resolveAvatarUrl } from '@/lib/http';
import { fetchMyAttendanceHistory, type MyAttendanceRecord } from '@/lib/attendance';

type AttendanceRow = {
  date: string;
  status: string;
  lateMinutes: number | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  actualWorkMinutes: number | null;
  invalidRecord?: boolean;
};
type LeaveRequest = { startDate: string; endDate: string; status: string; days: number; type: string };
type PayrollSummary = {
  currency: string;
  grossEarnings: number | string;
  netPay: number | string;
  period: { startDate: string; endDate: string };
};
type PersonalReport = {
  attendance: { total: number; present: number; absent: number; late: number; percent: number; history: AttendanceRow[] };
  leave: {
    byStatus: Array<{ status: string; count: number }>;
    requests: LeaveRequest[];
    balances: Array<{ type: string; availableDays: number; usedDays: number; pendingDays?: number }>;
  };
  payroll: PayrollSummary[] | null;
};
type Profile = {
  employeeId: string;
  hireDate: string;
  employmentType: string;
  employmentStatus: string;
  department: { id: string; name: string } | null;
  designation: { name: string } | null;
  branch: { id: string; name: string; city: string | null } | null;
  manager: { employeeId: string; user: { firstName: string; lastName: string } } | null;
  user: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string | null;
    avatarUrl: string | null;
  };
};
type Documents = {
  completion: { hasRequirements: boolean; overallPercent: number };
  documents: Array<{ name: string; status: string; isRequired: boolean }>;
};
type Holiday = {
  id: string;
  name: string;
  date: string;
  branchId: string | null;
  departmentId: string | null;
  type: string;
  paid: boolean;
};
type TrainingEnrollment = { enrollmentId: string; status: string; assignedAt: string; completedAt: string | null; title: string; provider: string | null; startsAt: string | null; endsAt: string | null };
type Birthday = { id: string; employeeName: string; department: string; date: string; daysUntil: number };
type DashboardNotification = { id: string; title: string; message: string; eventType: string; createdAt: string; readAt: string | null };
type TeamEmployee = { employeeId: string; hireDate: string; user: { id: string; firstName: string; lastName: string; avatarUrl: string | null }; department: { name: string } | null; designation: { name: string } | null };
type AuthSnapshot = { role?: string; planModules?: string[] | null; permissions?: string[] };
type EventItem = { label: string; detail: string; date: string; kind: 'attendance' | 'leave' | 'payroll' | 'document' };
type DashboardData = {
  role: string | null;
  profile: Profile;
  report: PersonalReport | null;
  documents: Documents | null;
  documentsAllowed: boolean;
  reportError: string;
  documentsError: string;
  entitlementError: string;
  holidays: Holiday[] | null;
  holidayError: string;
  holidaysAllowed: boolean;
  planModules: string[] | null;
  permissions: string[];
  attendanceHistory: MyAttendanceRecord[] | null;
  attendanceError: string;
  training: TrainingEnrollment[] | null;
  trainingError: string;
  birthdays: Birthday[] | null;
  birthdayError: string;
  notifications: DashboardNotification[] | null;
  notificationError: string;
  team: TeamEmployee[] | null;
  teamError: string;
};

async function getJson<T>(path: string): Promise<T> {
  const response = await apiFetch(path);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof body.message === 'string' ? body.message : `Request failed (${response.status})`);
  }
  return body as T;
}

async function getAttendanceHistory(params: Record<string, string | number>) {
  const firstPage = await fetchMyAttendanceHistory({ ...params, page: 1 });
  const remainingPages = await Promise.all(
    Array.from({ length: Math.max(0, firstPage.meta.totalPages - 1) }, (_, index) =>
      fetchMyAttendanceHistory({ ...params, page: index + 2 }),
    ),
  );
  return {
    data: [...firstPage.data, ...remainingPages.flatMap((page) => page.data)],
    meta: firstPage.meta,
  };
}

function Card({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <article className={`min-w-0 overflow-hidden rounded-md border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,.12)] ${className}`}>
      <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div>
          <h2 className="font-semibold tracking-tight">{title}</h2>
          {subtitle && <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </article>
  );
}

function MetricCard({
  label,
  value,
  caption,
  icon: Icon,
  accent = 'primary',
}: {
  label: string;
  value: string | number;
  caption: string;
  icon: React.ComponentType<{ className?: string }>;
  accent?: 'primary' | 'success' | 'warning' | 'danger';
}) {
  const accentClasses = {
    primary: 'bg-primary/10 text-primary',
    success: 'bg-success/10 text-success',
    warning: 'bg-warning/10 text-warning',
    danger: 'bg-danger/10 text-danger',
  };
  return (
    <article className="min-w-0 rounded-md border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,.12)]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-muted-foreground">{label}</p>
          <p className="mt-2 truncate text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">{value}</p>
        </div>
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${accentClasses[accent]}`}>
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-3 truncate text-xs text-muted-foreground">{caption}</p>
    </article>
  );
}

function EmptyState({ children, icon: Icon = Activity }: { children: React.ReactNode; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <div className="flex min-h-32 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 px-5 py-6 text-center">
      <Icon className="mb-2 h-5 w-5 text-muted-foreground" aria-hidden="true" />
      <p className="max-w-sm text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

function ChartEmpty({ label }: { label: string }) {
  return <EmptyState>{label}</EmptyState>;
}

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function WeeklyAttendance({ rows }: { rows: AttendanceRow[] }) {
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    const key = localDateKey(date);
    const row = rows.find((item) => item.date.slice(0, 10) === key);
    return { key, label: date.toLocaleDateString(undefined, { weekday: 'short' }), status: row?.status ?? 'NO_RECORD' };
  });
  if (!rows.length) return <ChartEmpty label="Attendance records will appear here when available." />;

  return (
    <div role="img" aria-label="Attendance status for the last seven days" className="flex h-48 items-end justify-around gap-2 border-b border-border px-2">
      {days.map((day) => {
        const height = day.status === 'NO_RECORD' ? '12%' : day.status === 'ABSENT' ? '42%' : '88%';
        const color = day.status === 'PRESENT' ? 'bg-success'
          : day.status === 'LATE' || day.status === 'EARLY_LEAVE' ? 'bg-warning'
            : day.status === 'ON_LEAVE' ? 'bg-info'
              : day.status === 'HALF_DAY' ? 'bg-accent'
                : day.status === 'ABSENT' ? 'bg-danger' : 'bg-muted';
        return (
          <div key={day.key} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
            <div className="flex h-[82%] w-full items-end">
              <div
                title={`${day.key}: ${day.status.replaceAll('_', ' ')}`}
                className={`mx-auto w-7 max-w-full rounded-t-lg transition-all ${color}`}
                style={{ height }}
              />
            </div>
            <span className="pb-2 text-[11px] text-muted-foreground">{day.label}</span>
          </div>
        );
      })}
    </div>
  );
}

function AttendanceTimeline({ rows }: { rows: AttendanceRow[] }) {
  if (!rows.length) return <EmptyState icon={Clock3}>Punch and break records will appear here when available.</EmptyState>;
  return (
    <ol className="divide-y divide-border">
      {rows.slice(0, 6).map((row, index) => {
        const breakMinutes = row.checkInAt && row.checkOutAt && row.actualWorkMinutes !== null
          ? Math.max(0, Math.floor((new Date(row.checkOutAt).getTime() - new Date(row.checkInAt).getTime()) / 60_000) - row.actualWorkMinutes)
          : null;
        const statusTone = row.status === 'PRESENT' ? 'bg-success/10 text-success'
          : row.status === 'LATE' ? 'bg-warning/10 text-warning'
            : row.status === 'ABSENT' ? 'bg-danger/10 text-danger'
              : 'bg-info/10 text-info';
        return (
          <li key={`${row.date}-${index}`} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{formatDate(row.date)}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {row.checkInAt ? `In ${new Date(row.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'No punch in'}
                {row.checkOutAt ? ` · Out ${new Date(row.checkOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : row.checkInAt ? ' · In progress' : ''}
              </p>
            </div>
            <div className="text-right text-xs text-muted-foreground">
              <p className="font-semibold tabular-nums text-foreground">{row.invalidRecord ? 'Review required' : row.actualWorkMinutes === null ? 'In progress' : `${(row.actualWorkMinutes / 60).toFixed(1)} h`}</p>
              <p>{breakMinutes === null ? 'Break time —' : `Break ${breakMinutes} min`}</p>
            </div>
            <span className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize ${statusTone}`}>{row.status.replaceAll('_', ' ').toLowerCase()}</span>
          </li>
        );
      })}
    </ol>
  );
}

function TrendChart({ points, area = false }: { points: Array<{ label: string; value: number }>; area?: boolean }) {
  if (!points.length || !points.some((point) => point.value > 0)) return <ChartEmpty label="No records in this period." />;
  const width = 560;
  const height = 175;
  const pad = 16;
  const max = Math.max(1, ...points.map((point) => point.value));
  const coords = points.map((point, index) => [
    pad + (points.length < 2 ? 0 : index * (width - 2 * pad) / (points.length - 1)),
    height - pad - (point.value / max) * (height - 2 * pad),
  ] as const);
  const line = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const polygon = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;
  return (
    <div>
      <svg role="img" aria-label={area ? 'Productive working hours trend' : 'Monthly attendance trend'} viewBox={`0 0 ${width} ${height}`} className="h-44 w-full">
        <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="currentColor" opacity=".18" />
        {area && <polygon points={polygon} fill="var(--primary)" opacity=".14" />}
        <polyline points={line} fill="none" stroke="var(--primary)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        {coords.map(([x, y], index) => (
          <circle key={`${x}-${index}`} cx={x} cy={y} r="3.5" fill="var(--primary)">
            <title>{`${points[index]?.label}: ${points[index]?.value}${area ? ' hours' : ' present days'}`}</title>
          </circle>
        ))}
      </svg>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>{points[0]?.label}</span>
        <span>{points[Math.floor(points.length / 2)]?.label}</span>
        <span>{points.at(-1)?.label}</span>
      </div>
    </div>
  );
}

function AttendanceDonut({ present, absent, other }: { present: number; absent: number; other: number }) {
  const total = present + absent + other;
  if (!total) return <ChartEmpty label="Attendance distribution will appear after your first attendance record." />;
  const presentEnd = present / total * 100;
  const absentEnd = (present + absent) / total * 100;
  return (
    <div className="flex min-h-48 flex-wrap items-center justify-center gap-6">
      <div
        role="img"
        aria-label={`Attendance distribution: ${present} present, ${absent} absent, ${other} other`}
        className="grid h-40 w-40 place-items-center rounded-full"
        style={{ background: `conic-gradient(var(--success) 0 ${presentEnd}%, var(--danger) ${presentEnd}% ${absentEnd}%, var(--muted-foreground) ${absentEnd}% 100%)` }}
      >
        <div className="grid h-24 w-24 place-items-center rounded-full bg-card text-center">
          <span><strong className="block text-2xl">{total}</strong><small className="text-muted-foreground">days tracked</small></span>
        </div>
      </div>
      <ul className="space-y-2 text-sm">
        {[
          ['Present', present, 'bg-success'],
          ['Absent', absent, 'bg-danger'],
          ['Other', other, 'bg-muted-foreground'],
        ].map(([label, value, color]) => (
          <li key={String(label)} className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-sm ${color}`} />
            {label}<strong className="ml-2">{value}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

function makeEvents(report: PersonalReport | null, documents: Documents | null): EventItem[] {
  const events: EventItem[] = [];
  for (const row of (report?.attendance.history ?? []).slice(0, 7)) {
    events.push({
      label: row.checkOutAt ? 'Attendance completed' : row.checkInAt ? 'Punched in' : `Attendance ${row.status.toLowerCase().replaceAll('_', ' ')}`,
      detail: row.checkInAt
        ? `Check-in ${new Date(row.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${row.checkOutAt ? ` · Check-out ${new Date(row.checkOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`
        : row.status.replaceAll('_', ' '),
      date: row.date,
      kind: 'attendance',
    });
  }
  for (const item of (report?.leave.requests ?? []).slice(0, 5)) {
    events.push({ label: `Leave ${item.status.toLowerCase()}`, detail: `${item.type} · ${item.days} day${item.days === 1 ? '' : 's'}`, date: item.startDate, kind: 'leave' });
  }
  for (const payroll of (report?.payroll ?? []).slice(0, 3)) {
    events.push({
      label: 'Payslip available',
      detail: `${new Date(payroll.period.startDate).toLocaleDateString()} – ${new Date(payroll.period.endDate).toLocaleDateString()}`,
      date: payroll.period.endDate,
      kind: 'payroll',
    });
  }
  for (const doc of (documents?.documents ?? []).filter((item) => ['APPROVED', 'REJECTED', 'RESUBMISSION_REQUIRED'].includes(item.status)).slice(0, 4)) {
    events.push({ label: `Document ${doc.status.toLowerCase().replaceAll('_', ' ')}`, detail: doc.name, date: '', kind: 'document' });
  }
  return events.sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 8);
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function ProfileCard({ profile }: { profile: Profile }) {
  const manager = profile.manager ? `${profile.manager.user.firstName} ${profile.manager.user.lastName}` : 'Not assigned';
  const items = [
    { label: 'Email address', value: profile.user.email },
    { label: 'Phone number', value: profile.user.phone || 'Not provided' },
    { label: 'Reporting manager', value: manager },
    { label: 'Joined', value: formatDate(profile.hireDate) },
  ];
  return (
    <article className="min-w-0 overflow-hidden rounded-md border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,.12)]">
      <div className="flex items-center gap-4 bg-[#202529] px-5 py-4 text-white">
        {profile.user.avatarUrl
          ? <PrivateImage src={resolveAvatarUrl(profile.user.avatarUrl, profile.user.id)!} alt="" className="h-14 w-14 rounded-full border-2 border-white object-cover" />
          : <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full border-2 border-white bg-primary text-white"><User className="h-7 w-7" aria-hidden="true" /></span>}
        <div className="min-w-0">
          <h3 className="truncate text-lg font-semibold">{profile.user.firstName} {profile.user.lastName}</h3>
          <p className="truncate text-xs text-white/80">{profile.designation?.name ?? 'Designation not assigned'} <span className="mx-1 text-primary">•</span> {profile.department?.name ?? 'Department not assigned'}</p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 px-4 pt-3 text-xs text-muted-foreground"><span>Employee ID · {profile.employeeId}</span><Link href="/employee/profile" className="font-medium text-primary hover:underline">View profile <ArrowUpRight className="inline h-3.5 w-3.5" aria-hidden="true" /></Link></div>
      <dl className="grid gap-x-5 gap-y-3 p-4 pt-3 sm:grid-cols-2">
        {items.map((item) => (
          <div key={item.label} className="min-w-0 border-t border-border pt-3">
            <dt className="text-xs text-muted-foreground">{item.label}</dt>
            <dd className="mt-1 break-words text-sm font-medium">{item.value}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

function HolidayCard({ holiday }: { holiday: Holiday | null }) {
  return (
    <Card title="Next holiday" subtitle="From your organization calendar">
      {holiday
        ? <div className="flex items-center gap-4">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Calendar className="h-6 w-6" aria-hidden="true" /></div>
          <div className="min-w-0">
            <p className="truncate font-semibold">{holiday.name}</p>
            <p className="mt-1 text-sm text-muted-foreground">{formatDate(holiday.date)} · {holiday.paid ? 'Paid holiday' : 'Unpaid holiday'}</p>
          </div>
        </div>
        : <EmptyState icon={Calendar}>No upcoming holiday is listed for your organization.</EmptyState>}
    </Card>
  );
}

function PersonalActivity({ events }: { events: EventItem[] }) {
  if (!events.length) return <EmptyState>No recent attendance, leave, payroll, or document activity.</EmptyState>;
  const icons = {
    attendance: Clock3,
    leave: Calendar,
    payroll: FileText,
    document: CheckCircle2,
  };
  return (
    <ul className="divide-y divide-border">
      {events.map((event, index) => {
        const Icon = icons[event.kind];
        return (
          <li key={`${event.kind}-${event.label}-${event.date}-${index}`} className="flex min-w-0 items-start gap-3 py-3 first:pt-0 last:pb-0">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground"><Icon className="h-4 w-4" aria-hidden="true" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{event.label}</p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{event.detail}</p>
            </div>
            <time className="shrink-0 text-xs text-muted-foreground">{event.date ? formatDate(event.date) : 'Recent'}</time>
          </li>
        );
      })}
    </ul>
  );
}

export default function EmployeeDashboard() {
  const [rangeDays, setRangeDays] = useState(90);
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const to = new Date();
    const from = new Date(to);
    from.setDate(from.getDate() - rangeDays);
    const query = new URLSearchParams({
      from: localDateKey(from),
      to: localDateKey(to),
      page: '1',
      limit: '100',
    });
    const historyQuery = {
      dateFrom: localDateKey(from),
      dateTo: localDateKey(to),
      pageSize: 100,
    };
    const authResult = await getJson<AuthSnapshot>('/auth/me').then(
      (value) => ({ value, error: '' }),
      (cause: unknown) => ({ value: null, error: cause instanceof Error ? cause.message : 'Account access details are unavailable.' }),
    );
    const planModules = authResult.value?.planModules ?? null;
    const permissions = authResult.value?.permissions ?? [];
    const reportsAllowed = planModules === null || planModules.includes('reports');
    const documentsAllowed = planModules === null || planModules.includes('documents');
    const engagementAllowed = (planModules === null || planModules.includes('employee-engagement'))
      && permissions.includes('engagement.view');
    const trainingAllowed = (planModules === null || planModules.includes('training-development'))
      && permissions.includes('training.self');
    const employeesAllowed = (planModules === null || planModules.includes('employees'))
      && permissions.includes('employees.view');
    const holidaysAllowed = (planModules === null || planModules.includes('leave'))
      && permissions.includes('leave.view');
    const reportRequest = reportsAllowed
      ? getJson<PersonalReport>(`/reports/personal?${query}`)
      : Promise.reject(new Error('Personal analytics are not included in your organization plan.'));
    const documentsRequest = documentsAllowed
      ? getJson<Documents>('/documents/me')
      : Promise.resolve(null);
    const holidayRange = new URLSearchParams({
      from: localDateKey(new Date()),
      to: `${new Date().getFullYear() + 1}-12-31`,
      status: 'ACTIVE',
    });
    const holidaysRequest = holidaysAllowed
      ? getJson<Holiday[]>(`/holidays?${holidayRange}`)
      : Promise.resolve(null);
    const attendanceRequest = permissions.includes('attendance.checkin')
      ? getAttendanceHistory(historyQuery)
      : Promise.resolve({ data: [], meta: { page: 1, pageSize: 0, total: 0, totalPages: 1 } });
    const trainingRequest = trainingAllowed ? getJson<TrainingEnrollment[]>('/training/me') : Promise.resolve(null);
    const birthdaysRequest = engagementAllowed
      ? getJson<Birthday[]>(`/engagement/birthdays?month=${new Date().getMonth() + 1}`)
      : Promise.resolve(null);
    const notificationsRequest = getJson<DashboardNotification[]>('/notifications');
    const teamRequest = employeesAllowed
      ? getJson<{ data: TeamEmployee[] }>('/employees?page=1&pageSize=6')
      : Promise.resolve(null);

    const [profileResult, reportResult, documentsResult, holidaysResult, attendanceResult, trainingResult, birthdaysResult, notificationsResult, teamResult] = await Promise.allSettled([
      getJson<Profile>('/employees/me'),
      reportRequest,
      documentsRequest,
      holidaysRequest,
      attendanceRequest,
      trainingRequest,
      birthdaysRequest,
      notificationsRequest,
      teamRequest,
    ]);
    if (profileResult.status === 'rejected') {
      setError(profileResult.reason instanceof Error ? profileResult.reason.message : 'Unable to load your employee profile.');
      setData(null);
    } else {
      const profile = profileResult.value;
      const holidays = holidaysResult.status === 'fulfilled' && holidaysResult.value
        ? holidaysResult.value.filter((holiday) =>
          (!holiday.branchId || holiday.branchId === profile.branch?.id)
          && (!holiday.departmentId || holiday.departmentId === profile.department?.id))
        : null;
      setData({
        role: authResult.value?.role ?? null,
        profile,
        report: reportResult.status === 'fulfilled' ? reportResult.value : null,
        documents: documentsResult.status === 'fulfilled' ? documentsResult.value : null,
        documentsAllowed,
        reportError: reportResult.status === 'rejected'
          ? (reportResult.reason instanceof Error ? reportResult.reason.message : 'Personal analytics unavailable.')
          : '',
        documentsError: documentsResult.status === 'rejected'
          ? (documentsResult.reason instanceof Error ? documentsResult.reason.message : 'Documents unavailable.')
          : '',
        entitlementError: authResult.error,
        holidays,
        holidayError: holidaysResult.status === 'rejected'
          ? (holidaysResult.reason instanceof Error ? holidaysResult.reason.message : 'Holiday information unavailable.')
          : '',
        holidaysAllowed,
        planModules,
        permissions,
        attendanceHistory: attendanceResult.status === 'fulfilled' ? attendanceResult.value.data : null,
        attendanceError: attendanceResult.status === 'rejected'
          ? (attendanceResult.reason instanceof Error ? attendanceResult.reason.message : 'Attendance history unavailable.')
          : '',
        training: trainingResult.status === 'fulfilled' ? trainingResult.value : null,
        trainingError: trainingResult.status === 'rejected'
          ? (trainingResult.reason instanceof Error ? trainingResult.reason.message : 'Training information unavailable.')
          : '',
        birthdays: birthdaysResult.status === 'fulfilled' ? birthdaysResult.value : null,
        birthdayError: birthdaysResult.status === 'rejected'
          ? (birthdaysResult.reason instanceof Error ? birthdaysResult.reason.message : 'Birthday information unavailable.')
          : '',
        notifications: notificationsResult.status === 'fulfilled' ? notificationsResult.value : null,
        notificationError: notificationsResult.status === 'rejected'
          ? (notificationsResult.reason instanceof Error ? notificationsResult.reason.message : 'Notifications unavailable.')
          : '',
        team: teamResult.status === 'fulfilled' ? teamResult.value?.data ?? null : null,
        teamError: teamResult.status === 'rejected'
          ? (teamResult.reason instanceof Error ? teamResult.reason.message : 'Team information unavailable.')
          : '',
      });
    }
    setLoading(false);
  }, [rangeDays]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const events = useMemo(() => data ? makeEvents(data.report, data.documents) : [], [data]);
  const report = data?.report ?? null;
  const records: AttendanceRow[] = data?.attendanceHistory ?? report?.attendance.history ?? [];
  const tracked = report?.attendance.total ?? 0;
  const otherDays = Math.max(0, tracked - (report?.attendance.present ?? 0) - (report?.attendance.absent ?? 0));
  const workHoursByDay = new Map<string, number>();
  for (const row of records) {
    if (row.actualWorkMinutes !== null && row.actualWorkMinutes !== undefined && Number.isInteger(row.actualWorkMinutes) && row.actualWorkMinutes >= 0 && row.actualWorkMinutes <= 1440) {
      const key = row.date.slice(0, 10);
      workHoursByDay.set(key, Math.max(workHoursByDay.get(key) ?? 0, row.actualWorkMinutes / 60));
    }
  }
  const completedHours = [...workHoursByDay.values()].reduce((sum, value) => sum + value, 0);
  const todayKey = localDateKey(new Date());
  const weekStart = new Date();
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const weekStartKey = localDateKey(weekStart);
  const monthStartKey = `${todayKey.slice(0, 7)}-01`;
  const minutesInRange = (start: string) => records.reduce((sum, row) => (
    row.date.slice(0, 10) >= start && row.date.slice(0, 10) <= todayKey && row.actualWorkMinutes !== null && Number.isInteger(row.actualWorkMinutes) && row.actualWorkMinutes >= 0 && row.actualWorkMinutes <= 1440
      ? sum + row.actualWorkMinutes
      : sum
  ), 0);
  const todayRecord = records.find((row) => row.date.slice(0, 10) === todayKey);
  const todayWorkLabel = todayRecord?.invalidRecord ? 'Review required' : todayRecord?.actualWorkMinutes !== null && todayRecord?.actualWorkMinutes !== undefined
    ? `${(todayRecord.actualWorkMinutes / 60).toFixed(1)} h`
    : todayRecord?.checkInAt ? 'Live above' : '—';
  const weekWorkHours = minutesInRange(weekStartKey) / 60;
  const monthWorkHours = minutesInRange(monthStartKey) / 60;
  const recordedBreakMinutes = records.reduce((sum, row) => {
    if (!row.checkInAt || !row.checkOutAt || row.actualWorkMinutes === null) return sum;
    const attendedMinutes = Math.max(0, Math.floor((new Date(row.checkOutAt).getTime() - new Date(row.checkInAt).getTime()) / 60_000));
    return sum + Math.max(0, attendedMinutes - row.actualWorkMinutes);
  }, 0);
  const monthlyAttendance = new Map<string, number>();
  for (const row of records) {
    if (['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE'].includes(row.status)) {
      const month = row.date.slice(0, 7);
      monthlyAttendance.set(month, (monthlyAttendance.get(month) ?? 0) + 1);
    }
  }
  const monthlyPoints = [...monthlyAttendance]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([label, value]) => ({ label: new Date(`${label}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short' }), value }));
  const hoursPoints = [...workHoursByDay]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14)
    .map(([label, value]) => ({
      label: new Date(`${label}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      value: Math.round(value * 10) / 10,
    }));
  const pendingRequests = report?.leave.byStatus.find((item) => item.status === 'PENDING')?.count ?? 0;
  const availableLeave = report
    ? report.leave.balances.reduce((sum, item) => sum + Number(item.availableDays), 0)
    : null;
  const latestPayroll = report?.payroll?.[0] ?? null;
  const payrollEnabled = data?.planModules == null || data?.planModules.includes('payroll');
  const nextHoliday = data?.holidays?.[0] ?? null;
  const lateDays = records.filter((row) => row.status === 'LATE').length;
  const sickLeaveDays = report?.leave.requests.filter((item) => item.status === 'APPROVED' && item.type.toLowerCase().includes('sick')).reduce((sum, item) => sum + item.days, 0) ?? null;
  const leaveTaken = report?.leave.balances.reduce((sum, item) => sum + Number(item.usedDays), 0) ?? null;
  const leaveEntitlement = report?.leave.balances.reduce((sum, item) => sum + Number(item.usedDays) + Number(item.pendingDays ?? 0) + Number(item.availableDays), 0) ?? null;
  const greetingHour = new Date().getHours();
  const greeting = greetingHour < 12 ? 'Good morning' : greetingHour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <section className="min-w-0 space-y-5 py-1 text-[13px] sm:space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Home <span className="mx-1.5">›</span> Dashboard <span className="mx-1.5">›</span> Employee Dashboard</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">Employee Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">{greeting}{data ? `, ${data.profile.user.firstName}` : ''} · Your workday, time, and personal updates.</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
          <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
            Period
            <select
              aria-label="Dashboard reporting period"
              value={rangeDays}
              onChange={(event) => setRangeDays(Number(event.target.value))}
              className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground"
            >
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
              <option value={180}>6 months</option>
            </select>
          </label>
          <button type="button" aria-label="Refresh dashboard" onClick={() => setRefreshKey((key) => key + 1)} className="rounded-lg border border-border bg-card p-2.5 transition-colors hover:bg-muted">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {error && <div role="alert" className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger">{error}<button className="ml-2 font-semibold underline" onClick={() => setRefreshKey((key) => key + 1)}>Retry</button></div>}
      {loading && !data
        ? <div aria-busy="true" className="grid gap-4 lg:grid-cols-2"><div className="h-64 animate-pulse rounded-2xl bg-muted" /><div className="h-64 animate-pulse rounded-2xl bg-muted" /></div>
        : data && <>
          {data.entitlementError && <p role="status" className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-foreground">Some optional dashboard data could not be checked. The API will continue to enforce your access.</p>}

          <div className="grid min-w-0 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-4"><ProfileCard profile={data.profile} /></div>
            <Card title="Attendance details" subtitle="Your recorded attendance" className="xl:col-span-5">
              <div className="grid gap-4 sm:grid-cols-2"><ul className="space-y-3 text-sm">
                {[["On time", report?.attendance.present ?? null, '#0B5265'], ['Late attendance', lateDays, '#00C95A'], ['Work from home', null, '#F96324'], ['Absent', report?.attendance.absent ?? null, '#E90012'], ['Sick leave', sickLeaveDays, '#FFB900']].map(([label, value, color]) => <li key={String(label)} className="flex items-center justify-between gap-3"><span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{backgroundColor:String(color)}}/>{label}</span><strong className="tabular-nums">{value === null ? 'Not tracked' : value}</strong></li>)}
              </ul><AttendanceDonut present={report?.attendance.present ?? 0} absent={report?.attendance.absent ?? 0} other={otherDays} /></div>
              <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">{report ? `${tracked} attendance records in the selected period` : data.reportError || 'Attendance records unavailable'}</p>
            </Card>
            <Card title="Leave details" subtitle="Current leave balances" className="xl:col-span-3">
              <div className="grid grid-cols-2 gap-x-4 gap-y-5 text-sm">{[
                ['Total leaves', leaveEntitlement === null ? null : `${leaveEntitlement} days`], ['Taken', leaveTaken === null ? null : `${leaveTaken} days`], ['Absent', report?.attendance.absent ?? null], ['Request', report ? pendingRequests : null], ['Worked days', report ? report.attendance.present + lateDays : null], ['Loss of pay', null],
              ].map(([label, value]) => <div key={String(label)}><p className="text-xs text-muted-foreground">{label}</p><strong className="mt-1 block text-lg">{value ?? 'Not tracked'}</strong></div>)}</div>
              <Link href="/leave" className="mt-4 inline-flex w-full items-center justify-center rounded bg-[#111827] px-3 py-2.5 text-sm font-semibold text-white hover:bg-[#273449]">Leave details</Link>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Projects" action={<span className="text-xs text-muted-foreground">Ongoing projects</span>}>
              <EmptyState icon={Activity}>Project records are not available in this organization yet.</EmptyState>
            </Card>
            <Card title="Tasks" action={<span className="text-xs text-muted-foreground">All projects</span>}>
              <EmptyState icon={CheckCircle2}>Task tracking is not configured for your account.</EmptyState>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-12">
            <Card title="Performance" subtitle="Performance reviews" className="xl:col-span-5">
              <EmptyState icon={Activity}>Performance ratings are not available yet.</EmptyState>
            </Card>
            <Card title="My Skills" subtitle="Training assigned to you" className="xl:col-span-4">
              {data.trainingError ? <p role="status" className="text-sm text-muted-foreground">{data.trainingError}</p>
                : data.training === null ? <EmptyState icon={CheckCircle2}>Training information is not available for your account.</EmptyState>
                  : data.training.length ? <ul className="space-y-2">{data.training.slice(0, 5).map((item) => <li key={item.enrollmentId} className="flex items-center justify-between gap-3 rounded-md border border-dashed border-border bg-muted/30 px-3 py-3"><div className="min-w-0"><p className="truncate font-medium">{item.title}</p><p className="mt-1 text-xs text-muted-foreground">{item.provider ?? 'Training'}{item.completedAt ? ` · Completed ${formatDate(item.completedAt)}` : item.startsAt ? ` · Starts ${formatDate(item.startsAt)}` : ''}</p></div><span className="shrink-0 rounded bg-primary/10 px-2 py-1 text-[10px] font-medium capitalize text-primary">{item.status.replaceAll('_', ' ').toLowerCase()}</span></li>)}</ul>
                    : <EmptyState icon={CheckCircle2}>No training assignments were found.</EmptyState>}
            </Card>
            <div className="space-y-4 xl:col-span-3">
              <Card title="Team Birthday" subtitle="Upcoming birthdays">
                {data.birthdayError ? <p role="status" className="text-xs text-muted-foreground">{data.birthdayError}</p> : data.birthdays === null ? <EmptyState icon={Calendar}>Birthday information is not available.</EmptyState> : data.birthdays.length ? <ul className="divide-y divide-border">{data.birthdays.slice(0, 2).map((item) => <li key={item.id} className="flex items-center justify-between gap-2 py-3 first:pt-0"><div><p className="font-medium">{item.employeeName}</p><p className="text-xs text-muted-foreground">{item.department}</p></div><span className="rounded bg-primary/10 px-2 py-1 text-xs text-primary">{item.daysUntil === 0 ? 'Today' : item.daysUntil === 1 ? 'Tomorrow' : formatDate(item.date)}</span></li>)}</ul> : <EmptyState icon={Calendar}>No upcoming birthdays.</EmptyState>}
              </Card>
              <Card title="Leave Policy" subtitle="Your current leave balance">
                {report ? <div className="grid grid-cols-2 gap-3">{report.leave.balances.slice(0, 4).map((balance) => <div key={balance.type} className="rounded-md bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{balance.type}</p><p className="mt-1 font-semibold">{balance.availableDays} days left</p></div>)}</div> : <EmptyState icon={Calendar}>Leave balances are unavailable.</EmptyState>}
              </Card>
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Card title="Team Members" action={data.permissions.includes('employees.view') ? <Link href="/employees" className="text-xs text-primary">View all</Link> : undefined}>
              {data.teamError ? <p role="status" className="text-sm text-muted-foreground">{data.teamError}</p> : data.team === null ? <EmptyState icon={User}>Team directory is not available to your account.</EmptyState> : data.team.length ? <ul className="divide-y divide-border">{data.team.slice(0, 5).map((member) => <li key={member.employeeId} className="flex items-center gap-3 py-3 first:pt-0"><span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-muted">{member.user.avatarUrl ? <PrivateImage src={resolveAvatarUrl(member.user.avatarUrl, member.user.id)!} alt="" className="h-full w-full object-cover" /> : <User className="h-4 w-4 text-muted-foreground" />}</span><div className="min-w-0"><p className="truncate font-medium">{member.user.firstName} {member.user.lastName}</p><p className="truncate text-xs text-muted-foreground">{member.designation?.name ?? member.department?.name ?? 'Employee'}</p></div></li>)}</ul> : <EmptyState icon={User}>No team members are available.</EmptyState>}
            </Card>
            <Card title="Notifications" action={<span className="text-xs text-muted-foreground">For your account</span>}>
              {data.notificationError ? <p role="status" className="text-sm text-muted-foreground">{data.notificationError}</p> : data.notifications?.length ? <ul className="divide-y divide-border">{data.notifications.slice(0, 5).map((notification) => <li key={notification.id} className="py-3 first:pt-0"><p className="font-medium">{notification.title}</p><p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{notification.message}</p><time className="mt-1 block text-[10px] text-muted-foreground">{formatDate(notification.createdAt)}</time></li>)}</ul> : <EmptyState icon={Activity}>No recent notifications.</EmptyState>}
            </Card>
            <Card title="Meetings Schedule" subtitle="Upcoming meetings">
              <EmptyState icon={Calendar}>Meeting schedules are not connected.</EmptyState>
            </Card>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
            <MetricCard label="Present days" value={report?.attendance.present ?? 'Unavailable'} caption={report ? 'In the selected period' : 'Personal analytics unavailable'} icon={CheckCircle2} accent="success" />
            <MetricCard label="Absent days" value={report?.attendance.absent ?? 'Unavailable'} caption="Recorded absences" icon={Activity} accent="danger" />
            <MetricCard label="Attendance rate" value={report ? `${report.attendance.percent}%` : 'Unavailable'} caption={report ? `${tracked} attendance records` : 'Personal analytics unavailable'} icon={Activity} />
            <MetricCard label="Leave balance" value={availableLeave === null ? 'Unavailable' : `${availableLeave} days`} caption={report ? `${report.leave.balances.length} leave categories` : 'Personal analytics unavailable'} icon={Calendar} accent="warning" />
            <MetricCard label="Pending requests" value={report ? pendingRequests : 'Unavailable'} caption="Leave requests waiting for a decision" icon={Clock3} />
            <MetricCard label="Recorded break time" value={report ? `${(recordedBreakMinutes / 60).toFixed(1)} h` : 'Unavailable'} caption="Completed attendance records" icon={Clock3} accent="warning" />
          </div>

          <section aria-labelledby="working-hours-heading" className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id="working-hours-heading" className="font-semibold tracking-tight">Working hours</h2>
                <p className="mt-1 text-xs text-muted-foreground">Productive time from saved attendance records, excluding recorded breaks.</p>
              </div>
              {data.attendanceError && <p role="status" className="text-xs text-warning">Live attendance history unavailable: {data.attendanceError}</p>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <div className="xl:col-span-1"><EmployeeAttendanceQuickActions role={data?.role ?? undefined} /></div>
              <MetricCard label="Today" value={todayWorkLabel} caption="Live total is shown in Attendance while on duty" icon={Clock3} accent="primary" />
              <MetricCard label="This week" value={`${weekWorkHours.toFixed(1)} h`} caption={`Completed records since ${formatDate(weekStartKey)}`} icon={Activity} accent="success" />
              <MetricCard label="This month" value={`${monthWorkHours.toFixed(1)} h`} caption="Completed records this calendar month" icon={Calendar} accent="warning" />
              <MetricCard label="Overtime this month" value="Not tracked" caption="No overtime summary is available" icon={Clock3} accent="danger" />
            </div>
          </section>

          <div className="grid gap-4 xl:grid-cols-12">
            <Card title="Attendance distribution" subtitle="Your recorded attendance statuses" className="xl:col-span-4">
              <AttendanceDonut present={report?.attendance.present ?? 0} absent={report?.attendance.absent ?? 0} other={otherDays} />
            </Card>
            <Card title="Weekly attendance" subtitle="Daily records for the last seven days" className="xl:col-span-4">
              <WeeklyAttendance rows={records} />
            </Card>
            <Card title="Productive working hours" subtitle="Completed attendance after break deductions" className="xl:col-span-4">
              <div className="mb-2">
                <p className="text-2xl font-semibold tabular-nums">{report ? `${completedHours.toFixed(1)} h` : 'Unavailable'}</p>
                <p className="text-xs text-muted-foreground">Completed days · selected period</p>
              </div>
              {report ? <TrendChart points={hoursPoints} area /> : <ChartEmpty label="Working-hour analytics are unavailable." />}
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-12">
            <Card title="Latest payslip" subtitle="Most recent finalized payroll record" className="xl:col-span-4">
              {!payrollEnabled
                ? <EmptyState icon={FileText}>Payroll details are not included in your current plan.</EmptyState>
                : latestPayroll
                  ? <div className="rounded-xl bg-muted/50 p-4">
                    <p className="text-sm text-muted-foreground">Net pay</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums">{formatCurrency(latestPayroll.netPay, latestPayroll.currency)}</p>
                    <p className="mt-2 text-sm text-muted-foreground">{formatDate(latestPayroll.period.startDate)} – {formatDate(latestPayroll.period.endDate)}</p>
                    <Link href="/payroll" className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">View payslips <ArrowUpRight className="h-4 w-4" aria-hidden="true" /></Link>
                  </div>
                  : <EmptyState icon={FileText}>{report?.payroll ? 'No finalized payslips are available for this period.' : 'Payroll information is unavailable for your account or this period.'}</EmptyState>}
            </Card>
            <Card title="Monthly attendance trend" subtitle="Days marked present by month" className="xl:col-span-4">
              {report ? <TrendChart points={monthlyPoints} /> : <ChartEmpty label="Attendance analytics are unavailable." />}
            </Card>
            <div className="xl:col-span-4">
              {data.holidaysAllowed
                ? data.holidayError
                  ? <Card title="Next holiday" subtitle="From your organization calendar"><p role="alert" className="text-sm text-danger">{data.holidayError}</p></Card>
                  : <HolidayCard holiday={nextHoliday} />
                  : <Card title="Next holiday" subtitle="From your organization calendar"><EmptyState icon={Calendar}>Holiday information is not available for your account.</EmptyState></Card>}
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-12">
            <Card title="Recent activity" subtitle="Your attendance, leave, payroll, and document updates" className="xl:col-span-6">
              <PersonalActivity events={events} />
            </Card>
            <Card title="Attendance timeline" subtitle="Saved punch, break, and productive-time history" className="xl:col-span-6">
              <AttendanceTimeline rows={records} />
            </Card>
          </div>

          {data.reportError && <p role="status" className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-foreground">Personal analytics could not be loaded: {data.reportError}</p>}
          {data.documentsAllowed && (
            <Card title="Documents to complete" subtitle="Your required documents and current review status">
              {data.documents
                ? <>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {data.documents.documents.filter((item) => item.isRequired && item.status !== 'APPROVED').slice(0, 6).map((item) => (
                      <div key={item.name} className="flex items-center justify-between gap-2 rounded-xl border border-border px-4 py-3 text-sm">
                        <span className="min-w-0 truncate">{item.name}</span>
                        <span className="shrink-0 rounded-full bg-warning/10 px-2.5 py-1 text-xs font-medium capitalize text-warning">{item.status.replaceAll('_', ' ').toLowerCase()}</span>
                      </div>
                    ))}
                  </div>
                  {!data.documents.documents.some((item) => item.isRequired && item.status !== 'APPROVED') && (
                    <p className="text-sm text-muted-foreground">{data.documents.completion.hasRequirements ? 'Your required documents are complete.' : 'No mandatory documents are configured.'}</p>
                  )}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm">
                    <span className="text-muted-foreground">Required-document completion</span>
                    <strong>{data.documents.completion.hasRequirements ? `${data.documents.completion.overallPercent}%` : 'Not configured'}</strong>
                    <Link href="/documents" className="font-semibold text-primary hover:underline">Open documents</Link>
                  </div>
                </>
                : <p role="status" className="text-sm text-warning">Document status unavailable: {data.documentsError}</p>}
            </Card>
          )}
        </>}
      <EngagementDashboardSection />
    </section>
  );
}
