'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Download, Calendar, BarChart, Filter, Users, Clock3, Banknote, Briefcase, Package, GraduationCap, FileText, LifeBuoy, Building2, Layers } from 'lucide-react';
import { apiFetch } from '@/lib/http';
import { standardDepartmentOptions } from '@/lib/employees';
import { formatCurrency } from '@/lib/currency';
import { resolveReportSection } from './report-navigation';
import { formatReportValue } from './report-format.mjs';
import { basicReportSections } from './report-plan-sections';

type Row = Record<string, unknown>;
type ReportPayload = Record<string, unknown>;
type Role = 'platform_admin' | 'org_admin' | 'hr_manager' | 'employee';
const LABELS: Record<string, string> = { overview: 'Overview', personal: 'My Reports', workforce: 'Workforce', attendance: 'Attendance', leave: 'Leave', payroll: 'Payroll', recruitment: 'Recruitment', documents: 'Documents', vendors: 'Vendors', platform: 'Platform' };
Object.assign(LABELS, { projects: 'Projects & Tasks', assets: 'Asset Management', helpdesk: 'Helpdesk', training: 'Training', onboarding: 'Onboarding' });
const CATEGORIES: Array<{ key: string; description: string; color: string; permission: string; module: string; metric: (data: Row) => string }> = [
  { key: 'workforce', description: 'Headcount, hiring activity and workforce mix', color: 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200', permission: 'employees.view', module: 'employees', metric: (d) => `${text(d.total)} employees` },
  { key: 'leave', description: 'Requests, balances and leave patterns', color: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200', permission: 'leave.view', module: 'leave', metric: (d) => `${text(d.total)} requests` },
  { key: 'attendance', description: 'Attendance records and daily status trends', color: 'border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200', permission: 'attendance.view', module: 'attendance', metric: (d) => `${text(d.attendancePercent)}% attendance` },
  { key: 'payroll', description: 'Finalized payroll totals and period status', color: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200', permission: 'payroll.view', module: 'payroll', metric: (d) => `${text((d.totals as Row | undefined)?.processedRecords)} records` },
  { key: 'recruitment', description: 'Open roles, applications and candidate stages', color: 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800 dark:border-fuchsia-800 dark:bg-fuchsia-950/40 dark:text-fuchsia-200', permission: 'recruitment.view.dashboard', module: 'recruitment', metric: (d) => `${text(d.applicants)} applications` },
  { key: 'projects', description: 'Project status, assigned work and overdue tasks', color: 'border-cyan-200 bg-cyan-50 text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-200', permission: 'projects.view', module: 'projects', metric: (d) => `${text(d.tasks)} tasks` },
  { key: 'vendors', description: 'Vendor records, status and category mix', color: 'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200', permission: 'vendors.view', module: 'vendors', metric: (d) => `${text(d.total)} vendors` },
  { key: 'assets', description: 'Asset inventory, categories and assignments', color: 'border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200', permission: 'assets.manage', module: 'asset-management', metric: (d) => `${text(d.total)} assets` },
  { key: 'helpdesk', description: 'Ticket volumes, priorities and resolution time', color: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200', permission: 'helpdesk.manage', module: 'employee-helpdesk', metric: (d) => `${text(d.total)} tickets` },
  { key: 'training', description: 'Program participation and enrollment completion', color: 'border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200', permission: 'training.manage', module: 'training-development', metric: (d) => `${text(d.totalEnrollments)} enrollments` },
  { key: 'onboarding', description: 'Onboarding case progress and checklist completion', color: 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200', permission: 'lifecycle.view', module: 'onboarding-offboarding', metric: (d) => `${text(d.total)} cases` },
  { key: 'documents', description: 'Required employee document completion snapshot', color: 'border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200', permission: 'documents.view', module: 'documents', metric: (d) => `${text((d.completion as Row | undefined)?.percent)}% completion` },
];
type ReportCard = { id: string; title: string; description: string; dataKey: string };
const REPORT_LIBRARY: Record<string, ReportCard[]> = {
  workforce: [
    { id: 'headcount', title: 'Headcount Summary', description: 'Current total and active workforce counts.', dataKey: 'byStatus' },
    { id: 'directory', title: 'Employee Directory', description: 'Paginated employee roster with employment status, department and designation.', dataKey: 'rows' },
    { id: 'employee-status', title: 'Employee Status Report', description: 'Active and inactive employee counts by recorded status.', dataKey: 'byStatus' },
    { id: 'department', title: 'Department-wise Employees', description: 'Employee distribution by department.', dataKey: 'byDepartment' },
    { id: 'designation', title: 'Designation-wise Employees', description: 'Employee distribution by designation.', dataKey: 'byDesignation' },
    { id: 'employment-type', title: 'Employment Type Mix', description: 'Headcount by recorded employment type.', dataKey: 'byEmploymentType' },
    { id: 'joiners', title: 'New Joiner Trend', description: 'Monthly employee joining counts in the selected period.', dataKey: 'joinersByMonth' },
    { id: 'joiner-register', title: 'Recent Joiner Register', description: 'Recent joiners with hire date and department.', dataKey: 'recentJoiners' },
    { id: 'exit-summary', title: 'Employee Exit Summary', description: 'Employment record exits recorded in the selected period.', dataKey: 'exits' },
  ],
  attendance: [
    { id: 'daily-register', title: 'Daily Attendance Register', description: 'Paginated attendance records for the selected dates.', dataKey: 'history' },
    { id: 'status-summary', title: 'Attendance Status Summary', description: 'Present, absent, late and other recorded statuses.', dataKey: 'byStatus' },
    { id: 'department', title: 'Department-wise Attendance', description: 'Attendance record volume grouped by department.', dataKey: 'byDepartment' },
    { id: 'late-arrivals', title: 'Late Arrival Report', description: 'Late attendance records in the selected period.', dataKey: 'history' },
    { id: 'absenteeism', title: 'Absenteeism Report', description: 'Absence records in the selected period.', dataKey: 'history' },
    { id: 'monthly-summary', title: 'Monthly Attendance Summary', description: 'Daily attendance status counts in the selected period.', dataKey: 'trendByStatus' },
    { id: 'early-departures', title: 'Early Departure Report', description: 'Attendance records marked early departure.', dataKey: 'history' },
  ],
  leave: [
    { id: 'leave-register', title: 'Leave Register', description: 'Recent requests with employee, type, dates and status.', dataKey: 'recentApplications' },
    { id: 'status', title: 'Leave Approval Status', description: 'Requests grouped by approval status.', dataKey: 'byStatus' },
    { id: 'type', title: 'Leave Type Utilization', description: 'Requests and requested days grouped by leave type.', dataKey: 'byType' },
    { id: 'department', title: 'Department-wise Leave', description: 'Request volume and days grouped by department.', dataKey: 'byDepartment' },
    { id: 'balances', title: 'Leave Balance Summary', description: 'Available and used leave day totals for active employees.', dataKey: 'balanceSummary' },
    { id: 'monthly-trends', title: 'Monthly Leave Trends', description: 'Leave request counts and days by month and leave type.', dataKey: 'byMonthAndType' },
  ],
  payroll: [
    { id: 'summary', title: 'Payroll Summary', description: 'Finalized payroll totals for the selected period.', dataKey: 'totals' },
    { id: 'period-status', title: 'Payroll Period Status', description: 'Payroll periods grouped by workflow status.', dataKey: 'byStatus' },
    { id: 'monthly-cost', title: 'Monthly Payroll Cost', description: 'Finalized payroll totals grouped by period.', dataKey: 'byMonth' },
    { id: 'department-cost', title: 'Department Payroll Cost', description: 'Finalized gross, deductions and net by department.', dataKey: 'byDepartment' },
  ],
  recruitment: [
    { id: 'pipeline', title: 'Recruitment Pipeline', description: 'Applications grouped by current recruitment stage.', dataKey: 'applicationsByStage' },
    { id: 'application-register', title: 'Candidate Application Register', description: 'Application reference, job, stage, source and application date.', dataKey: 'applicationRows' },
    { id: 'opening-status', title: 'Job Opening Status Summary', description: 'Openings grouped by recorded status.', dataKey: 'jobsByStatus' },
    { id: 'application-trend', title: 'Applications Over Time', description: 'Applications received by month in the selected period.', dataKey: 'applicationsByMonth' },
    { id: 'hiring-activity', title: 'Hiring Activity Summary', description: 'Open, closed and filled opening counts with interviews.', dataKey: 'hiringActivity' },
  ],
  documents: [
    { id: 'verification', title: 'Document Verification Status', description: 'Current document versions grouped by review status.', dataKey: 'currentVersionsByStatus' },
    { id: 'department', title: 'Department Document Completion', description: 'Required and approved documents by department.', dataKey: 'byDepartment' },
    { id: 'completion-summary', title: 'Required Document Completion Summary', description: 'Required, approved, pending, rejected and missing counts.', dataKey: 'completion' },
  ],
  vendors: [
    { id: 'register', title: 'Vendor Register', description: 'Paginated vendor records in this organization.', dataKey: 'rows' },
    { id: 'status', title: 'Vendor Status Report', description: 'Vendor counts by status.', dataKey: 'byStatus' },
    { id: 'category', title: 'Vendor Category Report', description: 'Vendor counts by category.', dataKey: 'byCategory' },
    { id: 'purchases', title: 'Vendor Purchase Summary', description: 'Valid purchase count and total amount for the selected period.', dataKey: 'purchases' },
    { id: 'purchases-by-vendor', title: 'Vendor Purchase Comparison', description: 'Valid purchase value grouped by vendor.', dataKey: 'purchasesByVendor' },
  ],
  projects: [
    { id: 'tasks', title: 'Task Register', description: 'Paginated tasks with project, due date and assignees.', dataKey: 'rows' },
    { id: 'task-status', title: 'Task Status Report', description: 'Tasks grouped by workflow status.', dataKey: 'byTaskStatus' },
    { id: 'project-status', title: 'Project Status Report', description: 'Projects grouped by status.', dataKey: 'byProjectStatus' },
    { id: 'overdue-tasks', title: 'Overdue Tasks Report', description: 'Uncompleted tasks past their recorded due date.', dataKey: 'rows' },
  ],
  assets: [
    { id: 'inventory', title: 'Asset Inventory', description: 'Paginated assets and recorded assignments.', dataKey: 'rows' },
    { id: 'status', title: 'Asset Status Report', description: 'Inventory grouped by asset status.', dataKey: 'byStatus' },
    { id: 'category', title: 'Asset Category Report', description: 'Inventory grouped by category.', dataKey: 'byCategory' },
    { id: 'assignment-status', title: 'Asset Assignment Status', description: 'Assignments grouped by their recorded status.', dataKey: 'assignmentsByStatus' },
  ],
  helpdesk: [
    { id: 'register', title: 'Ticket Register', description: 'Paginated tickets in the selected reporting period.', dataKey: 'rows' },
    { id: 'status', title: 'Ticket Status Report', description: 'Tickets grouped by status.', dataKey: 'byStatus' },
    { id: 'priority', title: 'Ticket Priority Report', description: 'Tickets grouped by recorded priority.', dataKey: 'byPriority' },
    { id: 'category', title: 'Ticket Category Report', description: 'Tickets grouped by support category.', dataKey: 'byCategory' },
    { id: 'monthly-trend', title: 'Monthly Ticket Trend', description: 'Tickets created by month in the selected period.', dataKey: 'createdByMonth' },
  ],
  training: [
    { id: 'programs', title: 'Training Program Register', description: 'Paginated programs and enrollment summaries.', dataKey: 'rows' },
    { id: 'completion', title: 'Training Completion Report', description: 'Enrollment counts grouped by completion status.', dataKey: 'byStatus' },
    { id: 'department', title: 'Department Participation', description: 'Training participation grouped by department.', dataKey: 'byDepartment' },
    { id: 'completion-summary', title: 'Training Completion Summary', description: 'Completed enrollments and overall completion rate.', dataKey: 'trainingSummary' },
  ],
  onboarding: [
    { id: 'cases', title: 'Onboarding Case Register', description: 'Paginated onboarding cases and required checklist tasks.', dataKey: 'rows' },
    { id: 'status', title: 'Onboarding Status Report', description: 'Cases grouped by lifecycle status.', dataKey: 'byStatus' },
    { id: 'task-status', title: 'Required Onboarding Task Status', description: 'Required onboarding checklist tasks by status.', dataKey: 'requiredTasksByStatus' },
  ],
};
const REPORTS_UNAVAILABLE: Array<{ section: string; title: string; description: string }> = [
  { section: 'all', title: 'Performance Reports', description: 'Unavailable: no appraisal, goals, or performance-review data model or reporting API exists.' },
  { section: 'workforce', title: 'Employee Attrition Rate', description: 'Exit counts are available, but a verified average-period-headcount denominator is not calculated, so no attrition rate is shown.' },
  { section: 'payroll', title: 'Statutory and component reports', description: 'PF, ESI, PT, TDS, salary-component and individual payslip calculations are not exposed by the reporting API and are not inferred.' },
  { section: 'recruitment', title: 'Time-to-hire, source and offer acceptance', description: 'The current reporting API provides job, applicant, interview and stage counts; these conversion details are not reported.' },
  { section: 'documents', title: 'Missing, expired and employee document register', description: 'The report endpoint exposes aggregate completion and status only; it does not return individual document records.' },
];
const CATEGORY_ICONS: Record<string, typeof Users> = {
  workforce: Users, attendance: Clock3, leave: Calendar, payroll: Banknote, recruitment: Briefcase,
  projects: Layers, vendors: Building2, assets: Package, helpdesk: LifeBuoy, training: GraduationCap,
  onboarding: Users, documents: FileText,
};
const STATUS_FILTERS: Record<string, string[]> = { workforce: ['ACTIVE', 'LEAVE_WITHOUT_PAY', 'TERMINATED', 'RESIGNED', 'RETIRED'], attendance: ['PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'HALF_DAY', 'EARLY_LEAVE'], leave: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'], payroll: ['DRAFT', 'CALCULATED', 'REVIEWED', 'APPROVED', 'FINALIZED'], documents: ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'RESUBMISSION_REQUIRED'], vendors: ['ACTIVE', 'PENDING', 'ON_HOLD', 'INACTIVE'], projects: ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'BLOCKED', 'COMPLETED'], assets: ['AVAILABLE', 'ASSIGNED', 'UNDER_MAINTENANCE', 'RETIRED'], helpdesk: ['OPEN', 'PENDING', 'RESOLVED', 'CLOSED'], training: ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED'], onboarding: ['PENDING_APPROVAL', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] };
const PATHS: Record<string, string> = { overview: '/reports/basic-overview', personal: '/reports/personal', workforce: '/reports/workforce', attendance: '/reports/attendance', leave: '/reports/leave', payroll: '/reports/payroll', recruitment: '/reports/recruitment', documents: '/reports/documents', vendors: '/reports/vendors', platform: '/reports/platform' };
Object.assign(PATHS, { projects: '/reports/projects', assets: '/reports/assets', helpdesk: '/reports/helpdesk', training: '/reports/training', onboarding: '/reports/onboarding' });
const text = formatReportValue;
const reportMoney = (row: Row, field: string): string => {
  const amount = row[field];
  return typeof row.currency === 'string' && (typeof amount === 'number' || typeof amount === 'string')
    ? formatCurrency(amount, row.currency)
    : text(amount);
};
const arrayRows = (v: unknown): Row[] => Array.isArray(v) ? v.filter((r): r is Row => typeof r === 'object' && r !== null && !Array.isArray(r)) : [];
const number = (v: unknown): number => typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) || 0 : 0;
const paginatedReportTotal = (section: string, reportId: string, data: ReportPayload | null): number | undefined => {
  if (!data) return undefined;
  const keys: Record<string, string> = {
    workforce: reportId === 'directory' ? 'total' : '',
    attendance: ['daily-register', 'late-arrivals', 'absenteeism'].includes(reportId) ? 'totalRecords' : '',
    vendors: reportId === 'register' ? 'total' : '',
    projects: reportId === 'tasks' ? 'tasks' : '',
    assets: reportId === 'inventory' ? 'total' : '',
    helpdesk: reportId === 'register' ? 'total' : '',
    training: reportId === 'programs' ? 'programs' : '',
    onboarding: reportId === 'cases' ? 'total' : '',
  };
  const key = keys[section];
  return key && typeof data[key] === 'number' ? data[key] as number : undefined;
};
const utcDateInput = (date: Date): string => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
const dateRangeForFilters = (year: number, month: string, week: string, customFrom: string, customTo: string) => {
  let start = new Date(Date.UTC(year, month ? Number(month) - 1 : 0, 1));
  let end = month ? new Date(Date.UTC(year, Number(month), 0)) : new Date(Date.UTC(year, 11, 31));
  if (week) {
    let weekStart: Date;
    if (month) {
      const first = new Date(Date.UTC(year, Number(month) - 1, 1));
      const mondayOffset = (first.getUTCDay() + 6) % 7;
      weekStart = new Date(first.getTime() - mondayOffset * 86400000 + (Number(week) - 1) * 7 * 86400000);
    } else {
      const jan4 = new Date(Date.UTC(year, 0, 4));
      const mondayOffset = (jan4.getUTCDay() + 6) % 7;
      weekStart = new Date(jan4.getTime() - mondayOffset * 86400000 + (Number(week) - 1) * 7 * 86400000);
    }
    const weekEnd = new Date(weekStart.getTime() + 6 * 86400000);
    if (weekStart > start) start = weekStart;
    if (weekEnd < end) end = weekEnd;
  }
  if (customFrom) { const value = new Date(`${customFrom}T00:00:00.000Z`); start = value; }
  if (customTo) { const value = new Date(`${customTo}T00:00:00.000Z`); end = value; }
  const today = new Date();
  const todayUtc = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  if (year === today.getFullYear() && end > todayUtc) end = todayUtc;
  return { from: utcDateInput(start), to: utcDateInput(end), valid: start <= end };
};

export default function ReportsDashboard({ initialSection = 'overview' }: { initialSection?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const routeSection = pathname?.startsWith('/reports/') ? pathname.slice('/reports/'.length).split('/')[0] || initialSection : initialSection;
  const [role, setRole] = useState<Role | null>(null);
  const [planModules, setPlanModules] = useState<string[] | null>(null);
  const [active, setActive] = useState(initialSection);
  const [payload, setPayload] = useState<ReportPayload | null>(null);
  const [sections, setSections] = useState<string[]>([]);
  const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(() => String(new Date().getMonth() + 1));
  const [selectedWeek, setSelectedWeek] = useState('');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [organizationStatus, setOrganizationStatus] = useState('');
  const [planId, setPlanId] = useState('');
  const [reportStatus, setReportStatus] = useState('');
  const [reportPriority, setReportPriority] = useState('');
  const [reportSearch] = useState('');
  const [tableSearch, setTableSearch] = useState('');
  const [tablePage, setTablePage] = useState(1);
  const [departmentId, setDepartmentId] = useState('');
  const [designationId, setDesignationId] = useState('');
  const [filterOptions, setFilterOptions] = useState<{ departments: Row[]; designations: Row[]; years: number[] }>({ departments: [], designations: [], years: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [permissions, setPermissions] = useState<string[]>([]);
  const [exportFormat, setExportFormat] = useState<'csv' | 'xlsx' | 'pdf'>('csv');
  const [selectedReport, setSelectedReport] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const dateRange = useMemo(() => dateRangeForFilters(selectedYear, selectedMonth, selectedWeek, customFrom, customTo), [selectedYear, selectedMonth, selectedWeek, customFrom, customTo]);
  const queryDraft = useMemo(() => {
    const params = new URLSearchParams({ from: dateRange.from, to: dateRange.to, page: String(tablePage), limit: '25' });
    if (organizationId) params.set('organizationId', organizationId);
    if (organizationStatus) params.set('status', organizationStatus);
    if (planId) params.set('planId', planId);
    if (departmentId) params.set('departmentId', departmentId);
    if (designationId) params.set('designationId', designationId);
    if (reportStatus && (STATUS_FILTERS[active] ?? []).includes(reportStatus)) params.set('status', reportStatus);
    if (active === 'helpdesk' && reportPriority) params.set('priority', reportPriority);
    return `?${params.toString()}`;
  }, [active, dateRange.from, dateRange.to, departmentId, designationId, organizationId, organizationStatus, planId, reportPriority, reportStatus, tablePage]);
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => {
    if (!dateRange.valid || filtersOpen) return;
    const timeout = window.setTimeout(() => setQuery(queryDraft), 300);
    return () => window.clearTimeout(timeout);
  }, [dateRange.valid, filtersOpen, queryDraft]);

  useEffect(() => {
    if (role !== 'org_admin' && role !== 'hr_manager') return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (departmentId) params.set('departmentId', departmentId);
    apiFetch(`/reports/filter-options${params.size ? `?${params}` : ''}`, { signal: controller.signal }).then(async (res) => {
      if (!res.ok) return;
      const options = await res.json() as { departments?: Row[]; designations?: Row[]; years?: number[] };
      const departmentRows = arrayRows(options.departments).map((row) => ({ id: text(row.id), name: text(row.name) }));
      setFilterOptions({ departments: standardDepartmentOptions(departmentRows), designations: arrayRows(options.designations), years: Array.isArray(options.years) ? options.years : [] });
    }).catch((error) => { if (error?.name !== 'AbortError') setFilterOptions((current) => ({ ...current, designations: [] })); });
    return () => controller.abort();
  }, [role, departmentId]);
  const load = useCallback(async (nextRole?: Role, section?: string) => {
    if (!query) return;
    setLoading(true); setError('');
    try {
      let activeRole = nextRole ?? role;
      let activeModules = planModules;
      if (!activeRole) {
        const meRes = await apiFetch('/auth/me');
        if (!meRes.ok) throw new Error('Unable to load your account permissions.');
        const me = await meRes.json() as { role?: Role; planModules?: string[] | null; permissions?: string[] };
        activeRole = me.role ?? null;
        activeModules = Array.isArray(me.planModules) ? me.planModules : null;
        setPlanModules(activeModules);
        setPermissions(Array.isArray(me.permissions) ? me.permissions : []);
        if (!activeRole || !['platform_admin', 'org_admin', 'hr_manager', 'employee'].includes(activeRole)) throw new Error('Your account does not have access to Reports.');
        setRole(activeRole);
      }
      const desired = resolveReportSection({ requested: section, initialSection: routeSection, role: activeRole, activeSection: active });
        const requestParams = new URLSearchParams(query.slice(1));
      if (section && section !== active) { requestParams.delete('status'); requestParams.delete('priority'); }
      const res = await apiFetch(`${PATHS[desired]}?${requestParams.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { message?: string } | null;
        throw new Error(body?.message ?? `Reports request failed (${res.status}).`);
      }
      const data = await res.json() as ReportPayload;
      setPayload(data);
      if (desired === 'overview') {
        setSections(Object.keys((data.sections as ReportPayload | undefined) ?? {}));
      }
      else if (activeModules !== null && !activeModules.includes('advanced-analytics')) setSections(basicReportSections(activeModules));
      else if (desired === 'personal' || desired === 'platform') setSections([desired]);
      setActive(desired);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load report data.');
    } finally { setLoading(false); }
  }, [query, role, active, planModules, routeSection]);

  useEffect(() => { if (query !== null) void load(); }, [load, query]);

  const selectSection = (section: string) => {
    setSelectedReport('');
    setFiltersOpen(false);
    setTablePage(1);
    setTableSearch('');
    setReportStatus('');
    setReportPriority('');
    if (section === 'overview') { router.push('/reports'); void load(role ?? undefined, 'overview'); return; }
    if (PATHS[section]) router.push(`/reports/${section}`);
    void load(role ?? undefined, section);
  };

  const resetFilters = () => {
    const now = new Date();
    setSelectedYear(now.getFullYear()); setSelectedMonth(String(now.getMonth() + 1)); setSelectedWeek('');
    setCustomFrom(''); setCustomTo(''); setDepartmentId(''); setDesignationId('');
    setReportStatus(''); setReportPriority(''); setOrganizationId(''); setOrganizationStatus(''); setPlanId(''); setTablePage(1);
  };

  const exportReport = async () => {
    const section = role === 'employee' ? 'personal' : role === 'platform_admin' ? 'platform' : active;
    try {
      const params = new URLSearchParams((query ?? queryDraft).slice(1));
      params.set('section', section);
      params.set('format', exportFormat);
      if (selectedReport && role !== 'employee' && role !== 'platform_admin') params.set('reportId', selectedReport);
      const res = await apiFetch(`/reports/export?${params.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { message?: string | string[]; error?: string } | null;
        const message = body?.message ?? body?.error;
        throw new Error(Array.isArray(message) ? message.join(', ') : message ?? `Report export failed (${res.status}).`);
      }
      const blob = await res.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${section}-${selectedReport || 'report'}-${dateRange.to.slice(0, 7)}.${exportFormat}`; link.click(); URL.revokeObjectURL(url);
    } catch (err) { setError(err instanceof Error ? err.message : 'Export failed.'); }
  };

  const kpis = useMemo(() => {
    if (!payload) return [] as Array<[string, unknown]>;
    const totals = payload.totals && typeof payload.totals === 'object' ? payload.totals as Row : {};
    const attendance = payload.attendance && typeof payload.attendance === 'object' ? payload.attendance as Row : {};
    if (role === 'employee') return [['Attendance days', attendance.total], ['Attendance rate', `${attendance.percent ?? 0}%`], ['Leave requests', arrayRows((payload.leave as Row | undefined)?.byStatus).reduce((n, r) => n + number(r.count), 0)], ['Document completion', (payload.documents as Row | undefined)?.hasRequirements ? `${(payload.documents as Row | undefined)?.percent ?? 0}%` : 'Setup needed']] as Array<[string, unknown]>;
    if (role === 'platform_admin') return [['Organizations', totals.organizations], ['Registered users', totals.registeredUsers], ['Employees', totals.employees], ['Subscription plans', arrayRows(payload.subscriptionsByPlan).length]] as Array<[string, unknown]>;
    const sectionsData = payload.sections && typeof payload.sections === 'object' ? payload.sections as Row : {};
    const selected = (active === 'overview' ? {} : payload) as Row;
    const wf = (active === 'overview' ? sectionsData.workforce : selected) as Row | undefined ?? {};
    const att = (active === 'overview' ? sectionsData.attendance : selected) as Row | undefined ?? {};
    const le = (active === 'overview' ? sectionsData.leave : selected) as Row | undefined ?? {};
    if (active === 'overview') {
      const rec = sectionsData.recruitment as Row | undefined; const proj = sectionsData.projects as Row | undefined;
      const help = sectionsData.helpdesk as Row | undefined; const train = sectionsData.training as Row | undefined;
      const pendingLeave = arrayRows(le.byStatus).find((r) => r.status === 'PENDING')?.count;
      const openTickets = arrayRows(help?.byStatus).find((r) => r.status === 'OPEN')?.count;
      const openTasks = proj ? Math.max(0, number(proj.tasks) - number(proj.completedTasks)) : undefined;
      return [['Total employees', wf.total], ['Active employees', wf.active], ['New hires', wf.joiners], ['Attendance rate', att.attendancePercent === undefined ? undefined : `${att.attendancePercent}%`], ['Employees on leave', le.onLeaveToday], ['Pending leave requests', pendingLeave], ['Open positions', rec?.openPositions], ['Open tasks', openTasks], ['Open helpdesk tickets', openTickets], ['Training completion', train?.completionRate === undefined ? undefined : `${train.completionRate}%`]].filter((item) => item[1] !== undefined) as Array<[string, unknown]>;
    }
    if (active === 'attendance') return [['Records', att.totalRecords], ['Present', att.present], ['Absent', att.absent], ['Attendance rate', `${att.attendancePercent ?? 0}%`]] as Array<[string, unknown]>;
    if (active === 'leave') return [['Requests', le.total], ['Approved', arrayRows(le.byStatus).find((r) => r.status === 'APPROVED')?.count ?? 0], ['Pending', arrayRows(le.byStatus).find((r) => r.status === 'PENDING')?.count ?? 0], ['Available leave days', (le.balanceSummary as Row | undefined)?.availableDays]] as Array<[string, unknown]>;
    if (active === 'workforce') return [['Employees', wf.total], ['Active', wf.active], ['New joiners', wf.joiners], ['Exits', wf.exits]] as Array<[string, unknown]>;
    if (active === 'payroll') { const totals = selected.totals as Row | undefined; const amount = (field: string) => totals?.currency ? reportMoney(totals, field) : Array.isArray(totals?.byCurrency) && totals.byCurrency.length ? 'See currency breakdown' : totals?.[field]; return [['Processed records', totals?.processedRecords], ['Gross earnings', amount('grossEarnings')], ['Deductions', amount('deductions')], ['Net pay', amount('netPay')]] as Array<[string, unknown]>; }
    if (active === 'recruitment') return [['Open positions', selected.openJobs], ['Closed positions', selected.closedJobs], ['Applicants', selected.applicants], ['Interviews', selected.interviews]] as Array<[string, unknown]>;
    if (active === 'documents') { const completion = selected.completion as Row | undefined; return [['Required documents', completion?.required], ['Approved', completion?.approved], ['Pending', completion?.pending], ['Completion', completion?.hasRequirements ? `${completion.percent ?? 0}%` : 'Setup needed']] as Array<[string, unknown]>; }
    if (active === 'vendors') return [['Total vendors', selected.total], ['Active', arrayRows(selected.byStatus).find((r) => r.status === 'ACTIVE')?.count ?? 0], ['Pending', arrayRows(selected.byStatus).find((r) => r.status === 'PENDING')?.count ?? 0], ['Categories', arrayRows(selected.byCategory).length]] as Array<[string, unknown]>;
    if (active === 'projects') return [['Projects', selected.projects], ['Tasks', selected.tasks], ['Completed tasks', selected.completedTasks], ['Overdue tasks', selected.overdueTasks]] as Array<[string, unknown]>;
    if (active === 'assets') return [['Total assets', selected.total], ['Available', arrayRows(selected.byStatus).find((r) => r.status === 'AVAILABLE')?.count ?? 0], ['Assigned', arrayRows(selected.byStatus).find((r) => r.status === 'ASSIGNED')?.count ?? 0], ['Categories', arrayRows(selected.byCategory).length]] as Array<[string, unknown]>;
    if (active === 'helpdesk') return [['Tickets', selected.total], ['Open', arrayRows(selected.byStatus).find((r) => r.status === 'OPEN')?.count ?? 0], ['Resolved', arrayRows(selected.byStatus).find((r) => r.status === 'RESOLVED')?.count ?? 0], ['Avg resolution (hrs)', selected.averageResolutionHours ?? 'No resolved tickets']] as Array<[string, unknown]>;
    if (active === 'training') return [['Programs', selected.programs], ['Active programs', selected.activePrograms], ['Enrollments', selected.totalEnrollments], ['Completion rate', `${selected.completionRate ?? 0}%`]] as Array<[string, unknown]>;
    if (active === 'onboarding') return [['Cases', selected.total], ['Completed', selected.completed], ['In progress', selected.inProgress], ['Pending tasks', selected.pendingTasks]] as Array<[string, unknown]>;
    return [['Employees', wf.total], ['Active employees', wf.active], ['Attendance rate', `${att.attendancePercent ?? 0}%`], ['Leave requests', le.total]] as Array<[string, unknown]>;
  }, [active, payload, role]);

  const chartRows = useMemo(() => {
    if (!payload) return [] as Row[];
    const candidates = ['employeeDistribution', 'organizationGrowth', 'organizationsByStatus', 'byDepartment', 'byDesignation', 'byEmploymentType', 'joinersByMonth', 'byTaskStatus', 'byProjectStatus', 'byStatus', 'trend', 'byType', 'applicationsByStage', 'byCategory', 'currentVersionsByStatus'];
    for (const key of candidates) { const rows = arrayRows(payload[key]); if (rows.length) return rows.slice(0, 14); }
    const sectionsData = payload.sections && typeof payload.sections === 'object' ? payload.sections as Row : {};
    for (const section of Object.values(sectionsData)) if (section && typeof section === 'object') for (const key of candidates) { const rows = arrayRows((section as Row)[key]); if (rows.length) return rows.slice(0, 14); }
    for (const value of Object.values(payload)) if (value && typeof value === 'object' && !Array.isArray(value)) for (const key of candidates) { const rows = arrayRows((value as Row)[key]); if (rows.length) return rows.slice(0, 14); }
    return [];
  }, [payload]);
  const chartMaximum = Math.max(1, ...chartRows.map((row) => number(row.count)));
  const temporalRows = useMemo(() => {
    if (!payload) return [] as Row[];
    const keys = ['trend', 'organizationGrowth', 'joinersByMonth', 'byMonth'];
    for (const key of keys) { const rows = arrayRows(payload[key]); if (rows.length > 1) return rows.slice(-30); }
    for (const value of Object.values(payload)) if (value && typeof value === 'object' && !Array.isArray(value)) for (const key of keys) { const rows = arrayRows((value as Row)[key]); if (rows.length > 1) return rows.slice(-30); }
    return [];
  }, [payload]);
  const temporalPoints = temporalRows.map((row, index) => {
    const value = number(row.count);
    const max = Math.max(1, ...temporalRows.map((entry) => number(entry.count)));
    const x = temporalRows.length === 1 ? 50 : (index / (temporalRows.length - 1)) * 100;
    return `${x},${92 - (value / max) * 82}`;
  }).join(' ');
  const detailArrays = useMemo(() => payload ? Object.entries(payload).flatMap(([key, value]) => {
    if (arrayRows(value).length) return [[key, arrayRows(value)] as const];
    if (value && typeof value === 'object' && !Array.isArray(value)) return Object.entries(value as Row).flatMap(([childKey, child]) => arrayRows(child).length ? [[`${key}.${childKey}`, arrayRows(child)] as const] : []);
    return [];
  }) : [], [payload]);
  const currentLibrary = REPORT_LIBRARY[active] ?? [];
  const visibleCategories = CATEGORIES.filter((category) => sections.includes(category.key) && (role === 'org_admin' || permissions.includes(category.permission)) && (planModules === null || planModules.includes(category.module)));
  const availableReportCount = visibleCategories.reduce((total, category) => total + (REPORT_LIBRARY[category.key] ?? []).length, 0);
  const selectedReportDefinition = currentLibrary.find((report) => report.id === selectedReport);
  const reportTables = useMemo(() => {
    if (!payload || !selectedReportDefinition) return detailArrays;
    const raw = payload[selectedReportDefinition.dataKey];
    let rows: Row[] = Array.isArray(raw) ? arrayRows(raw) : raw && typeof raw === 'object'
      ? Object.entries(raw as Row).map(([metric, value]) => ({ metric, value })) : [];
    if (selectedReport === 'late-arrivals') rows = rows.filter((row) => row.status === 'LATE');
    if (selectedReport === 'absenteeism') rows = rows.filter((row) => row.status === 'ABSENT');
    return rows.length ? [[selectedReportDefinition.title, rows] as const] : [];
  }, [detailArrays, payload, selectedReport, selectedReportDefinition]);
  const attendanceTrend = useMemo(() => {
    const monthly = new Map<string, { present: number; absent: number }>();
    for (const row of arrayRows(payload?.trendByStatus)) {
      const date = text(row.date);
      const key = date.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(key)) continue;
      const values = monthly.get(key) ?? { present: 0, absent: 0 };
      if (['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE'].includes(text(row.status))) values.present += number(row.count);
      if (text(row.status) === 'ABSENT') values.absent += number(row.count);
      monthly.set(key, values);
    }
    return [...monthly].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([month, values]) => ({ month, ...values }));
  }, [payload]);
  const leaveTrend = useMemo(() => {
    const monthly = new Map<string, Map<string, number>>();
    for (const row of arrayRows(payload?.byMonthAndType)) {
      const month = text(row.month);
      const type = text(row.type);
      if (!/^\d{4}-\d{2}$/.test(month)) continue;
      const byType = monthly.get(month) ?? new Map<string, number>();
      byType.set(type, (byType.get(type) ?? 0) + number(row.count));
      monthly.set(month, byType);
    }
    const months = [...monthly.keys()].sort().slice(-12);
    const types = [...new Set(months.flatMap((month) => [...(monthly.get(month)?.keys() ?? [])]))].sort();
    return { months, types, monthly };
  }, [payload]);
  const referencePalette = ['#12bf62', '#ffb900', '#0c5162', '#f26722', '#3b82f6', '#b34ac5', '#ff4b91'];
  const attendanceMax = Math.max(1, ...attendanceTrend.flatMap((point) => [point.present, point.absent]));
  const availableWeekCount = useMemo(() => {
    if (selectedMonth) {
      const first = new Date(Date.UTC(selectedYear, Number(selectedMonth) - 1, 1));
      const dayCount = new Date(Date.UTC(selectedYear, Number(selectedMonth), 0)).getUTCDate();
      return Math.ceil((dayCount + (first.getUTCDay() + 6) % 7) / 7);
    }
    const jan4 = new Date(Date.UTC(selectedYear, 0, 4));
    const jan4Monday = new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 86400000);
    const dec28 = new Date(Date.UTC(selectedYear, 11, 28));
    const dec28Monday = new Date(dec28.getTime() - ((dec28.getUTCDay() + 6) % 7) * 86400000);
    return Math.round((dec28Monday.getTime() - jan4Monday.getTime()) / (7 * 86400000)) + 1;
  }, [selectedYear, selectedMonth]);
  const activeFilterCount = [customFrom || customTo || selectedMonth || selectedYear, departmentId, designationId, reportStatus, reportPriority].filter(Boolean).length;
  const supportsOrganizationDimensions = role !== 'platform_admin' && role !== 'employee';
  const departmentFilterSections = ['overview', 'workforce', 'attendance', 'leave', 'payroll', 'recruitment', 'documents', 'helpdesk', 'training', 'onboarding'];
  const designationFilterSections = ['overview', 'workforce', 'attendance', 'leave', 'payroll', 'recruitment', 'documents', 'helpdesk', 'training', 'onboarding'];
  const attendancePoints = (key: 'present' | 'absent') => attendanceTrend.map((point, index) => {
    const x = attendanceTrend.length <= 1 ? 360 : 48 + (index / (attendanceTrend.length - 1)) * 624;
    const y = 185 - (point[key] / attendanceMax) * 142;
    return `${x},${y}`;
  }).join(' ');

  return <div className="relative space-y-6">
    {active === 'overview' ? <header className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm font-medium text-primary">Enterprise analytics workspace</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">Reports &amp; Analytics</h1><p className="mt-1 text-sm text-muted-foreground">Explore tenant scoped workforce and business reports.</p></div>
      <div className="flex gap-3"><div className="rounded-xl border border-border bg-card px-4 py-2"><p className="text-xs text-muted-foreground">Available reports</p><p className="text-lg font-semibold text-foreground">{availableReportCount}</p></div><div className="rounded-xl border border-border bg-card px-4 py-2"><p className="text-xs text-muted-foreground">Categories</p><p className="text-lg font-semibold text-foreground">{visibleCategories.length}</p></div></div>
    </header> : <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-5 py-4 shadow-sm">
      <div><button type="button" onClick={() => selectSection('overview')} className="text-xs text-muted-foreground hover:text-primary">Reports <span aria-hidden="true">/</span></button><h1 className="mt-1 text-xl font-semibold text-foreground">{LABELS[active] ?? active} Report</h1><p className="mt-1 text-sm text-muted-foreground">{CATEGORIES.find((item) => item.key === active)?.description ?? 'Reporting workspace'} | {dateRange.from} to {dateRange.to}</p></div>
      <div className="flex items-center gap-2">
        {active !== 'personal' && active !== 'platform' && role !== 'employee' && <div className="relative"><button type="button" aria-expanded={filtersOpen} aria-controls="report-filters-popover" onClick={() => setFiltersOpen((open) => !open)} className="inline-flex h-10 items-center gap-2 rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground hover:bg-muted"><Filter className="h-4 w-4"/>Filter{activeFilterCount > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground">{activeFilterCount}</span>}</button></div>}
        <select aria-label="Export format" value={exportFormat} onChange={(event) => setExportFormat(event.target.value as 'csv' | 'xlsx' | 'pdf')} className="h-10 rounded-lg border border-input bg-background px-2 text-sm text-foreground"><option value="csv">CSV</option><option value="xlsx">Excel</option><option value="pdf">PDF</option></select>
        <button onClick={() => void exportReport()} disabled={!dateRange.valid} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm hover:brightness-95 disabled:opacity-50"><Download className="h-4 w-4"/>Export</button>
      </div>
    </header>}
    {active !== 'overview' && filtersOpen && <section id="report-filters-popover" aria-label="Report filters" className="absolute right-0 top-20 z-30 w-full max-w-4xl rounded-xl border border-border bg-card p-4 shadow-xl">
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Year</span><select value={selectedYear} onChange={(e) => { setSelectedYear(Number(e.target.value)); setSelectedWeek(''); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value={selectedYear}>{selectedYear}</option>{filterOptions.years.filter((year) => year !== selectedYear).map((year) => <option key={year} value={year}>{year}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Month</span><select value={selectedMonth} onChange={(e) => { setSelectedMonth(e.target.value); setSelectedWeek(''); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All months</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{new Date(Date.UTC(2020, index, 1)).toLocaleString(undefined, { month: 'long', timeZone: 'UTC' })}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Week (Monday to Sunday)</span><select value={selectedWeek} onChange={(e) => setSelectedWeek(e.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All weeks</option>{Array.from({ length: availableWeekCount }, (_, index) => <option key={index + 1} value={index + 1}>Week {String(index + 1).padStart(2, '0')}</option>)}</select></label>
        <div className="grid gap-1 text-xs font-medium text-muted-foreground sm:col-span-2"><span>Custom date range</span><div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2"><input aria-label="Custom range start date" type="date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} className="h-10 min-w-0 rounded-lg border border-input bg-background px-2 text-sm text-foreground"/><span aria-hidden="true">to</span><input aria-label="Custom range end date" type="date" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} className="h-10 min-w-0 rounded-lg border border-input bg-background px-2 text-sm text-foreground"/></div></div>
        {supportsOrganizationDimensions && departmentFilterSections.includes(active) && <>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Department</span><select value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setDesignationId(''); setTablePage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All departments</option>{filterOptions.departments.map((row) => <option key={text(row.id)} value={text(row.id)}>{text(row.name)}</option>)}</select></label>
          {designationFilterSections.includes(active) && <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Designation</span><select value={designationId} onChange={(e) => { setDesignationId(e.target.value); setTablePage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All designations</option>{filterOptions.designations.map((row) => <option key={text(row.id)} value={text(row.id)}>{text(row.name)}</option>)}</select></label>}
        </>}
        {role !== 'platform_admin' && role !== 'employee' && STATUS_FILTERS[active]?.length ? <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Status</span><select value={reportStatus} onChange={(e) => setReportStatus(e.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All statuses</option>{STATUS_FILTERS[active].map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></label> : null}
        {active === 'helpdesk' && role !== 'platform_admin' && role !== 'employee' && <label className="grid gap-1 text-xs font-medium text-muted-foreground"><span>Ticket priority</span><select value={reportPriority} onChange={(e) => setReportPriority(e.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">All priorities</option>{['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'CRITICAL'].map((priority) => <option key={priority} value={priority}>{priority}</option>)}</select></label>}
      </div>
      {!dateRange.valid && <p role="alert" className="mt-3 text-sm text-destructive">Adjust the date range so its start is on or before its end.</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-border pt-3"><button onClick={resetFilters} className="h-9 rounded-lg border border-input px-3 text-sm hover:bg-muted">Clear filters</button><button onClick={() => { if (!dateRange.valid) return; setTablePage(1); setFiltersOpen(false); setQuery(queryDraft); }} disabled={!dateRange.valid || loading} className="h-9 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">Apply filters</button></div>
    </section>}
    {!dateRange.valid && active !== 'overview' && !filtersOpen && <p role="alert" className="text-sm text-destructive">The selected date range is invalid. Open filters and adjust the dates.</p>}

    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}<button onClick={() => void load(role ?? undefined, active)} className="font-semibold underline">Retry</button></div>}
    {loading && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[1,2,3,4].map((i) => <div key={i} className="h-28 animate-pulse rounded-xl bg-slate-200" />)}</div>}
    {!loading && payload && <>
      {active === 'overview' && role !== 'employee' && <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold text-foreground">Explore report categories</h2><p className="text-sm text-muted-foreground">Open a library to choose a report backed by your organization data.</p></div><div className="rounded-xl border border-border bg-card px-4 py-2 text-sm"><span className="text-muted-foreground">Available reports</span><strong className="ml-2 text-foreground">{availableReportCount}</strong></div></div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{CATEGORIES.filter((category) => sections.includes(category.key) && (role === 'org_admin' || permissions.includes(category.permission)) && (planModules === null || planModules.includes(category.module)) && `${LABELS[category.key]} ${category.description}`.toLowerCase().includes(reportSearch.toLowerCase())).map((category) => { const reportData = ((payload.sections as Row | undefined)?.[category.key] as Row | undefined) ?? {}; const Icon = CATEGORY_ICONS[category.key] ?? BarChart; const reportCount = (REPORT_LIBRARY[category.key] ?? []).length; return <button key={category.key} type="button" onClick={() => selectSection(category.key)} className={`border p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${category.key === 'attendance' ? 'rounded-2xl border-l-4' : category.key === 'payroll' ? 'rounded-2xl border-t-4' : category.key === 'projects' ? 'rounded-3xl' : 'rounded-2xl'} ${category.color}`}><div className="flex items-start justify-between gap-3"><span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/70"><Icon aria-hidden="true" className="h-5 w-5" /></span><span className="rounded-full bg-white/70 px-2.5 py-1 text-xs font-semibold">{reportCount} reports</span></div><span className="mt-3 block text-xs font-semibold uppercase tracking-wide">{LABELS[category.key]}</span><p className="mt-1 text-2xl font-semibold">{category.metric(reportData)}</p><p className="mt-1 text-sm opacity-80">{category.description}</p><span className="mt-4 inline-flex text-sm font-semibold">View reports</span></button>; })}</div>
      </section>}
      {active !== 'overview' && ((active === 'attendance' || active === 'leave') && role !== 'employee' ? <section className="grid gap-4 xl:grid-cols-2">
        <div className="grid grid-cols-2 gap-3">{kpis.map(([label, value], index) => {
          const accents = ['border-orange-200 bg-orange-50/80 text-orange-700 dark:border-orange-900 dark:bg-orange-950/30 dark:text-orange-300', 'border-emerald-200 bg-emerald-50/80 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300', 'border-sky-200 bg-sky-50/80 text-sky-700 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-300', 'border-rose-200 bg-rose-50/80 text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300'];
          return <article key={label} className={`min-h-28 rounded-xl border p-4 shadow-sm ${accents[index % accents.length]}`}><p className="text-xs text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-semibold text-foreground">{text(value)}</p><p className="mt-2 h-1 rounded-full bg-current/10"><span className="block h-full w-2/3 rounded-full bg-current"/></p></article>;
        })}</div>
        <div className="min-w-0 rounded-xl border border-border bg-card p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between"><div className="flex items-center gap-2"><BarChart className="h-4 w-4 text-primary"/><h2 className="font-semibold text-foreground">{active === 'attendance' ? 'Attendance trends' : 'Leave trends'}</h2></div><span className="text-xs text-muted-foreground">Selected period</span></div>
          {active === 'attendance' ? attendanceTrend.length ? <><svg role="img" aria-label="Monthly present and absent attendance records" viewBox="0 0 720 230" className="h-48 w-full"><line x1="48" y1="43" x2="672" y2="43" stroke="currentColor" opacity=".12"/><line x1="48" y1="90" x2="672" y2="90" stroke="currentColor" opacity=".12"/><line x1="48" y1="137" x2="672" y2="137" stroke="currentColor" opacity=".12"/><line x1="48" y1="185" x2="672" y2="185" stroke="currentColor" opacity=".2"/><polyline points={attendancePoints('present')} fill="none" stroke="#27ae60" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"/><polyline points={attendancePoints('absent')} fill="none" stroke="#f56db6" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"/>{attendanceTrend.map((point, index) => { const x = attendanceTrend.length <= 1 ? 360 : 48 + (index / (attendanceTrend.length - 1)) * 624; return <text key={point.month} x={x} y="210" textAnchor="middle" fontSize="10" fill="currentColor" opacity=".75">{new Date(`${point.month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</text>; })}</svg><div className="mt-2 flex justify-center gap-5 text-xs"><span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full bg-[#27ae60]"/>Present, late, half-day and early-leave records</span><span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full bg-[#f56db6]"/>Absent</span></div></> : <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No attendance trend records for this period.</p> : leaveTrend.months.length ? <><div className="overflow-x-auto"><div className="grid min-w-[600px] grid-cols-12 items-end gap-3 border-b border-border px-2 pb-1">{leaveTrend.months.map((month) => { const values = leaveTrend.monthly.get(month); const total = [...(values?.values() ?? [])].reduce((sum, count) => sum + count, 0); const max = Math.max(1, ...leaveTrend.months.map((key) => [...(leaveTrend.monthly.get(key)?.values() ?? [])].reduce((sum, count) => sum + count, 0))); return <div key={month} className="flex h-40 flex-col justify-end"><div className="flex h-32 flex-col-reverse overflow-hidden" title={`${month}: ${total} leave requests`}>{leaveTrend.types.map((type, index) => { const count = values?.get(type) ?? 0; return count ? <span key={type} title={`${type}: ${count}`} style={{ height: `${count / max * 100}%`, backgroundColor: referencePalette[index % referencePalette.length] }} /> : null; })}</div><span className="mt-2 text-center text-[10px] text-muted-foreground">{new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</span></div>; })}</div></div><div className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs">{leaveTrend.types.map((type, index) => <span key={type} className="flex items-center gap-1.5 text-muted-foreground"><i className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: referencePalette[index % referencePalette.length] }}/>{type}</span>)}</div></> : <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No leave trend records for this period.</p>}
        </div>
      </section> : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{kpis.map(([label, value], index) => {
        const accents = ['border-primary/20 bg-primary/5', 'border-info/20 bg-info/5', 'border-success/20 bg-success/5', 'border-warning/20 bg-warning/5'];
        return <div key={label} className={`rounded-2xl border p-5 shadow-sm ${accents[index % accents.length]}`}><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-semibold text-foreground">{text(value)}</p></div>;
      })}</div>)}
      {active !== 'overview' && chartRows.length > 0 && active !== 'attendance' && active !== 'leave' && <section className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="mb-4 flex items-center gap-2"><BarChart className="h-5 w-5 text-primary"/><h2 className="font-semibold text-foreground">Report distribution</h2></div><div className="space-y-3">{chartRows.map((row, index) => { const label = text(row.name ?? row.month ?? row.date ?? row.status ?? row.type ?? row.category ?? `Item ${index + 1}`); const value = number(row.count); const colors = ['var(--chart-orange)', 'var(--chart-blue)', 'var(--chart-green)', 'var(--chart-purple)', 'var(--chart-yellow)', 'var(--chart-red)']; return <div key={`${label}-${index}`} className="grid grid-cols-[minmax(6rem,12rem)_1fr_3rem] items-center gap-3 text-sm"><span className="truncate text-muted-foreground">{label}</span><div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${Math.max(value ? 3 : 0, (value / chartMaximum) * 100)}%`, background: colors[index % colors.length] }} /></div><span className="text-right font-medium text-foreground">{value}</span></div>; })}</div></section>}
      {temporalRows.length > 1 && <section className="rounded-xl border border-border bg-card p-5 shadow-sm"><h2 className="mb-4 font-semibold text-foreground">Trend over time</h2><svg role="img" aria-label="Report trend over time" viewBox="0 0 100 100" preserveAspectRatio="none" className="h-48 w-full overflow-visible"><polyline points={temporalPoints} fill="none" stroke="#D97706" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/><line x1="0" y1="94" x2="100" y2="94" stroke="#cbd5e1" strokeWidth="0.5" vectorEffect="non-scaling-stroke"/></svg><div className="flex justify-between text-xs text-muted-foreground"><span>{text(temporalRows[0]?.date ?? temporalRows[0]?.month)}</span><span>{text(temporalRows[temporalRows.length - 1]?.date ?? temporalRows[temporalRows.length - 1]?.month)}</span></div></section>}
      {active !== 'overview' && active !== 'personal' && active !== 'platform' && role !== 'employee' && <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-primary">{LABELS[active] ?? active}</p><h2 className="mt-1 text-xl font-semibold text-foreground">Report library</h2><p className="mt-1 text-sm text-muted-foreground">Choose a report; generated data follows the active date, department, designation and status filters.</p></div><span className="text-sm text-muted-foreground">{currentLibrary.length} available</span></div>
        {currentLibrary.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{currentLibrary.filter((report) => `${report.title} ${report.description}`.toLowerCase().includes(reportSearch.toLowerCase())).map((report) => <article key={report.id} className={`rounded-xl border p-4 transition ${selectedReport === report.id ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border bg-background'}`}><h3 className="font-semibold text-foreground">{report.title}</h3><p className="mt-1 min-h-10 text-sm text-muted-foreground">{report.description}</p><button type="button" onClick={() => { setSelectedReport(report.id); setReportStatus(report.id === 'late-arrivals' ? 'LATE' : report.id === 'absenteeism' ? 'ABSENT' : ''); setTablePage(1); setTableSearch(''); }} className="mt-4 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:brightness-95">{selectedReport === report.id ? 'Report selected' : 'Generate report'}</button></article>)}</div> : <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No supported report matches your search.</p>}
        {REPORTS_UNAVAILABLE.filter((report) => report.section === active).map((report) => <p key={report.title} className="text-xs text-muted-foreground">{report.title}: {report.description}</p>)}
      </section>}
      {active !== 'overview' && reportTables.map(([key, rows]) => { const searchable = rows.filter((row) => !tableSearch || Object.values(row).map((value) => text(value)).join(' ').toLowerCase().includes(tableSearch.toLowerCase())); const reportTotal = selectedReport ? paginatedReportTotal(active, selectedReport, payload) : undefined; const pages = reportTotal === undefined ? Math.max(1, Math.ceil(searchable.length / 10)) : Math.max(1, Math.ceil(reportTotal / 25)); const shownRows = reportTotal === undefined ? searchable.slice((Math.min(tablePage, pages) - 1) * 10, Math.min(tablePage, pages) * 10) : searchable; const displayRows = shownRows; const columns = [...new Set(searchable.flatMap((row) => Object.keys(row)))]; return <section key={key} className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4"><div><h2 className="font-semibold capitalize text-foreground">{key}</h2><p className="mt-1 text-xs text-muted-foreground">Generated {new Date().toLocaleString()}</p></div><input aria-label="Search report rows" value={tableSearch} onChange={(e) => { setTableSearch(e.target.value); setTablePage(1); }} placeholder="Search loaded rows" className="rounded-lg border border-input bg-background px-3 py-2 text-sm" /></div>{searchable.length ? <><div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-muted text-xs uppercase text-muted-foreground"><tr>{columns.map((column) => <th key={column} className="px-5 py-3">{column.replace(/([A-Z])/g, ' $1')}</th>)}</tr></thead><tbody className="divide-y divide-border">{displayRows.map((row, i) => <tr key={i}>{columns.map((column) => <td key={column} className="max-w-xs truncate px-5 py-3 text-foreground">{column === 'grossEarnings' || column === 'deductions' || column === 'netPay' || column === 'totalAmount' || column === 'amount' ? reportMoney(row, column) : formatReportValue(row[column], column)}</td>)}</tr>)}</tbody></table></div><div className="flex items-center justify-between border-t border-border px-5 py-3 text-sm text-muted-foreground"><span>{searchable.length} loaded records · page {Math.min(tablePage, pages)} of {pages}</span><div className="flex gap-2"><button type="button" disabled={tablePage <= 1} onClick={() => setTablePage((n) => Math.max(1, n - 1))} className="rounded border border-border px-3 py-1 disabled:opacity-40">Previous</button><button type="button" disabled={tablePage >= pages} onClick={() => setTablePage((n) => Math.min(pages, n + 1))} className="rounded border border-border px-3 py-1 disabled:opacity-40">Next</button></div></div></> : <p className="px-5 py-8 text-center text-sm text-muted-foreground">No records match these filters.</p>}</section>; })}
      {selectedReportDefinition && reportTables.length === 0 && <div className="rounded-xl border border-dashed border-border bg-muted/30 px-6 py-12 text-center text-muted-foreground"><Calendar className="mx-auto mb-3 h-8 w-8"/><p className="font-medium text-foreground">No records match this report and period</p><p className="mt-1 text-sm">Change the selected filters and generate the report again.</p></div>}
      {detailArrays.length === 0 && chartRows.length === 0 && !selectedReportDefinition && <div className="rounded-xl border border-dashed border-border bg-muted/30 px-6 py-12 text-center text-muted-foreground"><Calendar className="mx-auto mb-3 h-8 w-8"/><p className="font-medium text-foreground">No report data for this period</p><p className="mt-1 text-sm">Try another date range or check back when this module has records.</p></div>}
    </>}
  </div>;
}
