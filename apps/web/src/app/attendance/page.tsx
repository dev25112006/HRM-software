'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Activity, AlertCircle, Calendar, Check, ChevronLeft, ChevronRight, Clock3, Download, Home, Search, Users, User, UserX, Timer, Umbrella } from 'lucide-react';
import { fetchMe } from '@/lib/auth';
import { fetchDepartments } from '@/lib/employees';
import { apiFetch, resolveAvatarUrl } from '@/lib/http';
import { createUtf8CsvBlob } from '@/lib/csv';
import * as A from '@/lib/attendance';
import { AttendanceAdminActions } from '@/components/attendance/AttendanceAdminActions';
import { EmployeeAttendanceQuickActions } from '@/components/attendance/EmployeeAttendanceQuickActions';
import { AttendanceRegularisationPanel, OvertimeApprovalPanel } from '@/components/attendance/AttendanceRegularisationPanel';
import { Skeleton } from '@/components/ui/Skeleton';

type User = Awaited<ReturnType<typeof fetchMe>>;
type Summary = A.AttendanceSummary;
type Filters = { from: string; to: string; status: string; search: string; departmentId: string };
type Report = { totalRecords: number; present: number; absent: number; late: number; earlyDeparture: number; attendancePercent: number; byStatus: { status: string; count: number }[]; trend: { date: string; count: number }[]; history: Array<{ date: string; status: string; lateMinutes: number; checkInAt: string | null; checkOutAt: string | null; employeeProfile: { employeeId: string; designation: { name: string } | null; user: { id: string; firstName: string; lastName: string; avatarUrl: string | null } } }> };
type ReconciliationReport = {
  issueCount: number;
  calculationCount: number;
  calculationUnavailableReason: string | null;
  affectedEmployeeReferences: string[];
  issues: Array<{ employeeReference: string; sourceRecordReferences: string[]; issueType: string; expectedValue: unknown; actualValue: unknown; difference: number | null; reason: string; recommendedCorrection: string; manualApprovalRequired: boolean }>;
  calculations: Array<{ date: string; employeeReference: string; status: string; scheduledWorkday: boolean; invalidRecord: boolean; sourceDetails: Record<string, unknown>; approvedLeaveDays: number; productiveMinutes: number | null }>;
};

const dateOnly = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
const monthStart = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-01`;
const label = (value: string) => value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const time = (value?: string | null, timeZone = 'Asia/Kolkata') => value ? new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone }).format(new Date(value)) : '—';
const dateLabel = (value: string) => new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T00:00:00.000Z`));
const duration = (value?: number | null) => value == null ? '—' : !Number.isInteger(value) || value < 0 || value > 1440 ? 'Review required' : `${Math.floor(value / 60)}h ${String(value % 60).padStart(2, '0')}m`;

async function getJson<T>(path: string): Promise<T> {
  const response = await apiFetch(path);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.message === 'string' ? body.message : 'Attendance data could not be loaded.');
  return body as T;
}

function Section({ title, action, children, className = '', id }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return <section id={id} className={`overflow-hidden rounded-md border border-[#e5e7eb] bg-white shadow-[0_1px_1px_rgba(15,23,42,.08)] ${className}`}><div className="flex min-h-[56px] items-center justify-between gap-3 border-b border-[#e8e8e8] px-5 py-3"><h2 className="text-[15px] font-semibold text-[#102a50]">{title}</h2>{action}</div>{children}</section>;
}

