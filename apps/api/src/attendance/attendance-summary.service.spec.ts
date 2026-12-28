import { AttendanceSummaryService } from './attendance-summary.service';

describe('AttendanceSummaryService', () => {
  const prisma: any = {
    organization: { findUnique: jest.fn().mockResolvedValue({ settings: { timezone: 'UTC', attendancePolicy: { workdays: [1, 2, 3, 4, 5] } } }) },
    employeeProfile: { findMany: jest.fn() }, employeeShiftAssignment: { findMany: jest.fn() },
    attendanceRecord: { findMany: jest.fn() }, leaveApplication: { findMany: jest.fn() }, organizationHoliday: { findMany: jest.fn() },
  };
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'UTC', attendancePolicy: { workdays: [1, 2, 3, 4, 5] } } });
    prisma.employeeProfile.findMany.mockResolvedValue([
      { id: 'emp-a', employeeId: 'A', userId: 'u-a', user: { firstName: 'A', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null },
      { id: 'emp-b', employeeId: 'B', userId: 'u-b', user: { firstName: 'B', lastName: 'Two' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null },
    ]);
    prisma.employeeShiftAssignment.findMany.mockResolvedValue([]);
    prisma.attendanceRecord.findMany.mockResolvedValue([{ employeeProfileId: 'emp-a', date: new Date('2026-12-14T00:00:00Z'), status: 'PRESENT', checkInAt: new Date('2026-12-14T08:00:00Z'), checkOutAt: new Date('2026-12-14T11:30:00Z'), lateMinutes: 0, breaks: [] }]);
    prisma.leaveApplication.findMany.mockResolvedValue([]);
    prisma.organizationHoliday.findMany.mockResolvedValue([]);
  });
  it('uses a fixed number of tenant-scoped queries and counts missing punches as absent', async () => {
    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');
    expect(result[0]?.summary).toMatchObject({ totalEmployees: 2, present: 1, absent: 1, totalProductiveMinutes: 210 });
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-safe' }) }));
    expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-safe' }) }));
    expect(prisma.organizationHoliday.findMany).toHaveBeenCalledTimes(1);
  });
  it('counts five eligible employees with no attendance records as absent on a scheduled workday', async () => {
    prisma.employeeProfile.findMany.mockResolvedValue(Array.from({ length: 5 }, (_, index) => ({
      id: `emp-${index + 1}`, employeeId: `E${index + 1}`, userId: `u-${index + 1}`,
      user: { firstName: `Employee${index + 1}`, lastName: 'Test' },
      hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null,
      department: null, designation: null, profileDetails: null,
    })));
    prisma.attendanceRecord.findMany.mockResolvedValue([]);

    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');

    expect(result[0]?.summary).toMatchObject({ totalEmployees: 5, absent: 5, present: 0, onLeave: 0 });
  });
  it('fails safely instead of selecting one of duplicate employee-date source rows', async () => {
    const duplicate = { employeeProfileId: 'emp-a', date: new Date('2026-12-14T00:00:00Z'), status: 'PRESENT', checkInAt: new Date('2026-12-14T08:00:00Z'), checkOutAt: new Date('2026-12-14T17:00:00Z'), lateMinutes: 0, breaks: [] };
    prisma.attendanceRecord.findMany.mockResolvedValue([duplicate, duplicate]);
    await expect(new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14')).rejects.toThrow('duplicate employee-date records');
  });
  it('excludes future, weekly-off, and holiday dates from absence totals', async () => {
    const future = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2099-12-14', '2099-12-14');
    expect(future[0]?.summary).toMatchObject({ totalEmployees: 0, absent: 0, future: 2 });
    prisma.organizationHoliday.findMany.mockResolvedValue([{ date: new Date('2026-12-14T00:00:00Z'), departmentId: null, branchId: null }]);
    const holiday = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');
    expect(holiday[0]?.summary).toMatchObject({ totalEmployees: 0, absent: 0, notScheduled: 2 });
  });

  it('uses the organization attendancePolicy workdays instead of assuming the default weekend', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'Asia/Kolkata', attendancePolicy: { workdays: [0] } } });
    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');
    expect(result[0]?.summary).toMatchObject({ total: 0, totalEmployees: 0, notScheduled: 2, absent: 0 });
    expect(Object.values(result[0]!.summary.statusCounts).reduce((sum, count) => sum + count, 0)).toBe(result[0]?.summary.total);
  });

  it('counts Sunday as a scheduled workday when the organization policy includes it', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'Asia/Kolkata', attendancePolicy: { workdays: [0] } } });
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-sun', employeeId: 'S', userId: 'u-sun', user: { firstName: 'S', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null }]);
    prisma.attendanceRecord.findMany.mockResolvedValue([]);

    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-20', '2026-12-20');

    expect(result[0]?.summary).toMatchObject({ total: 1, totalEmployees: 1, absent: 1, notScheduled: 0 });
  });

  it('uses the organization local date at timezone boundaries when deciding future employee-days', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-20T19:00:00.000Z'));
    try {
      prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'Asia/Kolkata', attendancePolicy: { workdays: [0, 1, 2, 3, 4, 5, 6] } } });
      prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-zone', employeeId: 'Z', userId: 'u-zone', user: { firstName: 'Z', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null }]);
      prisma.attendanceRecord.findMany.mockResolvedValue([]);
      const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-20', '2026-12-22');

      expect(result.map((item) => item.summary.future)).toEqual([0, 0, 1]);
      expect(result.map((item) => item.summary.absent)).toEqual([1, 1, 0]);
    } finally { jest.useRealTimers(); }
  });

  it('counts approved unpaid half-day leave in its own fields and once in the employee-day denominator', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { workdays: [0] } } });
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-a', employeeId: 'A', userId: 'u-a', user: { firstName: 'A', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null }]);
    prisma.leaveApplication.findMany.mockResolvedValue([{ employeeProfileId: 'emp-a', startDate: new Date('2026-12-20T00:00:00Z'), endDate: new Date('2026-12-20T00:00:00Z'), halfDayPeriod: 'FIRST_HALF', daysRequested: 0.5, leavePolicy: { dayCountingMode: 'CALENDAR_DAYS', countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [], partialDayAllowed: true }, leaveType: { paid: false } }]);
    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-20', '2026-12-20');
    expect(result[0]?.summary).toMatchObject({ total: 1, onLeave: 1, unpaidLeaveDays: 0.5, halfDayLeaveCount: 1 });
  });

  it('uses the recorded leave policy when an approved leave overlaps an active holiday', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { workdays: [1] } } });
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-a', employeeId: 'A', userId: 'u-a', user: { firstName: 'A', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null }]);
    prisma.organizationHoliday.findMany.mockResolvedValue([{ id: 'holiday-1', date: new Date('2026-12-14T00:00:00Z'), departmentId: null, branchId: null, paid: true }]);
    const application = { employeeProfileId: 'emp-a', startDate: new Date('2026-12-14T00:00:00Z'), endDate: new Date('2026-12-14T00:00:00Z'), halfDayPeriod: 'FULL_DAY', daysRequested: 1, leaveType: { paid: false } };
    const leavePolicy = { dayCountingMode: 'CALENDAR_DAYS', countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [], partialDayAllowed: true };
    prisma.leaveApplication.findMany.mockResolvedValue([{ ...application, leavePolicy }]);

    const counted = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');
    expect(counted[0]?.summary).toMatchObject({ total: 1, onLeave: 1, unpaidLeaveDays: 1, notScheduled: 0 });

    prisma.leaveApplication.findMany.mockResolvedValue([{ ...application, leavePolicy: { ...leavePolicy, countHolidays: false } }]);
    const excluded = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');
    expect(excluded[0]?.summary).toMatchObject({ total: 0, onLeave: 0, unpaidLeaveDays: 0, notScheduled: 1 });
  });

  it('marks an approved leave without a policy source incomplete instead of guessing its counted dates', async () => {
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-a', employeeId: 'A', userId: 'u-a', user: { firstName: 'A', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null }]);
    prisma.leaveApplication.findMany.mockResolvedValue([{ id: 'leave-missing-policy', employeeProfileId: 'emp-a', startDate: new Date('2026-12-14T00:00:00Z'), endDate: new Date('2026-12-14T00:00:00Z'), halfDayPeriod: 'FULL_DAY', daysRequested: 1, leavePolicy: null, leaveType: { paid: true } }]);
    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');
    expect(result[0]?.classifications[0]).toMatchObject({ status: 'INCOMPLETE', invalidRecord: true, sourceDetails: { leaveApplicationIds: [expect.any(String)], issueType: 'INVALID_APPROVED_LEAVE_POLICY' } });
  });

  it('counts policy-approved leave without requiring an attendance work schedule', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'UTC' } });
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-a', employeeId: 'A', userId: 'u-a', user: { firstName: 'A', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null }]);
    prisma.attendanceRecord.findMany.mockResolvedValue([]);
    prisma.leaveApplication.findMany.mockResolvedValue([{ id: 'leave-approved', employeeProfileId: 'emp-a', startDate: new Date('2026-12-14T00:00:00Z'), endDate: new Date('2026-12-14T00:00:00Z'), halfDayPeriod: 'FULL_DAY', daysRequested: 1, leavePolicy: { dayCountingMode: 'CALENDAR_DAYS', countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [], partialDayAllowed: true }, leaveType: { paid: true } }]);

    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');

    expect(result[0]?.classifications[0]).toMatchObject({ status: 'APPROVED_LEAVE', approvedLeavePaid: true, approvedLeaveDays: 1, sourceDetails: { scheduleSource: 'unconfigured', leaveApplicationIds: ['leave-approved'] } });
    expect(result[0]?.summary).toMatchObject({ total: 1, onLeave: 1, incomplete: 0, unpaidLeaveDays: 0 });
  });

  it('marks overlapping effective shift assignments incomplete and carries both source IDs', async () => {
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-a', employeeId: 'A', userId: 'u-a', user: { firstName: 'A', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null }]);
    prisma.employeeShiftAssignment.findMany.mockResolvedValue([
      { id: 'shift-assignment-1', employeeProfileId: 'emp-a', departmentId: null, effectiveFrom: new Date('2026-01-01T00:00:00Z'), effectiveTo: null, shift: { id: 'shift-1', workdays: [1] } },
      { id: 'shift-assignment-2', employeeProfileId: 'emp-a', departmentId: null, effectiveFrom: new Date('2026-01-01T00:00:00Z'), effectiveTo: null, shift: { id: 'shift-2', workdays: [1] } },
    ]);
    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');
    expect(result[0]?.classifications[0]).toMatchObject({ status: 'INCOMPLETE', invalidRecord: true, sourceDetails: { shiftAssignmentIds: ['shift-assignment-1', 'shift-assignment-2'], issueType: 'OVERLAPPING_SHIFT_ASSIGNMENT' } });
  });

  it('returns a tenant-scoped, read-only reconciliation report with manual review for ambiguous open punches', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-27T12:00:00.000Z'));
    try {
      prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'Asia/Kolkata' } });
      prisma.attendanceRecord.findMany.mockResolvedValue([{
        id: 'att-open', employeeProfileId: 'emp-a', date: new Date('2026-12-20T00:00:00.000Z'),
        checkInAt: new Date('2026-12-20T03:30:00.000Z'), checkOutAt: null, status: 'PRESENT', source: 'SELF_SERVICE', correctionReason: null, shift: null, breaks: [],
      }]);
      const report = await new AttendanceSummaryService(prisma).reconciliationReport('org-safe', '2026-12-20', '2026-12-20');
      expect(report).toMatchObject({ dryRun: true, organizationId: 'org-safe', issueCount: 3 });
      expect(report.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ tenantId: 'org-safe', employeeReference: 'A', recordReference: 'att-open', issueType: 'STALE_OPEN_PUNCH', manualApprovalRequired: true }),
        expect.objectContaining({ issueType: 'UNCONFIGURED_WORKDAYS', manualApprovalRequired: true }),
        expect.objectContaining({ employeeProfileId: 'emp-b', employeeReference: 'B', issueType: 'UNCONFIGURED_WORKDAYS', manualApprovalRequired: true }),
      ]));
      expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-safe', date: { gte: new Date('2026-12-20T00:00:00.000Z'), lte: new Date('2026-12-20T00:00:00.000Z') } }) }));
    } finally { jest.useRealTimers(); }
  });

  it('reports scheduled absences with the affected employee and source-level calculation', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'UTC', attendancePolicy: { workdays: [1] } } });
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-a', employeeId: 'A', userId: 'u-a', user: { firstName: 'A', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null }]);
    prisma.attendanceRecord.findMany.mockResolvedValue([]);

    const report = await new AttendanceSummaryService(prisma).reconciliationReport('org-safe', '2026-12-14', '2026-12-14');

    expect(report.issues).toEqual([expect.objectContaining({
      tenantId: 'org-safe', employeeProfileId: 'emp-a', employeeReference: 'A', recordReference: null,
      issueType: 'MISSING_ATTENDANCE_RECORD', expectedValue: 'attendance source record for scheduled workday',
      actualValue: 'ABSENT', manualApprovalRequired: true,
    })]);
    expect(report.affectedEmployeeProfileIds).toEqual(['emp-a']);
    expect(report.calculations).toEqual([expect.objectContaining({
      employeeProfileId: 'emp-a', employeeReference: 'A', date: '2026-12-14', status: 'ABSENT', scheduledWorkday: true,
      sourceDetails: expect.objectContaining({ scheduleSource: 'organization-policy', workdays: [1] }),
    })]);
  });

  it('uses configured workdays when an attendance row has an empty shift schedule', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'UTC', attendancePolicy: { workdays: [1] } } });
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-a', employeeId: 'A', userId: 'u-a', user: { firstName: 'A', lastName: 'One' }, hireDate: new Date('2025-01-01T00:00:00Z'), departmentId: null, branchId: null, department: null, designation: null, profileDetails: null }]);
    prisma.attendanceRecord.findMany.mockResolvedValue([{ id: 'att-a', employeeProfileId: 'emp-a', date: new Date('2026-12-14T00:00:00Z'), status: 'PRESENT', checkInAt: new Date('2026-12-14T08:00:00Z'), checkOutAt: new Date('2026-12-14T17:00:00Z'), lateMinutes: 0, source: 'SELF_SERVICE', correctionReason: null, correctedById: null, shiftId: 'shift-without-days', shift: { workdays: [] }, breaks: [] }]);

    const report = await new AttendanceSummaryService(prisma).reconciliationReport('org-safe', '2026-12-14', '2026-12-14');

    expect(report.issues).toEqual([]);
    expect(report.calculations[0]).toMatchObject({ status: 'PRESENT', scheduledWorkday: true, sourceDetails: { scheduleSource: 'organization-policy', workdays: [1] } });
  });

  it('does not invent absences when neither organization workdays nor a shift schedule is configured', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'UTC' } });
    prisma.attendanceRecord.findMany.mockResolvedValue([]);
    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');
    expect(result[0]?.summary).toMatchObject({ absent: 0, incomplete: 2, invalidRecords: 2, totalEmployees: 2 });
  });

  it('returns source identifiers for the records contributing to an employee-day classification', async () => {
    prisma.attendanceRecord.findMany.mockResolvedValue([{ id: 'attendance-a', employeeProfileId: 'emp-a', date: new Date('2026-12-14T00:00:00Z'), status: 'PRESENT', checkInAt: new Date('2026-12-14T08:00:00Z'), checkOutAt: new Date('2026-12-14T11:30:00Z'), lateMinutes: 0, source: 'MANUAL', correctionReason: 'verified correction', correctedById: 'hr-1', shiftId: null, shift: null, breaks: [] }]);
    const result = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14', { employeeProfileId: 'emp-a' });
    expect(result[0]?.classifications[0]).toMatchObject({ status: 'PRESENT', sourceDetails: { attendanceRecordId: 'attendance-a', attendanceSource: 'MANUAL', correctionReason: 'verified correction', correctedById: 'hr-1' } });
  });
});
