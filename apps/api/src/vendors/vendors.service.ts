import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, VendorPaymentStatus, VendorStatus } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedRequest } from '../auth/auth.types';
import { CreateVendorDto, CreateVendorPurchaseDto, UpdateVendorDto, VendorListQueryDto } from './dto/vendor.dto';

type Actor = NonNullable<AuthenticatedRequest['user']>;
type VendorFilter = Omit<VendorListQueryDto, 'page' | 'limit' | 'sortBy' | 'sortOrder'>;

@Injectable()
export class VendorsService {
  private readonly logger = new Logger(VendorsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private generateVendorCode(): string {
    return `VND-${randomBytes(6).toString('hex').toUpperCase()}`;
  }

  private isVendorCodeCollision(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false;
    const target = error.meta?.target;
    const constraint = error.meta?.constraint;
    const description = [constraint, ...(Array.isArray(target) ? target : [target])].filter(Boolean).join(' ');
    return /vendorCode|Vendor_organizationId_vendorCode_key/i.test(description);
  }

  private logUnexpectedFailure(operation: string, organizationId: string, actorId: string, error: unknown) {
    if (error instanceof HttpException) return;
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      this.logger.error(`${operation} failed (organizationId=${organizationId}, actorId=${actorId}, prismaCode=${error.code})`);
    } else {
      this.logger.error(`${operation} failed (organizationId=${organizationId}, actorId=${actorId}, error=${error instanceof Error ? error.message : String(error)})`);
    }
  }

