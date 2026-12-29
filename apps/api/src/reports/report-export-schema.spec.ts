import { parseCsv, parseXlsx, renderCsv, renderXlsx } from '../common/tabular-files';
import { createPersonalExportTable, createPlatformExportTable, createReportExportTable, reportExportDefinitionCount, REPORT_EXPORT_SCHEMAS } from './report-export-schema';
import { ReportQueryDto } from './reports.dto';
import { validateSync } from 'class-validator';

describe('structured report export schemas', () => {
  it('registers a non-empty, unique explicit schema for every supported report export', () => {
    expect(reportExportDefinitionCount()).toBe(74);
    for (const reports of Object.values(REPORT_EXPORT_SCHEMAS)) {
      for (const schema of Object.values(reports)) {
        expect(schema.columns.length).toBeGreaterThan(0);
        expect(new Set(schema.columns.map((column) => column.label)).size).toBe(schema.columns.length);
        if (schema.mode === 'records') expect(new Set(schema.columns.map((column) => column.key)).size).toBe(schema.columns.length);
      }
    }
    for (const [section, reports] of Object.entries(REPORT_EXPORT_SCHEMAS)) {
      for (const reportId of Object.keys(reports)) {
        const query = Object.assign(new ReportQueryDto(), { section, reportId });
        expect(validateSync(query)).toEqual([]);
      }
    }
  });

  it('maps a structured fixture for each registered export without dropping its declared cells', () => {
    const sampleFor = (format?: string): unknown => format === 'people'
      ? [{ user: { firstName: 'Ada', lastName: 'Lovelace' } }]
      : format === 'task-summary' ? [{ status: 'COMPLETED' }]
        : format === 'date' || format === 'timestamp' || format === 'punch' ? new Date('2026-12-26T03:45:00.000Z')
          : format === 'duration' ? 60
            : false;
    const assignPath = (target: Record<string, unknown>, path: string, value: unknown) => {
      const parts = path.split('.');
      let cursor: Record<string, unknown> | unknown[] = target;
      parts.forEach((part, index) => {
        const last = index === parts.length - 1;
        const numeric = /^\d+$/.test(part);
        const key: string | number = numeric ? Number(part) : part;
        if (last) {
          if (Array.isArray(cursor) && typeof key === 'number') cursor[key] = value;
          else if (!Array.isArray(cursor)) cursor[String(key)] = value;
          return;
        }
        const nextIsArray = /^\d+$/.test(parts[index + 1]!);
        if (Array.isArray(cursor) && typeof key === 'number') {
          cursor[key] ??= nextIsArray ? [] : {};
          cursor = cursor[key] as Record<string, unknown> | unknown[];
        } else if (!Array.isArray(cursor)) {
          cursor[String(key)] ??= nextIsArray ? [] : {};
          cursor = cursor[String(key)] as Record<string, unknown> | unknown[];
        }
      });
    };

    for (const [section, definitions] of Object.entries(REPORT_EXPORT_SCHEMAS)) {
      for (const [reportId, schema] of Object.entries(definitions)) {
        const data: Record<string, unknown> = {};
        if (schema.mode === 'records') {
          const row: Record<string, unknown> = {};
          for (const column of schema.columns) assignPath(row, column.key, sampleFor(column.format));
          data[String(schema.dataKey)] = [row];
        } else if (schema.mode === 'metrics') {
          const keys = schema.metricKeys ?? ['value'];
          const metricData = Object.fromEntries(keys.map((key) => [key, 1]));
          if (Array.isArray(schema.dataKey)) for (const key of schema.dataKey) data[key] = 1;
          else data[schema.dataKey] = schema.metricKeys ? metricData : 1;
        } else if (schema.mode === 'leave-balances') {
          data[String(schema.dataKey)] = { availableDays: 2, usedDays: 1, pendingDays: 0, invalidBalances: 0, byLeaveType: [{ type: 'Annual', availableDays: 2, usedDays: 1, pendingDays: 0 }] };
        } else {
          data[String(schema.dataKey)] = { processedRecords: 1, byCurrency: [{ currency: 'INR', processedRecords: 1, grossEarnings: 100, deductions: 10, netPay: 90 }] };
        }
        const table = createReportExportTable(section, reportId, data, 'UTC');
        expect(table.rows.length).toBeGreaterThan(0);
        expect(table.rows.every((row) => row.length === table.headers.length)).toBe(true);
      }
    }
  });

  it('exports attendance as explicit columns with organization-local, time-only punches', () => {
    const table = createReportExportTable('attendance', 'daily-register', {
      history: [{
        date: new Date('2026-12-26T00:00:00.000Z'),
        employeeId: 'EMP-17', firstName: 'Anshika', lastName: 'Srivastava',
        department: 'Operations', designation: 'Associate', status: 'PRESENT', lateMinutes: 0,
        checkInAt: new Date('2026-12-26T03:45:00.000Z'), checkOutAt: new Date('2026-12-26T13:00:00.000Z'),
        actualWorkMinutes: 495, invalidRecord: false,
      }],
    }, 'Asia/Kolkata');

    expect(table.headers).toEqual(['Employee ID', 'First Name', 'Last Name', 'Department', 'Designation', 'Date', 'Status', 'Late Minutes', 'Punch In', 'Punch Out', 'Invalid Record', 'Working Hours']);
    expect(table.rows[0]).toEqual(['EMP-17', 'Anshika', 'Srivastava', 'Operations', 'Associate', '26 Dec 2026', 'PRESENT', 0, '09:15 AM', '06:30 PM', false, '8h 15m']);
    expect(table.rows[0]?.join(' ')).not.toContain('[object Object]');
  });

  it('preserves employee identity and renders missing optional cells without serializing nested objects', () => {
    const table = createReportExportTable('workforce', 'directory', {
      rows: [{ employeeId: 'EMP-1', firstName: 'Asha', lastName: 'Rao', department: 'People', designation: 'HR', hireDate: new Date('2026-01-04T00:00:00.000Z'), employmentType: 'FULL_TIME', employmentStatus: 'ACTIVE' }],
    }, 'UTC');
    expect(table.headers.slice(0, 5)).toEqual(['Employee ID', 'First Name', 'Last Name', 'Department', 'Designation']);
    expect(table.rows[0]?.slice(0, 5)).toEqual(['EMP-1', 'Asha', 'Rao', 'People', 'HR']);

    const absent = createReportExportTable('attendance', 'daily-register', { history: [{ date: new Date('2026-12-26T00:00:00Z'), checkInAt: null, checkOutAt: null }] }, 'UTC');
    expect(absent.rows[0]?.slice(8, 10)).toEqual(['—', '—']);
  });

  it('keeps the declared headers and no malformed rows for empty reports', () => {
    const table = createReportExportTable('attendance', 'daily-register', { history: [] }, 'UTC');
    expect(table.headers).toHaveLength(12);
    expect(table.rows).toEqual([]);
    expect(parseCsv(renderCsv(table).toString('utf8'))).toEqual({ headers: table.headers, rows: [] });
    expect(parseXlsx(renderXlsx(table))).toEqual({ headers: table.headers, rows: [] });
  });

  it('keeps numbers and booleans as native XLSX cells and writes structured CSV columns', () => {
    const table = { headers: ['Report', 'Count', 'Enabled'], rows: [['Status Summary', 0, false] as (string | number | boolean)[]] };
    const xlsx = parseXlsx(renderXlsx(table));
    expect(xlsx.headers).toEqual(table.headers);
    expect(xlsx.rows).toEqual([['Status Summary', '0', 'FALSE']]);

    const csv = parseCsv(renderCsv({ headers: table.headers, rows: table.rows.map((row) => row.map((cell) => String(cell))) }).toString('utf8'));
    expect(csv.headers).toEqual(table.headers);
    expect(csv.rows).toEqual([['Status Summary', '0', 'false']]);
  });

  it('uses explicit nested field paths and never emits object serialization', () => {
    const table = createReportExportTable('recruitment', 'application-register', {
      applicationRows: [{ referenceNumber: 'APP-11', jobOpening: { title: 'Engineer' }, stage: 'SCREENING', source: null, appliedAt: new Date('2026-12-20T06:05:00.000Z') }],
    }, 'Asia/Kolkata');
    expect(table.headers).toEqual(['Application Reference', 'Stage', 'Applied At', 'Source', 'Job Opening']);
    expect(table.rows[0]).toEqual(['APP-11', 'SCREENING', '20 Dec 2026, 11:35 AM', '—', 'Engineer']);
    expect(JSON.stringify(table)).not.toContain('[object Object]');
  });

  it('keeps existing personal and platform summary exports in explicit tabular schemas', () => {
    const personal = createPersonalExportTable({
      attendance: { total: 1, present: 1, absent: 0, late: 0, percent: 100, history: [{ date: new Date('2026-12-26T00:00:00Z'), status: 'PRESENT', checkInAt: new Date('2026-12-26T03:45:00Z'), checkOutAt: null, actualWorkMinutes: null, lateMinutes: 0, invalidRecord: false }] },
      leave: { byStatus: [{ status: 'APPROVED', count: 1 }], requests: [{ startDate: new Date('2026-12-26T00:00:00Z'), endDate: new Date('2026-12-26T00:00:00Z'), status: 'APPROVED', days: 1, type: 'Annual' }], balances: [{ type: 'Annual', availableDays: 4, usedDays: 1 }] },
      documents: { hasRequirements: true, required: 1, approved: 1, percent: 100, statuses: [{ type: 'Identity', status: 'APPROVED' }] },
      payroll: [{ currency: 'INR', grossEarnings: 10000, netPay: 9000, period: { startDate: new Date('2026-12-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } }],
    }, 'Asia/Kolkata');
    expect(personal.headers).toContain('Punch In');
    expect(personal.headers).toContain('Gross Earnings');
    expect(personal.rows.some((row) => row.includes('09:15 AM'))).toBe(true);
    expect(personal.rows.every((row) => row.length === personal.headers.length)).toBe(true);
    expect(JSON.stringify(personal)).not.toContain('[object Object]');

    const platform = createPlatformExportTable({
      totals: { organizations: 2, registeredUsers: 5, employees: 3 },
      organizationsByStatus: [{ status: 'ACTIVE', count: 2 }],
      employeeDistribution: [{ organizationId: 'internal-id', organization: 'Example Org', count: 3 }],
      organizationGrowth: [{ month: '2026-12', count: 1 }],
      subscriptionsByPlan: [{ plan: 'Standard', status: 'ACTIVE', count: 2 }],
      attendanceByStatus: [], leaveByStatus: [], recruitmentByStage: [], payrollPeriodsByStatus: [],
    });
    expect(platform.headers).toEqual(['Section', 'Organization', 'Plan', 'Month', 'Status', 'Stage', 'Metric', 'Count', 'Value']);
    expect(platform.rows.some((row) => row.includes('Example Org'))).toBe(true);
    expect(JSON.stringify(platform)).not.toContain('internal-id');
    expect(platform.rows.every((row) => row.length === platform.headers.length)).toBe(true);
  });
});
