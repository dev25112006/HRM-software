import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { VendorsService } from './vendors.service';
import { PrismaService } from '../prisma/prisma.service';

describe('VendorsService', () => {
  const actor = { sub: 'user-1', orgId: 'org-a', role: 'org_admin', permissions: [] } as const;
  type MockDb = {
    organizationMembership: { findFirst: jest.Mock };
    vendor: { create: jest.Mock; updateMany: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock; count: jest.Mock; groupBy: jest.Mock };
    vendorPurchase: { create: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock; count: jest.Mock; aggregate: jest.Mock; groupBy: jest.Mock };
    auditLog: { create: jest.Mock; findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let prisma: MockDb;
  let tx: MockDb;
  let service: VendorsService;

  beforeEach(() => {
    tx = { organizationMembership: { findFirst: jest.fn() }, vendor: { create: jest.fn(), updateMany: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() }, vendorPurchase: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), aggregate: jest.fn(), groupBy: jest.fn() }, auditLog: { create: jest.fn(), findMany: jest.fn() }, $transaction: jest.fn() };
    prisma = {
      organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'org_admin', permissions: [] } }) },
      vendor: { create: jest.fn(), updateMany: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
      vendorPurchase: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), aggregate: jest.fn(), groupBy: jest.fn() },
      auditLog: { findMany: jest.fn() },
      $transaction: jest.fn((input: unknown) => Array.isArray(input) ? Promise.all(input) : (input as (client: unknown) => unknown)(tx)),
    };
    service = new VendorsService(prisma as unknown as PrismaService);
  });

  it('creates a tenant-owned vendor and records an audit event transactionally', async () => {
    const vendor = { id: 'vendor-1', organizationId: 'org-a', vendorName: 'Acme', category: 'IT', status: 'PENDING' };
    tx.vendor.create.mockResolvedValue(vendor);
    await expect(service.create(actor, { vendorName: ' Acme ', category: ' IT ', contactPerson: 'Alex', email: 'ALEX@acme.test' })).resolves.toEqual(vendor);
    expect(tx.vendor.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-a', email: 'alex@acme.test', createdById: 'user-1' }) }));
    expect(tx.vendor.create.mock.calls[0][0].data.paymentStatus).toBe('DUE');
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-a', action: 'vendor.create' }) }));
    expect(tx.vendor.create.mock.calls[0][0].data.vendorCode).toMatch(/^VND-[A-F0-9]{12}$/);
  });

  it('does not accept a vendor code supplied by the request', async () => {
    tx.vendor.create.mockResolvedValue({ id: 'vendor-1', vendorCode: 'generated' });
    await service.create(actor, { vendorName: 'Acme', category: 'IT', contactPerson: 'Alex', vendorCode: 'ATTACKER-CODE' } as never);
    expect(tx.vendor.create.mock.calls[0][0].data.vendorCode).not.toBe('ATTACKER-CODE');
  });

  it('retries a vendor code uniqueness collision within the organization', async () => {
    tx.vendor.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('unique collision', {
      code: 'P2002', clientVersion: '6.19.3', meta: { target: 'Vendor_organizationId_vendorCode_key' },
    })).mockResolvedValueOnce({ id: 'vendor-1', vendorCode: 'VND-SECOND' });

    await expect(service.create(actor, { vendorName: 'Acme', category: 'IT', contactPerson: 'Alex' })).resolves.toEqual({ id: 'vendor-1', vendorCode: 'VND-SECOND' });
    expect(tx.vendor.create).toHaveBeenCalledTimes(2);
    expect(tx.vendor.create.mock.calls[0][0].data.vendorCode).not.toBe(tx.vendor.create.mock.calls[1][0].data.vendorCode);
  });

  it('persists invoice and payment details with the selected payment status', async () => {
    tx.vendor.create.mockResolvedValue({ id: 'vendor-1', vendorName: 'Acme', category: 'IT', status: 'PENDING', paymentStatus: 'PARTIAL' });
    await service.create(actor, {
      vendorName: 'Acme',
      category: 'IT',
      contactPerson: 'Alex',
      invoiceDetails: 'Invoice INV-102',
      paymentDetails: 'Bank transfer',
      paymentStatus: 'PARTIAL',
    });

    expect(tx.vendor.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ invoiceDetails: 'Invoice INV-102', paymentDetails: 'Bank transfer', paymentStatus: 'PARTIAL' }),
    }));
  });

  it('rejects employees without an explicit vendor permission', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'employee', permissions: [] } });
    await expect(service.list({ ...actor, role: 'employee' }, { page: 1, limit: 10 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.vendor.findMany).not.toHaveBeenCalled();
  });

  it('allows HR managers to view tenant-scoped vendors even when stale admin grants remain', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'vendors.view' } }, { permission: { key: 'vendors.manage' } }] } });
    prisma.vendor.findMany.mockResolvedValue([]);
    prisma.vendor.count.mockResolvedValue(0);
    prisma.vendorPurchase.groupBy.mockResolvedValue([]);

    await service.list({ ...actor, role: 'hr_manager' }, { page: 1, limit: 10 });

    expect(prisma.vendor.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a' }) }));
  });

  it('does not allow HR managers to perform vendor writes even when a stale vendors.manage grant remains', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'vendors.view' } }, { permission: { key: 'vendors.manage' } }] } });

    await expect(service.create({ ...actor, role: 'hr_manager' }, { vendorName: 'Acme', category: 'IT', contactPerson: 'Alex' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.vendor.create).not.toHaveBeenCalled();
  });

  it('rejects a duplicate vendor name and category in the same organization', async () => {
    prisma.vendor.findFirst.mockResolvedValue({ id: 'existing-vendor' });
    await expect(service.create(actor, { vendorName: 'Acme', category: 'IT', contactPerson: 'Alex' })).rejects.toBeInstanceOf(ConflictException);
    expect(tx.vendor.create).not.toHaveBeenCalled();
  });

  it('scopes details to the actor organization and returns not found for another tenant ID', async () => {
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.get(actor, 'vendor-from-org-b')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({ where: { id: 'vendor-from-org-b', organizationId: 'org-a', archivedAt: null } });
  });

  it('keeps tenant scope in list filters and uses validated pagination/sort keys', async () => {
    prisma.vendor.findMany.mockResolvedValue([]); prisma.vendor.count.mockResolvedValue(0);
    prisma.vendorPurchase.groupBy.mockResolvedValue([]);
    await service.list(actor, { page: 2, limit: 5, search: 'Acme', status: 'ACTIVE', sortBy: 'organizationId', sortOrder: 'asc' });
    expect(prisma.vendor.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', status: 'ACTIVE', archivedAt: null }), skip: 5, take: 5, orderBy: { createdAt: 'asc' } }));
  });

  it('returns live summary counts', async () => {
    prisma.vendor.count.mockResolvedValue(8);
      prisma.vendor.groupBy.mockResolvedValueOnce([{ status: 'ACTIVE', _count: { _all: 5 } }, { status: 'PENDING', _count: { _all: 2 } }, { status: 'ON_HOLD', _count: { _all: 1 } }]).mockResolvedValueOnce([{ category: 'IT', _count: { _all: 8 } }]);
      await expect(service.stats(actor)).resolves.toEqual({ total: 8, active: 5, inactive: 0, pending: 2, onHold: 1, categories: [{ category: 'IT', count: 8 }] });
  });

  it('archives instead of deleting and records the transition', async () => {
    prisma.vendor.findFirst.mockResolvedValue({ id: 'v1', status: 'ACTIVE' });
    tx.vendor.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.archive(actor, 'v1')).resolves.toEqual({ archived: true });
    expect(tx.vendor.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'v1', organizationId: 'org-a', archivedAt: null }, data: expect.objectContaining({ status: 'INACTIVE', updatedById: 'user-1' }) }));
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'vendor.archive' }) }));
  });

  it('scopes vendor edits by organization inside the transaction', async () => {
    prisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1', vendorName: 'Old', category: 'IT', status: 'ACTIVE' });
    tx.vendor.updateMany.mockResolvedValue({ count: 1 });
    tx.vendor.findFirst.mockResolvedValue({ id: 'vendor-1', organizationId: 'org-a', vendorName: 'Updated', category: 'IT', status: 'ACTIVE' });
    await service.update(actor, 'vendor-1', { vendorName: 'Updated' });
    expect(tx.vendor.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'vendor-1', organizationId: 'org-a', archivedAt: null } }));
  });

  it('blocks edits to a vendor ID owned by another organization', async () => {
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.update(actor, 'org-b-vendor', { vendorName: 'Attempt' })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({ where: { id: 'org-b-vendor', organizationId: 'org-a', archivedAt: null } });
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
  });

  it('uses persisted permissions instead of stale token permissions', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [] } });
    await expect(service.list({ ...actor, role: 'org_admin', permissions: ['vendors.view'] }, { page: 1, limit: 10 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.vendor.findMany).not.toHaveBeenCalled();
  });

  it('escapes CSV values and protects against spreadsheet formulas', async () => {
    prisma.vendor.findMany.mockResolvedValue([{ vendorName: '=1+1', category: 'IT', contactPerson: 'Alex', email: 'a@b.test', phone: null, status: 'ACTIVE', rating: null, createdAt: new Date('2026-01-01T00:00:00Z') }]);
    const csv = await service.exportCsv(actor, {});
    expect(csv).toContain("'=1+1");
    expect(csv.split('\r\n')).toHaveLength(2);
  });

  it('creates a purchase with server-calculated total and a tenant-scoped audit entry', async () => {
    prisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1', organizationId: 'org-a', archivedAt: null });
    tx.vendorPurchase.create.mockResolvedValue({ id: 'purchase-1', description: 'Paper', purchaseDate: new Date('2026-12-10T00:00:00Z') });
    await service.createPurchase(actor, { vendorId: 'vendor-1', purchaseDate: '2026-12-10', description: ' Paper ', totalPrice: 25, paymentStatus: 'Paid' });
    expect(tx.vendorPurchase.create).toHaveBeenCalledWith({ data: expect.objectContaining({ organizationId: 'org-a', vendorId: 'vendor-1', description: 'Paper', createdById: 'user-1' }) });
    expect(tx.vendorPurchase.create.mock.calls[0][0].data.totalAmount.toString()).toBe('25');
    expect(tx.vendorPurchase.create.mock.calls[0][0].data.amountPaid.toString()).toBe('25');
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-a', entityType: 'VendorPurchase', action: 'vendor.purchase.create' }) }));
  });

  it('validates partial payment and returns the exact outstanding amount', async () => {
    prisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1', organizationId: 'org-a', archivedAt: null });
    tx.vendorPurchase.create.mockResolvedValue({ id: 'purchase-1', purchaseDate: new Date('2026-12-10T00:00:00Z'), description: 'Paper', totalAmount: new Prisma.Decimal('100.00'), amountPaid: new Prisma.Decimal('35.25') });
    await expect(service.createPurchase(actor, { vendorId: 'vendor-1', purchaseDate: '2026-12-10', description: 'Paper', totalPrice: 100, paymentStatus: 'Partially Paid', amountPaid: 35.25 })).resolves.toMatchObject({ outstandingAmount: '64.75' });
    expect(tx.vendorPurchase.create.mock.calls[0][0].data.amountPaid.toString()).toBe('35.25');
  });

  it('rejects payment amounts above the purchase total', async () => {
    prisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1', organizationId: 'org-a', archivedAt: null });
    await expect(service.createPurchase(actor, { vendorId: 'vendor-1', purchaseDate: '2026-12-10', description: 'Paper', totalPrice: 100, paymentStatus: 'Partially Paid', amountPaid: 100.01 })).rejects.toMatchObject({ message: expect.stringContaining('cannot exceed') });
    expect(tx.vendorPurchase.create).not.toHaveBeenCalled();
  });

  it('rejects purchase creation for a vendor outside the active tenant', async () => {
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.createPurchase(actor, { vendorId: 'foreign-vendor', purchaseDate: '2026-12-10', description: 'Paper', quantity: 1, unitPrice: 2 })).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.vendorPurchase.create).not.toHaveBeenCalled();
  });

  it('denies purchase creation unless the actor has vendors.manage', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'vendors.view' } }] } });
    await expect(service.createPurchase({ ...actor, role: 'hr_manager' }, { vendorId: 'vendor-1', purchaseDate: '2026-12-10', description: 'Paper', quantity: 1, unitPrice: 2 })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not reveal purchases from another tenant', async () => {
    prisma.vendorPurchase.findFirst.mockResolvedValue(null);
    await expect(service.getPurchase(actor, 'foreign-purchase')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendorPurchase.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'foreign-purchase', organizationId: 'org-a' } }));
  });

  it('aggregates only valid purchases for visible vendors', async () => {
    prisma.vendor.findMany.mockResolvedValue([{ id: 'vendor-1', vendorName: 'Acme' }]);
    prisma.vendor.count.mockResolvedValue(1);
    prisma.vendorPurchase.groupBy.mockResolvedValue([{ vendorId: 'vendor-1', _count: { _all: 2 }, _sum: { totalAmount: { toString: () => '125.50' } }, _min: { purchaseDate: new Date('2026-01-01') }, _max: { purchaseDate: new Date('2026-02-01') } }]);
    const result = await service.list(actor, { page: 1, limit: 10 });
    expect(prisma.vendorPurchase.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-a', vendorId: { in: ['vendor-1'] }, status: 'VALID' } }));
    expect(result.items[0]).toEqual(expect.objectContaining({ purchaseCount: 2, totalSpend: '125.50', firstPurchaseDate: new Date('2026-01-01'), lastPurchaseDate: new Date('2026-02-01') }));
  });
});
