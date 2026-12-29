import { BadRequestException } from '@nestjs/common';
import type { SpreadsheetTable } from '../common/tabular-files';

export type ReportExportCell = string | number | boolean;
export type ReportExportColumn = {
  key: string;
  label: string;
  format?: 'date' | 'timestamp' | 'punch' | 'duration' | 'people' | 'task-summary';
};
export type ReportExportSchema = {
  dataKey: string | string[];
  mode: 'records' | 'metrics' | 'leave-balances' | 'payroll-totals';
  columns: ReportExportColumn[];
  metricKeys?: string[];
  metricLabel?: string;
};

const col = (key: string, label?: string, format?: ReportExportColumn['format']): ReportExportColumn => ({ key, label: label ?? key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase()), ...(format ? { format } : {}) });
const records = (dataKey: string, columns: ReportExportColumn[]): ReportExportSchema => ({ dataKey, mode: 'records', columns });
const metrics = (dataKey: string | string[], metricKeys?: string[], metricLabel?: string): ReportExportSchema => ({ dataKey, mode: 'metrics', columns: [col('metric', 'Metric'), col('value', 'Value')], ...(metricKeys ? { metricKeys } : {}), ...(metricLabel ? { metricLabel } : {}) });
const count = (key: string, label: string) => records(key, [col('status', 'Status'), col('count', label)]);
const nameCount = (key: string, nameKey: string, nameLabel: string, countLabel = 'Count') => records(key, [col(nameKey, nameLabel), col('count', countLabel)]);
const employee = [col('employeeId', 'Employee ID'), col('firstName', 'First Name'), col('lastName', 'Last Name'), col('department', 'Department'), col('designation', 'Designation')];
const attendance = [...employee, col('date', 'Date', 'date'), col('status', 'Status'), col('lateMinutes', 'Late Minutes'), col('checkInAt', 'Punch In', 'punch'), col('checkOutAt', 'Punch Out', 'punch'), col('invalidRecord', 'Invalid Record'), col('actualWorkMinutes', 'Working Hours', 'duration')];
const lifecycleEmployee = [col('employeeId', 'Employee ID'), col('firstName', 'First Name'), col('lastName', 'Last Name'), col('department', 'Department'), col('designation', 'Designation')];

