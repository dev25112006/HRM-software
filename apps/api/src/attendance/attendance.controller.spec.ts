import { ForbiddenException } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';

describe('AttendanceController authorization', () => {
  const service = {
    checkIn: jest.fn(),
    checkOut: jest.fn(),
    findAll: jest.fn(),
    summary: jest.fn(),
    mySummaryRange: jest.fn(),
    reconciliationReport: jest.fn(),
    myHistory: jest.fn(),
    listShiftAssignments: jest.fn(),
    adminRoster: jest.fn(),
    adminPunch: jest.fn(),
    bulkAdminPunch: jest.fn(),
  };
  const controller = new AttendanceController(service as any);

  beforeEach(() => jest.clearAllMocks());

  it('allows attendance.manage to use delegated check-in and organization-wide reads', () => {
    const req: any = { user: { sub: 'manager-1', permissions: ['attendance.manage'] } };
    const dto: any = { employeeId: 'employee-2' };
    const query: any = {};

    controller.checkIn(req, dto);
    controller.findAll(req, query);
    controller.summary(req);

    expect(service.checkIn).toHaveBeenCalledWith(req.user, dto, undefined, undefined);
    expect(service.findAll).toHaveBeenCalledWith(req.user, query);
    expect(service.summary).toHaveBeenCalledWith(req.user, undefined);
  });

  it('allows employee action permissions while rejecting unrelated permissions', () => {
    const req: any = { user: { sub: 'employee-1', permissions: ['attendance.checkin'] } };
    controller.checkIn(req, {} as any);
    expect(service.checkIn).toHaveBeenCalledWith(req.user, {}, undefined, undefined);

    expect(() => controller.checkOut(req, {} as any)).toThrow(ForbiddenException);
    expect(() => controller.findAll({ user: { permissions: ['leave.approve'] } } as any, {} as any))
      .toThrow(ForbiddenException);
  });

  it('allows check-in-only employees to request their own attendance history', () => {
    const req: any = { user: { sub: 'employee-1', permissions: ['attendance.checkin'] } };
    const query: any = { page: 1, pageSize: 31 };
    controller.myHistory(req, query);
    expect(service.myHistory).toHaveBeenCalledWith(req.user, query);
  });

  it('scopes range summaries to check-in users and reconciliation reports to attendance managers', () => {
    const employee: any = { user: { sub: 'employee-1', orgId: 'org-1', permissions: ['attendance.checkin'] } };
    controller.mySummaryRange(employee, { dateFrom: '2026-12-01', dateTo: '2026-12-31' } as any);
    expect(service.mySummaryRange).toHaveBeenCalledWith(employee.user, '2026-12-01', '2026-12-31');

    const manager: any = { user: { sub: 'hr-1', orgId: 'org-1', permissions: ['attendance.manage'] } };
    controller.reconciliationReport(manager, { dateFrom: '2026-12-01', dateTo: '2026-12-31' } as any);
    expect(service.reconciliationReport).toHaveBeenCalledWith(manager.user, '2026-12-01', '2026-12-31');
    expect(() => controller.reconciliationReport(employee, {} as any)).toThrow(ForbiddenException);
  });

  it('allows attendance viewers to list shift assignments and rejects unrelated roles', () => {
    const req: any = { user: { sub: 'manager-1', orgId: 'org-1', permissions: ['attendance.view'] } };

    controller.listShiftAssignments(req);

    expect(service.listShiftAssignments).toHaveBeenCalledWith(req.user);
    expect(() => controller.listShiftAssignments({ user: { permissions: ['leave.approve'] } } as any))
      .toThrow(ForbiddenException);
  });

  it('restricts administrative punch and bulk routes to attendance managers', () => {
    const manager: any = { user: { sub: 'hr-1', orgId: 'org-1', permissions: ['attendance.manage'] } };
    controller.adminPunchIn(manager, { employeeId: 'employee-1', reason: 'Verified source' } as any);
    controller.adminPunchOut(manager, { employeeId: 'employee-1', reason: 'Verified source' } as any);
    controller.bulkAdminPunchIn(manager, { employeeIds: ['employee-1'], reason: 'Verified source' } as any);
    controller.bulkAdminPunchOut(manager, { employeeIds: ['employee-1'], reason: 'Verified source' } as any);
    controller.adminRoster(manager, {} as any);
    expect(service.adminPunch).toHaveBeenNthCalledWith(1, manager.user, 'employee-1', 'PUNCH_IN', 'Verified source');
    expect(service.adminPunch).toHaveBeenNthCalledWith(2, manager.user, 'employee-1', 'PUNCH_OUT', 'Verified source');
    expect(service.bulkAdminPunch).toHaveBeenNthCalledWith(1, manager.user, { employeeIds: ['employee-1'], reason: 'Verified source' }, 'PUNCH_IN');
    expect(service.bulkAdminPunch).toHaveBeenNthCalledWith(2, manager.user, { employeeIds: ['employee-1'], reason: 'Verified source' }, 'PUNCH_OUT');
    expect(service.adminRoster).toHaveBeenCalledWith(manager.user, {});

    const employee: any = { user: { sub: 'employee-1', permissions: ['attendance.checkin'] } };
    expect(() => controller.adminPunchIn(employee, { employeeId: 'employee-2', reason: 'Verified source' } as any)).toThrow(ForbiddenException);
    expect(() => controller.bulkAdminPunchOut(employee, { employeeIds: ['employee-2'], reason: 'Verified source' } as any)).toThrow(ForbiddenException);
  });
});
