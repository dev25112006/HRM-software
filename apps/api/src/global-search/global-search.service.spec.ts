import { GlobalSearchService } from './global-search.service';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from '../auth/crypto';

const actor = (overrides: Partial<JwtPayload> = {}): JwtPayload => ({ sub: 'user-a', email: 'hr@example.test', orgId: 'org-a', role: 'hr_manager', permissions: ['employees.view'], iat: 1, exp: 9999999999, ...overrides });

describe('GlobalSearchService', () => {
  const prisma = {
    employeeProfile: { findFirst: jest.fn(), findMany: jest.fn() },
    department: { findMany: jest.fn() },
    designation: { findMany: jest.fn() },
    payrollRecord: { findMany: jest.fn() },
    leaveApplication: { findMany: jest.fn() },
    leaveBalance: { findMany: jest.fn() },
    attendanceRecord: { findMany: jest.fn() },
    shift: { findMany: jest.fn() },
    candidate: { findMany: jest.fn() },
    jobOpening: { findMany: jest.fn() },
    organization: { findFirst: jest.fn(), findMany: jest.fn() },
    user: { findMany: jest.fn() },
    auditLog: { findMany: jest.fn() },
    tenantSubscription: { findUnique: jest.fn() },
  } as unknown as PrismaService;
  const service = new GlobalSearchService(prisma);
  beforeEach(() => { jest.clearAllMocks(); (prisma.employeeProfile.findFirst as jest.Mock).mockResolvedValue(null); (prisma.employeeProfile.findMany as jest.Mock).mockResolvedValue([]); (prisma.department.findMany as jest.Mock).mockResolvedValue([]); (prisma.designation.findMany as jest.Mock).mockResolvedValue([]); (prisma.payrollRecord.findMany as jest.Mock).mockResolvedValue([]); (prisma.leaveApplication.findMany as jest.Mock).mockResolvedValue([]); (prisma.leaveBalance.findMany as jest.Mock).mockResolvedValue([]); (prisma.attendanceRecord.findMany as jest.Mock).mockResolvedValue([]); (prisma.shift.findMany as jest.Mock).mockResolvedValue([]); (prisma.candidate.findMany as jest.Mock).mockResolvedValue([]); (prisma.jobOpening.findMany as jest.Mock).mockResolvedValue([]); (prisma.organization.findFirst as jest.Mock).mockResolvedValue(null); (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(null); });

  it('does not query for fewer than three characters', async () => {
    await expect(service.search(actor(), { q: 'ab', page: 1, limit: 10 })).resolves.toMatchObject({ items: [], total: 0 });
    expect(prisma.employeeProfile.findFirst).not.toHaveBeenCalled();
  });

  it('scopes employee results to the authenticated tenant and uses case-insensitive partial matching', async () => {
    (prisma.employeeProfile.findMany as jest.Mock).mockResolvedValue([{ id: 'employee-1', employeeId: 'PP-01', employmentStatus: 'ACTIVE', user: { firstName: 'Akshat', lastName: 'Pandey', email: 'akshat@example.test' }, department: { name: 'Engineering' }, designation: { name: 'Developer' } }]);
    const response = await service.search(actor(), { q: 'akS', page: 1, limit: 10 });
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', deletedAt: null, AND: expect.arrayContaining([expect.objectContaining({ OR: expect.arrayContaining([expect.objectContaining({ user: { firstName: { contains: 'aks', mode: 'insensitive' } } })]) })]) }) }));
    expect(response.items).toEqual([expect.objectContaining({ title: 'Akshat Pandey', href: '/employees/employee-1' })]);
  });

  it('interprets a person plus leave category as a tenant-scoped person search', async () => {
    await service.search(actor({ permissions: ['leave.view'] }), { q: 'Akash leaves', page: 1, limit: 10 });
    expect(prisma.leaveApplication.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', AND: expect.arrayContaining([expect.objectContaining({ OR: expect.arrayContaining([expect.objectContaining({ employeeProfile: { user: { firstName: { contains: 'akash', mode: 'insensitive' } } } })]) })]) }) }));
  });

  it('interprets a category plus pending status as a status-filtered search', async () => {
    await service.search(actor({ permissions: ['leave.view'] }), { q: 'Leave pending', page: 1, limit: 10 });
    expect(prisma.leaveApplication.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', status: { in: ['PENDING'] } }) }));
  });

  it('interprets attendance today as a date-bounded attendance query', async () => {
    await service.search(actor({ permissions: ['attendance.view'] }), { q: 'Attendance today', page: 1, limit: 10 });
    const call = (prisma.attendanceRecord.findMany as jest.Mock).mock.calls[0][0];
    expect(call.where.organizationId).toBe('org-a');
    expect(call.where.date.gte).toBeInstanceOf(Date);
    expect(call.where.date.lt).toBeInstanceOf(Date);
    expect(call.where.date.lt.getTime() - call.where.date.gte.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it('searches candidates when the actor has candidate permission only', async () => {
    (prisma.candidate.findMany as jest.Mock).mockResolvedValue([{ id: 'candidate-1', firstName: 'Rahul', lastName: 'Sharma', currentTitle: 'Analyst', email: 'rahul@example.test', createdAt: new Date('2026-12-01T00:00:00.000Z') }]);
    const response = await service.search(actor({ permissions: ['recruitment.view.candidates'] }), { q: 'Candidate Rahul', page: 1, limit: 10 });
    expect(prisma.jobOpening.findMany).not.toHaveBeenCalled();
    expect(prisma.candidate.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a' }) }));
    expect(response.items).toEqual([expect.objectContaining({ title: 'Rahul Sharma' })]);
  });

  it('limits an employee without management access to their own employee record', async () => {
    (prisma.employeeProfile.findFirst as jest.Mock).mockResolvedValue({ id: 'employee-self' });
    (prisma.employeeProfile.findMany as jest.Mock).mockResolvedValue([]);
    await service.search(actor({ role: 'employee', permissions: [] }), { q: 'name', page: 1, limit: 10 });
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', id: 'employee-self' }) }));
  });

  it('returns no employee data to an employee with no employee profile', async () => {
    (prisma.employeeProfile.findMany as jest.Mock).mockResolvedValue([]);
    await service.search(actor({ role: 'employee', permissions: [] }), { q: 'name', page: 1, limit: 10 });
    expect(prisma.employeeProfile.findMany).not.toHaveBeenCalled();
  });

  it('rejects platform search when the actor is not a platform admin', async () => {
    await expect(service.searchPlatform(actor(), { q: 'acme', page: 1, limit: 10 })).rejects.toThrow('Platform administration access is required');
  });

  it('returns platform user result types only when platform user view is authorized', async () => {
    const platformActor = actor({ role: 'platform_admin', orgId: null, permissions: ['platform.users.view'] });
    (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'admin-1', email: 'admin@example.test', firstName: 'Asha', lastName: 'Rao', isActive: true, createdAt: new Date('2026-12-01T00:00:00Z'), platformRole: { name: 'Super Admin' } }]);
    const response = await service.searchPlatform(platformActor, { q: 'asha', page: 1, limit: 10 });
    expect(response.items).toEqual([expect.objectContaining({ category: 'platform_users', title: 'Asha Rao', href: '/platform/users?search=admin%40example.test' })]);
    expect(prisma.organization.findMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('searches organizations and audit records under their platform permissions', async () => {
    const platformActor = actor({ role: 'platform_admin', orgId: null, permissions: ['platform.tenants.view'] });
    (prisma.organization.findMany as jest.Mock).mockResolvedValue([{ id: 'org-1', name: 'Acme', slug: 'acme', email: 'admin@acme.test', status: 'ACTIVE', createdAt: new Date('2026-12-01T00:00:00Z') }]);
    (prisma.auditLog.findMany as jest.Mock).mockResolvedValue([{ id: 'log-1', action: 'platform.workspace.created', entityType: 'Organization', entityId: 'org-1', createdAt: new Date('2026-12-02T00:00:00Z') }]);
    const response = await service.searchPlatform(platformActor, { q: 'acme', page: 1, limit: 10 });
    expect(response.items.map((item) => item.category)).toEqual(['audit_logs', 'organizations']);
    expect(prisma.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ deletedAt: null }) }));
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('does not query platform data for an actor without search permissions', async () => {
    await expect(service.searchPlatform(actor({ role: 'platform_admin', orgId: null, permissions: [] }), { q: 'acme', page: 1, limit: 10 })).resolves.toMatchObject({ items: [], total: 0 });
    expect(prisma.organization.findMany).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });
});