/** The export catalogue is deliberately explicit: a report can never fall back to Object.values/JSON serialization. */
export const REPORT_EXPORT_SCHEMAS: Record<string, Record<string, ReportExportSchema>> = {
  workforce: {
    headcount: count('byStatus', 'Employees'),
    directory: records('rows', [...employee, col('hireDate', 'Hire Date', 'date'), col('employmentType', 'Employment Type'), col('employmentStatus', 'Employment Status')]),
    'employee-status': count('byStatus', 'Employees'),
    department: nameCount('byDepartment', 'name', 'Department', 'Employees'),
    designation: nameCount('byDesignation', 'name', 'Designation', 'Employees'),
    'employment-type': nameCount('byEmploymentType', 'type', 'Employment Type', 'Employees'),
    joiners: records('joinersByMonth', [col('month', 'Month'), col('count', 'New Joiners')]),
    'joiner-register': records('recentJoiners', [...employee, col('hireDate', 'Hire Date', 'date')]),
    'exit-summary': metrics('exits', undefined, 'Employee Separations'),
    'probation-status': records('probationRows', [...employee, col('hireDate', 'Hire Date', 'date'), col('probationEndDate', 'Probation End Date', 'date'), col('confirmationDate', 'Confirmation Date', 'date'), col('probationStatus', 'Probation Status')]),
    'confirmation-due': records('confirmationDueRows', [...employee, col('hireDate', 'Hire Date', 'date'), col('probationEndDate', 'Probation End Date', 'date'), col('confirmationDate', 'Confirmation Date', 'date'), col('probationStatus', 'Probation Status')]),
    tenure: records('tenureByBand', [col('band', 'Tenure Band'), col('count', 'Employees')]),
  },
  attendance: {
    'daily-register': records('history', attendance),
    'status-summary': count('byStatus', 'Attendance Records'),
    department: records('byDepartment', [col('department', 'Department'), col('count', 'Attendance Records')]),
    'late-arrivals': records('history', attendance),
    absenteeism: records('history', attendance),
    'monthly-summary': records('trendByStatus', [col('date', 'Date', 'date'), col('status', 'Status'), col('count', 'Attendance Records')]),
    'early-departures': records('history', attendance),
  },
  leave: {
    'leave-register': records('recentApplications', [...employee, col('status', 'Status'), col('startDate', 'Start Date', 'date'), col('endDate', 'End Date', 'date'), col('daysRequested', 'Days Requested'), col('createdAt', 'Submitted At', 'timestamp'), col('leaveType', 'Leave Type')]),
    status: records('byStatus', [col('status', 'Status'), col('count', 'Requests'), col('days', 'Days')]),
    type: records('byType', [col('type', 'Leave Type'), col('count', 'Requests'), col('days', 'Days')]),
    department: records('byDepartment', [col('department', 'Department'), col('count', 'Requests'), col('days', 'Days')]),
    balances: { dataKey: 'balanceSummary', mode: 'leave-balances', columns: [col('leaveType', 'Leave Type'), col('availableDays', 'Available Days'), col('usedDays', 'Used Days'), col('pendingDays', 'Pending Days'), col('invalidBalances', 'Invalid Balances')] },
    'monthly-trends': records('byMonthAndType', [col('month', 'Month'), col('type', 'Leave Type'), col('count', 'Requests'), col('days', 'Days')]),
  },
  payroll: {
    register: records('rows', [...employee, col('periodStart', 'Period Start', 'date'), col('periodEnd', 'Period End', 'date'), col('currency', 'Currency'), col('monthlyBaseSalary', 'Monthly Base Salary'), col('grossEarnings', 'Gross Earnings'), col('netPay', 'Net Pay'), col('unpaidDays', 'Unpaid Days'), col('deductions', 'Deductions'), col('statutoryBreakdown.employeeContributions.PF', 'Employee PF'), col('statutoryBreakdown.employeeContributions.ESI', 'Employee ESI'), col('statutoryBreakdown.employeeContributions.PT', 'Employee PT'), col('statutoryBreakdown.employeeContributions.TDS', 'Employee TDS'), col('statutoryBreakdown.employerContributions.PF', 'Employer PF'), col('statutoryBreakdown.employerContributions.ESI', 'Employer ESI'), col('statutoryBreakdown.employerContributions.PT', 'Employer PT'), col('statutoryBreakdown.employerContributions.TDS', 'Employer TDS'), col('statutoryBreakdown.ruleVersions.PF.id', 'PF Rule Version'), col('statutoryBreakdown.ruleVersions.ESI.id', 'ESI Rule Version'), col('statutoryBreakdown.ruleVersions.PT.id', 'PT Rule Version'), col('statutoryBreakdown.ruleVersions.TDS.id', 'TDS Rule Version')]),
    summary: { dataKey: 'totals', mode: 'payroll-totals', columns: [col('currency', 'Currency'), col('processedRecords', 'Payroll Records'), col('grossEarnings', 'Gross Earnings'), col('deductions', 'Deductions'), col('netPay', 'Net Pay')] },
    'period-status': count('byStatus', 'Payroll Periods'),
    'monthly-cost': records('byMonth', [col('month', 'Month'), col('currency', 'Currency'), col('count', 'Payroll Records'), col('grossEarnings', 'Gross Earnings'), col('netPay', 'Net Pay')]),
    'department-cost': records('byDepartment', [col('department', 'Department'), col('currency', 'Currency'), col('count', 'Payroll Records'), col('grossEarnings', 'Gross Earnings'), col('deductions', 'Deductions'), col('netPay', 'Net Pay')]),
  },
  recruitment: {
    pipeline: records('applicationsByStage', [col('stage', 'Stage'), col('count', 'Applications')]),
    'application-register': records('applicationRows', [col('referenceNumber', 'Application Reference'), col('stage', 'Stage'), col('appliedAt', 'Applied At', 'timestamp'), col('source', 'Source'), col('jobOpening.title', 'Job Opening')]),
    'opening-status': count('jobsByStatus', 'Openings'),
    'application-trend': records('applicationsByMonth', [col('month', 'Month'), col('count', 'Applications')]),
    'hiring-activity': metrics('hiringActivity', ['openJobs', 'openPositions', 'closedJobs', 'applicants', 'interviews']),
  },
  documents: {
    verification: count('currentVersionsByStatus', 'Documents'),
    department: records('byDepartment', [col('department', 'Department'), col('required', 'Required Documents'), col('approved', 'Approved Documents'), col('incompleteEmployees', 'Employees Incomplete'), col('percent', 'Completion Percent')]),
    'completion-summary': metrics('completion', ['hasRequirements', 'required', 'approved', 'pending', 'rejected', 'missing', 'percent', 'incompleteEmployees']),
  },
  vendors: {
    register: records('rows', [col('vendorCode', 'Vendor Code'), col('vendorName', 'Vendor Name'), col('category', 'Category'), col('status', 'Status'), col('createdAt', 'Created At', 'timestamp')]),
    status: count('byStatus', 'Vendors'),
    category: nameCount('byCategory', 'category', 'Category', 'Vendors'),
    purchases: metrics('purchases', ['count', 'totalAmount']),
    'purchases-by-vendor': records('purchasesByVendor', [col('vendor', 'Vendor'), col('purchaseCount', 'Purchases'), col('totalAmount', 'Total Amount')]),
  },
  projects: {
    tasks: records('rows', [col('title', 'Task'), col('project.name', 'Project'), col('status', 'Status'), col('priority', 'Priority'), col('createdAt', 'Created At', 'timestamp'), col('dueDate', 'Due Date', 'date'), col('assignees', 'Assignees', 'people')]),
    'task-status': count('byTaskStatus', 'Tasks'),
    'project-status': count('byProjectStatus', 'Projects'),
    'overdue-tasks': records('overdueRows', [col('title', 'Task'), col('project.name', 'Project'), col('status', 'Status'), col('priority', 'Priority'), col('createdAt', 'Created At', 'timestamp'), col('dueDate', 'Due Date', 'date'), col('assignees', 'Assignees', 'people')]),
  },
  assets: {
    inventory: count('byStatus', 'Assets'),
    status: count('byStatus', 'Assets'),
    category: nameCount('byCategory', 'category', 'Category', 'Assets'),
    'assignment-status': count('assignmentsByStatus', 'Assignments'),
    'active-assignments': records('activeAssignments', [...lifecycleEmployee, col('status', 'Assignment Status'), col('assignedAt', 'Assigned At', 'timestamp'), col('returnedAt', 'Returned At', 'timestamp'), col('conditionAtAssignment', 'Condition at Assignment'), col('conditionAtReturn', 'Condition at Return'), col('assetName', 'Asset'), col('tagNumber', 'Tag Number'), col('category', 'Category')]),
    'assignment-history': records('historyRows', [...lifecycleEmployee, col('status', 'Assignment Status'), col('assignedAt', 'Assigned At', 'timestamp'), col('returnedAt', 'Returned At', 'timestamp'), col('conditionAtAssignment', 'Condition at Assignment'), col('conditionAtReturn', 'Condition at Return'), col('assetName', 'Asset'), col('tagNumber', 'Tag Number'), col('category', 'Category')]),
  },
  helpdesk: {
    register: records('rows', [col('subject', 'Ticket'), col('category', 'Category'), col('priority', 'Priority'), col('status', 'Status'), col('createdAt', 'Created At', 'timestamp'), col('resolvedAt', 'Resolved At', 'timestamp'), col('department.name', 'Department'), col('employeeProfile.employeeId', 'Employee ID'), col('employeeProfile.user.firstName', 'First Name'), col('employeeProfile.user.lastName', 'Last Name')]),
    status: count('byStatus', 'Tickets'),
    priority: records('byPriority', [col('priority', 'Priority'), col('count', 'Tickets')]),
    category: nameCount('byCategory', 'category', 'Category', 'Tickets'),
    'monthly-trend': records('createdByMonth', [col('month', 'Month'), col('count', 'Tickets')]),
  },
  training: {
    programs: records('rows', [col('employeeProfile.employeeId', 'Employee ID'), col('employeeProfile.user.firstName', 'First Name'), col('employeeProfile.user.lastName', 'Last Name'), col('employeeProfile.department.name', 'Department'), col('program.title', 'Program'), col('program.category', 'Category'), col('status', 'Status'), col('createdAt', 'Enrolled At', 'timestamp'), col('startedAt', 'Started At', 'timestamp'), col('completedAt', 'Completed At', 'timestamp')]),
    completion: count('byStatus', 'Enrollments'),
    department: records('byDepartment', [col('department', 'Department'), col('employees', 'Employees Participating')]),
    'completion-summary': metrics('trainingSummary', ['programs', 'activePrograms', 'totalEnrollments', 'completed', 'completionRate']),
  },
  onboarding: {
    cases: records('rows', [col('title', 'Case'), col('employeeProfile.employeeId', 'Employee ID'), col('employeeProfile.user.firstName', 'First Name'), col('employeeProfile.user.lastName', 'Last Name'), col('employeeProfile.department.name', 'Department'), col('status', 'Status'), col('effectiveDate', 'Effective Date', 'date'), col('completedAt', 'Completed At', 'timestamp'), col('tasks', 'Required Tasks', 'task-summary')]),
    status: count('byStatus', 'Cases'),
    'task-status': count('requiredTasksByStatus', 'Tasks'),
  },
  offboarding: {
    'case-register': records('rows', [...lifecycleEmployee, col('title', 'Case'), col('status', 'Status'), col('separationType', 'Separation Type'), col('effectiveDate', 'Effective Date', 'date'), col('lastWorkingDate', 'Last Working Date', 'date'), col('completedAt', 'Completed At', 'timestamp'), col('requiredTaskCount', 'Required Tasks'), col('completedTaskCount', 'Completed Tasks')]),
    'employee-separation': records('separationRows', [...lifecycleEmployee, col('employmentStatus', 'Employment Status'), col('hireDate', 'Hire Date', 'date'), col('exitDate', 'Exit Date', 'date')]),
    'separation-trend': records('separationsByMonth', [col('month', 'Month'), col('count', 'Separations')]),
    'clearance-status': count('requiredTasksByStatus', 'Clearance Tasks'),
    'pending-clearance': metrics('pendingTasks', undefined, 'Pending Clearance Tasks'),
  },
  engagement: {
    status: count('byStatus', 'Communications'),
    type: records('byType', [col('type', 'Type'), col('count', 'Communications')]),
    audience: records('byAudience', [col('audience', 'Audience'), col('count', 'Communications')]),
    trend: records('createdByMonth', [col('month', 'Month'), col('count', 'Communications')]),
  },
};