function DateControls({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <label className="inline-flex h-10 items-center gap-2 rounded-md border border-[#e5e7eb] bg-white px-3 text-sm text-[#13294b]"><Calendar className="h-4 w-4"/><input aria-label="Attendance month" type="month" value={value} onChange={(event) => onChange(event.target.value)} className="max-w-[138px] bg-transparent outline-none"/></label>;
}

function Avatar({ name, avatarUrl, userId, size = 'h-10 w-10' }: { name: string; avatarUrl?: string | null; userId?: string; size?: string }) {
  const src = resolveAvatarUrl(avatarUrl, userId);
  return <span className={`${size} grid shrink-0 place-items-center overflow-hidden rounded-full bg-[#e7f5f9] text-sm font-semibold text-[#0e5060]`}>{src ? <img src={src} alt="" className="h-full w-full object-cover"/> : name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span>;
}

function ProgressRing({ value, color = '#fb6120' }: { value: number; color?: string }) {
  const safe = Math.min(100, Math.max(0, value));
  return <div className="relative grid h-32 w-32 place-items-center rounded-full" style={{ background: `conic-gradient(${color} ${safe * 3.6}deg, #edf0f3 0deg)` }}><div className="grid h-[92px] w-[92px] place-items-center rounded-full bg-white text-center"><span className="text-2xl font-bold text-[#12284a]">{safe}%</span><span className="text-[11px] text-[#718096]">Attendance</span></div></div>;
}

function AttendanceTrendGraph({ points, range }: { points: [string, number][]; range: '1D' | '7D' | '1M' | '1Y' }) {
  if (!points.length) return <p className="p-8 text-sm text-[#738096]">No attendance records found for this period.</p>;
  const width = 760, height = 300, left = 48, right = 18, top = 20, bottom = 72;
  const chartWidth = width - left - right, chartHeight = height - top - bottom;
  const max = Math.max(1, ...points.map(([, value]) => value));
  const x = (index: number) => left + (points.length === 1 ? chartWidth / 2 : index * chartWidth / (points.length - 1));
  const y = (value: number) => top + chartHeight - value / max * chartHeight;
  const path = points.map(([, value], index) => `${index ? 'L' : 'M'} ${x(index)} ${y(value)}`).join(' ');
  const area = `${path} L ${x(points.length - 1)} ${top + chartHeight} L ${x(0)} ${top + chartHeight} Z`;
  const labelEvery = range === '1M' ? Math.ceil(points.length / 6) : 1;
  const dateLabel = (key: string) => new Date(`${key.length === 7 ? `${key}-01` : key}T00:00:00`).toLocaleDateString(undefined, range === '1Y' ? { month: 'short' } : { month: 'short', day: 'numeric' });
  return <div className="p-4 sm:p-5"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Attendance trend in eligible employee-days: ${points.map(([date, value]) => `${dateLabel(date)}, ${value} employee-days`).join('; ')}`} className="h-auto w-full">
    <defs><linearGradient id="attendance-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#f97316" stopOpacity=".3"/><stop offset="100%" stopColor="#f97316" stopOpacity=".02"/></linearGradient></defs>
    {[0, Math.ceil(max / 2), max].map((tick, index) => { const yy = y(tick); return <g key={`${tick}-${index}`}><line x1={left} x2={width - right} y1={yy} y2={yy} stroke="#e6e9ed" strokeDasharray="4 4"/><text x={left - 9} y={yy + 4} textAnchor="end" fill="#718096" fontSize="12">{tick}</text></g>; })}
    <path d={area} fill="url(#attendance-area)"/><path d={path} fill="none" stroke="#f97316" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
    {points.map(([date, value], index) => <g key={date}><circle cx={x(index)} cy={y(value)} r="5" fill="#ea580c" stroke="white" strokeWidth="2"><title>{dateLabel(date)}: {value} eligible employee-days</title></circle>{(index % labelEvery === 0 || index === points.length - 1) && <text x={x(index)} y={top + chartHeight + 23} textAnchor="middle" fill="#64748b" fontSize="12">{dateLabel(date)}</text>}</g>)}
    <text x="12" y={top + chartHeight / 2} transform={`rotate(-90 12 ${top + chartHeight / 2})`} textAnchor="middle" fill="#64748b" fontSize="12">Employee-days</text>
  </svg><div className="mt-2 flex items-center justify-center gap-2 text-xs text-[#67788d]"><i className="h-2.5 w-2.5 rounded-full bg-orange-500"/>Eligible employee-days (workdays only)</div></div>;
}

function AdminDashboard({ user, onError }: { user: User; onError: (value: string) => void }) {
  const canManage = user.permissions.includes('attendance.manage');
  const [month, setMonth] = useState(dateOnly(new Date()).slice(0, 7));
  const [summary, setSummary] = useState<Summary | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [reconciliation, setReconciliation] = useState<ReconciliationReport | null>(null);
  const [records, setRecords] = useState<A.AttendanceRecord[]>([]);
  const [filterDraft, setFilterDraft] = useState<Filters>({ from: monthStart(new Date()), to: dateOnly(new Date()), status: '', search: '', departmentId: '' });
  const [filters, setFilters] = useState(filterDraft);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<'1D' | '7D' | '1M' | '1Y'>('1Y');
  const monthManuallySelected = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const daily = await A.fetchAttendanceSummary();
      const activeMonth = monthManuallySelected.current ? month : daily.date.slice(0, 7);
      if (!monthManuallySelected.current && month !== activeMonth) setMonth(activeMonth);
      const [yearText, monthText] = activeMonth.split('-');
      const year = Number(yearText); const monthIndex = Number(monthText) - 1;
      const reportStart = new Date(Date.UTC(year, monthIndex - 11, 1)).toISOString().slice(0, 10);
      const reportEnd = activeMonth === daily.date.slice(0, 7)
        ? daily.date
        : new Date(Date.UTC(year, monthIndex + 1, 0)).toISOString().slice(0, 10);
      const [aggregate, list, diagnostic] = await Promise.all([
        getJson<Report>(`/reports/attendance?from=${reportStart}&to=${reportEnd}&page=1&limit=100`),
        A.fetchAttendance({ page, pageSize, dateFrom: filters.from, dateTo: filters.to, status: filters.status, search: filters.search.trim(), departmentId: filters.departmentId }),
        canManage ? getJson<ReconciliationReport>(`/attendance/admin/reconciliation?dateFrom=${filters.from}&dateTo=${filters.to}`) : Promise.resolve(null),
      ]);
      setSummary(daily);
      setReport(aggregate);
      setReconciliation(diagnostic);
      setRecords(list.data);
      setPages(list.meta.totalPages);
      setTotal(list.meta.total);
    } catch (cause) { onError(cause instanceof Error ? cause.message : 'Attendance dashboard could not be loaded.'); }
    finally { setLoading(false); }
  }, [canManage, filters, month, onError, page, pageSize]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void fetchDepartments().then(setDepartments).catch(() => setDepartments([])); }, []);

  const dayTrends = useMemo(() => report?.trend ?? [], [report?.trend]);
  const timeZone = summary?.timeZone ?? 'Asia/Kolkata';
  const monthlyTrends = useMemo(() => {
    const result = new Map<string, number>();
    for (const day of dayTrends) {
      const key = day.date.slice(0, 7);
      result.set(key, (result.get(key) ?? 0) + day.count);
    }
    const [yearText, monthText] = month.split('-');
    return Array.from({ length: 12 }, (_, index) => {
      const date = new Date(Number(yearText), Number(monthText) - 12 + index, 1);
      const key = dateOnly(date).slice(0, 7);
      return [key, result.get(key) ?? 0] as [string, number];
    });
  }, [dayTrends, month]);
  const dailyPoints: [string, number][] = dayTrends.map((item) => [item.date, item.count]);
  const chartValues: [string, number][] = range === '1D' ? dailyPoints.slice(-1) : range === '7D' ? dailyPoints.slice(-7) : range === '1M' ? dailyPoints.slice(-30) : monthlyTrends;
  const lateRows = records.filter((record) => record.status === 'LATE').slice(0, 4);
  const openRows = records.filter((record) => record.checkInAt && !record.checkOutAt).slice(0, 4);
  const absent = summary?.absent ?? report?.absent ?? 0;
  const present = summary?.present ?? report?.present ?? 0;
  const rate = summary?.totalEmployees ? Math.round(((present + (summary.late ?? 0) + (summary.halfDay ?? 0) + (summary.earlyLeave ?? 0)) / summary.totalEmployees) * 100) : 0;
  const counts = [
    { title: 'Total Employees', value: summary?.totalEmployees ?? '—', icon: Users, color: '#fb6421' },
    { title: 'Present Today', value: present, icon: Check, color: '#0d5060' },
    { title: 'Absent Today', value: absent, icon: UserX, color: '#ffbd08' },
    { title: 'Late Arrivals', value: summary?.late ?? report?.late ?? '—', icon: Clock3, color: '#2587ff' },
    { title: 'Attendance Rate', value: summary ? `${rate}%` : `${report?.attendancePercent ?? 0}%`, icon: Activity, color: '#b94ec6' },
    { title: 'On Leave Today', value: summary?.onLeave ?? 0, icon: Umbrella, color: '#e81010' },
  ];
  const status = [
    ['Present', present, '#fb6421'], ['Late', summary?.late ?? report?.late ?? 0, '#f49670'],
    ['Half day', summary?.halfDay ?? 0, '#9d72ce'], ['Early leave', summary?.earlyLeave ?? 0, '#5b8def'],
    ['On leave', summary?.onLeave ?? 0, '#f8a27f'], ['Absent', absent, '#f8b096'], ['Incomplete', summary?.incomplete ?? 0, '#64748b'],
  ] as const;
  const statusTotal = status.reduce((sum, item) => sum + (item[1] ?? 0), 0);

  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-[25px] font-semibold leading-tight text-[#142b4e]">Attendance Dashboard</h1><p className="mt-1 flex items-center gap-2 text-sm text-[#5e6f83]"><Home className="h-3.5 w-3.5"/><span>›</span><Link href="/dashboard">Dashboard</Link><span>›</span><span className="text-[#142b4e]">Attendance Dashboard</span></p></div><div className="flex flex-wrap items-center gap-2"><span className="rounded-md bg-[#eceeef] px-3 py-2 text-sm text-[#142b4e]">• <b>{summary?.onLeave ?? 0}</b> Total Leaves</span><DateControls value={month} onChange={(value) => { if (value) { monthManuallySelected.current = true; setMonth(value); } }}/><button type="button" onClick={() => document.getElementById("attendance-actions")?.scrollIntoView({ behavior: "smooth" })} className="inline-flex h-10 items-center gap-2 rounded-md bg-[#fb6120] px-4 text-sm font-semibold text-white hover:bg-[#e95313]">Manage Attendance</button></div></header>
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:items-start">
    <div className="min-w-0 space-y-5">
    <Section title="Overview Statistics" action={<span className="rounded-full border border-[#e6e9ed] px-4 py-2 text-xs text-[#506076]">Today</span>}>
      {loading && !summary ? <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-24 animate-pulse rounded border bg-[#f7f8f9]"/>)}</div> : <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-3">{counts.map(({ title, value, icon: Icon, color }) => <article key={title} className="flex min-h-24 items-center justify-between rounded border border-[#e8e9eb] bg-[#f8f9fa] px-5 py-4"><div><p className="text-sm text-[#68788b]">{title}</p><p className="mt-1 text-xl font-bold text-[#10284b]">{value}</p></div><span className="grid h-12 w-12 place-items-center rounded-full text-white" style={{ backgroundColor: color }}><Icon className="h-5 w-5"/></span></article>)}</div>}
    </Section>

    </div>
      <div className="min-w-0 space-y-5">
        <Section title="Attendance Trend" action={<div className="flex rounded-full border border-[#e9eaec] p-1">{(['1D', '7D', '1M', '1Y'] as const).map((option) => <button key={option} onClick={() => setRange(option)} className={`rounded-full px-2.5 py-1 text-xs ${range === option ? 'bg-[#202528] font-semibold text-white' : 'text-[#173052]'}`}>{option}</button>)}</div>}><AttendanceTrendGraph points={chartValues} range={range}/></Section>
      <section className="overflow-hidden rounded-md border border-[#202528] bg-[#202528] text-white shadow-sm"><div className="flex items-center justify-between border-b border-white/10 px-5 py-4"><h2 className="font-semibold">Attendance Status</h2><Calendar className="h-4 w-4"/></div><div className="p-5"><p className="text-xs text-white/75">Eligible employee-days today</p><p className="mt-1 text-2xl font-bold">{statusTotal || '—'}</p><div className="mt-4 flex h-12 overflow-hidden rounded-full border-4 border-[#51565a]">{status.map(([name, value, color]) => value !== null && statusTotal > 0 ? <span key={name} title={`${name}: ${value}`} style={{ width: `${value / statusTotal * 100}%`, backgroundColor: color }} className="border-r border-[#202528] last:border-0"/> : null)}</div><div className="mt-4 space-y-2">{status.map(([name, value, color]) => <div key={name} className="flex items-center justify-between rounded-full bg-white/5 px-3 py-2 text-xs"><span><i className="mr-2 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: color }}/>{name}</span><b>{value === null ? 'Not tracked' : value}</b></div>)}</div><div className="mt-4 grid grid-cols-3 gap-2 text-center text-[11px]"><div className="rounded bg-white/5 p-2"><b>{summary?.workLocationCounts?.OFFICE ?? 0}</b><p className="text-white/60">Office</p></div><div className="rounded bg-white/5 p-2"><b>{summary?.workLocationCounts?.WFH ?? 0}</b><p className="text-white/60">WFH</p></div><div className="rounded bg-white/5 p-2"><b>{summary?.workLocationCounts?.REMOTE ?? 0}</b><p className="text-white/60">Remote</p></div></div></div></section>
    </div>
      </div>
    {user.permissions.includes('attendance.checkin') && <EmployeeAttendanceQuickActions/>}
    {user.permissions.includes('attendance.manage') && <AttendanceAdminActions canManage/>}
    <div className="grid gap-5 xl:grid-cols-3">
      <Section title="Frequent Late Arrivals" action={<span className="rounded border px-3 py-2 text-xs text-[#627187]">Recent records</span>}><div className="p-5"><p className="text-sm text-[#718096]">Late records in the current filtered page</p><p className="mt-1 text-2xl font-semibold text-[#10284b]">{lateRows.length}</p><div className="mt-4 space-y-3">{lateRows.map((record) => { const profile = record.employeeProfile; const name = profile?.user ? `${profile.user.firstName} ${profile.user.lastName}` : 'Employee'; return <div key={record.id} className="flex items-center gap-3 rounded border border-[#eceef0] p-3"><Avatar name={name}/><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{name}</p><p className="text-xs text-[#718096]">{record.lateMinutes} min late · {time(record.checkInAt, timeZone)}</p></div><span className="rounded bg-[#fff0e8] px-2 py-1 text-[10px] text-[#f05b21]">Late</span></div>})}{!lateRows.length&&<p className="text-sm text-[#718096]">No late arrivals among the visible records.</p>}</div></div></Section>
      <Section title="Missing Punches" action={<span className="rounded border px-3 py-2 text-xs text-[#627187]">Open records</span>}><div className="p-5"><p className="text-sm text-[#718096]">Checked in without a recorded check-out</p><p className="mt-1 text-2xl font-semibold text-[#10284b]">{openRows.length}</p><div className="mt-4 space-y-3">{openRows.map((record) => { const profile = record.employeeProfile; const name = profile?.user ? `${profile.user.firstName} ${profile.user.lastName}` : 'Employee'; return <div key={record.id} className="flex items-center gap-3 rounded border border-[#eceef0] p-3"><Avatar name={name}/><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{name}</p><p className="text-xs text-[#718096]">Check-in {time(record.checkInAt, timeZone)}</p></div><span className="rounded bg-[#ffeded] px-2 py-1 text-[10px] text-[#d91111]">Open</span></div>})}{!openRows.length&&<p className="text-sm text-[#718096]">No open punches among the visible records.</p>}</div></div></Section>
      <Section title="Violations Statistics"><div className="space-y-3 p-5">{[['Late arrivals', summary?.late ?? report?.late ?? 0, '#fb6120'], ['Missing check-outs', openRows.length, '#317083'], ['Overall attendance rate', summary ? `${rate}%` : '—', '#00bc62']].map(([name, value, color]) => <div key={String(name)} className="flex items-center gap-3 text-sm"><i className="h-1 w-3 rounded" style={{ backgroundColor: String(color) }}/><span className="flex-1 text-[#506077]">{name}</span><b className="text-[#132a4b]">{value}</b></div>)}</div></Section>
    </div>
    <Section id="attendance-records" title="Attendance Details" action={<div className="flex items-center gap-2"><span className="text-xs text-[#5d6f82]">{total} records</span><button type="button" onClick={() => { const data = records.map((record) => [record.date.slice(0, 10), record.employeeProfile?.employeeId ?? record.employeeProfileId, record.status, record.checkInAt ?? '', record.checkOutAt ?? '', record.lateMinutes].join(',')).join('\n'); const url = URL.createObjectURL(createUtf8CsvBlob(`Date,Employee,Status,Check In,Check Out,Late Minutes\n${data}`)); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'attendance.csv'; anchor.click(); URL.revokeObjectURL(url); }} className="inline-flex items-center gap-2 rounded border border-[#e3e6e9] px-3 py-2 text-xs"><Download className="h-3.5 w-3.5"/>Export current page</button></div>}>
      <div className="flex flex-wrap items-end gap-2 border-b border-[#e9eaec] p-4"><label className="grid gap-1 text-xs text-[#617086]">From<input type="date" value={filterDraft.from} onChange={(event) => setFilterDraft({ ...filterDraft, from: event.target.value })} className="h-9 rounded border px-2 text-sm text-[#13294b]"/></label><label className="grid gap-1 text-xs text-[#617086]">To<input type="date" value={filterDraft.to} onChange={(event) => setFilterDraft({ ...filterDraft, to: event.target.value })} className="h-9 rounded border px-2 text-sm text-[#13294b]"/></label><label className="grid gap-1 text-xs text-[#617086]">Department<select value={filterDraft.departmentId} onChange={(event) => setFilterDraft({ ...filterDraft, departmentId: event.target.value })} className="h-9 rounded border bg-white px-2 text-sm text-[#13294b]"><option value="">All departments</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label><label className="grid gap-1 text-xs text-[#617086]">Status<select value={filterDraft.status} onChange={(event) => setFilterDraft({ ...filterDraft, status: event.target.value })} className="h-9 rounded border bg-white px-2 text-sm text-[#13294b]"><option value="">All statuses</option>{['PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'HALF_DAY', 'EARLY_LEAVE'].map((value) => <option key={value}>{value}</option>)}</select></label><label className="relative ml-auto"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-[#718096]"/><input value={filterDraft.search} onChange={(event) => setFilterDraft({ ...filterDraft, search: event.target.value })} placeholder="Search employee" className="h-9 w-full rounded border pl-8 pr-3 text-sm sm:w-52"/></label><button type="button" onClick={() => { setPage(1); setFilters(filterDraft); }} className="h-9 rounded bg-[#fb6120] px-4 text-sm font-semibold text-white">Apply filters</button></div>
      {loading ? <div className="space-y-3 p-5" aria-busy="true">{Array.from({ length: 5 }, (_, i) => <div key={i} className="h-10 animate-pulse rounded bg-[#f3f5f7]"/>)}</div> : <div className="overflow-x-auto"><table className="min-w-[900px] w-full border-collapse text-left text-sm"><thead className="bg-[#f1f2f4] text-[12px] font-semibold text-[#101f36]"><tr>{['Employee', 'Date', 'Status', 'Check In', 'Check Out', 'Break', 'Late', 'Production Hours', ...(user.permissions.includes('attendance.manage') ? ['Action'] : [])].map((title) => <th key={title} className="px-4 py-3">{title}</th>)}</tr></thead><tbody>{records.map((record) => { const profile = record.employeeProfile; const name = profile?.user ? `${profile.user.firstName} ${profile.user.lastName}` : profile?.id ?? 'Employee'; return <tr key={record.id} className="border-t border-[#e8eaed] hover:bg-[#fafbfc]"><td className="px-4 py-3"><div className="flex items-center gap-2"><Avatar name={name} size="h-8 w-8"/><span><b className="block text-[#13294b]">{name}</b><small className="text-[#718096]">{profile?.department?.name ?? '—'}</small></span></div></td><td className="px-4 py-3">{dateLabel(record.date)}</td><td className="px-4 py-3"><span className={`rounded px-2 py-1 text-[11px] font-semibold ${record.status === 'PRESENT' ? 'bg-[#d4f5e4] text-[#00a956]' : record.status === 'ABSENT' ? 'bg-[#ffdddd] text-[#dd1515]' : record.status === 'LATE' ? 'bg-[#fff0d3] text-[#dc8b00]' : 'bg-[#e9f2fd] text-[#287dd2]'}`}>• {label(record.status)}</span></td><td className="px-4 py-3">{time(record.checkInAt, timeZone)}</td><td className="px-4 py-3">{time(record.checkOutAt, timeZone)}{record.correctionReason?.startsWith('System-estimated auto-closure') && <small className="block text-amber-700">Estimated departure</small>}</td><td className="px-4 py-3">{record.breaks?.length ? record.breaks.reduce((sum, item) => sum + (item.durationMinutes ?? 0), 0) + ' min' : '—'}</td><td className="px-4 py-3">{record.lateMinutes} min</td><td className="px-4 py-3"><span className="rounded bg-[#d4f5e4] px-2 py-1 text-[11px] font-semibold text-[#00a956]">{duration(record.actualWorkMinutes)}</span></td>{user.permissions.includes('attendance.manage') && <td className="px-4 py-3"><button type="button" onClick={async () => { const reason = window.prompt('Reason for attendance correction (required):'); if (!reason || reason.trim().length < 3) return; try { await A.updateAttendance(record.id, { reason: reason.trim() }); await load(); } catch (cause) { onError(cause instanceof Error ? cause.message : 'Attendance correction failed.'); } }} className="rounded border px-2 py-1 text-xs">Correct</button></td>}</tr>})}</tbody></table>{records.length === 0 && <p className="p-8 text-center text-sm text-[#718096]">No attendance records match the selected filters.</p>}</div>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e8eaed] px-5 py-3 text-xs text-[#63748a]"><label className="flex items-center gap-2">Rows per page<select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} className="h-8 rounded border bg-white px-2"><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label><span>Page {page} of {pages}</span><div className="flex gap-2"><button onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1} className="rounded border p-2 disabled:opacity-40"><ChevronLeft className="h-4 w-4"/></button><button onClick={() => setPage((value) => Math.min(pages, value + 1))} disabled={page >= pages} className="rounded border p-2 disabled:opacity-40"><ChevronRight className="h-4 w-4"/></button></div></div>
    </Section>
    {canManage && <Section title="Read-only reconciliation" action={<span className="text-xs text-[#5d6f82]">{filters.from} to {filters.to}</span>}>
      <div className="space-y-3 p-5 text-sm">
        {reconciliation?.calculationUnavailableReason && <p role="alert" className="rounded border border-amber-200 bg-amber-50 p-3 text-amber-900">Calculations unavailable: {reconciliation.calculationUnavailableReason}</p>}
        <p>{reconciliation?.issueCount ?? 0} findings · {reconciliation?.calculationCount ?? 0} employee-day calculations · {reconciliation?.affectedEmployeeReferences.length ?? 0} affected employees</p>
        {reconciliation?.issues.length ? <ul className="max-h-72 space-y-2 overflow-y-auto">{reconciliation.issues.map((issue, index) => <li key={`${issue.issueType}-${issue.sourceRecordReferences.join('-')}-${index}`} className="rounded border border-[#e8eaed] p-3">
          <p className="font-medium">{issue.employeeReference} · {issue.issueType}{issue.manualApprovalRequired ? ' · manual review required' : ''}</p>
          <p className="mt-1 text-xs text-[#5d6f82]">{issue.reason}</p>
          <p className="mt-1 text-xs text-[#5d6f82]">Expected: {JSON.stringify(issue.expectedValue)} · actual: {JSON.stringify(issue.actualValue)}{issue.difference !== null ? ` · difference: ${issue.difference}` : ''}</p>
          <p className="mt-1 text-xs text-[#5d6f82]">Source records: {issue.sourceRecordReferences.join(', ') || 'none'}</p>
          <p className="mt-1 text-xs text-[#5d6f82]">Recommended: {issue.recommendedCorrection}</p>
        </li>)}</ul> : <p className="text-xs text-[#5d6f82]">No source mismatches or review findings for this date range.</p>}
        {Boolean(reconciliation?.calculations.length) && <details className="rounded border border-[#e8eaed] p-3">
          <summary className="cursor-pointer font-medium">Source calculation details ({reconciliation?.calculations.length})</summary>
          <ul className="mt-3 max-h-80 space-y-2 overflow-y-auto text-xs text-[#5d6f82]">{reconciliation?.calculations.map((calculation, index) => <li key={`${calculation.date}-${calculation.employeeReference}-${index}`} className="border-t border-[#e8eaed] pt-2">
            <b>{calculation.date} · {calculation.employeeReference} · {calculation.status}</b>{calculation.invalidRecord ? ' · invalid source data' : ''} · approved leave {calculation.approvedLeaveDays} day(s) · productive {calculation.productiveMinutes ?? 'unavailable'} min
            <p>Sources: {JSON.stringify(calculation.sourceDetails)}</p>
          </li>)}</ul>
        </details>}
      </div>
    </Section>}
  </div>;
}

function EmployeeDashboard({ user, onError }: { user: User; onError: (value: string) => void }) {
  const [month, setMonth] = useState(dateOnly(new Date()).slice(0, 7));
  const [records, setRecords] = useState<A.MyAttendanceRecord[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [monthSummary, setMonthSummary] = useState<A.AttendanceRangeSummary['summary'] | null>(null);
  const [monthDays, setMonthDays] = useState<NonNullable<A.AttendanceRangeSummary['days']>>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const first = new Date(`${month}-01T00:00:00`);
      const last = dateOnly(new Date(first.getFullYear(), first.getMonth() + 1, 0));
      const [history, todaySummary, rangeSummary] = await Promise.all([
        A.fetchMyAttendanceHistory({ page: 1, pageSize: 100, dateFrom: `${month}-01`, dateTo: last }),
        A.fetchAttendanceSummary(),
        A.fetchMyAttendanceRangeSummary(`${month}-01`, last),
      ]);
      setRecords(history.data);
      setSummary(todaySummary);
      setMonthSummary(rangeSummary.summary);
      setMonthDays(rangeSummary.days ?? []);
    } catch (cause) { onError(cause instanceof Error ? cause.message : 'Your attendance could not be loaded.'); }
    finally { setLoading(false); }
  }, [month, onError]);
  useEffect(() => { void load(); }, [load]);
  const present = monthSummary
    ? monthSummary.present + monthSummary.late + monthSummary.halfDay + monthSummary.earlyLeave
    : records.filter((record) => ['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE'].includes(record.status)).length;
  const late = monthSummary?.late ?? records.filter((record) => record.status === 'LATE').length;
  const absent = monthSummary?.absent ?? records.filter((record) => record.status === 'ABSENT').length;
  const onLeave = monthSummary?.onLeave ?? records.filter((record) => record.status === 'ON_LEAVE').length;
  const totalMinutes = records.reduce((sum, record) => sum + (record.actualWorkMinutes ?? 0), 0);
  const averageHours = present ? totalMinutes / present / 60 : 0;
  const timeZone = summary?.timeZone ?? 'Asia/Kolkata';
  const monthly = useMemo(() => { const result = new Map<string, number>(); records.forEach((record) => { const day = record.date.slice(0, 10); result.set(day, record.actualWorkMinutes ?? 0); }); return [...result].slice(-14); }, [records]);
  const maxMinutes = Math.max(1, ...monthly.map(([, minutes]) => minutes));
  const avatar = resolveAvatarUrl(user.avatarUrl, user.id);

  return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-4"><div><h1 className="text-[25px] font-semibold text-[#142b4e]">Employee Attendance</h1><p className="mt-1 flex items-center gap-2 text-sm text-[#5e6f83]"><Home className="h-3.5 w-3.5"/><span>›</span><span>Attendance</span><span>›</span><b className="font-medium text-[#142b4e]">Employee Attendance</b></p></div><div className="flex items-center gap-2"><DateControls value={month} onChange={(value) => value && setMonth(value)}/><Link href="/leave" className="rounded-md bg-[#fb6120] px-4 py-2.5 text-sm font-semibold text-white">Apply Leave</Link></div></header>
    <EmployeeAttendanceQuickActions/>
    <div className="grid gap-5 xl:grid-cols-[minmax(260px,.9fr)_minmax(0,2.1fr)]">
      <section className="overflow-hidden rounded-md border border-[#e5e7eb] bg-white shadow-sm"><div className="flex items-center gap-3 bg-[#202528] px-5 py-4 text-white"><div className="grid h-12 w-12 place-items-center overflow-hidden rounded-full border-2 border-white">{avatar ? <img src={avatar} alt="" className="h-full w-full object-cover"/> : <User className="h-6 w-6"/>}</div><div><p className="font-semibold">{user.firstName} {user.lastName}</p><p className="text-xs text-white/75">{user.organization?.name ?? 'Employee'}</p></div></div><div className="space-y-4 p-5"><div><p className="text-xs text-[#718096]">Email Address</p><p className="mt-1 text-sm text-[#142b4e]">{user.email}</p></div><div><p className="text-xs text-[#718096]">Attendance date</p><p className="mt-1 text-sm text-[#142b4e]">{new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</p></div><div><p className="text-xs text-[#718096]">Current period</p><p className="mt-1 text-sm text-[#142b4e]">{new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p></div></div></section>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">{[{ label: 'Present days', value: present, icon: Check, color: '#fb6120' }, { label: 'Late arrivals', value: late, icon: Clock3, color: '#0e5262' }, { label: 'Absent days', value: absent, icon: UserX, color: '#ed1010' }, { label: 'On leave', value: onLeave, icon: Umbrella, color: '#b94ec6' }, { label: 'Average hours', value: `${averageHours.toFixed(1)}h`, icon: Timer, color: '#2388ff' }].map(({ label: title, value, icon: Icon, color }) => <article key={title} className="rounded-md border border-[#e5e7eb] bg-white p-4 shadow-sm"><span className="grid h-9 w-9 place-items-center rounded text-white" style={{ backgroundColor: color }}><Icon className="h-4 w-4"/></span><p className="mt-3 text-xs text-[#6a7b8e]">{title}</p><p className="mt-1 text-2xl font-bold text-[#142b4e]">{value}</p></article>)}</div>
    </div>
    <Section title="Monthly attendance calculation sources">
      <div className="max-h-80 space-y-2 overflow-y-auto p-5 text-xs text-[#5d6f82]">
        {monthDays.length ? monthDays.map((day) => {
          const classification = day.classifications[0];
          if (!classification) return null;
          const sources = classification.sourceDetails;
          return <article key={day.date} className="rounded border border-[#e8eaed] p-3">
            <p className="font-medium text-[#142b4e]">{day.date} · {classification.status} · {classification.scheduledWorkday ? 'scheduled workday' : 'not scheduled'}</p>
            <p>Schedule: {sources.scheduleSource ?? 'unknown'} · workdays {sources.workdays?.join(', ') ?? 'unavailable'}</p>
            <p className="mt-1">Attendance: {sources.attendanceRecordId ? `${sources.attendanceRecordId} (${sources.attendanceSource ?? 'unknown source'})` : 'no attendance record'}{classification.invalidRecord ? ' · review required' : ''}</p>
            {sources.correctionReason && <p>Correction reason: {sources.correctionReason}</p>}
            {sources.shiftAssignmentId && <p>Shift assignment: {sources.shiftAssignmentId}</p>}
            {sources.leaveApplicationIds?.length ? <p>Approved leave: {sources.leaveApplicationIds.join(', ')} · {Number(classification.approvedLeaveDays ?? 0)} day(s)</p> : null}
            {sources.holidayIds?.length ? <p>Holiday records: {sources.holidayIds.join(', ')}</p> : null}
            {sources.issueType && <p>Reconciliation issue: {sources.issueType}</p>}
          </article>;
        }) : <p>No employee-day calculations were returned for this month.</p>}
      </div>
    </Section>
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(300px,.8fr)]">
      <Section title="Attendance Summary" action={<span className="rounded border px-3 py-2 text-xs">{new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>}><div className="grid gap-5 p-5 sm:grid-cols-[1fr_auto]"><div className="space-y-3">{[['Present', summary?.present ?? 0, '#0c5060'], ['Late', summary?.late ?? 0, '#fb6120'], ['Absent', summary?.absent ?? 0, '#e81010'], ['On Leave', summary?.onLeave ?? 0, '#ffbd08']].map(([title, value, color]) => <div key={String(title)} className="flex items-center gap-2 text-sm"><i className="h-2 w-2 rounded-full" style={{ backgroundColor: String(color) }}/><b className="text-[#142b4e]">{value}</b><span className="text-[#718096]">{title}</span></div>)}</div><ProgressRing value={summary?.totalEmployees ? Math.round(((summary.present + summary.late) / summary.totalEmployees) * 100) : 0}/></div></Section>
      <Section title="Attendance Overview" action={<DateControls value={month} onChange={(value) => value && setMonth(value)}/>}><div className="grid grid-cols-2 gap-3 p-5"><div className="rounded border p-4 text-center"><b className="text-xl text-[#142b4e]">{summary?.present ?? present}</b><p className="mt-1 text-xs text-[#718096]">Present today</p></div><div className="rounded border p-4 text-center"><b className="text-xl text-[#142b4e]">{summary?.absent ?? absent}</b><p className="mt-1 text-xs text-[#718096]">Absent today</p></div><div className="rounded border p-4 text-center"><b className="text-xl text-[#142b4e]">{records.find((record) => record.checkInAt)?.checkInAt ? time(records.find((record) => record.checkInAt)?.checkInAt, timeZone) : '—'}</b><p className="mt-1 text-xs text-[#718096]">Latest check-in</p></div><div className="rounded border p-4 text-center"><b className="text-xl text-[#142b4e]">{duration(records[0]?.actualWorkMinutes)}</b><p className="mt-1 text-xs text-[#718096]">Last recorded day</p></div></div></Section>
    </div>
    <Section title="Working Hours" action={<span className="text-xs text-[#718096]">Daily recorded time</span>}><div className="flex h-48 items-end gap-2 overflow-x-auto p-5">{monthly.length ? monthly.map(([day, minutes]) => <div key={day} className="flex h-full min-w-8 flex-1 flex-col items-center justify-end gap-2"><span className="text-[10px] text-[#66778c]">{(minutes / 60).toFixed(1)}h</span><div title={`${day}: ${duration(minutes)}`} className="w-full max-w-10 rounded-t bg-[#00c861]" style={{ height: `${Math.max(4, minutes / maxMinutes * 75)}%` }}/><span className="text-[10px] text-[#66778c]">{new Date(`${day}T00:00:00`).getDate()}</span></div>) : <p className="self-center text-sm text-[#718096]">No attendance hours recorded for this period.</p>}</div></Section>
      <Section id="attendance-records" title="Your Attendance Records" action={<span className="text-xs text-[#718096]">{records.length} records</span>}>
      {loading ? <div aria-busy="true" aria-label="Attendance records" className="space-y-3 p-5"><div aria-hidden="true" className="min-w-[720px] space-y-3">{Array.from({ length: 6 }, (_, row) => <div key={row} className="grid grid-cols-8 gap-4 border-b border-border py-3">{Array.from({ length: 8 }, (_, column) => <Skeleton key={column} className="h-4 w-full" />)}</div>)}</div></div> : records.length === 0 ? <p className="p-8 text-center text-sm text-[#718096]">No attendance records for this month.</p> : <div className="overflow-x-auto"><table className="min-w-[720px] w-full text-left text-sm"><thead className="bg-[#f1f2f4] text-xs font-semibold text-[#12294a]"><tr>{['Date', 'Check In', 'Status', 'Work location', 'Check Out', 'Break', 'Late', 'Overtime', 'Production Hours'].map((heading) => <th key={heading} className="px-4 py-3">{heading}</th>)}</tr></thead><tbody>{records.map((record) => <tr key={record.id} className="border-t border-[#e7e9eb]"><td className="px-4 py-3">{dateLabel(record.date)}</td><td className="px-4 py-3">{time(record.checkInAt, timeZone)}</td><td className="px-4 py-3"><span className={`rounded px-2 py-1 text-[11px] font-semibold ${record.status === 'PRESENT' ? 'bg-[#d3f5e3] text-[#00a956]' : record.status === 'ABSENT' ? 'bg-[#ffe0e0] text-[#dc1111]' : record.status === 'LATE' ? 'bg-[#fff1d2] text-[#cb8400]' : 'bg-[#e6f0ff] text-[#2476d4]'}`}>• {label(record.status)}</span></td><td className="px-4 py-3">{record.workLocation === "WFH" ? "Work from home" : record.workLocation === "REMOTE" ? "Remote" : "Office"}</td><td className="px-4 py-3">{time(record.checkOutAt, timeZone)}{record.correctionReason?.startsWith('System-estimated auto-closure') && <small className="block text-amber-700">Estimated departure</small>}</td><td className="px-4 py-3">{record.breaks.reduce((sum, item) => sum + (item.durationMinutes ?? 0), 0)} Min</td><td className="px-4 py-3">{record.lateMinutes ? `${record.lateMinutes} Min` : '—'}</td><td className="px-4 py-3">—</td><td className="px-4 py-3"><span className="rounded bg-[#d3f5e3] px-2 py-1 text-[11px] font-semibold text-[#00a956]">{record.invalidRecord ? 'Review required' : duration(record.actualWorkMinutes)}</span></td></tr>)}</tbody></table></div>}
    </Section>
  </div>;
}

export default function AttendancePage() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reportError = useCallback((value: string) => setError(value), []);
  useEffect(() => { void fetchMe().then(setUser).catch((cause) => setError(cause instanceof Error ? cause.message : 'Your account could not be loaded.')).finally(() => setLoading(false)); }, []);
  if (loading) return <main className="space-y-4" aria-busy="true"><div className="h-12 w-64 animate-pulse rounded bg-muted"/><div className="h-56 animate-pulse rounded-md bg-muted"/><div className="h-80 animate-pulse rounded-md bg-muted"/></main>;
  if (!user) return <main className="rounded-md border border-red-200 bg-red-50 p-5 text-sm text-red-700">{error || 'Your account could not be loaded.'}</main>;
  const organizationView = user.role !== 'employee' && (user.permissions.includes('attendance.view') || user.permissions.includes('attendance.manage'));
  return <main className="min-w-0 space-y-5"><nav aria-label="Attendance sections" className="flex flex-wrap gap-2 rounded-lg border border-border bg-card p-2 text-sm"><a className="rounded-md px-3 py-2 hover:bg-muted" href="#attendance-overview">Overview</a><a className="rounded-md px-3 py-2 hover:bg-muted" href="#attendance-records">Daily records</a>{user.permissions.includes('attendance.manage') && <Link className="rounded-md px-3 py-2 hover:bg-muted" href="/attendance/shifts">Shifts & assignments</Link>}{(user.permissions.includes('attendance.checkin') || user.permissions.includes('attendance.manage')) && <a className="rounded-md px-3 py-2 hover:bg-muted" href="#attendance-corrections">Corrections & regularisation</a>}</nav>{error && <div role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertCircle className="h-4 w-4"/>{error}<button className="ml-auto underline" onClick={() => setError('')}>Dismiss</button></div>}<div id="attendance-overview">{organizationView ? <AdminDashboard user={user} onError={reportError}/> : <EmployeeDashboard user={user} onError={reportError}/>}</div>{(user.permissions.includes('attendance.checkin') || user.permissions.includes('attendance.manage')) && <div id="attendance-corrections" className="space-y-5"><AttendanceRegularisationPanel canReview={user.permissions.includes('attendance.manage')}/><OvertimeApprovalPanel canReview={user.permissions.includes('attendance.manage')}/></div>}</main>;
}