  private async authorize(actor: Actor, write = false) {
    if (!actor.orgId) throw new ForbiddenException('Organization context is required');
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { userId: actor.sub, organizationId: actor.orgId, isActive: true, organization: { deletedAt: null } },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });
    if (!membership) throw new ForbiddenException('No active organization membership');
    const roleKey = membership.role?.key;
    if (roleKey === 'org_admin') return { organizationId: actor.orgId, roleKey };
    const permissions = membership.role?.permissions.map(({ permission }) => permission.key) ?? [];
    if (write && roleKey === 'hr_manager') throw new ForbiddenException('HR Managers may view vendors but cannot administer them');
    const permission = write ? 'vendors.manage' : 'vendors.view';
    if (permissions.includes(permission) || (!write && permissions.includes('vendors.manage'))) return { organizationId: actor.orgId, roleKey };
    throw new ForbiddenException(`Missing ${permission} permission`);
  }

  private filter(organizationId: string, query: VendorFilter): Prisma.VendorWhereInput {
    const where: Prisma.VendorWhereInput = { organizationId, archivedAt: null };
    if (query.status) where.status = query.status;
    if (query.category) where.category = { equals: query.category, mode: 'insensitive' };
    if (query.search?.trim()) {
      const search = query.search.trim();
      where.OR = ['vendorName', 'email', 'contactPerson', 'category'].map((field) => ({ [field]: { contains: search, mode: 'insensitive' } })) as Prisma.VendorWhereInput[];
    }
    if (query.from || query.to) {
      where.createdAt = { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) };
    }
    return where;
  }

  private async audit(organizationId: string, actorId: string, action: string, id: string, oldValues?: Prisma.InputJsonValue, newValues?: Prisma.InputJsonValue) {
    return this.prisma.auditLog.create({ data: { organizationId, userId: actorId, action, entityType: 'Vendor', entityId: id, oldValues, newValues } });
  }

  async create(actor: Actor, dto: CreateVendorDto) {
    const { organizationId, roleKey } = await this.authorize(actor, true);
    if (dto.rating !== undefined && roleKey !== 'org_admin') throw new ForbiddenException('Only organization administrators may set vendor ratings');
    const duplicate = await this.prisma.vendor.findFirst({ where: { organizationId, archivedAt: null, vendorName: { equals: dto.vendorName.trim(), mode: 'insensitive' }, category: { equals: dto.category.trim(), mode: 'insensitive' } }, select: { id: true } });
    if (duplicate) throw new ConflictException('A vendor with this name and category already exists in your organization');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const vendor = await tx.vendor.create({ data: {
            vendorCode: this.generateVendorCode(), organizationId,
            vendorName: dto.vendorName.trim(), category: dto.category.trim(), contactPerson: dto.contactPerson.trim(),
            email: dto.email?.trim().toLowerCase() || null, phone: dto.phone, address: dto.address, taxId: dto.taxId,
            paymentTerms: dto.paymentTerms, description: dto.description,
            invoiceDetails: dto.invoiceDetails ?? dto.description ?? null,
            paymentDetails: dto.paymentDetails ?? dto.notes ?? null,
            paymentStatus: dto.paymentStatus ?? VendorPaymentStatus.DUE, status: dto.status, rating: dto.rating, notes: dto.notes,
            createdById: actor.sub,
          } });
          await tx.auditLog.create({ data: { organizationId, userId: actor.sub, action: 'vendor.create', entityType: 'Vendor', entityId: vendor.id, newValues: { vendorName: vendor.vendorName, category: vendor.category, status: vendor.status, paymentStatus: vendor.paymentStatus, vendorCode: vendor.vendorCode } } });
          return vendor;
        });
      } catch (error) {
        if (this.isVendorCodeCollision(error) && attempt < 4) continue;
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('A vendor with matching unique details already exists in your organization');
        this.logUnexpectedFailure('Vendor create', organizationId, actor.sub, error);
        throw error;
      }
    }
    throw new ConflictException('Could not allocate a unique vendor code. Please retry.');
  }

  async list(actor: Actor, query: VendorListQueryDto) {
    const { organizationId } = await this.authorize(actor);
    if (query.from && query.to && new Date(query.from) > new Date(query.to)) throw new BadRequestException('The start date must not be after the end date');
    const where = this.filter(organizationId, query);
    const allowedSort = ['vendorName', 'category', 'contactPerson', 'status', 'rating', 'createdAt', 'updatedAt'];
    const sortBy = allowedSort.includes(query.sortBy ?? '') ? query.sortBy! : 'createdAt';
    const sortOrder: Prisma.SortOrder = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const [items, total] = await this.prisma.$transaction([
      this.prisma.vendor.findMany({ where, orderBy: { [sortBy]: sortOrder }, skip: (page - 1) * limit, take: limit }),
      this.prisma.vendor.count({ where }),
    ]);
    const purchaseTotals = items.length ? await this.prisma.vendorPurchase.groupBy({
      by: ['vendorId'], where: { organizationId, vendorId: { in: items.map((vendor) => vendor.id) }, status: 'VALID' },
      _count: { _all: true }, _sum: { totalAmount: true }, _min: { purchaseDate: true }, _max: { purchaseDate: true },
    }) : [];
    const totalsByVendor = new Map(purchaseTotals.map((purchase) => [purchase.vendorId, purchase]));
    return { items: items.map((vendor) => {
      const purchase = totalsByVendor.get(vendor.id);
      return { ...vendor, purchaseCount: purchase?._count._all ?? 0, totalSpend: purchase?._sum.totalAmount?.toString() ?? '0.00', firstPurchaseDate: purchase?._min.purchaseDate ?? null, lastPurchaseDate: purchase?._max.purchaseDate ?? null };
    }), page, limit, total, pages: Math.ceil(total / limit) };
  }

  async stats(actor: Actor) {
    const { organizationId } = await this.authorize(actor);
    const where: Prisma.VendorWhereInput = { organizationId, archivedAt: null };
    const [total, grouped, categoryGroups] = await Promise.all([
      this.prisma.vendor.count({ where }),
      this.prisma.vendor.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.vendor.groupBy({ by: ['category'], where, _count: { _all: true }, orderBy: { category: 'asc' } }),
    ]);
    const counts = Object.fromEntries(grouped.map((entry) => [entry.status, entry._count._all]));
    return { total, active: counts[VendorStatus.ACTIVE] ?? 0, inactive: counts[VendorStatus.INACTIVE] ?? 0, pending: counts[VendorStatus.PENDING] ?? 0, onHold: counts[VendorStatus.ON_HOLD] ?? 0, categories: categoryGroups.map((entry) => ({ category: entry.category, count: entry._count._all })) };
  }

  async get(actor: Actor, id: string) {
    const { organizationId } = await this.authorize(actor);
    const vendor = await this.prisma.vendor.findFirst({ where: { id, organizationId, archivedAt: null } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    const audit = await this.prisma.auditLog.findMany({ where: { organizationId, entityType: 'Vendor', entityId: id }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, action: true, oldValues: true, newValues: true, createdAt: true, user: { select: { firstName: true, lastName: true } } } });
    const [purchaseCount, spend, firstPurchase, lastPurchase, purchases] = await Promise.all([
      this.prisma.vendorPurchase.count({ where: { organizationId, vendorId: id, status: 'VALID' } }),
      this.prisma.vendorPurchase.aggregate({ where: { organizationId, vendorId: id, status: 'VALID' }, _sum: { totalAmount: true } }),
      this.prisma.vendorPurchase.findFirst({ where: { organizationId, vendorId: id, status: 'VALID' }, orderBy: { purchaseDate: 'asc' } }),
      this.prisma.vendorPurchase.findFirst({ where: { organizationId, vendorId: id, status: 'VALID' }, orderBy: { purchaseDate: 'desc' } }),
      this.prisma.vendorPurchase.findMany({ where: { organizationId, vendorId: id }, orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }], take: 100 }),
    ]);
    return { ...vendor, audit, purchaseCount, totalSpend: spend._sum.totalAmount?.toString() ?? '0.00', firstPurchaseDate: firstPurchase?.purchaseDate ?? null, lastPurchaseDate: lastPurchase?.purchaseDate ?? null, purchases: purchases.map((purchase) => ({ ...purchase, outstandingAmount: purchase.amountPaid == null ? null : new Prisma.Decimal(purchase.totalAmount).minus(purchase.amountPaid).toFixed(2) })) };
  }

  async createPurchase(actor: Actor, dto: CreateVendorPurchaseDto) {
    const { organizationId } = await this.authorize(actor, true);
    const vendor = await this.prisma.vendor.findFirst({ where: { id: dto.vendorId, organizationId, archivedAt: null } });
    if (!vendor) throw new NotFoundException('Active vendor not found in your organization');
    const totalAmount = new Prisma.Decimal(dto.totalPrice).toDecimalPlaces(2);
    const requestedPaid = dto.amountPaid === undefined ? null : new Prisma.Decimal(dto.amountPaid).toDecimalPlaces(2);
    const amountPaid = dto.paymentStatus === 'Paid' ? totalAmount : requestedPaid ?? new Prisma.Decimal(0);
    if (amountPaid.gt(totalAmount)) throw new BadRequestException('Paid amount cannot exceed the total price');
    if (dto.paymentStatus === 'Paid' && requestedPaid && !requestedPaid.equals(totalAmount)) throw new BadRequestException('A paid purchase must have paid amount equal to the total price');
    if (['Unpaid', 'Due'].includes(dto.paymentStatus) && amountPaid.gt(0)) throw new BadRequestException('Unpaid or due purchases cannot have a paid amount');
    if (dto.paymentStatus === 'Partially Paid' && (!amountPaid.gt(0) || !amountPaid.lt(totalAmount))) throw new BadRequestException('A partially paid purchase requires a paid amount greater than zero and less than the total price');
    return this.prisma.$transaction(async (tx) => {
      const purchase = await tx.vendorPurchase.create({ data: {
        organizationId, vendorId: vendor.id, purchaseDate: new Date(dto.purchaseDate), description: dto.description.trim(),
        quantity: new Prisma.Decimal(1), unitPrice: totalAmount, totalAmount,
        subdescription: dto.subdescription?.trim() || null, paymentStatus: dto.paymentStatus, amountPaid,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null, createdById: actor.sub,
      } });
      await tx.auditLog.create({ data: { organizationId, userId: actor.sub, action: 'vendor.purchase.create', entityType: 'VendorPurchase', entityId: purchase.id, newValues: { vendorId: vendor.id, description: purchase.description, totalAmount: totalAmount.toString(), purchaseDate: purchase.purchaseDate.toISOString() } } });
      return { ...purchase, outstandingAmount: purchase.amountPaid == null ? null : new Prisma.Decimal(purchase.totalAmount).minus(purchase.amountPaid).toFixed(2) };
    });
  }

  async getPurchase(actor: Actor, id: string) {
    const { organizationId } = await this.authorize(actor);
    const purchase = await this.prisma.vendorPurchase.findFirst({ where: { id, organizationId }, include: { vendor: { select: { id: true, vendorName: true, category: true } } } });
    if (!purchase) throw new NotFoundException('Purchase not found');
    return { ...purchase, outstandingAmount: purchase.amountPaid == null ? null : new Prisma.Decimal(purchase.totalAmount).minus(purchase.amountPaid).toFixed(2) };
  }

  async update(actor: Actor, id: string, dto: UpdateVendorDto) {
    const { organizationId, roleKey } = await this.authorize(actor, true);
    if (dto.rating !== undefined && roleKey !== 'org_admin') throw new ForbiddenException('Only organization administrators may set vendor ratings');
    const old = await this.prisma.vendor.findFirst({ where: { id, organizationId, archivedAt: null } });
    if (!old) throw new NotFoundException('Vendor not found');
    if (dto.vendorName !== undefined || dto.category !== undefined) {
      const duplicate = await this.prisma.vendor.findFirst({
        where: {
          organizationId,
          archivedAt: null,
          vendorName: { equals: (dto.vendorName ?? old.vendorName).trim(), mode: 'insensitive' },
          category: { equals: (dto.category ?? old.category).trim(), mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (duplicate && duplicate.id !== id) throw new ConflictException('A vendor with this name and category already exists in your organization');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const data: Prisma.VendorUncheckedUpdateManyInput = {
          ...dto,
          ...(dto.invoiceDetails === undefined && dto.description !== undefined ? { invoiceDetails: dto.description } : {}),
          ...(dto.paymentDetails === undefined && dto.notes !== undefined ? { paymentDetails: dto.notes } : {}),
          ...(dto.email !== undefined ? { email: dto.email?.trim().toLowerCase() || null } : {}),
          updatedById: actor.sub,
        };
        const result = await tx.vendor.updateMany({ where: { id, organizationId, archivedAt: null }, data });
        if (result.count !== 1) throw new NotFoundException('Vendor not found');
        const updated = await tx.vendor.findFirst({ where: { id, organizationId, archivedAt: null } });
        if (!updated) throw new NotFoundException('Vendor not found');
        await tx.auditLog.create({ data: { organizationId, userId: actor.sub, action: 'vendor.update', entityType: 'Vendor', entityId: id, oldValues: { changedFields: Object.keys(dto), vendorName: old.vendorName, category: old.category, status: old.status, paymentStatus: old.paymentStatus }, newValues: { changedFields: Object.keys(dto), vendorName: updated.vendorName, category: updated.category, status: updated.status, paymentStatus: updated.paymentStatus } } });
        return updated;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('A vendor with matching unique details already exists in your organization');
      this.logUnexpectedFailure('Vendor update', organizationId, actor.sub, error);
      throw error;
    }
  }

  async changeStatus(actor: Actor, id: string, status: VendorStatus) {
    return this.update(actor, id, { status });
  }

  async archive(actor: Actor, id: string) {
    const { organizationId } = await this.authorize(actor, true);
    const old = await this.prisma.vendor.findFirst({ where: { id, organizationId, archivedAt: null } });
    if (!old) throw new NotFoundException('Vendor not found');
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.vendor.updateMany({ where: { id, organizationId, archivedAt: null }, data: { status: VendorStatus.INACTIVE, archivedAt: new Date(), updatedById: actor.sub } });
      if (result.count !== 1) throw new NotFoundException('Vendor not found');
      await tx.auditLog.create({ data: { organizationId, userId: actor.sub, action: 'vendor.archive', entityType: 'Vendor', entityId: id, oldValues: { status: old.status }, newValues: { status: VendorStatus.INACTIVE, archived: true } } });
    });
    return { archived: true };
  }

  async exportCsv(actor: Actor, query: VendorFilter) {
    const { organizationId } = await this.authorize(actor);
    if (query.from && query.to && new Date(query.from) > new Date(query.to)) throw new BadRequestException('The start date must not be after the end date');
    const rows = await this.prisma.vendor.findMany({ where: this.filter(organizationId, query), orderBy: { vendorName: 'asc' } });
    const cell = (value: unknown) => {
      let text = value == null ? '' : String(value);
      if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const header = ['Vendor', 'Category', 'Contact Person', 'Email', 'Phone', 'Address', 'Invoice/Bill Details', 'Payment Details', 'Payment Status', 'Status', 'Rating', 'Created At'];
    const lines = rows.map((row) => [row.vendorName, row.category, row.contactPerson, row.email, row.phone, row.address, row.invoiceDetails, row.paymentDetails, row.paymentStatus, row.status, row.rating, row.createdAt.toISOString()].map(cell).join(','));
    return [header.map(cell).join(','), ...lines].join('\r\n');
  }
}