function getPath(record: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((current, part) => {
    if (current == null || typeof current !== 'object') return undefined;
    if (Array.isArray(current) && /^\d+$/.test(part)) return current[Number(part)];
    return (current as Record<string, unknown>)[part];
  }, record);
}

function validTimeZone(value: string): string {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return value; } catch { return 'UTC'; }
}

function displayValue(value: unknown, column: ReportExportColumn, timeZone: string): ReportExportCell {
  if (column.format === 'people') {
    if (!Array.isArray(value)) return '—';
    const names = value.map((item) => {
      const user = item && typeof item === 'object' && 'user' in item ? (item as { user?: unknown }).user : item;
      if (!user || typeof user !== 'object') return '';
      const person = user as Record<string, unknown>;
      return [person.firstName, person.lastName].filter((part): part is string => typeof part === 'string' && Boolean(part.trim())).join(' ');
    }).filter(Boolean);
    return names.length ? names.join('; ') : '—';
  }
  if (column.format === 'task-summary') {
    if (!Array.isArray(value)) return '—';
    const counts = new Map<string, number>();
    for (const item of value) {
      if (!item || typeof item !== 'object') continue;
      const status = typeof (item as Record<string, unknown>).status === 'string' ? (item as Record<string, unknown>).status as string : 'Unknown';
      counts.set(status, (counts.get(status) ?? 0) + 1);
    }
    return counts.size ? [...counts].map(([status, total]) => `${status}: ${total}`).join('; ') : '—';
  }
  if (value == null) return '—';
  if (typeof value === 'object' && !(value instanceof Date)) {
    const numeric = value as { toNumber?: () => number };
    if (typeof numeric.toNumber === 'function') {
      const number = numeric.toNumber();
      return Number.isFinite(number) ? number : '—';
    }
    return '—';
  }
  if (column.format === 'duration' && typeof value === 'number' && Number.isFinite(value)) return `${Math.floor(value / 60)}h ${String(Math.max(0, value % 60)).padStart(2, '0')}m`;
  if (column.format === 'date' || column.format === 'timestamp' || column.format === 'punch') {
    const date = value instanceof Date ? value : typeof value === 'string' && (column.format === 'date' || /^\d{4}-\d{2}-\d{2}T/.test(value)) ? new Date(column.format === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value) : null;
    if (!date || !Number.isFinite(date.getTime())) return '—';
    const options: Intl.DateTimeFormatOptions = column.format === 'date'
      ? { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }
      : column.format === 'punch'
        ? { hour: '2-digit', minute: '2-digit', hour12: true, timeZone }
        : { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone };
    return new Intl.DateTimeFormat(column.format === 'punch' ? 'en-US' : 'en-GB', options).format(date).replace(/\b(am|pm)\b/i, (meridiem) => meridiem.toUpperCase());
  }
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : '—';
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) ? value as Record<string, unknown> : undefined;
}

