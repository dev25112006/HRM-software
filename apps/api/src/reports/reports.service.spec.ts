import { ForbiddenException } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from '../auth/crypto';
import { parseCsv, parseXlsx } from '../common/tabular-files';

const actor: JwtPayload = { sub: 'user-own', email: 'employee@example.test', orgId: 'org-own', role: 'employee', permissions: [], iat: 1, exp: 9999999999 };

describe('ReportsService access boundaries', () => {
  const prisma = {
    tenantSubscription: { findUnique: jest.fn().mockResolvedValue(null) },
    organization: { findFirst: jest.fn().mockResolvedValue({ name: 'Example Org' }), findUnique: jest.fn().mockResolvedValue({ id: 'org-own', name: 'Example Org', settings: {} }) },
    organizationMembership: { findFirst: jest.fn() },
    employeeProfile: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), count: jest.fn(), groupBy: jest.fn(), aggregate: jest.fn().mockResolvedValue({ _min: { hireDate: null } }) },
    employmentRecord: { count: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
    employeeLifecycleCase: { count: jest.fn(), groupBy: jest.fn(), findMany: jest.fn() },
    employeeLifecycleTask: { count: jest.fn(), groupBy: jest.fn() },
    department: { findMany: jest.fn() },
    designation: { findMany: jest.fn() },
    attendanceRecord: { groupBy: jest.fn(), findMany: jest.fn() },
    leaveApplication: { groupBy: jest.fn(), findMany: jest.fn() },
    leaveBalance: { findMany: jest.fn(), aggregate: jest.fn().mockResolvedValue({ _sum: { balance: 0 } }) },
    employeeDocument: { findMany: jest.fn() },
    documentRequirement: { findMany: jest.fn() },
    payrollRecord: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn() },
    payrollPeriod: { groupBy: jest.fn(), findMany: jest.fn() },
    $queryRaw: jest.fn(),
    vendor: { count: jest.fn(), groupBy: jest.fn(), findMany: jest.fn() },
    vendorPurchase: { count: jest.fn(), aggregate: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
    hrAsset: { groupBy: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) },
    hrAssetAssignment: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
    engagementPost: { groupBy: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) },
  };
  let service: ReportsService;
  const branding = { resolve: jest.fn().mockResolvedValue({ organizationId: 'org-own', name: 'Example Org', addressLines: ['1 Example Road'], email: 'hr@example.test' }) };
  const attendanceSummary = { summarizeRange: jest.fn().mockResolvedValue([]) };
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.tenantSubscription.findUnique.mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: null, plan: { isActive: true, entitlements: { modules: ['employees', 'attendance', 'leave', 'payroll', 'recruitment', 'documents', 'vendors', 'projects', 'asset-management', 'employee-helpdesk', 'training-development', 'onboarding-offboarding'] } } });
    service = new ReportsService(prisma as unknown as PrismaService, branding as never, attendanceSummary as never);
  });

  it('denies management reports to employees before aggregation', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'employee', permissions: [{ permission: { key: 'employees.view' } }] } });
    await expect(service.workforce(actor, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.employeeProfile.count).not.toHaveBeenCalled();
  });

  it('qualifies ticket timestamps in the helpdesk resolution query', async () => {
    const rawQuery = jest.fn().mockResolvedValue([{ averageHours: null }]);
    Object.assign(prisma, {
      supportTicket: {
        count: jest.fn().mockResolvedValue(0),
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $queryRaw: rawQuery,
    });

    await service.helpdesk({ ...actor, role: 'org_admin' }, { page: 1, limit: 25 } as never);

    const query = rawQuery.mock.calls[0]?.[0] as { sql?: string; strings?: string[] };
    expect(query.sql ?? query.strings?.join('')).toContain('st."resolvedAt" - st."createdAt"');
  });

  it('denies employee access to organization filter choices', async () => {
    await expect(service.filterOptions(actor, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.department.findMany).not.toHaveBeenCalled();
  });

  it('loads report filter choices only from the active organization and selected department', async () => {
    prisma.department.findMany.mockResolvedValue([{ id: 'department-own', name: 'Engineering' }]);
    prisma.designation.findMany.mockResolvedValue([{ id: 'designation-own', name: 'Developer' }]);
    prisma.employeeProfile.aggregate.mockResolvedValue({ _min: { hireDate: new Date('2020-01-01T00:00:00.000Z') } });
    const result = await service.filterOptions({ ...actor, role: 'hr_manager', permissions: ['leave.view'] }, { departmentId: 'department-own' } as never);
    expect(prisma.department.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-own' }) }));
    expect(prisma.designation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-own', departmentId: 'department-own' }) }));
    expect(result.years).toContain(2020);
    expect(result.weekStartsOn).toBe('monday');
  });

  it('minimizes workforce report identity fields and keeps breakdowns human-readable', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] } });
    prisma.employeeProfile.count.mockResolvedValue(1);
    prisma.employeeProfile.groupBy.mockImplementation(async (args: { by?: string[] }) => args.by?.[0] === 'employmentStatus'
      ? [{ employmentStatus: 'ACTIVE', _count: { _all: 1 } }]
      : args.by?.[0] === 'departmentId' ? [{ departmentId: 'department-secret', _count: { _all: 1 } }]
        : args.by?.[0] === 'designationId' ? [{ designationId: 'designation-secret', _count: { _all: 1 } }] : []);
    prisma.employeeProfile.findMany.mockResolvedValue([{ employeeId: 'EMP-1', hireDate: new Date('2026-01-04T00:00:00.000Z'), user: { firstName: 'Asha', lastName: 'Rao' }, department: { name: 'People' }, designation: { name: 'HR' } }]);
    prisma.department.findMany.mockResolvedValue([{ id: 'department-secret', name: 'People' }]);
    prisma.designation.findMany.mockResolvedValue([{ id: 'designation-secret', name: 'HR' }]);
    prisma.employmentRecord.count.mockResolvedValue(0);

    const result = await service.workforce({ ...actor, role: 'org_admin' }, { page: 1, limit: 25 } as never);

    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ user: { select: { firstName: true, lastName: true } } }) }));
    expect(JSON.stringify(result)).not.toContain('private@example.test');
    expect(JSON.stringify(result)).not.toContain('department-secret');
    expect(JSON.stringify(result)).not.toContain('designation-secret');
    expect(result.byDepartment).toEqual([{ name: 'People', count: 1 }]);
    expect(result.rows[0]).toMatchObject({ employeeId: 'EMP-1', firstName: 'Asha', lastName: 'Rao', department: 'People', designation: 'HR' });
    expect(result.rows[0]).not.toHaveProperty('employeeName');
  });

  it('returns tenant-scoped offboarding cases and clearance counts with separate employee names', async () => {
    prisma.employeeLifecycleCase.groupBy.mockResolvedValue([{ status: 'IN_PROGRESS', _count: { _all: 1 } }]);
    prisma.employeeLifecycleCase.findMany.mockResolvedValue([{ title: 'Exit checklist', status: 'IN_PROGRESS', separationType: 'RESIGNATION', effectiveDate: new Date('2026-12-20T00:00:00.000Z'), lastWorkingDate: new Date('2026-12-31T00:00:00.000Z'), completedAt: null, employeeProfile: { employeeId: 'EMP-1', department: { name: 'People' }, designation: { name: 'HR' }, user: { firstName: 'Asha', lastName: 'Rao' } }, tasks: [{ status: 'TODO' }] }]);
    prisma.employeeLifecycleTask.count.mockResolvedValue(1);
    prisma.employeeLifecycleTask.groupBy.mockResolvedValue([{ status: 'TODO', _count: { _all: 1 } }]);
    prisma.employmentRecord.groupBy.mockResolvedValue([{ effectiveTo: new Date('2026-12-31T00:00:00.000Z'), _count: { _all: 1 } }]);
    prisma.employeeProfile.findMany.mockResolvedValue([{ employeeId: 'EMP-1', employmentStatus: 'RESIGNED', hireDate: new Date('2020-01-01T00:00:00.000Z'), user: { firstName: 'Asha', lastName: 'Rao' }, department: { name: 'People' }, designation: { name: 'HR' }, profileDetails: { exitDate: new Date('2026-12-31T00:00:00.000Z') } }]);

    const result = await service.offboarding({ ...actor, role: 'org_admin' }, { page: 1, limit: 25, from: '2026-12-01', to: '2026-12-31' } as never);

    expect(prisma.employeeLifecycleCase.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-own', type: 'OFFBOARDING' }) }));
    expect(prisma.employmentRecord.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-own' }) }));
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-own', profileDetails: { is: { exitDate: expect.any(Object) } } }) }));
    expect(result.rows[0]).toMatchObject({ employeeId: 'EMP-1', firstName: 'Asha', lastName: 'Rao', department: 'People', designation: 'HR', requiredTaskCount: 1, completedTaskCount: 0 });
    expect(result.separationRows[0]).toMatchObject({ employeeId: 'EMP-1', employmentStatus: 'RESIGNED', firstName: 'Asha', lastName: 'Rao', department: 'People', designation: 'HR', exitDate: new Date('2026-12-31T00:00:00.000Z') });
    expect(result.separationsByMonth).toEqual([{ month: '2026-12', count: 1 }]);
  });

  it('returns tenant-scoped engagement communication summaries without exposing post content', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['employee-engagement'] }, plan: { isActive: true, entitlements: null } });
    prisma.organization.findFirst.mockResolvedValue({ settings: { timezone: 'Asia/Kolkata' } } as never);
    prisma.engagementPost.groupBy.mockImplementation(async (args: { by?: string[] }) => args.by?.[0] === 'status'
      ? [{ status: 'PUBLISHED', _count: { _all: 1 } }]
      : args.by?.[0] === 'type' ? [{ type: 'ANNOUNCEMENT', _count: { _all: 1 } }]
        : [{ audienceType: 'ALL_EMPLOYEES', _count: { _all: 1 } }]);
    prisma.engagementPost.findMany.mockResolvedValue([{ title: 'Quarterly update', type: 'ANNOUNCEMENT', status: 'PUBLISHED', audienceType: 'ALL_EMPLOYEES', publishAt: new Date('2026-12-26T09:00:00Z'), expiresAt: null, createdAt: new Date('2026-12-26T09:00:00Z'), updatedAt: new Date('2026-12-26T09:00:00Z'), createdBy: { firstName: 'Asha', lastName: 'Rao' } }]);
    prisma.$queryRaw.mockResolvedValue([{ month: '2026-12', count: 1n }]);

    const result = await service.engagement({ ...actor, role: 'org_admin' }, { page: 1, limit: 25, from: '2026-12-26', to: '2026-12-26' } as never);

    expect(prisma.engagementPost.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-own', deletedAt: null, createdAt: { gte: new Date('2026-12-25T18:30:00.000Z'), lte: new Date('2026-12-26T18:29:59.999Z') } }) }));
    expect(result.rows[0]).toMatchObject({ title: 'Quarterly update', createdByFirstName: 'Asha', createdByLastName: 'Rao' });
    expect(result.rows[0]).not.toHaveProperty('content');
    await expect(service.engagement(actor, {} as never)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each(['csv', 'xlsx', 'pdf'] as const)('exports attendance as structured date-only and punch-time columns in %s', async (format) => {
    prisma.organization.findFirst.mockResolvedValue({ name: 'Example Org', settings: { timezone: 'Asia/Kolkata' } });
    attendanceSummary.summarizeRange.mockResolvedValue([{ date: '2026-12-26', classifications: [{ eligible: true, status: 'PRESENT', attendanceStatus: 'PRESENT', employeeId: 'EMP-1', firstName: 'Asha', lastName: 'Rao', departmentName: 'People', designationName: 'HR', lateMinutes: 0, checkInAt: new Date('2026-12-26T03:45:00.000Z'), checkOutAt: new Date('2026-12-26T13:00:00.000Z'), productiveMinutes: 555, invalidRecord: false }], summary: { invalidRecords: 0 } }]);

    const result = await service.exportReport({ ...actor, role: 'org_admin' }, 'attendance', { reportId: 'daily-register', from: '2026-12-26', to: '2026-12-26' } as never, format);
    expect(result.filename).toMatch(new RegExp(`\\.${format}$`));
    if (format === 'csv') {
      const table = parseCsv(result.body.toString('utf8'));
      expect(table.headers).toEqual(['Employee ID', 'First Name', 'Last Name', 'Department', 'Designation', 'Date', 'Status', 'Late Minutes', 'Punch In', 'Punch Out', 'Invalid Record', 'Working Hours']);
      expect(table.rows).toHaveLength(1);
      expect(table.rows[0]).toEqual(['EMP-1', 'Asha', 'Rao', 'People', 'HR', '26 Dec 2026', 'PRESENT', '0', '09:15 AM', '06:30 PM', 'false', '9h 15m']);
    } else if (format === 'xlsx') {
      const table = parseXlsx(result.body);
      expect(table.headers).toEqual(['Employee ID', 'First Name', 'Last Name', 'Department', 'Designation', 'Date', 'Status', 'Late Minutes', 'Punch In', 'Punch Out', 'Invalid Record', 'Working Hours']);
      expect(table.rows).toHaveLength(1);
      expect(table.rows[0]).toEqual(['EMP-1', 'Asha', 'Rao', 'People', 'HR', '26 Dec 2026', 'PRESENT', '0', '09:15 AM', '06:30 PM', 'FALSE', '9h 15m']);
    } else {
      const pdf = result.body.toString('latin1');
      expect(pdf).toContain('/MediaBox [0 0 842 595]');
      expect(pdf).toContain('Employee ID');
      expect(pdf).toContain('First Name');
      expect(pdf).toContain('Punch In');
      expect(pdf).toContain('Punch Out');
      expect(pdf).toContain('09:15 AM');
      expect(pdf).toContain('06:30 PM');
      expect(pdf).not.toContain('[object Object]');
    }
  });

  it('keeps finalized payroll report totals separate by currency instead of summing incomparable amounts', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] } });
    prisma.payrollPeriod.groupBy.mockResolvedValue([]);
    prisma.payrollRecord.groupBy.mockImplementation(async (args: { by?: string[] }) => args.by?.[0] === 'currency'
      ? [
        { currency: 'INR', _count: { _all: 1 }, _sum: { grossEarnings: 10000, totalDeductions: 1000, netPay: 9000 } },
        { currency: 'USD', _count: { _all: 1 }, _sum: { grossEarnings: 500, totalDeductions: 50, netPay: 450 } },
      ]
      : [
        { payrollPeriodId: 'period-1', currency: 'INR', _count: { _all: 1 }, _sum: { grossEarnings: 10000, netPay: 9000 } },
        { payrollPeriodId: 'period-1', currency: 'USD', _count: { _all: 1 }, _sum: { grossEarnings: 500, netPay: 450 } },
      ]);
    prisma.payrollPeriod.findMany.mockResolvedValue([{ id: 'period-1', startDate: new Date('2026-01-01T00:00:00Z') }]);
    prisma.$queryRaw.mockResolvedValue([
      { department: 'People', currency: 'INR', count: 1n, grossEarnings: 10000, deductions: 1000, netPay: 9000 },
      { department: 'People', currency: 'USD', count: 1n, grossEarnings: 500, deductions: 50, netPay: 450 },
    ]);
    prisma.payrollRecord.findMany.mockResolvedValue([{
      currency: 'INR', monthlyBaseSalary: 20000, grossEarnings: 30000, totalDeductions: 3700, netPay: 26300, unpaidDays: 0,
      calculationDetails: { statutory: { employeeContributions: { PF: 2000, ESI: 0, PT: 200, TDS: 1500 }, employerContributions: { PF: 2000, ESI: 0, PT: 0, TDS: 0 }, ruleVersions: { PF: { id: 'rule-test-pf' } }, calculation: { roundedTo: '0.01' } } },
      payrollPeriod: { startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-01-31T00:00:00Z') },
      employeeProfile: { employeeId: 'EMP-TEST-1', user: { firstName: 'Test', lastName: 'Employee' }, department: { name: 'QA' }, designation: { name: 'Tester' } },
    }]);

    const result = await service.payroll({ ...actor, role: 'org_admin' }, { page: 1, limit: 25 } as never);

    expect(result.totals.processedRecords).toBe(2);
    expect(result.totals.byCurrency).toEqual([
      { currency: 'INR', processedRecords: 1, grossEarnings: 10000, deductions: 1000, netPay: 9000 },
      { currency: 'USD', processedRecords: 1, grossEarnings: 500, deductions: 50, netPay: 450 },
    ]);
    expect(result.totals).not.toHaveProperty('grossEarnings');
    expect(result.byMonth.map((row) => row.currency)).toEqual(['INR', 'USD']);
    expect(result.byDepartment.map((row) => row.currency)).toEqual(['INR', 'USD']);
    expect(result.rows[0]?.statutoryBreakdown).toMatchObject({ employeeContributions: { PF: 2000, TDS: 1500 }, employerContributions: { PF: 2000 }, ruleVersions: { PF: { id: 'rule-test-pf' } } });
  });

  it('blocks payroll report endpoints when a Professional plan lacks payroll entitlement', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: null, plan: { isActive: true, entitlements: { modules: ['employees', 'attendance', 'leave'] } } });
    await expect(service.payroll({ ...actor, role: 'org_admin' }, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.payrollRecord.findMany).not.toHaveBeenCalled();
  });

  it('blocks report generation for an expired subscription regardless of org-admin permissions', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ status: 'TRIAL', endsAt: null, trialEndsAt: new Date('2020-01-01T00:00:00.000Z'), entitlements: null, plan: { isActive: true, entitlements: { modules: ['employees'] } } });
    await expect(service.workforce({ ...actor, role: 'org_admin' }, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.employeeProfile.count).not.toHaveBeenCalled();
  });

  it.each(['projects', 'assets', 'helpdesk', 'training', 'onboarding'] as const)('denies employee access to the %s organization report before querying data', async (section) => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'employee', permissions: [] } });
    await expect(service[section](actor, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not allow employee users to open organization overview', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'employee', permissions: [] } });
    await expect(service.overview(actor, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires reports.view to open organization overview for non-admin roles', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'employees.view' } }] } });
    await expect(service.overview({ ...actor, role: 'hr_manager', permissions: ['employees.view'] }, {})).rejects.toThrow('Missing reports.view permission');
  });

  it('allows an organization owner/admin to open tenant reports without granting reports.view to other roles', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] } });
    const section = jest.spyOn(service as any, 'section').mockResolvedValue({});
    await expect(service.overview({ ...actor, role: 'org_admin', permissions: [] }, {})).resolves.toMatchObject({ scope: 'organization' });
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'employee', permissions: [] } });
    await expect(service.overview({ ...actor, role: 'employee', permissions: [] }, {})).rejects.toBeInstanceOf(ForbiddenException);
    section.mockRestore();
  });

  it('hides categories from the overview when the tenant plan does not include that module', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [] } });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ entitlements: null, plan: { entitlements: { modules: ['reports', 'advanced-analytics'] } } });
    const result = await service.overview({ ...actor, role: 'hr_manager', permissions: ['reports.view', 'projects.view'] }, {});
    expect(result.sections).not.toHaveProperty('projects');
  });

  it('serves a basic overview without invoking advanced overview sections', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'reports.view' } }, { permission: { key: 'employees.view' } }] } });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['employees', 'attendance', 'leave', 'reports'] }, plan: { key: 'professional', isActive: true, entitlements: null } });
    prisma.employeeProfile.count.mockResolvedValue(0);
    prisma.employeeProfile.groupBy.mockResolvedValue([]);
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    prisma.employmentRecord.count.mockResolvedValue(0);
    const result = await service.basicOverview({ ...actor, role: 'hr_manager', permissions: ['reports.view', 'employees.view'] }, {});
    expect(Object.keys(result.sections)).toEqual(['workforce']);
    expect(result.sections).not.toHaveProperty('payroll');
    expect(result.sections).not.toHaveProperty('recruitment');
  });

  it('serves only permission-authorized report sections within the active organization', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [
      { permission: { key: 'reports.view' } }, { permission: { key: 'employees.view' } },
    ] } });
    prisma.employeeProfile.count.mockResolvedValue(0);
    prisma.employeeProfile.groupBy.mockResolvedValue([]);
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    prisma.department.findMany.mockResolvedValue([]);
    prisma.designation.findMany.mockResolvedValue([]);
    prisma.employmentRecord.count.mockResolvedValue(0);

    const result = await service.overview({ ...actor, role: 'hr_manager', permissions: ['reports.view', 'employees.view'] }, { organizationId: 'org-other' } as never);

    expect(result.scope).toBe('organization');
    expect(result).not.toHaveProperty('organizationId');
    expect(Object.keys(result.sections)).toEqual(['workforce']);
    expect(prisma.employeeProfile.count).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-own' }) }));
  });

  it('keeps organization report queries bound to the active membership despite a foreign organizationId filter', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'employees.view' } }] } });
    prisma.employeeProfile.count.mockResolvedValue(0);
    prisma.employeeProfile.groupBy.mockResolvedValue([]);
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    prisma.department.findMany.mockResolvedValue([]);
    prisma.designation.findMany.mockResolvedValue([]);
    prisma.employmentRecord.count.mockResolvedValue(0);
    await service.workforce({ ...actor, role: 'hr_manager', permissions: ['employees.view'] }, { organizationId: 'org-other' } as never);
    expect(prisma.employeeProfile.count).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-own' }) }));
    expect(prisma.employeeProfile.count).not.toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-other' }) }));
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-own' }), take: 8 }));
  });

  it('omits internal tenant UUIDs and employee email addresses from customer overview exports', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({
      status: 'ACTIVE', endsAt: null, trialEndsAt: null,
      entitlements: { modules: ['employees'] },
      plan: { isActive: true, entitlements: { modules: ['employees'] } },
    });
    prisma.employeeProfile.count.mockResolvedValue(1);
    prisma.employeeProfile.groupBy.mockResolvedValue([]);
    prisma.employeeProfile.findMany.mockResolvedValue([{ employeeId: 'EMP-1', hireDate: new Date('2026-01-04T00:00:00.000Z'), user: { firstName: 'Asha', lastName: 'Rao', email: 'asha@example.test' }, department: { name: 'People' }, designation: { name: 'HR' } }]);
    prisma.department.findMany.mockResolvedValue([]);
    prisma.designation.findMany.mockResolvedValue([]);
    prisma.employmentRecord.count.mockResolvedValue(0);
    const result = await service.exportReport(
      { ...actor, role: 'hr_manager', permissions: ['reports.view', 'employees.view'] },
      'overview',
      {} as never,
      'csv',
    );
    const csv = result.body.toString('utf8');
    expect(csv).toContain('Section');
    expect(csv).not.toContain('org-own');
    expect(csv).not.toContain('asha@example.test');
  });

  it('counts pending onboarding tasks through the scoped case relation without a preceding case-id query', async () => {
    prisma.employeeLifecycleCase.count.mockResolvedValue(0);
    prisma.employeeLifecycleCase.groupBy.mockResolvedValue([]);
    prisma.employeeLifecycleCase.findMany.mockResolvedValue([]);
    prisma.employeeLifecycleTask.count.mockResolvedValue(0);
    prisma.employeeLifecycleTask.groupBy.mockResolvedValue([]);

    await service.onboarding({ ...actor, role: 'org_admin' }, { page: 1, limit: 25 } as never);

    expect(prisma.employeeLifecycleCase.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.employeeLifecycleTask.count).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-own', lifecycleCase: { is: expect.objectContaining({ organizationId: 'org-own' }) } }),
    }));
  });

  it('returns only this organization’s valid vendor purchases for the selected dates', async () => {
    prisma.vendor.count.mockResolvedValue(0);
    prisma.vendor.groupBy.mockResolvedValue([]);
    prisma.vendor.findMany.mockResolvedValue([]);
    prisma.vendorPurchase.count.mockResolvedValue(2);
    prisma.vendorPurchase.aggregate.mockResolvedValue({ _sum: { totalAmount: 125.5 } });
    prisma.vendorPurchase.groupBy.mockResolvedValue([{ vendorId: 'vendor-own', _count: { _all: 2 }, _sum: { totalAmount: 125.5 } }]);
    const result = await service.vendors({ ...actor, role: 'org_admin' }, { page: 1, limit: 25, from: '2026-01-01', to: '2026-01-31' } as never);
    expect(prisma.vendorPurchase.count).not.toHaveBeenCalled();
    expect(prisma.vendorPurchase.aggregate).not.toHaveBeenCalled();
    expect(result.purchases).toEqual({ count: 2, totalAmount: 125.5 });
  });

  it('denies platform aggregates to a non-platform session before querying organizations', async () => {
    const platformQuery = jest.fn();
    (prisma as unknown as { $queryRaw: jest.Mock }).$queryRaw = platformQuery;
    await expect(service.platform(actor, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(platformQuery).not.toHaveBeenCalled();
  });

  it('uses the shared daily workforce classifications for attendance report totals', async () => {
    prisma.attendanceRecord.findMany.mockResolvedValue([]);
    attendanceSummary.summarizeRange.mockResolvedValue([{
      date: '2026-12-14',
      summary: { totalEmployees: 9, present: 3, late: 1, halfDay: 1, earlyLeave: 1, absent: 2, onLeave: 1, incomplete: 0, notScheduled: 0, future: 0, invalidRecords: 0, totalRecords: 8, totalProductiveMinutes: 2100 },
      classifications: [
        ...Array.from({ length: 3 }, (_, index) => ({ employeeProfileId: `p${index}`, employeeId: `EMP-${index}`, firstName: index === 0 ? 'Asha' : 'Team', lastName: 'Member', designationName: 'People Partner', departmentId: 'd1', departmentName: 'HR', status: 'PRESENT', attendanceStatus: 'PRESENT', eligible: true, productiveMinutes: 420, invalidRecord: false, checkInAt: new Date('2026-12-14T03:30:00.000Z'), checkOutAt: new Date('2026-12-14T12:00:00.000Z') })),
        { employeeProfileId: 'l', departmentId: 'd1', departmentName: 'HR', status: 'LATE', attendanceStatus: 'LATE', eligible: true, productiveMinutes: 420, invalidRecord: false },
        { employeeProfileId: 'h', departmentId: 'd1', departmentName: 'HR', status: 'HALF_DAY', attendanceStatus: 'HALF_DAY', eligible: true, productiveMinutes: 420, invalidRecord: false },
        { employeeProfileId: 'e', departmentId: 'd1', departmentName: 'HR', status: 'EARLY_LEAVE', attendanceStatus: 'EARLY_LEAVE', eligible: true, productiveMinutes: 420, invalidRecord: false },
        ...Array.from({ length: 2 }, (_, index) => ({ employeeProfileId: `a${index}`, departmentId: 'd1', departmentName: 'HR', status: 'ABSENT', eligible: true, productiveMinutes: null, invalidRecord: false })),
        { employeeProfileId: 'leave', departmentId: 'd1', departmentName: 'HR', status: 'APPROVED_LEAVE', eligible: true, productiveMinutes: null, invalidRecord: false },
      ],
    }] as never);
    const result = await service.attendance({ ...actor, role: 'org_admin' }, { from: '2026-12-14', to: '2026-12-14', page: 1, limit: 25 } as never);
    expect(attendanceSummary.summarizeRange).toHaveBeenCalledWith('org-own', '2026-12-14', '2026-12-14', { departmentId: undefined, designationId: undefined });
    expect(result).toMatchObject({ totalRecords: 9, present: 3, late: 1, halfDay: 1, earlyLeave: 1, absent: 2, attendancePercent: 67, attendanceRateNumeratorEmployeeDays: 6, attendancePercentDenominatorEmployeeDays: 9, trend: [{ date: '2026-12-14', count: 9 }], byStatus: expect.arrayContaining([{ status: 'HALF_DAY', count: 1 }, { status: 'EARLY_LEAVE', count: 1 }]), byDepartment: [{ department: 'HR', count: 9 }] });
    expect(result.trend[0]?.count).toBe(Object.values(result.byStatus).reduce((sum, item) => sum + item.count, 0));
    expect(result.history[0]).toMatchObject({ employeeId: 'EMP-0', firstName: 'Asha', lastName: 'Member', designation: 'People Partner', department: 'HR', checkInAt: new Date('2026-12-14T03:30:00.000Z') });

    const filtered = await service.attendance({ ...actor, role: 'org_admin' }, { from: '2026-12-14', to: '2026-12-14', status: 'PRESENT', page: 1, limit: 25 } as never);
    expect(filtered).toMatchObject({ totalRecords: 3, attendancePercent: 67, attendancePercentDenominatorEmployeeDays: 9, trend: [{ date: '2026-12-14', count: 3 }] });
  });

  it('uses organization calendar days for attendance timestamp filters and defaults', async () => {
    prisma.organization.findFirst.mockResolvedValue({ settings: { timezone: 'Asia/Kuala_Lumpur' } });
    attendanceSummary.summarizeRange.mockResolvedValue([]);
    await service.attendance({ ...actor, role: 'org_admin' }, { from: '2026-12-31T16:00:00.000Z', to: '2026-12-31T16:00:00.000Z', page: 1, limit: 25 } as never);
    expect(attendanceSummary.summarizeRange).toHaveBeenLastCalledWith('org-own', '2027-01-01', '2027-01-01', { departmentId: undefined, designationId: undefined });

    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T18:00:00.000Z'));
    try {
      await service.attendance({ ...actor, role: 'org_admin' }, { page: 1, limit: 25 } as never);
      expect(attendanceSummary.summarizeRange).toHaveBeenLastCalledWith('org-own', '2027-01-01', '2027-01-01', { departmentId: undefined, designationId: undefined });
    } finally {
      jest.useRealTimers();
    }
  });

  it('derives the personal profile from the session user and active organization', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'employee', permissions: [] } });
    prisma.employeeProfile.findFirst.mockResolvedValue({ id: 'profile-own' });
    attendanceSummary.summarizeRange.mockResolvedValue([{ summary: { totalEmployees: 4, present: 1, late: 1, absent: 2 } }] as never);
    prisma.leaveApplication.groupBy.mockResolvedValue([]);
    prisma.leaveApplication.findMany.mockResolvedValue([]);
    prisma.leaveBalance.findMany.mockResolvedValue([]);
    prisma.employeeDocument.findMany.mockResolvedValue([]);
    prisma.documentRequirement.findMany.mockResolvedValue([]);
    prisma.payrollRecord.findMany.mockResolvedValue([]);
    prisma.attendanceRecord.findMany.mockResolvedValue([{
      date: new Date('2026-12-09T00:00:00.000Z'),
      status: 'PRESENT',
      lateMinutes: 0,
      checkInAt: new Date('2026-12-09T08:00:00.000Z'),
      checkOutAt: new Date('2026-12-09T17:00:00.000Z'),
      actualWorkMinutes: null,
      breaks: [{ startedAt: new Date('2026-12-09T12:00:00.000Z'), endedAt: new Date('2026-12-09T13:00:00.000Z'), durationMinutes: 60 }],
    }]);
    const result = await service.personal(actor, { employeeId: 'profile-other' } as never);
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith({ where: { organizationId: 'org-own', userId: 'user-own', deletedAt: null }, select: { id: true, departmentId: true, designationId: true, employmentType: true } });
    expect(attendanceSummary.summarizeRange).toHaveBeenCalledWith('org-own', expect.any(String), expect.any(String), { employeeProfileId: 'profile-own' });
    expect(prisma.attendanceRecord.groupBy).not.toHaveBeenCalled();
    expect(result.attendance).toMatchObject({ total: 4, present: 1, late: 1, absent: 2, percent: 50 });
    expect(result.attendance.history[0]?.actualWorkMinutes).toBe(480);
  });

  it.each(['csv', 'xlsx', 'pdf'] as const)('exports filtered workforce data as %s', async (format) => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] } });
    prisma.employeeProfile.count.mockResolvedValue(2);
    prisma.employeeProfile.groupBy.mockResolvedValue([]);
    prisma.employeeProfile.findMany.mockResolvedValue([{ employeeId: 'EMP-1', hireDate: new Date('2026-01-04T00:00:00.000Z'), user: { firstName: 'Asha', lastName: 'Rao' }, department: { name: 'People' }, designation: { name: 'HR' } }]);
    prisma.department.findMany.mockResolvedValue([]);
    prisma.designation.findMany.mockResolvedValue([]);
    prisma.employmentRecord.count.mockResolvedValue(0);
    const result = await service.exportReport({ ...actor, role: 'org_admin' }, 'workforce', { reportId: 'directory', from: '2026-01-01', to: '2026-01-31', departmentId: 'department-1' } as never, format);
    expect(result.filename).toMatch(new RegExp(`\\.${format}$`));
    expect(Buffer.isBuffer(result.body)).toBe(true);
    if (format === 'csv') {
      const table = parseCsv(result.body.toString('utf8'));
      expect(table.headers).toContain('Hire Date');
      expect(table.headers).toContain('First Name');
      expect(table.headers).toContain('Last Name');
      expect(table.rows[0]).toContain('04 Jan 2026');
      expect(table.rows[0]).toContain('Asha');
      expect(table.rows[0]).toContain('Rao');
      expect(result.body.toString('utf8')).not.toContain('firstName:');
      expect(result.body.toString('utf8')).not.toContain('lastName:');
      expect(result.body.toString('utf8')).not.toContain('department-1');
    } else if (format === 'xlsx') {
      const table = parseXlsx(result.body);
      expect(table.headers).toContain('Hire Date');
      expect(table.headers).toContain('First Name');
      expect(table.headers).toContain('Last Name');
      expect(table.rows[0]).toContain('04 Jan 2026');
      expect(table.rows[0]).toContain('Asha');
      expect(table.rows[0]).toContain('Rao');
      expect(table.rows[0]?.join(' ')).not.toContain('firstName');
    } else {
      expect(result.body.subarray(0, 8).toString('latin1')).toContain('%PDF-1.4');
      expect(result.body.toString('latin1')).toContain('Example Org');
      expect(result.body.toString('latin1')).toContain('PEOPLE PILOT HRM');
      expect(result.body.toString('latin1')).toContain('Generated by');
      expect(result.body.toString('latin1')).not.toContain('{"');
      expect(result.body.toString('latin1')).not.toContain('employee@example.test');
      expect(result.body.toString('latin1')).toContain('Organization administrator');
      expect(result.body.toString('latin1')).toContain('/MediaBox [0 0 842 595]');
      expect(result.body.toString('latin1')).toContain('Department');
      expect(result.body.toString('latin1')).toContain('Designation');
      expect(result.body.toString('latin1')).toContain('(Asha)');
      expect(result.body.toString('latin1')).toContain('(Rao)');
      expect(result.body.toString('latin1')).not.toContain('firstName');
      expect(result.contentType).toBe('application/pdf');
      expect(branding.resolve).toHaveBeenCalledWith('org-own');
    }
  });
});
