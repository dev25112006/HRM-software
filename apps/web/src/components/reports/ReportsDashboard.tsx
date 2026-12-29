'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Banknote, BarChart, Briefcase, Calendar, CheckCircle2, Clock3, Download, Filter, GraduationCap, Layers, LifeBuoy, Package, RefreshCw, Search, Users, Building2 } from 'lucide-react';
import { apiFetch } from '@/lib/http';
import { formatCurrency } from '@/lib/currency';
import { resolveReportSection } from './report-navigation';
import { formatReportValue } from './report-format.mjs';
import { runReportDownload } from './report-download.mjs';
import { ReportVisualizations } from './ReportVisualizations';
import ReportTable from './ReportTable';
import { REPORT_CATEGORIES, REPORT_CATEGORY_COLORS, reportCategory, reportDefinition, type ReportCategory, type ReportDataSection, type ReportDefinition } from './report-catalogue';

type Row = Record<string, unknown>;
type ReportPayload = Record<string, unknown> & { sections?: Record<string, Row>; generatedAt?: string };
type Role = 'platform_admin' | 'org_admin' | 'hr_manager' | 'employee';

const API_PATHS: Record<string, string> = {
  personal: '/reports/personal', platform: '/reports/platform',
  workforce: '/reports/workforce', attendance: '/reports/attendance', leave: '/reports/leave', payroll: '/reports/payroll',
  recruitment: '/reports/recruitment', onboarding: '/reports/onboarding', offboarding: '/reports/offboarding', engagement: '/reports/engagement',
  projects: '/reports/projects', assets: '/reports/assets', helpdesk: '/reports/helpdesk', training: '/reports/training',
};

const CATEGORY_ICONS = {
  workforce: Users, attendance: Clock3, leave: Calendar, payroll: Banknote, department: Building2,
  lifecycle: CheckCircle2, recruitment: Briefcase, offboarding: ArrowLeft, performance: BarChart,
  training: GraduationCap, assets: Package, helpdesk: LifeBuoy, engagement: Users, projects: Layers,
} satisfies Record<ReportCategory['icon'], typeof Users>;