function selectedData(data: Record<string, unknown>, key: string | string[]): unknown {
  if (Array.isArray(key)) return Object.fromEntries(key.map((field) => [field, data[field]]));
  return data[key];
}

function metricRows(value: unknown, keys: string[] | undefined, scalarLabel: string | undefined, timeZone: string): ReportExportCell[][] {
  const record = asRecord(value);
  const selectedKeys = keys ?? (record ? Object.keys(record) : []);
  if (record) return selectedKeys.filter((key) => record[key] !== undefined && (record[key] === null || typeof record[key] !== 'object' || record[key] instanceof Date)).map((key) => [key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase()), displayValue(record[key], col('value'), timeZone)]);
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') return [[scalarLabel ?? 'Value', value]];
  return [];
}

function leaveBalanceRows(value: unknown, timeZone: string): ReportExportCell[][] {
  const summary = asRecord(value);
  if (!summary) return [];
  const byType = Array.isArray(summary.byLeaveType) ? summary.byLeaveType : [];
  const totals = [summary.availableDays, summary.usedDays, summary.pendingDays].map((item) => typeof item === 'number' ? item : 0);
  const rows: ReportExportCell[][] = [];
  if (totals.some((item) => item !== 0) || !byType.length || summary.invalidBalances !== undefined) rows.push(['All Leave Types', ...totals, typeof summary.invalidBalances === 'number' ? summary.invalidBalances : '—']);
  for (const item of byType) {
    const record = asRecord(item);
    if (!record) continue;
    rows.push([
      displayValue(record.type, col('type'), timeZone),
      displayValue(record.availableDays, col('availableDays'), timeZone),
      displayValue(record.usedDays, col('usedDays'), timeZone),
      displayValue(record.pendingDays, col('pendingDays'), timeZone),
      '—',
    ]);
  }
  if (rows.length) return rows;
  return Object.entries(summary).filter(([, item]) => item === null || typeof item !== 'object').map(([key, item]) => [key, displayValue(item, col(key), timeZone), '—', '—', '—']);
}

