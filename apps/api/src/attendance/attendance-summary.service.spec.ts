import { AttendanceSummaryService } from './attendance-summary.service';

describe('AttendanceSummaryService', () => {
  const prisma: any = {
    organization: { findUnique: jest.fn().mockResolvedValue({ settings: { timezone: 'UTC' } }) },
    employeeProfile: { findMany: jest.fn() }, employeeShiftAssignment: { findMany: jest.fn() },
    attendanceRecord: { findMany: jest.fn() }, leaveApplication: { findMany: jest.fn() }, organizationHoliday: { findMany: jest.fn() },
  };
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'UTC' } });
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
  it('excludes future, weekly-off, and holiday dates from absence totals', async () => {
    const future = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2099-12-14', '2099-12-14');
    expect(future[0]?.summary).toMatchObject({ totalEmployees: 0, absent: 0, future: 2 });
    prisma.organizationHoliday.findMany.mockResolvedValue([{ date: new Date('2026-12-14T00:00:00Z'), departmentId: null, branchId: null }]);
    const holiday = await new AttendanceSummaryService(prisma).summarizeRange('org-safe', '2026-12-14', '2026-12-14');
    expect(holiday[0]?.summary).toMatchObject({ totalEmployees: 0, absent: 0, notScheduled: 2 });
  });
});
