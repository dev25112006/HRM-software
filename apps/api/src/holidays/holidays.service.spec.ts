import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { HolidaysService } from './holidays.service';

describe('HolidaysService', () => {
  const user: any = { sub: 'user-1', orgId: 'org-1' };
  const prisma: any = {
    organizationHoliday: {
      findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(),
    },
    branch: { findFirst: jest.fn() },
    department: { findFirst: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn((callback: (tx: any) => unknown) => callback(prisma)),
  };
  let service: HolidaysService;

  beforeEach(() => { jest.clearAllMocks(); service = new HolidaysService(prisma as PrismaService); });

  it('scopes reads to the authenticated organization', async () => {
    prisma.organizationHoliday.findMany.mockResolvedValue([]);
    await service.list(user, {});
    expect(prisma.organizationHoliday.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1' } }));
  });

  it('rejects duplicate name, date, and scope records', async () => {
    prisma.organizationHoliday.findFirst.mockResolvedValue({ id: 'holiday-1' });
    await expect(service.create(user, { name: 'Founders Day', date: '2026-10-01' })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.organizationHoliday.create).not.toHaveBeenCalled();
  });

  it('rejects a branch from another tenant', async () => {
    prisma.organizationHoliday.findFirst.mockResolvedValue(null);
    prisma.branch.findFirst.mockResolvedValue(null);
    await expect(service.create(user, { name: 'Founders Day', date: '2026-10-01', branchId: '00000000-0000-4000-8000-000000000001' })).rejects.toThrow('Branch must belong to this organization');
    expect(prisma.organizationHoliday.create).not.toHaveBeenCalled();
  });

  it('writes the holiday and audit entry in one transaction', async () => {
    prisma.organizationHoliday.findFirst.mockResolvedValue(null);
    prisma.organizationHoliday.create.mockResolvedValue({ id: 'holiday-1', name: 'Founders Day', date: new Date('2026-10-01T00:00:00.000Z'), paid: true });
    await service.create(user, { name: 'Founders Day', date: '2026-10-01' });
    expect(prisma.organizationHoliday.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', createdById: 'user-1', paid: true }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'holiday.create', organizationId: 'org-1' }) }));
  });
});