function payrollTotalRows(value: unknown, timeZone: string): ReportExportCell[][] {
  const totals = asRecord(value);
  if (!totals) return [];
  const byCurrency = Array.isArray(totals.byCurrency) ? totals.byCurrency.map(asRecord).filter((item): item is Record<string, unknown> => Boolean(item)) : [];
  const entries = byCurrency.length ? byCurrency : [totals];
  return entries.map((entry) => [
    displayValue(entry.currency, col('currency'), timeZone),
    displayValue(entry.processedRecords ?? totals.processedRecords, col('processedRecords'), timeZone),
    displayValue(entry.grossEarnings, col('grossEarnings'), timeZone),
    displayValue(entry.deductions, col('deductions'), timeZone),
    displayValue(entry.netPay, col('netPay'), timeZone),
  ]);
}

export function reportExportSchema(section: string, reportId: string): ReportExportSchema {
  const schema = REPORT_EXPORT_SCHEMAS[section]?.[reportId];
  if (!schema) throw new BadRequestException('This report is not available for export');
  return schema;
}

export function createReportExportTable(section: string, reportId: string, data: Record<string, unknown>, timeZoneInput: string): SpreadsheetTable {
  const schema = reportExportSchema(section, reportId);
  const timeZone = validTimeZone(timeZoneInput);
  const value = selectedData(data, schema.dataKey);
  let rows: ReportExportCell[][];
  if (schema.mode === 'records') {
    if (!Array.isArray(value)) throw new BadRequestException('Report records are unavailable for export.');
    rows = value.map((item) => schema.columns.map((column) => displayValue(getPath(item, column.key), column, timeZone)));
  } else if (schema.mode === 'metrics') rows = metricRows(value, schema.metricKeys, schema.metricLabel, timeZone);
  else if (schema.mode === 'leave-balances') rows = leaveBalanceRows(value, timeZone);
  else rows = payrollTotalRows(value, timeZone);
  const headers = schema.mode === 'metrics' ? ['Metric', 'Value'] : schema.columns.map((column) => column.label);
  if (rows.some((row) => row.length !== headers.length)) throw new BadRequestException('The report data does not match its export column definition.');
  return { headers, rows };
}