const STATUS_FILTERS: Partial<Record<ReportDataSection, string[]>> = {
  workforce: ['ACTIVE', 'LEAVE_WITHOUT_PAY', 'TERMINATED', 'RESIGNED', 'RETIRED'],
  attendance: ['PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'HALF_DAY', 'EARLY_LEAVE', 'INCOMPLETE'],
  leave: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'],
  payroll: ['DRAFT', 'CALCULATED', 'REVIEWED', 'APPROVED', 'FINALIZED'],
  recruitment: ['OPEN', 'CLOSED', 'CANCELLED', 'HIRED'],
  onboarding: ['PENDING_APPROVAL', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  offboarding: ['PENDING_APPROVAL', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  engagement: ['DRAFT', 'PUBLISHED', 'ARCHIVED'],
  projects: ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'BLOCKED', 'COMPLETED'],
  assets: ['AVAILABLE', 'ASSIGNED', 'UNDER_MAINTENANCE', 'RETIRED'],
  helpdesk: ['OPEN', 'PENDING', 'RESOLVED', 'CLOSED'],
  training: ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED'],
};

const arrayRows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((row): row is Row => Boolean(row) && typeof row === 'object' && !Array.isArray(row)) : [];
const number = (value: unknown): number => typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) || 0 : 0;
const valueText = (value: unknown, field = '', timeZone = 'UTC') => formatReportValue(value, field, timeZone);
const money = (row: Row, key: string) => typeof row.currency === 'string' && row[key] !== undefined ? formatCurrency(row[key] as string | number, row.currency) : valueText(row[key]);

function utcDateInput(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function organizationToday(timeZone: string): Date {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const year = parts.find((part) => part.type === 'year')?.value ?? '2026';
    const month = parts.find((part) => part.type === 'month')?.value ?? '01';
    const day = parts.find((part) => part.type === 'day')?.value ?? '01';
    return new Date(`${year}-${month}-${day}T00:00:00.000Z`);
  } catch {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
}

function dateRangeForFilters(year: number, month: string, week: string, customFrom: string, customTo: string, timeZone: string) {
  const start = new Date(Date.UTC(year, month ? Number(month) - 1 : 0, 1));
  let end = month ? new Date(Date.UTC(year, Number(month), 0)) : new Date(Date.UTC(year, 11, 31));
  let from = start;
  if (week) {
    const first = month ? new Date(Date.UTC(year, Number(month) - 1, 1)) : new Date(Date.UTC(year, 0, 4));
    const mondayOffset = (first.getUTCDay() + 6) % 7;
    const weekStart = new Date(first.getTime() - mondayOffset * 86400000 + (Number(week) - 1) * 7 * 86400000);
    const weekEnd = new Date(weekStart.getTime() + 6 * 86400000);
    if (weekStart > from) from = weekStart;
    if (weekEnd < end) end = weekEnd;
  }
  if (customFrom) from = new Date(`${customFrom}T00:00:00.000Z`);
  if (customTo) end = new Date(`${customTo}T00:00:00.000Z`);
  if (year === organizationToday(timeZone).getUTCFullYear() && end > organizationToday(timeZone)) end = organizationToday(timeZone);
  return { from: utcDateInput(from), to: utcDateInput(end), valid: Number.isFinite(from.getTime()) && Number.isFinite(end.getTime()) && from <= end };
}

function permittedReport(report: ReportDefinition, role: Role | null, permissions: string[], planModules: string[] | null): boolean {
  const permission = role === 'org_admin' || permissions.includes(report.permission);
  const aliases: Record<string, string[]> = { 'employee-helpdesk': ['helpdesk'], 'employee-engagement': ['engagement'], 'asset-management': ['assets'] };
  const hasModule = planModules === null || planModules.includes(report.module) || (aliases[report.module] ?? []).some((alias) => planModules.includes(alias));
  return permission && hasModule;
}

function categoryReportList(category: ReportCategory, role: Role | null, permissions: string[], planModules: string[] | null) {
  return category.reportIds.map((id) => reportDefinition(id)).filter((report): report is ReportDefinition => Boolean(report) && permittedReport(report!, role, permissions, planModules));
}

function rowsForReport(report: ReportDefinition, data: Row): Row[] {
  const value = data[report.dataKey];
  if (report.id === 'leave.balance' && value && typeof value === 'object' && !Array.isArray(value)) {
    const summary = value as Row;
    const rows: Row[] = [{
      leaveType: 'All Leave Types',
      availableDays: summary.availableDays,
      usedDays: summary.usedDays,
      pendingDays: summary.pendingDays,
      invalidBalances: summary.invalidBalances,
    }];
    for (const balance of arrayRows(summary.byLeaveType)) rows.push({
      leaveType: balance.type,
      availableDays: balance.availableDays,
      usedDays: balance.usedDays,
      pendingDays: balance.pendingDays,
      invalidBalances: undefined,
    });
    return rows;
  }
  let rows = Array.isArray(value)
    ? arrayRows(value)
    : value && typeof value === 'object'
      ? Object.entries(value as Row).map(([metric, amount]) => ({ metric, value: amount }))
      : value === undefined ? [] : [{ metric: report.title, value }];
  if (report.id === 'attendance.late') rows = rows.filter((row) => row.status === 'LATE');
  if (report.id === 'attendance.early') rows = rows.filter((row) => row.status === 'EARLY_LEAVE');
  if (report.id === 'attendance.absence') rows = rows.filter((row) => row.status === 'ABSENT');
  if (report.id === 'leave.pending') rows = rows.filter((row) => row.status === 'PENDING');
  if (report.id === 'helpdesk.pending') rows = rows.filter((row) => row.status === 'PENDING');
  if (report.id === 'projects.overdue') rows = rows.filter((row) => row.status !== 'COMPLETED' && row.dueDate && new Date(String(row.dueDate)).getTime() < Date.now());
  return rows;
}

function reportTotal(report: ReportDefinition, data: Row, rows: Row[]): number {
  const keys: Partial<Record<ReportDataSection, string>> = {
    workforce: report.dataKey === 'rows' ? 'total' : undefined,
    attendance: report.dataKey === 'history' ? 'totalRecords' : undefined,
    assets: report.dataKey === 'rows' ? 'total' : undefined,
    projects: report.dataKey === 'rows' ? 'tasks' : undefined,
    helpdesk: report.dataKey === 'rows' ? 'total' : undefined,
    training: report.dataKey === 'rows' ? 'totalEnrollments' : undefined,
    onboarding: report.dataKey === 'rows' ? 'total' : undefined,
    offboarding: report.dataKey === 'rows' ? 'total' : undefined,
  };
  const key = keys[report.section];
  return key && typeof data[key] === 'number' ? data[key] as number : rows.length;
}

function selectedReportMetrics(report: ReportDefinition, data: Row): Array<[string, string]> {
  const statusRows = arrayRows(data.byStatus);
  const statusCount = (status: string) => number(statusRows.find((row) => String(row.status) === status)?.count);
  switch (report.section) {
    case 'workforce': return [
      ['Employees in scope', valueText(data.total)],
      ['Active employees', valueText(data.active)],
      ['New joiners', valueText(data.joiners)],
    ];
    case 'attendance': return [
      ['Attendance records', valueText(data.totalRecords)],
      ['Present', valueText(data.present)],
      ['Late arrivals', valueText(data.late)],
      ['Attendance rate', data.attendancePercent === undefined ? 'Unavailable' : `${valueText(data.attendancePercent)}%`],
    ];
    case 'leave': return [
      ['Leave requests', valueText(data.total)],
      ['Pending requests', valueText(statusCount('PENDING'))],
      ['Employees on leave today', valueText(data.onLeaveToday)],
    ];
    case 'payroll': {
      const totals = data.totals as Row | undefined;
      const byCurrency = arrayRows(totals?.byCurrency);
      return [
        ['Finalized payroll records', valueText(totals?.processedRecords)],
        ...byCurrency.slice(0, 2).map((row) => [`Gross pay (${String(row.currency ?? 'currency')})`, money(row, 'grossEarnings')] as [string, string]),
      ];
    }
    case 'recruitment': return [
      ['Applications', valueText(data.applicants)],
      ['Open positions', valueText(data.openPositions)],
      ['Interviews', valueText(data.interviews)],
    ];
    case 'onboarding': return [
      ['Onboarding cases', valueText(data.total)],
      ['Completed cases', valueText(data.completed)],
      ['Completion rate', data.completionRate === undefined ? 'Unavailable' : `${valueText(data.completionRate)}%`],
    ];
    case 'offboarding': return [
      ['Exit cases', valueText(data.total)],
      ['Pending clearance tasks', valueText(data.pendingTasks)],
      ['Recorded separations', valueText(arrayRows(data.separationsByMonth).reduce((sum, row) => sum + number(row.count), 0))],
    ];
    case 'assets': return [
      ['Assets', valueText(data.total)],
      ['Active assignments', valueText(arrayRows(data.assignmentsByStatus).filter((row) => row.status === 'ASSIGNED').reduce((sum, row) => sum + number(row.count), 0))],
      ['Assignments in period', valueText(arrayRows(data.assignmentsByStatus).reduce((sum, row) => sum + number(row.count), 0))],
    ];
    case 'helpdesk': return [
      ['Tickets', valueText(data.total)],
      ['Open tickets', valueText(statusCount('OPEN') + statusCount('PENDING'))],
      ['Average resolution', data.averageResolutionHours == null ? 'Unavailable' : `${valueText(data.averageResolutionHours)} hours`],
    ];
    case 'training': return [
      ['Enrollments', valueText(data.totalEnrollments)],
      ['Completed', valueText(data.completed)],
      ['Completion rate', data.completionRate === undefined ? 'Unavailable' : `${valueText(data.completionRate)}%`],
    ];
    case 'engagement': return [
      ['Communications', valueText(data.total)],
      ['Published', valueText(statusCount('PUBLISHED'))],
      ['Draft', valueText(statusCount('DRAFT'))],
    ];
    case 'projects': return [
      ['Tasks', valueText(data.tasks)],
      ['Completed tasks', valueText(data.completedTasks)],
      ['Overdue tasks', valueText(data.overdueTasks)],
    ];
    default: return [];
  }
}

export default function ReportsDashboard({ initialSection = 'overview' }: { initialSection?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const routeSection = pathname?.startsWith('/reports/') ? pathname.slice('/reports/'.length).split('/')[0] || initialSection : initialSection;
  const requestId = useRef(0);
  const activeRequestController = useRef<AbortController | null>(null);
  const activeDataRequestKey = useRef('');
  const loadedDataRequestKey = useRef('');
  const payloadRef = useRef<ReportPayload | null>(null);
  const downloadInProgress = useRef(false);
  const organizationRangeInitialized = useRef(false);
  const [role, setRole] = useState<Role | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [sessionRetryNonce, setSessionRetryNonce] = useState(0);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [planModules, setPlanModules] = useState<string[] | null>(null);
  const [active, setActive] = useState(initialSection);
  const [payload, setPayload] = useState<ReportPayload | null>(null);
  const [selectedReport, setSelectedReport] = useState('');
  const [reportSearch, setReportSearch] = useState('');
  const [tablePage, setTablePage] = useState(1);
  const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(() => String(new Date().getMonth() + 1));
  const [selectedWeek, setSelectedWeek] = useState('');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [designationId, setDesignationId] = useState('');
  const [reportStatus, setReportStatus] = useState('');
  const [reportPriority, setReportPriority] = useState('');
  const [filterOptions, setFilterOptions] = useState<{ departments: Row[]; designations: Row[]; years: number[]; timeZone: string }>({ departments: [], designations: [], years: [], timeZone: 'UTC' });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState('');
  const [generationDurationMs, setGenerationDurationMs] = useState<number | null>(null);
  const [exportFormat, setExportFormat] = useState<'csv' | 'xlsx' | 'pdf'>('csv');
  const [generatedAt, setGeneratedAt] = useState<Record<string, string>>({});

  useEffect(() => {
    if (routeSection === active) return;
    setActive(routeSection);
    setSelectedReport('');
    setTablePage(1);
  }, [active, routeSection]);

  const dateRange = useMemo(() => dateRangeForFilters(selectedYear, selectedMonth, selectedWeek, customFrom, customTo, filterOptions.timeZone), [selectedYear, selectedMonth, selectedWeek, customFrom, customTo, filterOptions.timeZone]);
  const queryDraft = useMemo(() => {
    const params = new URLSearchParams({ from: dateRange.from, to: dateRange.to, page: String(tablePage), limit: '25' });
    if (departmentId) params.set('departmentId', departmentId);
    if (designationId) params.set('designationId', designationId);
    if (reportStatus) params.set('status', reportStatus);
    if (reportPriority) params.set('priority', reportPriority);
    return params.toString();
  }, [dateRange.from, dateRange.to, tablePage, departmentId, designationId, reportStatus, reportPriority]);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const response = await apiFetch('/auth/me');
        if (!response.ok) throw new Error('Unable to load your account permissions.');
        const me = await response.json() as { role?: Role; planModules?: string[] | null; permissions?: string[] };
        if (!current) return;
        setRole(me.role ?? null);
        setPermissions(Array.isArray(me.permissions) ? me.permissions : []);
        setPlanModules(Array.isArray(me.planModules) ? me.planModules : null);
        setSessionLoaded(true);
        if (!me.role) {
          setError('Your account does not have access to Reports.');
          setLoading(false);
        }
      } catch (cause) {
        if (!current) return;
        setError(cause instanceof Error ? cause.message : 'Unable to load your account permissions.');
        setSessionLoaded(true);
        setLoading(false);
      }
    })();
    return () => { current = false; };
  }, [sessionRetryNonce]);

  useEffect(() => {
    if (!sessionLoaded || !role || role === 'employee' || role === 'platform_admin' || active === 'overview') return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (departmentId) params.set('departmentId', departmentId);
    apiFetch(`/reports/filter-options${params.size ? `?${params.toString()}` : ''}`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { departments?: Row[]; designations?: Row[]; years?: number[]; timeZone?: string };
      const timeZone = result.timeZone ?? 'UTC';
      setFilterOptions({ departments: arrayRows(result.departments), designations: arrayRows(result.designations), years: Array.isArray(result.years) ? result.years : [], timeZone });
      if (!organizationRangeInitialized.current) {
        const today = organizationToday(timeZone);
        setSelectedYear(today.getUTCFullYear());
        setSelectedMonth(String(today.getUTCMonth() + 1));
        organizationRangeInitialized.current = true;
      }
    }).catch((cause) => { if (cause?.name !== 'AbortError') setFilterOptions((current) => ({ ...current, designations: [] })); });
    return () => controller.abort();
  }, [active, departmentId, role, sessionLoaded]);

  const load = useCallback(async (force = false) => {
    if (!sessionLoaded || !role) return;
    if (!['platform_admin', 'org_admin', 'hr_manager', 'employee'].includes(role)) {
      setError('Your account does not have access to Reports.');
      setLoading(false);
      return;
    }
    const desired = resolveReportSection({ requested: routeSection !== 'overview' ? routeSection : undefined, initialSection, role, activeSection: active });
    if (desired === 'overview') {
      requestId.current += 1;
      activeRequestController.current?.abort();
      activeRequestController.current = null;
      activeDataRequestKey.current = '';
      const nextPayload: ReportPayload = { sections: {}, generatedAt: new Date().toISOString() };
      payloadRef.current = nextPayload;
      loadedDataRequestKey.current = 'overview';
      setPayload(nextPayload);
      setActive(desired);
      setError('');
      setLoading(false);
      return;
    }

    const category = desired === 'personal' || desired === 'platform' ? undefined : reportCategory(desired);
    if (desired !== 'personal' && desired !== 'platform' && !category) {
      setError('This report category does not exist.');
      setLoading(false);
      return;
    }
    const available = category ? categoryReportList(category, role, permissions, planModules) : [];
    const selected = available.find((report) => report.id === selectedReport);
    const sections = category ? [...new Set(selected ? [selected.section] : available.map((report) => report.section))] : [];
    const accessKey = `${role}:${[...permissions].sort().join(',')}:${planModules ? [...planModules].sort().join(',') : '*'}`;
    const dataRequestKey = `${desired}|${queryDraft}|${accessKey}`;
    if (category && !selected) {
      requestId.current += 1;
      activeRequestController.current?.abort();
      activeRequestController.current = null;
      activeDataRequestKey.current = '';
      const categoryPayload: ReportPayload = { sections: {}, generatedAt: new Date().toISOString() };
      payloadRef.current = categoryPayload;
      loadedDataRequestKey.current = dataRequestKey;
      setPayload(categoryPayload);
      setActive(desired);
      setError('');
      setLoading(false);
      return;
    }
    const previousPayload = payloadRef.current;
    const hasCachedData = loadedDataRequestKey.current === dataRequestKey
      && (category ? sections.every((section) => previousPayload?.sections?.[section] !== undefined) : previousPayload !== null);
    if (!force && hasCachedData) {
      setActive(desired);
      setError('');
      setLoading(false);
      return;
    }
    if (!force && activeDataRequestKey.current === dataRequestKey) return;

    const currentRequest = ++requestId.current;
    activeRequestController.current?.abort();
    const controller = new AbortController();
    activeRequestController.current = controller;
    activeDataRequestKey.current = dataRequestKey;
    setLoading(true);
    setError('');
    const requestStartedAt = performance.now();
    try {
      let nextPayload: ReportPayload;
      if (desired === 'platform' || desired === 'personal') {
        const response = await apiFetch(`${API_PATHS[desired]}?${queryDraft}`, { signal: controller.signal });
        if (!response.ok) {
          const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
          throw new Error(Array.isArray(body?.message) ? body.message.join(', ') : body?.message ?? `Reports request failed (${response.status}).`);
        }
        nextPayload = await response.json() as ReportPayload;
      } else {
        const sectionResults = await Promise.all(sections.map(async (section) => {
          const params = new URLSearchParams(queryDraft);
          params.delete('status');
          params.delete('priority');
          if (selected?.section === section) {
            if (reportStatus && (STATUS_FILTERS[section] ?? []).includes(reportStatus)) params.set('status', reportStatus);
            if (section === 'helpdesk' && reportPriority) params.set('priority', reportPriority);
            if (section !== 'helpdesk') params.delete('priority');
          } else {
            params.set('page', '1');
          }
          const response = await apiFetch(`${API_PATHS[section]}?${params.toString()}`, { signal: controller.signal });
          if (!response.ok) {
            const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
            throw new Error(Array.isArray(body?.message) ? body.message.join(', ') : body?.message ?? `${category!.title} report request failed (${response.status}).`);
          }
          return [section, await response.json() as Row] as const;
        }));
        const canMerge = loadedDataRequestKey.current === dataRequestKey;
        nextPayload = {
          sections: { ...(canMerge ? payloadRef.current?.sections ?? {} : {}), ...Object.fromEntries(sectionResults) },
          generatedAt: new Date().toISOString(),
        };
      }
      if (currentRequest !== requestId.current) return;
      payloadRef.current = nextPayload;
      loadedDataRequestKey.current = dataRequestKey;
      setGenerationDurationMs(Math.max(0, Math.round(performance.now() - requestStartedAt)));
      setPayload(nextPayload);
      setActive(desired);
    } catch (cause) {
      if (currentRequest === requestId.current && (cause as { name?: string })?.name !== 'AbortError') {
        setError(cause instanceof Error ? cause.message : 'Unable to load report data.');
      }
    } finally {
      if (activeDataRequestKey.current === dataRequestKey) activeDataRequestKey.current = '';
      if (activeRequestController.current === controller) activeRequestController.current = null;
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [active, initialSection, permissions, planModules, queryDraft, reportPriority, reportStatus, role, routeSection, selectedReport, sessionLoaded]);

  useEffect(() => {
    if (filtersOpen || !sessionLoaded) return;
    void load();
  }, [filtersOpen, load, sessionLoaded]);

  const currentCategory = reportCategory(active);
  const availableCategories = REPORT_CATEGORIES.filter((category) => {
    if (category.id === 'performance') return role === 'org_admin' || permissions.includes('reports.view');
    return categoryReportList(category, role, permissions, planModules).length > 0;
  });
  const availableReports = currentCategory ? categoryReportList(currentCategory, role, permissions, planModules) : [];
  const selectedDefinition = availableReports.find((report) => report.id === selectedReport);
  const sectionData = useMemo(() => payload?.sections ?? {}, [payload?.sections]);
  const selectedData = selectedDefinition ? sectionData[selectedDefinition.section] ?? {} : {};
  const selectedRows = selectedDefinition ? rowsForReport(selectedDefinition, selectedData) : [];
  const totalRows = selectedDefinition ? reportTotal(selectedDefinition, selectedData, selectedRows) : selectedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / 25));
  const visibleReports = availableReports.filter((report) => `${report.title} ${report.description} ${currentCategory?.title ?? ''}`.toLowerCase().includes(reportSearch.trim().toLowerCase()));
  const visibleCategories = availableCategories.filter((category) => `${category.title} ${category.description}`.toLowerCase().includes(reportSearch.trim().toLowerCase()));
  const reportMetrics = selectedDefinition ? selectedReportMetrics(selectedDefinition, selectedData) : [];
  const monthCount = selectedMonth ? new Date(Date.UTC(selectedYear, Number(selectedMonth), 0)).getUTCDate() : 31;
  const firstWeekOffset = selectedMonth ? (new Date(Date.UTC(selectedYear, Number(selectedMonth) - 1, 1)).getUTCDay() + 6) % 7 : 0;
  const weekCount = Math.max(1, Math.ceil((monthCount + firstWeekOffset) / 7));
  const filterDefinition = selectedDefinition;
  const statusOptions = filterDefinition && (filterDefinition.section !== 'payroll' || filterDefinition.exportId === 'period-status') ? STATUS_FILTERS[filterDefinition.section] ?? [] : [];
  const activeFilterCount = Number(Boolean(selectedMonth || selectedYear)) + Number(Boolean(departmentId)) + Number(Boolean(designationId)) + Number(Boolean(reportStatus)) + Number(Boolean(reportPriority)) + Number(Boolean(customFrom || customTo));

  const selectSection = (section: string) => {
    requestId.current += 1;
    activeRequestController.current?.abort();
    activeRequestController.current = null;
    activeDataRequestKey.current = '';
    setLoading(true);
    setError('');
    setGenerationDurationMs(null);
    setSelectedReport('');
    setReportSearch('');
    setReportStatus('');
    setReportPriority('');
    setTablePage(1);
    setFiltersOpen(false);
    setActive(section);
    router.push(section === 'overview' ? '/reports' : `/reports/${section}`);
  };

  const selectReport = (report: ReportDefinition) => {
    requestId.current += 1;
    activeRequestController.current?.abort();
    activeRequestController.current = null;
    activeDataRequestKey.current = '';
    setLoading(true);
    setError('');
    setDownloadNotice('');
    setGenerationDurationMs(null);
    setFiltersOpen(false);
    setSelectedReport(report.id);
    setTablePage(1);
    const defaultStatus = report.id === 'attendance.late' ? 'LATE'
      : report.id === 'attendance.early' ? 'EARLY_LEAVE'
        : report.id === 'attendance.absence' ? 'ABSENT'
          : report.id === 'leave.pending' ? 'PENDING'
            : report.id === 'helpdesk.pending' ? 'PENDING'
              : report.id === 'projects.overdue' ? '' : '';
    setReportStatus(defaultStatus);
    setReportPriority('');
  };

  const resetFilters = () => {
    const today = organizationToday(filterOptions.timeZone);
    setSelectedYear(today.getUTCFullYear());
    setSelectedMonth(String(today.getUTCMonth() + 1));
    setSelectedWeek('');
    setCustomFrom('');
    setCustomTo('');
    setDepartmentId('');
    setDesignationId('');
    setReportStatus('');
    setReportPriority('');
    setTablePage(1);
    setFiltersOpen(false);
  };

  const exportReport = async () => {
    if (downloadInProgress.current) return;
    if (!selectedDefinition || !selectedRows.length) {
      setError('Generate a report with matching records before downloading.');
      return;
    }
    downloadInProgress.current = true;
    const report = selectedDefinition;
    const format = exportFormat;
    const startedAt = performance.now();
    let objectUrl: string | null = null;
    let downloadTriggered = false;
    await runReportDownload({
      onStart: () => {
        setDownloading(true);
        setDownloadNotice('');
        setError('');
      },
      fetchFile: async () => {
      const params = new URLSearchParams(queryDraft);
      params.set('section', report.section);
      params.set('reportId', report.exportId);
      params.set('format', format);
      const response = await apiFetch(`/reports/export?${params.toString()}`);
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string | string[]; error?: string } | null;
        const message = body?.message ?? body?.error;
        throw new Error(Array.isArray(message) ? message.join(', ') : message ?? `Report export failed (${response.status}).`);
      }
      const blob = await response.blob();
      const responseType = response.headers.get('content-type')?.toLowerCase() ?? '';
      const expectedType = format === 'pdf' ? 'application/pdf' : format === 'xlsx' ? 'spreadsheetml.sheet' : 'text/csv';
      if (!responseType.includes(expectedType)) throw new Error(`The server returned an unexpected ${format.toUpperCase()} export.`);
      const serverFileName = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/i)?.[1];
      return { blob, filename: serverFileName || `${report.id.replaceAll('.', '-')}-${dateRange.to}.${format}` };
      },
      triggerDownload: ({ blob, filename }) => {
      objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      try {
        link.click();
        downloadTriggered = true;
      } finally {
        link.remove();
      }
      },
      onSuccess: () => {
      setGeneratedAt((current) => ({ ...current, [report.id]: new Date().toISOString() }));
      setDownloadNotice(`Report downloaded successfully in ${Math.max(0, Math.round(performance.now() - startedAt))} ms.`);
      },
      onError: (cause) => setError(cause instanceof Error ? cause.message : 'Export failed.'),
      onFinish: () => {
      if (objectUrl) {
        if (downloadTriggered) window.setTimeout(() => URL.revokeObjectURL(objectUrl!), 1000);
        else URL.revokeObjectURL(objectUrl);
      }
      downloadInProgress.current = false;
      setDownloading(false);
      },
    });
  };

  const retryReportLoad = () => {
    if (role) {
      void load(true);
      return;
    }
    setError('');
    setLoading(true);
    setSessionLoaded(false);
    setSessionRetryNonce((current) => current + 1);
  };

  const canExport = Boolean(selectedDefinition && selectedRows.length && role !== 'employee');
  const showDateFilters = active !== 'overview' && active !== 'personal' && active !== 'platform';

  return <div className="space-y-6">
    {active === 'overview' ? <header className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">People Pilot HRM</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">Reports &amp; Analytics</h1><p className="mt-1 text-sm text-muted-foreground">Explore current workforce and business data within your organization access.</p></div>
      <div className="flex w-full flex-col gap-2 sm:flex-row lg:w-auto"><label className="relative min-w-0 flex-1 sm:min-w-72"><Search aria-hidden="true" className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/><input aria-label="Search reports and categories" value={reportSearch} onChange={(event) => setReportSearch(event.target.value)} placeholder="Search reports or categories" className="h-10 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm"/></label><button type="button" disabled={loading} onClick={() => void load(true)} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}/>Refresh</button></div>
    </header> : <header className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => selectSection('overview')} className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-muted"><ArrowLeft className="h-4 w-4"/>Reports</button>
          {selectedDefinition && role !== 'employee' && role !== 'platform_admin' && <><select aria-label="Export format" value={exportFormat} onChange={(event) => setExportFormat(event.target.value as 'csv' | 'xlsx' | 'pdf')} className="h-10 rounded-lg border border-input bg-background px-3 text-sm"><option value="csv">CSV</option><option value="xlsx">Excel</option><option value="pdf">PDF</option></select><button type="button" disabled={!canExport || loading || downloading} aria-busy={downloading} onClick={() => void exportReport()} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm hover:brightness-95 disabled:opacity-50"><Download className={`h-4 w-4 ${downloading ? 'animate-pulse' : ''}`}/>{downloading ? 'Downloading…' : 'Download'}</button></>}
        </div>
        <div className="flex items-center gap-2"><button type="button" disabled={loading} onClick={() => void load(true)} className="inline-flex h-10 items-center gap-2 rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}/>Refresh</button>{showDateFilters && <button type="button" aria-expanded={filtersOpen} aria-controls="report-filters" onClick={() => setFiltersOpen((open) => !open)} className="inline-flex h-10 items-center gap-2 rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted"><Filter className="h-4 w-4"/>Filters{activeFilterCount > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground">{activeFilterCount}</span>}</button>}</div>
      </div>
      <div><p className="text-xs font-semibold uppercase tracking-wide text-primary">Reports / {currentCategory?.title ?? (active === 'personal' ? 'My Reports' : 'Platform')}</p><h1 className="mt-1 text-xl font-semibold text-foreground">{selectedDefinition?.title ?? currentCategory?.title ?? (active === 'personal' ? 'My Reports' : 'Platform Reports')}</h1><p className="mt-1 text-sm text-muted-foreground">{selectedDefinition?.description ?? currentCategory?.description ?? 'Report data returned for your authorized scope.'}{showDateFilters ? ` · ${dateRange.from} to ${dateRange.to}` : ''}{selectedDefinition && generationDurationMs !== null ? ` · Request completed in ${generationDurationMs} ms` : ''}</p></div>
    </header>}

    {showDateFilters && filtersOpen && <section id="report-filters" aria-label="Report filters" className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Year</span><select value={selectedYear} onChange={(event) => { setSelectedYear(Number(event.target.value)); setSelectedWeek(''); setTablePage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value={selectedYear}>{selectedYear}</option>{filterOptions.years.filter((year) => year !== selectedYear).map((year) => <option key={year} value={year}>{year}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Month</span><select value={selectedMonth} onChange={(event) => { setSelectedMonth(event.target.value); setSelectedWeek(''); setTablePage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All months</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{new Date(Date.UTC(2020, index, 1)).toLocaleString(undefined, { month: 'long', timeZone: 'UTC' })}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Week (Monday to Sunday)</span><select value={selectedWeek} onChange={(event) => { setSelectedWeek(event.target.value); setTablePage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All weeks</option>{Array.from({ length: weekCount }, (_, index) => <option key={index + 1} value={index + 1}>Week {String(index + 1).padStart(2, '0')}</option>)}</select></label>
        <div className="grid gap-1 text-xs font-medium text-muted-foreground sm:col-span-2"><span>Custom date range</span><div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2"><input aria-label="Custom range start date" type="date" value={customFrom} max={customTo || undefined} onChange={(event) => { setCustomFrom(event.target.value); setTablePage(1); }} className="h-10 min-w-0 rounded-lg border border-input bg-background px-2 text-sm text-foreground"/><span aria-hidden="true">to</span><input aria-label="Custom range end date" type="date" value={customTo} min={customFrom || undefined} onChange={(event) => { setCustomTo(event.target.value); setTablePage(1); }} className="h-10 min-w-0 rounded-lg border border-input bg-background px-2 text-sm text-foreground"/></div></div>
        {currentCategory?.dataSections.some((section) => ['workforce', 'attendance', 'leave', 'payroll', 'recruitment', 'onboarding', 'offboarding', 'training', 'helpdesk'].includes(section)) && <>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Department</span><select value={departmentId} onChange={(event) => { setDepartmentId(event.target.value); setDesignationId(''); setTablePage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All departments</option>{filterOptions.departments.map((row) => <option key={String(row.id)} value={String(row.id)}>{String(row.name ?? '')}</option>)}</select></label>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Designation</span><select value={designationId} onChange={(event) => { setDesignationId(event.target.value); setTablePage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All designations</option>{filterOptions.designations.map((row) => <option key={String(row.id)} value={String(row.id)}>{String(row.name ?? '')}</option>)}</select></label>
        </>}
        {statusOptions.length > 0 && <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Report status</span><select value={reportStatus} onChange={(event) => { setReportStatus(event.target.value); setTablePage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All statuses</option>{statusOptions.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></label>}
        {selectedDefinition?.section === 'helpdesk' && <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Ticket priority</span><select value={reportPriority} onChange={(event) => { setReportPriority(event.target.value); setTablePage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All priorities</option>{['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'CRITICAL'].map((priority) => <option key={priority} value={priority}>{priority}</option>)}</select></label>}
      </div>
      {!dateRange.valid && <p role="alert" className="mt-3 text-sm text-destructive">Adjust the selected range so its start is on or before its end.</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-border pt-3"><button type="button" onClick={resetFilters} className="h-9 rounded-lg border border-input px-3 text-sm hover:bg-muted">Reset filters</button><button type="button" disabled={!dateRange.valid || loading} onClick={() => { setTablePage(1); setFiltersOpen(false); }} className="h-9 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">Apply filters</button></div>
    </section>}

    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}<button type="button" onClick={retryReportLoad} className="font-semibold underline">Retry</button></div>}
    {downloadNotice && <div role="status" aria-live="polite" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">{downloadNotice}</div>}

    {loading && active !== 'overview' && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Loading report data">{[1, 2, 3, 4].map((item) => <div key={item} className="h-28 animate-pulse rounded-2xl bg-muted" />)}</div>}

    {!loading && payload && active === 'overview' && role !== 'employee' && role !== 'platform_admin' && <>
      {visibleCategories.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{visibleCategories.map((category) => { const Icon = CATEGORY_ICONS[category.icon]; const reports = categoryReportList(category, role, permissions, planModules); const tone = REPORT_CATEGORY_COLORS[category.id as keyof typeof REPORT_CATEGORY_COLORS]; return <button key={category.id} type="button" aria-label={`Open ${category.title}, ${reports.length} reports`} onClick={() => selectSection(category.id)} className={`group rounded-2xl border p-5 text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${tone.card}`}><div className="flex items-start justify-between gap-3"><span className={`inline-flex h-11 w-11 items-center justify-center rounded-xl shadow-sm ${tone.icon}`}><Icon aria-hidden="true" className="h-5 w-5"/></span><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone.badge}`}>{reports.length} reports</span></div><h3 className="mt-4 font-semibold text-foreground">{category.title}</h3><p className="mt-1 min-h-10 text-sm text-foreground/75">{category.description}</p><span aria-hidden="true" className="mt-4 inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/60 text-foreground shadow-sm transition-transform group-hover:translate-x-1 dark:bg-black/20"><ArrowRight className="h-4 w-4"/></span></button>; })}</div> : <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">No report categories match your search or current access.</div>}
    </>}

    {!loading && payload && (active === 'personal' || active === 'platform') && <>
      {active === 'personal' && payload.attendance && typeof payload.attendance === 'object' && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="My attendance summary">{Object.entries(payload.attendance as Row).filter(([key, value]) => key !== 'history' && typeof value !== 'object').map(([key, value]) => <article key={key} className="rounded-2xl border border-border bg-card p-4 shadow-sm"><p className="text-xs text-muted-foreground">{key === 'percent' ? 'Attendance rate' : key.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase())}</p><p className="mt-2 text-xl font-semibold text-foreground">{key === 'percent' ? `${value}%` : valueText(value, key, filterOptions.timeZone)}</p></article>)}</section>}
      {active === 'platform' && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Object.entries((payload.totals as Row | undefined) ?? {}).filter(([, value]) => typeof value !== 'object').slice(0, 8).map(([key, value]) => <article key={key} className="rounded-2xl border border-border bg-card p-4 shadow-sm"><p className="text-xs text-muted-foreground">{key.replace(/([A-Z])/g, ' $1')}</p><p className="mt-2 text-xl font-semibold text-foreground">{valueText(value, key, filterOptions.timeZone)}</p></article>)}</section>}
      {Object.entries(payload).filter(([, value]) => Array.isArray(value) && arrayRows(value).length).map(([key, value]) => <ReportTable key={key} title={key.replace(/([A-Z])/g, ' $1')} rows={arrayRows(value)} loading={loading} timeZone={filterOptions.timeZone} page={tablePage} totalPages={Math.max(1, Math.ceil(arrayRows(value).length / 25))} totalRows={arrayRows(value).length} onPageChange={setTablePage}/>)}
      {active === 'personal' && payload.attendance && typeof payload.attendance === 'object' && <ReportTable title="Attendance history" rows={arrayRows((payload.attendance as Row).history)} loading={loading} timeZone={filterOptions.timeZone} page={tablePage} totalPages={Math.max(1, Math.ceil(arrayRows((payload.attendance as Row).history).length / 25))} totalRows={arrayRows((payload.attendance as Row).history).length} onPageChange={setTablePage}/>}
      {active === 'personal' && payload.leave && typeof payload.leave === 'object' && <>
        <ReportTable title="My leave requests" rows={arrayRows((payload.leave as Row).requests)} loading={loading} timeZone={filterOptions.timeZone} page={tablePage} totalPages={Math.max(1, Math.ceil(arrayRows((payload.leave as Row).requests).length / 25))} totalRows={arrayRows((payload.leave as Row).requests).length} onPageChange={setTablePage}/>
        <ReportTable title="My leave balances" rows={arrayRows((payload.leave as Row).balances)} loading={loading} timeZone={filterOptions.timeZone} page={tablePage} totalPages={Math.max(1, Math.ceil(arrayRows((payload.leave as Row).balances).length / 25))} totalRows={arrayRows((payload.leave as Row).balances).length} onPageChange={setTablePage}/>
      </>}
      {active === 'personal' && payload.documents && typeof payload.documents === 'object' && <ReportTable title="My required documents" rows={arrayRows((payload.documents as Row).statuses)} loading={loading} timeZone={filterOptions.timeZone} page={tablePage} totalPages={Math.max(1, Math.ceil(arrayRows((payload.documents as Row).statuses).length / 25))} totalRows={arrayRows((payload.documents as Row).statuses).length} onPageChange={setTablePage}/>}
      {active === 'personal' && Array.isArray(payload.payroll) && <ReportTable title="My finalized payroll" rows={arrayRows(payload.payroll)} loading={loading} timeZone={filterOptions.timeZone} page={tablePage} totalPages={Math.max(1, Math.ceil(arrayRows(payload.payroll).length / 25))} totalRows={arrayRows(payload.payroll).length} onPageChange={setTablePage}/>}
    </>}

    {!loading && payload && currentCategory && role !== 'employee' && role !== 'platform_admin' && <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label={`${currentCategory.title} summary`}>{[
        ['Available reports', availableReports.length],
        ['Selected period', `${dateRange.from} – ${dateRange.to}`],
        ['Data sources', currentCategory.dataSections.length],
        ['Organization time zone', filterOptions.timeZone],
      ].map(([label, value]) => <article key={String(label)} className="rounded-2xl border border-border bg-card p-4 shadow-sm"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-2 text-lg font-semibold text-foreground">{value}</p></article>)}</section>

      {selectedDefinition && reportMetrics.length > 0 && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label={`${selectedDefinition.title} key metrics`}>{reportMetrics.map(([label, value]) => <article key={label} className="rounded-2xl border border-primary/15 bg-primary/[0.035] p-4 shadow-sm"><p className="text-xs font-medium text-muted-foreground">{label}</p><p className="mt-2 text-xl font-semibold tabular-nums text-foreground">{value}</p></article>)}</section>}

      {!selectedDefinition && currentCategory.dataSections.map((section) => sectionData[section] ? <ReportVisualizations key={section} section={section} data={sectionData[section]!}/> : null)}

      <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-primary">{currentCategory.title}</p><h2 className="mt-1 text-lg font-semibold text-foreground">Report library</h2><p className="mt-1 text-sm text-muted-foreground">Each report uses the selected period and its supported organization filters.</p></div><span className="text-sm text-muted-foreground">{visibleReports.length} available</span></div>
        {visibleReports.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{visibleReports.map((report) => <article key={report.id} className={`flex min-h-52 flex-col rounded-xl border p-4 transition ${selectedReport === report.id ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border bg-background hover:border-primary/40'}`}><div className="flex items-start justify-between gap-3"><span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-primary"><BarChart aria-hidden="true" className="h-4 w-4"/></span><span className="rounded-full bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">CSV · Excel · PDF</span></div><h3 className="mt-3 font-semibold text-foreground">{report.title}</h3><p className="mt-1 flex-1 text-sm text-muted-foreground">{report.description}</p>{generatedAt[report.id] && <p className="mt-2 text-xs text-muted-foreground">Last downloaded {valueText(generatedAt[report.id], 'createdAt', filterOptions.timeZone)}</p>}<button type="button" disabled={loading} aria-busy={selectedReport === report.id && loading} onClick={() => selectReport(report)} className="mt-4 self-start rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:brightness-95 disabled:cursor-wait disabled:opacity-60">{selectedReport === report.id ? loading ? 'Generating…' : 'View report' : 'Generate report'}</button></article>)}</div> : <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No supported report matches your search.</div>}
        {(currentCategory.unavailableReports ?? []).length > 0 && <div className="rounded-xl border border-dashed border-border bg-muted/30 p-4"><h3 className="text-sm font-semibold text-foreground">Reports unavailable in this application</h3><p className="mt-1 text-sm text-muted-foreground">These records are not stored by the current HRM modules, so the reports are not counted as functional.</p><ul className="mt-3 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">{currentCategory.unavailableReports!.map((name) => <li key={name}>· {name}</li>)}</ul></div>}
      </section>

        {selectedDefinition && <>
        {selectedRows.length > 0 && <ReportVisualizations section={selectedDefinition.section} data={selectedData} reportTitle={selectedDefinition.title} reportRows={selectedRows}/>}
        {selectedRows.length > 0 ? <ReportTable title={selectedDefinition.title} rows={selectedRows} loading={loading} timeZone={filterOptions.timeZone} page={tablePage} totalPages={totalPages} totalRows={totalRows} onPageChange={(page) => setTablePage(page)}/> : <div className="rounded-2xl border border-dashed border-border bg-muted/30 px-6 py-12 text-center"><Calendar className="mx-auto mb-3 h-8 w-8 text-muted-foreground"/><p className="font-medium text-foreground">No records match this report and period</p><p className="mt-1 text-sm text-muted-foreground">Reset or change the filters and generate the report again.</p></div>}
      </>}
    </>}
  </div>;
}
