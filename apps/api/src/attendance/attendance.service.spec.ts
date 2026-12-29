import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { PrismaService } from '../prisma/prisma.service';
import { AttendanceSource, AttendanceStatus, AttendanceWorkLocation, Prisma } from '@prisma/client';
import { AttendanceEvidenceStorage } from './attendance-evidence.storage';
import { NotificationsService } from '../notifications/notifications.service';

describe('AttendanceService', () => {
  afterEach(() => {
    jest.useRealTimers();
  });
  let service: AttendanceService;
  let prisma: any;
  let evidence: { save: jest.Mock; read: jest.Mock; remove: jest.Mock };
  let notifications: { createForRecipients: jest.Mock };
  let rawCheckIn: AttendanceService['checkIn'];
  let rawCheckOut: AttendanceService['checkOut'];
  const testImage: any = { buffer: Buffer.from('image'), size: 5, mimetype: 'image/jpeg', originalname: 'camera.jpg' };

  const user: any = { sub: 'user-1', email: 'employee@example.com', orgId: 'org-1', role: 'org_admin', permissions: [], iat: 0, exp: 0 };
  const employee: any = { id: 'emp-1', organizationId: 'org-1', userId: 'user-1', user: { timeZone: 'UTC', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' } };
  const otherEmployee: any = { id: 'emp-2', organizationId: 'org-1', userId: 'user-2', user: { timeZone: 'UTC', firstName: 'John', lastName: 'Smith', email: 'john@example.com' } };
  const shift: any = { id: 'shift-1', organizationId: 'org-1', name: 'Day Shift', startTime: '09:00', endTime: '17:00', crossesMidnight: false, gracePeriodMinutes: 0, breakMinutes: 30, isActive: true };

  beforeEach(async () => {
    prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'emp-1' }]),
      $transaction: jest.fn(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
      attendanceRecord: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), groupBy: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      leaveApplication: { findFirst: jest.fn().mockResolvedValue(null) },
      employeeProfile: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn().mockResolvedValue(2) },
      attendanceRegularisationRequest: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      overtimeRequest: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      organization: { findUnique: jest.fn().mockResolvedValue({ settings: {} }), findMany: jest.fn().mockResolvedValue([]) },
      branch: { findMany: jest.fn().mockResolvedValue([]) },
      attendanceBreak: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), updateMany: jest.fn() },
      organizationMembership: { findMany: jest.fn().mockResolvedValue([]) },
      employeeShiftAssignment: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      department: { findFirst: jest.fn() },
      shift: { findFirst: jest.fn() },
      auditLog: { create: jest.fn() },
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ plan: { key: 'professional', entitlements: { attendanceLocationRequired: false } }, entitlements: { attendanceLocationRequired: false } }) },
    };
    prisma.employeeProfile.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.id === 'emp-1' || where?.userId === 'user-1') return employee;
      if (where?.id === 'emp-2' || where?.userId === 'user-2') return otherEmployee;
      return null;
    });
    prisma.attendanceRecord.findUnique.mockResolvedValue(null);
    prisma.attendanceRecord.findFirst.mockResolvedValue(null);
    prisma.attendanceRecord.findMany.mockResolvedValue([]);
    prisma.attendanceRecord.groupBy.mockResolvedValue([]);
    prisma.attendanceRecord.count.mockResolvedValue(0);
    prisma.attendanceRecord.create.mockResolvedValue({ id: 'att-1', status: 'PRESENT', lateMinutes: 0 });
    prisma.attendanceRecord.update.mockResolvedValue({ id: 'att-1', status: 'PRESENT' });
    prisma.attendanceRecord.updateMany.mockResolvedValue({ count: 1 });
    prisma.employeeShiftAssignment.findFirst.mockResolvedValue({ shift });
    prisma.shift.findFirst.mockResolvedValue(shift);
    prisma.auditLog.create.mockResolvedValue({});
    evidence = { save: jest.fn().mockResolvedValue('proof.jpg'), read: jest.fn(), remove: jest.fn() };
    notifications = { createForRecipients: jest.fn().mockResolvedValue(undefined) };
    const module: TestingModule = await Test.createTestingModule({ providers: [AttendanceService, { provide: PrismaService, useValue: prisma }, { provide: AttendanceEvidenceStorage, useValue: evidence }, { provide: NotificationsService, useValue: notifications }] }).compile();
    service = module.get<AttendanceService>(AttendanceService);
    rawCheckIn = service.checkIn.bind(service);
    service.checkIn = ((...args: Parameters<AttendanceService['checkIn']>) => rawCheckIn(args[0], args[1], args[2] ?? testImage, args[3])) as AttendanceService['checkIn'];
    rawCheckOut = service.checkOut.bind(service);
    service.checkOut = ((...args: Parameters<AttendanceService['checkOut']>) => rawCheckOut(args[0], args[1], args[2] ?? testImage, args[3])) as AttendanceService['checkOut'];
  });

  it('recomputes a stale 75h30 stored duration from the 1:21–4:51 PM punches as 3h30', () => {
    const record = (service as any).attendanceOutput({
      checkInAt: new Date('2026-12-20T07:51:00.000Z'),
      checkOutAt: new Date('2026-12-20T11:21:00.000Z'),
      actualWorkMinutes: 4530,
      breaks: [],
    });

    expect(record).toMatchObject({ actualWorkMinutes: 210, invalidRecord: false });
  });

  it('rejects duplicate check-in', async () => {
    prisma.attendanceRecord.findUnique.mockResolvedValue({ id: 'existing' });
    await expect(service.checkIn(user, { employeeId: 'emp-1' } as any)).rejects.toThrow('Attendance already recorded for this date');
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('stores an organization-enabled WFH location and rejects WFH when the policy is disabled', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowWfh: true } } });
    prisma.attendanceRecord.create.mockResolvedValue({ id: 'att-wfh', workLocation: AttendanceWorkLocation.WFH, status: AttendanceStatus.PRESENT, lateMinutes: 0 });
    await expect(service.checkIn(user, { employeeId: 'emp-1', workLocation: AttendanceWorkLocation.WFH } as any)).resolves.toMatchObject({ workLocation: AttendanceWorkLocation.WFH });
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ workLocation: AttendanceWorkLocation.WFH }) }));

    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowWfh: false } } });
    await expect(service.checkIn(user, { employeeId: 'emp-1', workLocation: AttendanceWorkLocation.WFH } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('creates a tenant-scoped attendance regularisation request and records its audit event', async () => {
    const requestedTime = '2026-12-23T09:00:00.000Z';
    prisma.attendanceRegularisationRequest.create.mockResolvedValue({ id: 'regularisation-1' });
    await expect(service.createRegularisationRequest(user, { date: '2026-12-23', checkInAt: requestedTime, reason: 'Forgot to record my arrival.' } as any)).resolves.toEqual({ id: 'regularisation-1' });
    expect(prisma.attendanceRegularisationRequest.create).toHaveBeenCalledWith({ data: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-1', reason: 'Forgot to record my arrival.' }) });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'attendance.regularisation.requested', entityId: 'regularisation-1' }) }));
  });

  it('prevents reviewers from approving their own regularisation request', async () => {
    prisma.attendanceRegularisationRequest.findFirst.mockResolvedValue({ id: 'regularisation-1', status: 'PENDING', employeeProfileId: 'emp-1', employeeProfile: { id: 'emp-1', userId: user.sub } });
    await expect(service.reviewRegularisationRequest(user, 'regularisation-1', 'APPROVED')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.attendanceRegularisationRequest.updateMany).not.toHaveBeenCalled();
  });

  it('applies an approved regularisation to the tenant attendance record and audits both changes', async () => {
    const date = new Date('2026-12-23T00:00:00.000Z');
    prisma.attendanceRegularisationRequest.findFirst.mockResolvedValue({ id: 'regularisation-1', organizationId: 'org-1', employeeProfileId: 'emp-2', date, proposedCheckInAt: new Date('2026-12-23T09:00:00.000Z'), proposedCheckOutAt: new Date('2026-12-23T17:00:00.000Z'), reason: 'Forgot to record my full day.', status: 'PENDING', employeeProfile: { id: 'emp-2', userId: 'user-2' } });
    prisma.attendanceRegularisationRequest.findFirst.mockResolvedValueOnce({ id: 'regularisation-1', organizationId: 'org-1', employeeProfileId: 'emp-2', date, proposedCheckInAt: new Date('2026-12-23T09:00:00.000Z'), proposedCheckOutAt: new Date('2026-12-23T17:00:00.000Z'), reason: 'Forgot to record my full day.', status: 'PENDING', employeeProfile: { id: 'emp-2', userId: 'user-2' } }).mockResolvedValueOnce({ id: 'regularisation-1', status: 'APPROVED' });
    prisma.attendanceRecord.findUnique.mockResolvedValue(null);
    await expect(service.reviewRegularisationRequest(user, 'regularisation-1', 'APPROVED')).resolves.toMatchObject({ status: 'APPROVED' });
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-2', date, status: AttendanceStatus.PRESENT, source: AttendanceSource.MANUAL }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'attendance.regularisation.approved', entityType: 'AttendanceRecord' }) }));
  });

  it('requires a completed attendance record before creating an overtime request', async () => {
    prisma.attendanceRecord.findUnique.mockResolvedValue({ id: 'att-1', checkInAt: new Date('2026-12-23T09:00:00Z'), checkOutAt: null });
    await expect(service.createOvertimeRequest(user, { date: '2026-12-23', requestedMinutes: 60, reason: 'Worked beyond my shift.' } as any)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.overtimeRequest.create).not.toHaveBeenCalled();
  });

  it('reviews an overtime request within the tenant and writes an audit event', async () => {
    const request = { id: 'ot-1', organizationId: 'org-1', requestedMinutes: 90, status: 'PENDING', employeeProfile: { userId: 'user-2' } };
    prisma.overtimeRequest.findFirst.mockResolvedValueOnce(request).mockResolvedValueOnce({ ...request, status: 'APPROVED' });
    await expect(service.reviewOvertimeRequest(user, 'ot-1', 'APPROVED')).resolves.toMatchObject({ id: 'ot-1', status: 'APPROVED' });
    expect(prisma.overtimeRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'ot-1', organizationId: 'org-1', status: 'PENDING' }, data: expect.objectContaining({ status: 'APPROVED', reviewedById: user.sub }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'overtime.approved', entityId: 'ot-1' }) }));
  });

  it('rejects quick punch when the organization policy is disabled', async () => {
    await expect(service.adminPunch(user, 'emp-2', 'PUNCH_IN', 'Verified by HR')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('requires an audit reason for a policy-approved administrative exception', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowAdminQuickPunchWithReason: true } } });
    await expect(service.adminPunch(user, 'emp-2', 'PUNCH_IN', '  ')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('allows a policy-approved administrative quick punch only with a durable reason audit', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowAdminQuickPunchWithReason: true } } });
    const result = await service.adminPunch(user, 'emp-2', 'PUNCH_IN', 'Verified source record');
    expect(result.id).toBe('att-1');
    const lockQuery = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(lockQuery.sql).toContain('FOR UPDATE');
    expect(lockQuery.values).toEqual(expect.arrayContaining(['org-1', 'emp-2']));
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-2', source: AttendanceSource.MANUAL, checkInAt: expect.any(Date) }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', userId: 'user-1', action: 'attendance.admin.punch_in', newValues: expect.objectContaining({ employeeProfileId: 'emp-2', actedBy: 'user-1', reason: 'Verified source record', timestamp: expect.any(String) }) }) }));
    expect(evidence.save).not.toHaveBeenCalled();
  });

  it('creates a past manual attendance record and writes a durable audit entry', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { timezone: 'Asia/Kolkata' } });
    prisma.attendanceRecord.create.mockResolvedValue({ id: 'att-manual', organizationId: 'org-1', employeeProfileId: 'emp-2', date: new Date('2026-12-01T00:00:00Z'), status: AttendanceStatus.PRESENT, checkInAt: new Date('2026-12-01T09:00:00Z'), checkOutAt: new Date('2026-12-01T17:00:00Z'), source: AttendanceSource.MANUAL });
    await expect(service.manualManage(user, { employeeId: 'emp-2', date: '2026-12-01', status: AttendanceStatus.PRESENT, checkInAt: '2026-12-01T09:00', checkOutAt: '2026-12-01T17:00', reason: 'Verified source record' } as any)).resolves.toMatchObject({ id: 'att-manual', source: AttendanceSource.MANUAL });
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-2', checkInAt: new Date('2026-12-01T03:30:00.000Z'), source: AttendanceSource.MANUAL }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'attendance.manual.create', entityId: 'att-manual', userId: user.sub }) }));
  });

  it('rejects manual attendance that conflicts with approved leave or includes invalid punches', async () => {
    prisma.leaveApplication.findFirst.mockResolvedValueOnce({ id: 'leave-approved' });
    await expect(service.manualManage(user, { employeeId: 'emp-2', date: '2026-12-01', status: AttendanceStatus.PRESENT, checkInAt: '2026-12-01T09:00', reason: 'Evidence reviewed' } as any)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.manualManage(user, { employeeId: 'emp-2', date: '2026-12-01', status: AttendanceStatus.PRESENT, checkInAt: '2026-12-01T17:00', checkOutAt: '2026-12-01T09:00', reason: 'Evidence reviewed' } as any)).rejects.toThrow('Punch-out must be after punch-in');
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('prevents a duplicate admin punch-in and rejects punch-out without an open record', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowAdminQuickPunchWithReason: true } } });
    prisma.attendanceRecord.findUnique.mockResolvedValueOnce({ id: 'att-existing' });
    await expect(service.adminPunch(user, 'emp-2', 'PUNCH_IN', 'Verified source record')).rejects.toBeInstanceOf(ConflictException);
    prisma.attendanceRecord.findFirst.mockResolvedValueOnce(null);
    await expect(service.adminPunch(user, 'emp-2', 'PUNCH_OUT', 'Verified source record')).rejects.toThrow('Punch in is required before punch out');
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    expect(prisma.attendanceRecord.updateMany).not.toHaveBeenCalled();
  });

  it('allows an administrator to punch out an open record and calculates worked minutes', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowAdminQuickPunchWithReason: true } } });
    const checkInAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const open = { id: 'att-open', checkInAt, checkOutAt: null, shiftId: 'shift-1', date: new Date(), status: 'PRESENT', notes: null };
    prisma.attendanceRecord.findFirst.mockResolvedValue(open);
    prisma.attendanceRecord.updateMany.mockResolvedValue({ count: 1 });
    await service.adminPunch(user, 'emp-2', 'PUNCH_OUT', 'Verified source record');
    expect(prisma.attendanceRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'att-open', organizationId: 'org-1', checkOutAt: null }, data: expect.objectContaining({ checkOutAt: expect.any(Date), actualWorkMinutes: expect.any(Number) }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: 'user-1', action: 'attendance.admin.punch_out', newValues: expect.objectContaining({ employeeProfileId: 'emp-2', actedBy: 'user-1', reason: 'Verified source record', timestamp: expect.any(String) }) }) }));
    expect(evidence.save).not.toHaveBeenCalled();
  });

  it('rejects administrative attendance for employees outside the active organization', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowAdminQuickPunchWithReason: true } } });
    await expect(service.adminPunch(user, 'foreign-employee', 'PUNCH_IN', 'Verified source record')).rejects.toThrow('Active employee not found in this organization');
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'foreign-employee', organizationId: 'org-1', deletedAt: null, employmentStatus: 'ACTIVE' } }));
  });

  it('loads the management roster only from the authenticated tenant and selected department', async () => {
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-2', employeeId: 'E-2', departmentId: 'dept-1', user: { firstName: 'John', lastName: 'Smith', email: 'john@example.com' }, department: { id: 'dept-1', name: 'Engineering' } }]);
    prisma.attendanceRecord.findMany.mockResolvedValue([]);
    const roster = await service.adminRoster(user, { departmentId: 'dept-1', page: 1, pageSize: 25 } as any);
    expect(roster.organizationDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', departmentId: 'dept-1', employmentStatus: 'ACTIVE', deletedAt: null }), take: 25 }));
    expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: { in: ['emp-2'] } }) }));
  });

  it('does not attach an old open punch to the selected attendance date', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-26T12:00:00.000Z') });
    try {
      prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-2', employeeId: 'E-2', departmentId: null, user: { firstName: 'John', lastName: 'Smith', email: 'john@example.com' }, department: null }]);
      prisma.attendanceRecord.findMany.mockResolvedValue([{ id: 'old-open', employeeProfileId: 'emp-2', date: new Date('2026-12-20T00:00:00.000Z'), checkInAt: new Date('2026-12-20T11:00:00.000Z'), checkOutAt: null, shift: null }]);
      const roster = await service.adminRoster(user, { date: '2026-12-26', page: 1, pageSize: 25 } as any);
      expect(roster.data[0]?.attendance).toBeNull();
      expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ OR: [
        { date: new Date('2026-12-26T00:00:00.000Z') },
        { date: new Date('2026-12-25T00:00:00.000Z'), checkInAt: { not: null }, checkOutAt: null },
      ] }) }));
    } finally { jest.useRealTimers(); }
  });

  it('keeps a still-active scheduled overnight punch visible on the next organization date', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-26T05:30:00.000Z') });
    try {
      prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-2', employeeId: 'E-2', departmentId: null, user: { firstName: 'John', lastName: 'Smith', email: 'john@example.com' }, department: null }]);
      prisma.attendanceRecord.findMany.mockResolvedValue([{ id: 'overnight-open', employeeProfileId: 'emp-2', date: new Date('2026-12-25T00:00:00.000Z'), checkInAt: new Date('2026-12-25T22:00:00.000Z'), checkOutAt: null, shift: { endTime: '06:00', crossesMidnight: true } }]);
      const roster = await service.adminRoster(user, { date: '2026-12-26', page: 1, pageSize: 25 } as any);
      expect(roster.data[0]?.attendance?.id).toBe('overnight-open');
    } finally { jest.useRealTimers(); }
  });

  it('refuses quick punch-out for a stale open record from an earlier attendance date', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-26T12:00:00.000Z') });
    try {
      prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowAdminQuickPunchWithReason: true } } });
      prisma.attendanceRecord.findFirst.mockResolvedValue({ id: 'stale-open', date: new Date('2026-12-20T00:00:00.000Z'), checkInAt: new Date('2026-12-20T11:00:00.000Z'), checkOutAt: null, shiftId: null });
      await expect(service.adminPunch(user, 'emp-2', 'PUNCH_OUT', 'Verified source record')).rejects.toThrow('This punch belongs to an earlier attendance date');
      expect(prisma.attendanceRecord.updateMany).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });

  it('auto-closes a stale punch at scheduled shift end, preserves punch-in/source, and audits estimated departure', async () => {
    const now = new Date('2026-12-27T06:30:00.000Z');
    const checkInAt = new Date('2026-12-26T03:30:00.000Z');
    prisma.attendanceRecord.findMany.mockResolvedValueOnce([{
      id: 'stale-open', organizationId: 'org-1', employeeProfileId: 'emp-1', date: new Date('2026-12-26T00:00:00.000Z'),
      checkInAt, checkOutAt: null, status: AttendanceStatus.PRESENT, source: AttendanceSource.SELF_SERVICE,
      notes: 'Original device punch', breaks: [], shift: { startTime: '09:00', endTime: '17:00', crossesMidnight: false },
    }]).mockResolvedValueOnce([]);
    prisma.organization.findMany.mockResolvedValue([{ id: 'org-1', settings: { timezone: 'Asia/Kolkata' } }]);

    await expect(service.autoCloseStaleOpenPunches(now)).resolves.toEqual({ examined: 1, closed: 1, skipped: 0 });
    expect(prisma.attendanceRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'stale-open', organizationId: 'org-1', checkInAt, checkOutAt: null, correctionReason: null, notes: 'Original device punch' },
      data: expect.objectContaining({ checkOutAt: new Date('2026-12-26T11:30:00.000Z'), correctedById: null, correctionReason: expect.stringContaining('not verified') }),
    }));
    const update = prisma.attendanceRecord.updateMany.mock.calls[0]?.[0];
    expect(update.data).not.toHaveProperty('checkInAt');
    expect(update.data).not.toHaveProperty('source');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: null, action: 'attendance.system.stale_punch_auto_close', oldValues: expect.objectContaining({ checkInAt: checkInAt.toISOString(), source: AttendanceSource.SELF_SERVICE }), newValues: expect.objectContaining({ verifiedEmployeeDeparture: false, systemActor: 'attendance-stale-punch-closure' }) }) }));
    await expect(service.autoCloseStaleOpenPunches(now)).resolves.toEqual({ examined: 0, closed: 0, skipped: 0 });
  });

  it('does not overwrite a concurrent punch-out or a concurrent notes edit', async () => {
    const now = new Date('2026-12-27T06:30:00.000Z');
    const checkInAt = new Date('2026-12-26T03:30:00.000Z');
    prisma.attendanceRecord.findMany.mockResolvedValueOnce([{
      id: 'stale-race', organizationId: 'org-1', employeeProfileId: 'emp-1', date: new Date('2026-12-26T00:00:00.000Z'),
      checkInAt, checkOutAt: null, status: AttendanceStatus.PRESENT, source: AttendanceSource.SELF_SERVICE,
      notes: 'Initial notes', breaks: [], shift: { startTime: '09:00', endTime: '17:00', crossesMidnight: false },
    }]);
    prisma.organization.findMany.mockResolvedValue([{ id: 'org-1', settings: { timezone: 'Asia/Kolkata' } }]);
    prisma.attendanceRecord.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(service.autoCloseStaleOpenPunches(now)).resolves.toEqual({ examined: 1, closed: 0, skipped: 1 });
    expect(prisma.attendanceRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ checkInAt, checkOutAt: null, notes: 'Initial notes' }) }));
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('keeps stale-punch auto-closure disabled by default', () => {
    const previous = process.env.ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED;
    delete process.env.ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED;
    const setIntervalSpy = jest.spyOn(global, 'setInterval');
    try {
      service.onModuleInit();
      expect(setIntervalSpy).not.toHaveBeenCalled();
    } finally {
      setIntervalSpy.mockRestore();
      if (previous === undefined) delete process.env.ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED;
      else process.env.ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED = previous;
    }
  });

  it('returns per-employee results for a mixed bulk punch without rolling back successful records', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowAdminQuickPunchWithReason: true } } });
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-1', employeeId: 'E-1' }, { id: 'emp-2', employeeId: 'E-2' }]);
    prisma.attendanceRecord.findUnique.mockImplementation(async ({ where }: any) => where.organizationId_employeeProfileId_date.employeeProfileId === 'emp-1' ? { id: 'already-punched' } : null);
    const result = await service.bulkAdminPunch(user, { employeeIds: ['emp-1', 'emp-2', 'foreign-employee'], reason: 'Verified roster source' } as any, 'PUNCH_IN');
    expect(result.updated).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.results.map((item: any) => item.status)).toEqual(['SKIPPED', 'UPDATED', 'FAILED']);
  });

  it('processes department bulk punch-out with a per-employee outcome', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { allowAdminQuickPunchWithReason: true } } });
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-1', employeeId: 'E-1' }, { id: 'emp-2', employeeId: 'E-2' }]);
    const open = { id: 'att-open', checkInAt: new Date(Date.now() - 2 * 60 * 60 * 1000), checkOutAt: null, shiftId: 'shift-1', date: new Date(), status: 'PRESENT', notes: null };
    prisma.attendanceRecord.findFirst.mockResolvedValueOnce(open).mockResolvedValueOnce(open).mockResolvedValueOnce(null);
    const result = await service.bulkAdminPunch(user, { employeeIds: ['emp-1', 'emp-2'], departmentId: 'dept-1', reason: 'Verified roster source' } as any, 'PUNCH_OUT');
    expect(result.departmentId).toBe('dept-1');
    expect(result.updated).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.results.map((item: any) => item.status)).toEqual(['UPDATED', 'SKIPPED']);
  });

  it('maps a concurrent duplicate insert to a useful conflict and cleans up the unused photo', async () => {
    prisma.attendanceRecord.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }));
    await expect(rawCheckIn(user, {} as any, testImage)).rejects.toBeInstanceOf(ConflictException);
    expect(evidence.remove).toHaveBeenCalledWith('proof.jpg');
  });

  it('requires an attendance image even when Professional location is optional', async () => {
    await expect(rawCheckIn(user, {} as any)).rejects.toThrow('Attendance photo is required');
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('allows Professional attendance with an image and no location', async () => {
    await rawCheckIn(user, {} as any, testImage);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ checkInImageRef: 'proof.jpg', checkInLatitude: undefined }) }));
  });

  it.each(['starter', 'growth'])('allows %s users to punch in and out with photo evidence and no GPS', async (planKey) => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: planKey, entitlements: {} }, entitlements: {} });

    await rawCheckIn(user, {} as any, testImage);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-1', checkInImageRef: 'proof.jpg' }),
    }));

    prisma.attendanceRecord.findFirst.mockResolvedValue({
      id: 'att-1',
      checkInAt: new Date(Date.now() - 60_000),
      shiftId: 'shift-1',
      date: new Date(),
      status: 'PRESENT',
      notes: null,
    });
    await rawCheckOut(user, {} as any, testImage);
    expect(prisma.attendanceRecord.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'att-1', checkOutAt: null },
      data: expect.objectContaining({ checkOutImageRef: 'proof.jpg', checkOutLatitude: undefined }),
    }));
  });

  it('does not accept or persist GPS evidence on Professional', async () => {
    const dto = { latitude: 12.3, longitude: 77.5, accuracy: 9, locationCapturedAt: new Date().toISOString() } as any;
    await expect(rawCheckIn(user, dto, testImage)).rejects.toThrow('GPS attendance is available with Enterprise');
    expect(evidence.save).not.toHaveBeenCalled();
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('requires Enterprise location and validates the authenticated tenant subscription', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    await expect(rawCheckIn(user, {} as any, testImage)).rejects.toThrow('This plan requires a current location');
    expect(prisma.tenantSubscription.findUnique).toHaveBeenCalledWith({ where: { organizationId: 'org-1' }, include: { plan: true } });
  });

  it('accepts Enterprise attendance with image and valid location, and rejects image omission', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    const dto = { latitude: 12.3, longitude: 77.5, accuracy: 9, locationCapturedAt: new Date().toISOString() } as any;
    await rawCheckIn(user, dto, testImage);
    expect(prisma.attendanceRecord.create).toHaveBeenCalled();
    await expect(rawCheckIn(user, dto)).rejects.toThrow('Attendance photo is required');
    await expect(rawCheckOut(user, dto)).rejects.toThrow('Attendance photo is required');
  });

  it.each([50, 100, 150, 200])('accepts Enterprise GPS accuracy of %i meters', async (accuracy) => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    const dto = { latitude: 12.3, longitude: 77.5, accuracy, locationCapturedAt: new Date().toISOString() } as any;
    await rawCheckIn(user, dto, testImage);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ checkInAccuracy: accuracy }) }));
  });

  it('rejects Enterprise GPS accuracy above 200 meters with a clear message', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    const dto = { latitude: 12.3, longitude: 77.5, accuracy: 201, locationCapturedAt: new Date().toISOString() } as any;
    await expect(rawCheckIn(user, dto, testImage)).rejects.toThrow("Location accuracy (201 m) exceeds your organization's 200 m attendance limit.");
    expect(evidence.save).not.toHaveBeenCalled();
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('uses the organization-configured Enterprise GPS accuracy threshold', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { maxGpsAccuracyMeters: 500 } } });
    await rawCheckIn(user, { latitude: 12.3, longitude: 77.5, accuracy: 250, locationCapturedAt: new Date().toISOString() } as any, testImage);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ checkInAccuracy: 250 }) }));

    prisma.attendanceRecord.create.mockClear();
    await expect(rawCheckIn(user, { latitude: 12.3, longitude: 77.5, accuracy: 501, locationCapturedAt: new Date().toISOString() } as any, testImage))
      .rejects.toThrow("Location accuracy (501 m) exceeds your organization's 500 m attendance limit.");
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('returns the tenant-specific effective location policy to the authorized capture flow', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { maxGpsAccuracyMeters: 450 } } });
    await expect(service.requirements(user)).resolves.toMatchObject({ requireLocation: true, maxGpsAccuracyMeters: 450 });
  });

  it('revalidates an organization office geofence on the server and scopes it to the employee branch', async () => {
    (employee as any).branchId = 'branch-1';
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { geofenceRequired: true, maxGpsAccuracyMeters: 100 } } });
    prisma.branch.findMany.mockResolvedValue([{ id: 'branch-1', name: 'Bengaluru office', latitude: 12.9716, longitude: 77.5946, allowedRadiusMeters: 200 }]);
    await rawCheckIn(user, { latitude: 12.972, longitude: 77.5946, accuracy: 20, locationCapturedAt: new Date().toISOString() } as any, testImage);
    expect(prisma.branch.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', id: 'branch-1', isActive: true }) }));
    expect(prisma.attendanceRecord.create).toHaveBeenCalled();
    delete (employee as any).branchId;
  });

  it('rejects coordinates outside the configured geofence and does not store evidence', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { geofenceRequired: true } } });
    prisma.branch.findMany.mockResolvedValue([{ id: 'branch-1', name: 'Bengaluru office', latitude: 12.9716, longitude: 77.5946, allowedRadiusMeters: 200 }]);
    await expect(rawCheckIn(user, { latitude: 12.98, longitude: 77.5946, accuracy: 5, locationCapturedAt: new Date().toISOString() } as any, testImage)).rejects.toBeInstanceOf(ForbiddenException);
    expect(evidence.save).not.toHaveBeenCalled();
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('fails closed when geofencing is mandatory but no office geofence is configured', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { geofenceRequired: true } } });
    prisma.branch.findMany.mockResolvedValue([]);
    await expect(rawCheckIn(user, { latitude: 12.9716, longitude: 77.5946, accuracy: 5, locationCapturedAt: new Date().toISOString() } as any, testImage)).rejects.toThrow('no active office geofence is configured');
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it.each(['employee', 'hr_admin', 'org_admin', 'platform_admin'])('applies the same 200 meter GPS limit to %s users', async (role) => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    const dto = { latitude: 12.3, longitude: 77.5, accuracy: 200, locationCapturedAt: new Date().toISOString() } as any;
    await rawCheckIn({ ...user, role }, dto, testImage);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ checkInAccuracy: 200 }) }));
  });

  it('continues to reject invalid Enterprise coordinates before storing the image', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    const dto = { latitude: 91, longitude: 77.5, accuracy: 250, locationCapturedAt: new Date().toISOString() } as any;
    await expect(rawCheckIn(user, dto, testImage)).rejects.toThrow('Attendance location could not be verified');
    expect(evidence.save).not.toHaveBeenCalled();
  });

  it('persists employee check-in image and location proof', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    const employeeUser = { ...user, role: 'employee' };
    const image = { buffer: Buffer.from('image'), size: 5, mimetype: 'image/jpeg', originalname: 'camera.jpg' };
    await service.checkIn(employeeUser, { latitude: 12.3, longitude: 77.5, accuracy: 9, locationCapturedAt: new Date().toISOString() } as any, image);
    expect(evidence.save).toHaveBeenCalledWith(image, 'org-1', 'emp-1');
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ checkInImageRef: 'proof.jpg', checkInLatitude: 12.3, checkInLongitude: 77.5, checkInAccuracy: 9 }) }));
  });

  it('persists employee check-out image and location proof', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue({ plan: { key: 'enterprise', entitlements: {} }, entitlements: { attendanceLocationRequired: true } });
    const employeeUser = { ...user, role: 'employee' };
    const image = { buffer: Buffer.from('image'), size: 5, mimetype: 'image/jpeg', originalname: 'camera.jpg' };
    prisma.attendanceRecord.findFirst.mockResolvedValue({ id: 'att-1', checkInAt: new Date(Date.now() - 60_000), shiftId: 'shift-1', date: new Date(), status: 'PRESENT', notes: null });
    const result = await service.checkOut(employeeUser, { latitude: 12.3, longitude: 77.5, accuracy: 9, locationCapturedAt: new Date().toISOString() } as any, image);
    expect(result.id).toBe('att-1');
    expect(evidence.save).toHaveBeenCalledWith(image, 'org-1', 'emp-1');
    expect(prisma.attendanceRecord.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'att-1', checkOutAt: null }, data: expect.objectContaining({ checkOutImageRef: 'proof.jpg', checkOutLatitude: 12.3, checkOutLongitude: 77.5, checkOutAccuracy: 9 }) }));
  });

  it('rejects check-out when no open record exists', async () => {
    prisma.attendanceRecord.findFirst.mockResolvedValue(null);
    await expect(service.checkOut(user, { employeeId: 'emp-1' } as any)).rejects.toThrow('No open attendance record found');
  });

  it('turns a concurrent duplicate clock-out into a safe conflict and removes its unused evidence', async () => {
    prisma.attendanceRecord.findFirst.mockResolvedValue({ id: 'att-open', checkInAt: new Date(Date.now() - 60_000), shiftId: 'shift-1', date: new Date(), status: 'PRESENT', notes: null });
    prisma.attendanceRecord.update.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Record was already updated', { code: 'P2025', clientVersion: 'test' }));
    await expect(service.checkOut(user, { employeeId: 'emp-1' } as any)).rejects.toBeInstanceOf(ConflictException);
    expect(evidence.remove).toHaveBeenCalledWith('proof.jpg');
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('stores the daily work duration after deducting multiple break sessions', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T17:00:00.000Z'));
    prisma.attendanceRecord.findFirst.mockResolvedValue({
      id: 'att-1',
      checkInAt: new Date('2026-12-09T08:00:00.000Z'),
      shiftId: 'shift-1',
      date: new Date('2026-12-09T00:00:00.000Z'),
      status: 'PRESENT',
      notes: null,
    });
    prisma.attendanceBreak.findMany.mockResolvedValue([
      { startedAt: new Date('2026-12-09T10:00:00.000Z'), endedAt: new Date('2026-12-09T10:15:00.000Z'), durationMinutes: 15 },
      { startedAt: new Date('2026-12-09T14:00:00.000Z'), endedAt: new Date('2026-12-09T14:30:00.000Z'), durationMinutes: 30 },
    ]);

    await service.checkOut(user, { employeeId: 'emp-1' } as any);

    expect(prisma.attendanceRecord.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ actualWorkMinutes: 495 }),
    }));
    jest.useRealTimers();
  });

  it('rejects check-out before check-in', async () => {
    prisma.attendanceRecord.findFirst.mockResolvedValue({ id: 'att-1', checkInAt: new Date(Date.now() + 60_000), shiftId: 'shift-1', date: new Date('2024-01-01T00:00:00Z'), status: 'PRESENT', notes: null });
    await expect(service.checkOut(user, { employeeId: 'emp-1' } as any)).rejects.toThrow('Check-out must be after check-in');
  });

  it('marks a late check-in', async () => {
    prisma.employeeShiftAssignment.findFirst.mockResolvedValue({ shift: { ...shift, startTime: '00:00', gracePeriodMinutes: 0 } });
    await service.checkIn(user, { employeeId: 'emp-1' } as any);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'LATE' }) }));
  });

  it('keeps a committed punch and photo if a late-attendance notification fails', async () => {
    prisma.employeeShiftAssignment.findFirst.mockResolvedValue({ shift: { ...shift, startTime: '00:00', gracePeriodMinutes: 0 } });
    prisma.organizationMembership.findMany.mockResolvedValue([{ userId: 'hr-user' }]);
    notifications.createForRecipients.mockRejectedValue(new Error('notification provider unavailable'));
    await expect(rawCheckIn(user, {} as any, testImage)).resolves.toMatchObject({ id: 'att-1' });
    expect(prisma.attendanceRecord.create).toHaveBeenCalled();
    expect(evidence.remove).not.toHaveBeenCalled();
  });

  it('marks an on-time check-in as present', async () => {
    prisma.employeeShiftAssignment.findFirst.mockResolvedValue({ shift: { ...shift, startTime: '23:59', gracePeriodMinutes: 0 } });
    await service.checkIn(user, { employeeId: 'emp-1' } as any);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PRESENT', lateMinutes: 0 }) }));
  });

  it('throws when employee is not in tenant', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(null);
    await expect(service.checkIn(user, { employeeId: 'other-emp' } as any)).rejects.toThrow('Employee not found');
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'other-emp', organizationId: 'org-1', deletedAt: null } }),
    );
  });

  it('resolves check-in without employeeId to the authenticated employee', async () => {
    await service.checkIn(user, {} as any);
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1', organizationId: 'org-1', deletedAt: null } }),
    );
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ employeeProfileId: 'emp-1' }) }),
    );
  });

  it('allows check-in with an explicit self employeeId', async () => {
    await service.checkIn(user, { employeeId: 'emp-1' } as any);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ employeeProfileId: 'emp-1' }) }),
    );
  });

  it('denies check-in for another employee without attendance.manage', async () => {
    await expect(service.checkIn(user, { employeeId: 'emp-2' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('denies check-out for another employee without attendance.manage', async () => {
    await expect(service.checkOut(user, { employeeId: 'emp-2' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.attendanceRecord.findFirst).not.toHaveBeenCalled();
  });

  it('allows check-out for the authenticated employee', async () => {
    prisma.attendanceRecord.findFirst.mockResolvedValue({
      id: 'att-1',
      checkInAt: new Date(Date.now() - 60_000),
      shiftId: 'shift-1',
      date: new Date('2024-01-01T00:00:00Z'),
      status: 'PRESENT',
      notes: null,
    });
    await service.checkOut(user, {} as any);
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1', organizationId: 'org-1', deletedAt: null } }),
    );
    expect(prisma.attendanceRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-1' }) }),
    );
  });

  it.each(['org_admin', 'hr_admin'])('allows %s with attendance.manage to check in and out another employee', async (role) => {
    const manager = { ...user, role, permissions: ['attendance.manage'] };
    await service.checkIn(manager, { employeeId: 'emp-2' } as any);
    prisma.attendanceRecord.findFirst.mockResolvedValue({
      id: 'att-2',
      checkInAt: new Date(Date.now() - 60_000),
      shiftId: 'shift-1',
      date: new Date('2024-01-01T00:00:00Z'),
      status: 'PRESENT',
      notes: null,
    });
    await service.checkOut(manager, { employeeId: 'emp-2' } as any);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ employeeProfileId: 'emp-2' }) }),
    );
    expect(prisma.attendanceRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-2' }) }),
    );
  });

  it('does not allow a platform administrator to punch without an organization context', async () => {
    const platformAdmin = { ...user, role: 'platform_admin', orgId: undefined };
    await expect(service.checkIn(platformAdmin, {} as any, testImage)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });
  it('creates an audit log when correcting attendance', async () => {
    prisma.attendanceRecord.findFirst.mockResolvedValue({
      id: 'att-1',
      organizationId: 'org-1',
      status: 'PRESENT',
      checkInAt: new Date('2024-01-01T08:00:00Z'),
      checkOutAt: new Date('2024-01-01T16:00:00Z'),
      notes: null,
      shiftId: 'shift-1',
      employeeProfile: { user: { timeZone: 'UTC' } },
    });

    await service.update(user, 'att-1', { status: 'PRESENT', reason: 'Correction reason' } as any);

    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'attendance.correct', entityId: 'att-1' }),
      }),
    );
  });

  it('applies search filters to attendance queries', async () => {
    await service.findAll(user, { search: 'Jane', page: 1, pageSize: 20 } as any);

    expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          employeeProfileId: 'emp-1',
          employeeProfile: expect.objectContaining({
            OR: expect.arrayContaining([
              expect.objectContaining({ employeeId: expect.any(Object) }),
              expect.objectContaining({ user: expect.any(Object) }),
            ]),
          }),
        }),
      }),
    );
  });

  it('scopes employee attendance history to the authenticated employee', async () => {
    await service.employeeHistory(user, 'emp-1', {} as any);
    expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org-1', employeeProfileId: 'emp-1' },
      }),
    );
    await expect(service.employeeHistory(user, 'emp-2', {} as any)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.findAll(user, { employeeId: 'emp-2' } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns only the authenticated employee history with break and work-minute details', async () => {
    await service.myHistory(user, { dateFrom: '2026-12-01', dateTo: '2026-12-31', page: 1, pageSize: 31 } as any);
    expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-1' }),
      select: expect.objectContaining({
        actualWorkMinutes: true,
        breaks: expect.objectContaining({ select: expect.objectContaining({ durationMinutes: true }) }),
      }),
    }));
    expect(prisma.attendanceRecord.count).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-1' }),
    }));
  });

  it('scopes attendance record and summary reads to the authenticated employee', async () => {
    prisma.attendanceRecord.findFirst.mockResolvedValue({
      id: 'att-1',
      employeeProfile: { user: { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' } },
    });
    await service.findOne(user, 'att-1');
    expect(prisma.attendanceRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'att-1',
          organizationId: 'org-1',
          employeeProfile: { userId: 'user-1' },
        }),
      }),
    );
    await expect(service.summary(user)).rejects.toThrow('Shared attendance aggregation is unavailable.');
    expect(prisma.attendanceRecord.groupBy).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.count).not.toHaveBeenCalled();
  });

  it('returns dashboard cards from the shared employee-day classification service', async () => {
    const shared = { summarizeRange: jest.fn().mockResolvedValue([{ summary: { total: 2, totalEmployees: 2, present: 1, late: 1, absent: 0, onLeave: 0, notCheckedIn: 0 } }]) };
    const summaryService = new AttendanceService(prisma as unknown as PrismaService, evidence as unknown as AttendanceEvidenceStorage, notifications as unknown as NotificationsService, shared as unknown as import('./attendance-summary.service').AttendanceSummaryService);
    const result = await summaryService.summary({ ...user, role: 'org_admin', permissions: ['attendance.view'] });

    expect(result).toMatchObject({ total: 2, totalEmployees: 2, present: 1, late: 1, absent: 0 });
    expect(shared.summarizeRange).toHaveBeenCalledWith('org-1', expect.any(String), expect.any(String), {});
  });

  it('attaches the shared daily classification to each employee roster row', async () => {
    const classification = { employeeProfileId: 'emp-2', status: 'LATE', eligible: true, productiveMinutes: 420, invalidRecord: false };
    const shared = { summarizeRange: jest.fn().mockResolvedValue([{ classifications: [classification] }]) };
    const rosterService = new AttendanceService(prisma as unknown as PrismaService, evidence as unknown as AttendanceEvidenceStorage, notifications as unknown as NotificationsService, shared as unknown as import('./attendance-summary.service').AttendanceSummaryService);
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-2', employeeId: 'E-2', departmentId: null, user: { firstName: 'John', lastName: 'Smith', email: 'john@example.com' }, department: null }]);
    prisma.attendanceRecord.findMany.mockResolvedValue([{ id: 'att-2', employeeProfileId: 'emp-2', date: new Date('2026-12-14T00:00:00.000Z'), checkInAt: new Date('2026-12-14T08:00:00.000Z'), checkOutAt: new Date('2026-12-14T16:00:00.000Z'), shift: null }]);

    const roster = await rosterService.adminRoster({ ...user, permissions: ['attendance.manage'] }, { date: '2026-12-14', page: 1, pageSize: 25 } as any);

    expect(roster.data[0]).toMatchObject({ attendance: { id: 'att-2' }, dailyClassification: classification });
    expect(shared.summarizeRange).toHaveBeenCalledWith('org-1', '2026-12-14', '2026-12-14', { employeeProfileIds: ['emp-2'] });
  });

  it('builds employee month totals from the shared, employee-scoped aggregation', async () => {
    const day = { date: '2026-12-01', summary: { total: 1, totalEmployees: 1, statusCounts: { PRESENT: 1, LATE: 0, HALF_DAY: 0, EARLY_LEAVE: 0, ABSENT: 0, APPROVED_LEAVE: 0, INCOMPLETE: 0 }, present: 1, late: 0, halfDay: 0, earlyLeave: 0, absent: 0, onLeave: 0, incomplete: 0, notScheduled: 0, future: 0, totalRecords: 1, totalProductiveMinutes: 480, unpaidLeaveDays: 0, halfDayLeaveCount: 0, attendanceDuringApprovedLeave: 0 }, classifications: [] };
    const shared = { summarizeRange: jest.fn().mockResolvedValue([day]) };
    const rangeService = new AttendanceService(prisma as unknown as PrismaService, evidence as unknown as AttendanceEvidenceStorage, notifications as unknown as NotificationsService, shared as unknown as import('./attendance-summary.service').AttendanceSummaryService);
    const result = await rangeService.mySummaryRange({ ...user, role: 'employee', permissions: ['attendance.checkin'] }, '2026-12-01', '2026-12-31');
    expect(result.summary).toMatchObject({ total: 1, present: 1, statusCounts: { PRESENT: 1 } });
    expect(shared.summarizeRange).toHaveBeenCalledWith('org-1', '2026-12-01', '2026-12-31', { employeeProfileId: 'emp-1' });
  });

  it('keeps attendance reads organization-wide for attendance.manage', async () => {
    const manager = { ...user, permissions: ['attendance.manage'] };
    await service.findAll(manager, {} as any);
    expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: 'org-1' } }),
    );
    await service.employeeHistory(manager, 'emp-2', {} as any);
    expect(prisma.attendanceRecord.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { organizationId: 'org-1', employeeProfileId: 'emp-2' } }),
    );
  });

  it('allows organization attendance summaries for HR users with attendance.view', async () => {
    const hrManager = { ...user, role: 'hr_manager', permissions: ['attendance.view'] };
    const shared = { summarizeRange: jest.fn().mockResolvedValue([{ summary: { total: 2, present: 1, absent: 1 } }]) };
    const summaryService = new AttendanceService(prisma as unknown as PrismaService, evidence as unknown as AttendanceEvidenceStorage, notifications as unknown as NotificationsService, shared as unknown as import('./attendance-summary.service').AttendanceSummaryService);
    await summaryService.summary(hrManager);
    expect(shared.summarizeRange).toHaveBeenCalledWith('org-1', expect.any(String), expect.any(String), {});
    expect(prisma.attendanceRecord.groupBy).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.findFirst).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.count).not.toHaveBeenCalled();
  });

  it('rejects check-in when attendance already recorded for the same date', async () => {
    prisma.attendanceRecord.findUnique.mockResolvedValue({ id: 'existing-att-1' });
    await expect(service.checkIn(user, { employeeId: 'emp-1' } as any)).rejects.toThrow(
      'Attendance already recorded for this date',
    );
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('treats a duplicate clock-in request as idempotent', async () => {
    const existing = { id: 'existing-att-1', checkInAt: new Date('2026-12-21T08:00:00Z'), checkOutAt: null, status: 'PRESENT' };
    prisma.attendanceRecord.findUnique.mockResolvedValue(existing);
    await expect(service.checkIn(user, { employeeId: 'emp-1' } as any)).resolves.toEqual(existing);
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('rechecks under an employee row lock and treats a concurrent same-day clock-in as idempotent', async () => {
    const existing = { id: 'existing-att-1', checkInAt: new Date('2026-12-21T08:00:00Z'), checkOutAt: null, status: 'PRESENT' };
    prisma.attendanceRecord.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    await expect(service.checkIn(user, { employeeId: 'emp-1' } as any)).resolves.toEqual(existing);
    const lockQuery = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(lockQuery.sql).toContain('FOR UPDATE');
    expect(lockQuery.values).toEqual(expect.arrayContaining(['org-1', 'emp-1']));
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    expect(evidence.remove).toHaveBeenCalledWith('proof.jpg');
  });

  it('rejects a concurrent new-date clock-in when another request opened a session first', async () => {
    const open = { id: 'open-attendance', checkInAt: new Date('2026-12-21T08:00:00Z'), checkOutAt: null };
    prisma.attendanceRecord.findUnique.mockResolvedValue(null);
    prisma.attendanceRecord.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(open);
    await expect(service.checkIn(user, { employeeId: 'emp-1', date: '2026-12-22' } as any)).rejects.toThrow('An earlier attendance session is still open');
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    expect(evidence.remove).toHaveBeenCalledWith('proof.jpg');
  });

  it('rejects starting another workday while a prior one-row daily session is still open', async () => {
    prisma.attendanceRecord.findUnique.mockResolvedValue(null);
    prisma.attendanceRecord.findFirst.mockResolvedValue({ id: 'open-yesterday', checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: null });
    await expect(service.checkIn(user, { employeeId: 'emp-1', date: '2026-12-21' } as any)).rejects.toThrow('One attendance session per employee and work date is supported');
    expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('rejects check-in for employee not in tenant', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(null);
    await expect(service.checkIn(user, { employeeId: 'other-emp' } as any)).rejects.toThrow(
      'Employee not found',
    );
  });

  it('marks late check-in when within grace period but after shift start', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2024-01-01T09:16:00.000Z'));
    prisma.employeeShiftAssignment.findFirst.mockResolvedValue({
      shift: { ...shift, startTime: '09:00', gracePeriodMinutes: 15 },
    });
    await service.checkIn(user, { employeeId: 'emp-1' } as any);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'LATE', lateMinutes: expect.any(Number) }),
      }),
    );
  });

  it('marks on-time check-in as present when within grace period', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2024-01-01T09:10:00.000Z'));
    prisma.employeeShiftAssignment.findFirst.mockResolvedValue({
      shift: { ...shift, startTime: '09:00', gracePeriodMinutes: 15 },
    });
    await service.checkIn(user, { employeeId: 'emp-1' } as any);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PRESENT', lateMinutes: 0 }),
      }),
    );
  });

  it('handles overnight shift (crosses midnight) for check-out status', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2024-01-02T06:00:00Z'));
    prisma.attendanceRecord.findFirst.mockResolvedValue({
      id: 'att-1',
      checkInAt: new Date('2024-01-01T22:00:00Z'),
      shiftId: 'shift-1',
      date: new Date('2024-01-01T00:00:00Z'),
      status: 'PRESENT',
    });
    prisma.shift.findFirst.mockResolvedValue({
      id: 'shift-1',
      name: 'Night Shift',
      startTime: '22:00',
      endTime: '06:00',
      crossesMidnight: true,
      gracePeriodMinutes: 0,
      breakMinutes: 30,
      isActive: true,
    });
    const result = await service.checkOut(user, { employeeId: 'emp-1' } as any);
    expect(result.status).toBe('PRESENT');
    expect(prisma.attendanceRecord.update).toHaveBeenCalled();
  });

  it('marks early leave when check-out before shift end (non-overnight)', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2024-01-01T16:00:00.000Z'));
    prisma.attendanceRecord.findFirst.mockResolvedValue({
      id: 'att-1',
      checkInAt: new Date('2024-01-01T08:00:00Z'),
      shiftId: 'shift-1',
      date: new Date('2024-01-01T00:00:00Z'),
      status: 'PRESENT',
    });
    prisma.shift.findFirst.mockResolvedValue({
      id: 'shift-1',
      name: 'Day Shift',
      startTime: '09:00',
      endTime: '17:00',
      crossesMidnight: false,
      gracePeriodMinutes: 0,
      breakMinutes: 30,
      isActive: true,
    });
    prisma.attendanceRecord.update.mockResolvedValueOnce({ id: 'att-1', status: 'EARLY_LEAVE' });
    const result = await service.checkOut(user, { employeeId: 'emp-1' } as any);
    expect(result.status).toBe('EARLY_LEAVE');
    expect(prisma.attendanceRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'EARLY_LEAVE' }) }),
    );
    jest.useRealTimers();
  });

  it('rejects check-out when no check-in record exists for employee', async () => {
    prisma.attendanceRecord.findFirst.mockResolvedValue(null);
    await expect(service.checkOut(user, { employeeId: 'emp-1' } as any)).rejects.toThrow(
      'No open attendance record found',
    );
  });

  it('rejects check-out without a required photo', async () => {
    await expect(rawCheckOut(user, {} as any)).rejects.toThrow('Attendance photo is required');
    expect(prisma.attendanceRecord.update).not.toHaveBeenCalled();
  });

  it('rejects check-out timestamp earlier than check-in timestamp', async () => {
    prisma.attendanceRecord.findFirst.mockResolvedValue({
      id: 'att-1',
      checkInAt: new Date(Date.now() + 60_000),
      shiftId: 'shift-1',
      date: new Date('2024-01-01T00:00:00Z'),
      status: 'PRESENT',
    });
    await expect(service.checkOut(user, { employeeId: 'emp-1' } as any)).rejects.toThrow(
      'Check-out must be after check-in',
    );
  });

  it('creates attendance record with correct source and notes', async () => {
    prisma.employeeShiftAssignment.findFirst.mockResolvedValue({ shift });
    await service.checkIn(user, { employeeId: 'emp-1', source: AttendanceSource.MANUAL, notes: 'Admin check-in' } as any);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          source: AttendanceSource.MANUAL,
          notes: 'Admin check-in',
        }),
      }),
    );
  });

  it('normalizes ISO shift dates and closes a prior assignment when replacing it', async () => {
    prisma.employeeShiftAssignment.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ effectiveFrom: new Date('2026-07-10T00:00:00.000Z') });
    prisma.employeeShiftAssignment.findMany.mockResolvedValue([{ id: 'previous-assignment' }]);
    prisma.employeeShiftAssignment.create.mockImplementation(async ({ data }: any) => data);

    await service.assignShift(user, {
      employeeId: 'emp-1',
      shiftId: 'shift-1',
      effectiveFrom: '2026-07-01T00:00:00.000Z',
    });

    expect(prisma.employeeShiftAssignment.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ effectiveFrom: { lt: new Date('2026-07-01T00:00:00.000Z') } }),
      data: { effectiveTo: new Date('2026-06-30T00:00:00.000Z') },
    }));
    expect(prisma.employeeShiftAssignment.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        effectiveFrom: new Date('2026-07-01T00:00:00.000Z'),
        effectiveTo: new Date('2026-07-09T00:00:00.000Z'),
      }),
    }));
  });

  it('creates a department-targeted shift assignment', async () => {
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-1' });
    prisma.employeeShiftAssignment.findFirst.mockResolvedValue(null);
    prisma.employeeShiftAssignment.create.mockImplementation(async ({ data }: any) => data);

    await service.assignShift(user, {
      departmentId: 'dept-1',
      shiftId: 'shift-1',
      effectiveFrom: '2026-12-10',
    });

    expect(prisma.department.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dept-1', organizationId: 'org-1', deletedAt: null },
    }));
    expect(prisma.employeeShiftAssignment.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        organizationId: 'org-1',
        employeeProfileId: null,
        departmentId: 'dept-1',
        shiftId: 'shift-1',
      }),
    }));
  });

  it('updates an existing department assignment for the effective date', async () => {
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-1' });
    prisma.employeeShiftAssignment.findFirst
      .mockResolvedValueOnce({ id: 'existing-assignment' })
      .mockResolvedValueOnce(null);
    prisma.employeeShiftAssignment.update.mockResolvedValue({ id: 'existing-assignment', shiftId: 'shift-1' });

    await service.assignShift(user, {
      departmentId: 'dept-1',
      shiftId: 'shift-1',
      effectiveFrom: '2026-12-10',
    });

    expect(prisma.employeeShiftAssignment.update).toHaveBeenCalledWith({
      where: { id: 'existing-assignment' },
      data: { shiftId: 'shift-1', effectiveTo: null },
    });
  });

  it('lists shift assignments within the current organization with frontend relations', async () => {
    const rows = [{
      id: 'assignment-1',
      organizationId: 'org-1',
      employeeProfileId: null,
      departmentId: 'dept-1',
      shift: { id: 'shift-1', name: 'Day Shift', startTime: '09:00', endTime: '17:00', isActive: true },
      employeeProfile: null,
      department: { id: 'dept-1', name: 'Engineering' },
    }];
    prisma.employeeShiftAssignment.findMany.mockResolvedValue(rows);

    await expect(service.listShiftAssignments(user)).resolves.toEqual(rows);

    expect(prisma.employeeShiftAssignment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId: 'org-1' },
      include: expect.objectContaining({ shift: expect.any(Object), employeeProfile: expect.any(Object), department: expect.any(Object) }),
    }));
  });

  it('uses the department shift when there is no individual override', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue({ ...employee, departmentId: 'dept-1' });
    const departmentShift = { ...shift, id: 'department-shift', name: 'Engineering shift' };
    prisma.employeeShiftAssignment.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ shift: departmentShift });

    await rawCheckIn(user, {} as any, testImage);

    expect(prisma.employeeShiftAssignment.findFirst).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({ employeeProfileId: 'emp-1', departmentId: null }),
    }));
    expect(prisma.employeeShiftAssignment.findFirst).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({ departmentId: 'dept-1', employeeProfileId: null }),
    }));
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ shiftId: 'department-shift' }),
    }));
  });

  it('prefers an individual shift over the department assignment', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue({ ...employee, departmentId: 'dept-1' });
    prisma.employeeShiftAssignment.findFirst.mockResolvedValueOnce({ shift });

    await rawCheckIn(user, {} as any, testImage);

    expect(prisma.employeeShiftAssignment.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.attendanceRecord.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ shiftId: shift.id }),
    }));
  });

  it('handles employee with custom timeZone for check-in', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue({
      ...employee,
      user: { ...employee.user, timeZone: 'America/New_York' },
    });
    prisma.employeeShiftAssignment.findFirst.mockResolvedValue({ shift: { ...shift, startTime: '09:00', gracePeriodMinutes: 0 } });
    await service.checkIn(user, { employeeId: 'emp-1' } as any);
    expect(prisma.attendanceRecord.create).toHaveBeenCalled();
  });

  it('restores persisted break countdown state after loading employee attendance', async () => {
    const startedAt = new Date(Date.now() - 6 * 60_000);
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { maxShortBreakMinutes: 10, permittedShortBreaks: 2, totalShortBreakMinutes: 20 } } });
    prisma.attendanceRecord.findUnique.mockResolvedValue({ id: 'att-1', checkInAt: new Date(Date.now() - 60 * 60_000), checkOutAt: null, status: 'PRESENT', lateMinutes: 0, breaks: [{ id: 'break-1', startedAt, endedAt: null }], shift });

    const result = await service.myStatus(user);

    expect(result.status).toBe('ON_BREAK');
    expect(result.activeBreak?.remainingMinutes).toBe(4);
    expect(result.activeBreak?.startedAt).toEqual(startedAt);
  });

  it('uses the baseline short-break allowance when the organization has no custom policy', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: {} });
    prisma.attendanceRecord.findUnique.mockResolvedValue({ id: 'att-1', checkInAt: new Date(Date.now() - 60_000), checkOutAt: null, breaks: [] });
    prisma.attendanceBreak.create.mockResolvedValue({ id: 'break-1', attendanceRecordId: 'att-1', organizationId: 'org-1' });

    await expect(service.startBreak({ ...user, role: 'hr_manager' })).resolves.toMatchObject({ allowedMinutes: 15 });
  });

  it('automatically ends expired breaks and returns the post-break duty status with productive time', async () => {
    const startedAt = new Date(Date.now() - 16 * 60_000);
    const record = {
      id: 'att-1',
      date: new Date(new Date().toISOString().slice(0, 10)),
      checkInAt: new Date(Date.now() - 60 * 60_000),
      checkOutAt: null,
      status: 'PRESENT',
      lateMinutes: 0,
      breaks: [{ id: 'break-1', startedAt, endedAt: null, durationMinutes: null }],
      shift,
    };
    prisma.attendanceRecord.findUnique.mockResolvedValue(record);
    prisma.organization.findUnique.mockResolvedValue({ settings: {} });
    prisma.attendanceBreak.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.myStatus(user);

    expect(result.status).toBe('ON_DUTY');
    expect(result.activeBreak).toBeNull();
    expect(result.productiveSeconds).toBeGreaterThanOrEqual(45 * 60);
    expect(prisma.attendanceBreak.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'break-1', organizationId: 'org-1', endedAt: null },
      data: expect.objectContaining({ durationMinutes: 15 }),
    }));
  });

  it('persists a short break against the current organization attendance record', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { attendancePolicy: { maxShortBreakMinutes: 10, permittedShortBreaks: 2, totalShortBreakMinutes: 20 } } });
    prisma.attendanceRecord.findUnique.mockResolvedValue({ id: 'att-1', checkInAt: new Date(Date.now() - 60 * 60_000), checkOutAt: null, breaks: [] });
    prisma.attendanceBreak.create.mockResolvedValue({ id: 'break-1', attendanceRecordId: 'att-1', organizationId: 'org-1' });

    await expect(service.startBreak({ ...user, role: 'hr_manager' })).resolves.toMatchObject({ id: 'break-1', allowedMinutes: 10 });
    expect(prisma.attendanceBreak.create).toHaveBeenCalledWith({ data: { organizationId: 'org-1', attendanceRecordId: 'att-1', employeeProfileId: 'emp-1' } });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'attendance.break.start' }) }));
  });

  it('rejects organization administrator break starts before reading attendance records', async () => {
    await expect(service.startBreak(user)).rejects.toThrow('Organization administrators cannot start personal attendance breaks');
    expect(prisma.attendanceRecord.findUnique).not.toHaveBeenCalled();
  });
});