const OVERVIEW_METRICS: Record<string, string[]> = {
  workforce: ['total', 'active', 'inactive', 'joiners'],
  attendance: ['totalRecords', 'present', 'absent', 'late', 'attendancePercent'],
  leave: ['total', 'onLeaveToday'],
  payroll: ['totalRecords'],
  recruitment: ['openJobs', 'openPositions', 'closedJobs', 'applicants', 'interviews'],
  documents: ['requiredItems'],
  vendors: ['total'],
  projects: ['projects', 'tasks', 'completedTasks', 'overdueTasks', 'completionRate'],
  assets: ['total'],
  helpdesk: ['total', 'averageResolutionHours'],
  training: ['programs', 'activePrograms', 'totalEnrollments', 'completed', 'completionRate'],
  onboarding: ['total', 'completed', 'pendingTasks', 'completionRate'],
  offboarding: ['total', 'completed', 'pendingTasks'],
  engagement: ['total'],
};

export function createOverviewExportTable(data: Record<string, unknown>): SpreadsheetTable {
  const sections = asRecord(data.sections);
  if (!sections) throw new BadRequestException('Overview data is unavailable for export.');
  const rows: ReportExportCell[][] = [];
  for (const [section, keys] of Object.entries(OVERVIEW_METRICS)) {
    const sectionData = asRecord(sections[section]);
    if (!sectionData) continue;
    for (const key of keys) {
      const value = sectionData[key];
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
      rows.push([section, key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase()), value, '—']);
    }
    if (section === 'payroll') {
      const totals = asRecord(sectionData.totals);
      const currencies = Array.isArray(totals?.byCurrency) ? totals.byCurrency : [];
      for (const entry of currencies) {
        const currency = asRecord(entry);
        if (!currency) continue;
        for (const key of ['grossEarnings', 'deductions', 'netPay']) {
          const value = displayValue(currency[key], col(key), 'UTC');
          if (value === '—') continue;
          rows.push([section, key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase()), value, displayValue(currency.currency, col('currency'), 'UTC')]);
        }
      }
    }
  }
  if (!rows.length) throw new BadRequestException('No overview metrics are available for export.');
  return { headers: ['Section', 'Metric', 'Value', 'Currency'], rows };
}

const PERSONAL_COLUMNS: ReportExportColumn[] = [
  col('section', 'Section'), col('recordType', 'Record Type'), col('date', 'Date', 'date'), col('endDate', 'End Date', 'date'),
  col('status', 'Status'), col('type', 'Type'), col('count', 'Count'), col('metric', 'Metric'), col('value', 'Value'),
  col('checkInAt', 'Punch In', 'punch'), col('checkOutAt', 'Punch Out', 'punch'), col('actualWorkMinutes', 'Working Hours', 'duration'),
  col('lateMinutes', 'Late Minutes'), col('invalidRecord', 'Invalid Record'), col('days', 'Days Requested'),
  col('availableDays', 'Available Days'), col('usedDays', 'Used Days'), col('documentType', 'Document Type'),
  col('periodStart', 'Period Start', 'date'), col('periodEnd', 'Period End', 'date'),
  col('grossEarnings', 'Gross Earnings'), col('netPay', 'Net Pay'), col('currency', 'Currency'),
];

export function createPersonalExportTable(data: Record<string, unknown>, timeZoneInput: string): SpreadsheetTable {
  const timeZone = validTimeZone(timeZoneInput);
  const rows: ReportExportCell[][] = [];
  const add = (section: string, recordType: string, values: Record<string, unknown>) => rows.push(PERSONAL_COLUMNS.map((column) => {
    if (column.key === 'section') return section;
    if (column.key === 'recordType') return recordType;
    return displayValue(values[column.key], column, timeZone);
  }));
  const attendance = asRecord(data.attendance);
  if (attendance) {
    for (const key of ['total', 'present', 'absent', 'late', 'percent']) add('Attendance', 'Summary', { metric: key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase()), value: attendance[key] });
    for (const item of Array.isArray(attendance.history) ? attendance.history : []) {
      const row = asRecord(item); if (row) add('Attendance', 'Daily Record', row);
    }
  }
  const leave = asRecord(data.leave);
  if (leave) {
    for (const item of Array.isArray(leave.byStatus) ? leave.byStatus : []) {
      const row = asRecord(item); if (row) add('Leave', 'Request Status', { type: 'Request Status', ...row });
    }
    for (const item of Array.isArray(leave.requests) ? leave.requests : []) {
      const row = asRecord(item); if (row) add('Leave', 'Request', { date: row.startDate, endDate: row.endDate, status: row.status, type: row.type, days: row.days });
    }
    for (const item of Array.isArray(leave.balances) ? leave.balances : []) {
      const row = asRecord(item); if (row) add('Leave', 'Balance', { type: row.type, availableDays: row.availableDays, usedDays: row.usedDays });
    }
  }
  const documents = asRecord(data.documents);
  if (documents) {
    for (const key of ['hasRequirements', 'required', 'approved', 'percent']) add('Documents', 'Summary', { metric: key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase()), value: documents[key] });
    for (const item of Array.isArray(documents.statuses) ? documents.statuses : []) {
      const row = asRecord(item); if (row) add('Documents', 'Status', { documentType: row.type, status: row.status });
    }
  }
  for (const item of Array.isArray(data.payroll) ? data.payroll : []) {
    const row = asRecord(item); const period = asRecord(row?.period);
    if (row) add('Payroll', 'Finalized Record', { ...row, periodStart: period?.startDate, periodEnd: period?.endDate });
  }
  return { headers: PERSONAL_COLUMNS.map((column) => column.label), rows };
}

const PLATFORM_COLUMNS: ReportExportColumn[] = [
  col('section', 'Section'), col('organization', 'Organization'), col('plan', 'Plan'), col('month', 'Month'),
  col('status', 'Status'), col('stage', 'Stage'), col('metric', 'Metric'), col('count', 'Count'), col('value', 'Value'),
];

export function createPlatformExportTable(data: Record<string, unknown>): SpreadsheetTable {
  const rows: ReportExportCell[][] = [];
  const add = (section: string, values: Record<string, unknown>) => rows.push(PLATFORM_COLUMNS.map((column) => column.key === 'section' ? section : displayValue(values[column.key], column, 'UTC')));
  const totals = asRecord(data.totals);
  if (totals) for (const key of ['organizations', 'registeredUsers', 'employees']) add('Platform totals', { metric: key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase()), value: totals[key] });
  const groups: Array<[string, string, string?]> = [
    ['organizationsByStatus', 'Organization status', 'status'], ['employeeDistribution', 'Employee distribution', 'organization'],
    ['organizationGrowth', 'Organization growth', 'month'], ['subscriptionsByPlan', 'Subscriptions by plan', 'plan'],
    ['attendanceByStatus', 'Attendance status', 'status'], ['leaveByStatus', 'Leave status', 'status'],
    ['recruitmentByStage', 'Recruitment stage', 'stage'], ['payrollPeriodsByStatus', 'Payroll period status', 'status'],
  ];
  for (const [key, label, dimension] of groups) {
    for (const item of Array.isArray(data[key]) ? data[key] as unknown[] : []) {
      const record = asRecord(item); if (!record) continue;
      const values: Record<string, unknown> = { count: record.count };
      if (dimension) values[dimension] = dimension === 'organization' ? record.organization : dimension === 'plan' ? record.plan : record[dimension];
      if (record.status !== undefined) values.status = record.status;
      if (record.stage !== undefined) values.stage = record.stage;
      add(label, values);
    }
  }
  return { headers: PLATFORM_COLUMNS.map((column) => column.label), rows };
}

export function reportExportDefinitionCount(): number {
  return Object.values(REPORT_EXPORT_SCHEMAS).reduce((total, entries) => total + Object.keys(entries).length, 0);
}
