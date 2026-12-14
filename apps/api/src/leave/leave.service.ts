import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { LeaveStatus, LeaveHalfDayPeriod, LeaveTransactionType, Prisma, LeaveApprovalStatus, AttendanceStatus, AttendanceSource, LeaveApplication, LeaveType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from '../auth/crypto';
import { CreateLeaveTypeDto } from './dto/create-leave-type.dto';
import { UpdateLeaveTypeDto } from './dto/update-leave-type.dto';
import { QueryLeaveTypesDto } from './dto/query-leave-types.dto';
import { QueryLeaveBalancesDto } from './dto/query-leave-balances.dto';
import { AdjustBalanceDto } from './dto/adjust-balance.dto';
import { CreateLeaveApplicationDto } from './dto/create-leave-application.dto';
import { QueryLeaveApplicationsDto } from './dto/query-leave-applications.dto';
import { DepartmentLeavePolicyDto } from './dto/department-leave-policy.dto';
import { NotificationsService } from '../notifications/notifications.service';

export interface LeavePaginatedResult<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

@Injectable()
export class LeaveService {
  private readonly logger = new Logger(LeaveService.name);

  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService) {}

  private async notifyHr(orgId: string, actorId: string, eventKey: string, eventType: string, title: string, message: string, applicationId: string) {
    const recipients = await this.prisma.organizationMembership.findMany({ where: { organizationId: orgId, userId: { not: actorId }, isActive: true, accountAccessStatus: 'ACTIVE', role: { OR: [{ key: 'org_admin' }, { key: 'hr_manager', permissions: { some: { permission: { key: 'leave.approve' } } } }] } }, select: { userId: true } });
    await this.notifications.createForRecipients(recipients.map(({ userId }) => ({ organizationId: orgId, recipientUserId: userId, eventKey, eventType, title, message, relatedEntityType: 'LeaveApplication', relatedEntityId: applicationId })));
  }

  private async withDevelopmentDiagnostics<T>(operation: string, action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (process.env.NODE_ENV === 'development') {
        const details = error instanceof Error ? error : null;
        const errorRecord =
          typeof error === 'object' && error !== null
            ? (error as Record<string, unknown>)
            : {};
        const sanitize = (value: string) =>
          value
            .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
            .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[redacted-id]')
            .replace(/\b(?:postgres(?:ql)?|mysql):\/\/\S+/gi, '[redacted-database-url]')
            .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
            .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted-token]');
        const rawMeta = errorRecord.meta;
        const safeMeta =
          typeof rawMeta === 'object' && rawMeta !== null
            ? Object.fromEntries(
                ['modelName', 'field_name', 'column_name', 'constraint', 'database_name', 'schema']
                  .filter((key) => key in rawMeta)
                  .map((key) => {
                    const value = (rawMeta as Record<string, unknown>)[key];
                    return [key, typeof value === 'string' ? sanitize(value) : value];
                  }),
              )
            : undefined;
        const code = typeof errorRecord.code === 'string' ? errorRecord.code : undefined;

        this.logger.error(
          JSON.stringify({
            event: 'leave-query-diagnostic',
            operation,
            exception: {
              name: details?.name ?? 'UnknownError',
              message: details ? sanitize(details.message) : 'Non-Error exception',
              ...(code ? { code } : {}),
              ...(safeMeta && Object.keys(safeMeta).length > 0 ? { meta: safeMeta } : {}),
              ...(details?.stack ? { stack: sanitize(details.stack).slice(0, 8000) } : {}),
            },
          }),
        );
      }
      throw error;
    }
  }

  private getOrgId(user: JwtPayload): string {
    if (!user.orgId) throw new BadRequestException('No organization context');
    return user.orgId;
  }

  private async resolveEmployee(user: JwtPayload, employeeId?: string, delegatedPermission?: string) {
    const orgId = this.getOrgId(user);
    const employee = await this.prisma.employeeProfile.findFirst({
      where: employeeId
        ? { id: employeeId, organizationId: orgId, deletedAt: null }
        : { userId: user.sub, organizationId: orgId, deletedAt: null },
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
    });
    if (!employee) throw new NotFoundException(employeeId ? 'Employee not found' : 'Employee profile not found');
    if (
      employee.userId !== user.sub &&
      (!delegatedPermission || !user.permissions?.includes(delegatedPermission))
    ) {
      throw new ForbiddenException('You cannot access leave data for this employee');
    }
    return { orgId, employee };
  }

  private async resolveLeaveType(orgId: string, leaveTypeId: string) {
    const leaveType = await this.prisma.leaveType.findFirst({
      where: { id: leaveTypeId, organizationId: orgId, deletedAt: null },
    });
    if (!leaveType) throw new NotFoundException('Leave type not found');
    return leaveType;
  }

  private toDateOnly(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) throw new BadRequestException('Invalid date');
    return date;
  }

  private calculateDaysRequested(start: Date, end: Date, halfDayPeriod?: LeaveHalfDayPeriod): number {
    const ms = end.getTime() - start.getTime();
    const calendarDays = Math.round(ms / 86400000) + 1;
    if (halfDayPeriod === LeaveHalfDayPeriod.FIRST_HALF || halfDayPeriod === LeaveHalfDayPeriod.SECOND_HALF) {
      return 0.5;
    }
    return calendarDays;
  }

  private todayUtcStart(): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  private async audit(
    user: JwtPayload,
    action: string,
    entityType: string,
    entityId: string,
    newValues?: Record<string, unknown>,
    oldValues?: Record<string, unknown>,
  ) {
    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        organizationId: user.orgId,
        action,
        entityType,
        entityId,
        oldValues: oldValues as Prisma.InputJsonValue,
        newValues: newValues as Prisma.InputJsonValue,
      },
    });
  }

  // ---- Leave types ----

  async listLeaveTypes(user: JwtPayload, query: QueryLeaveTypesDto): Promise<LeavePaginatedResult<any>> {
    const orgId = this.getOrgId(user);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const skip = (page - 1) * pageSize;

    const canManageTypes = user.permissions?.includes('leave.manage.types') ?? false;
    const showInactive = canManageTypes && (query.includeInactive === true || query.activeOnly === false);
    const where: Prisma.LeaveTypeWhereInput = { organizationId: orgId, deletedAt: null };
    if (!showInactive) {
      where.isActive = true;
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.leaveType.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { name: 'asc' },
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          paid: true,
          annualEntitlementDays: true,
          carryForwardDays: true,
          maxConsecutiveDays: true,
          advanceNoticeDays: true,
          requiresDocument: true,
          isActive: true,
          _count: { select: { applications: true, balances: true } },
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.leaveType.count({ where }),
    ]);

    return { data: items.map(({ _count, ...item }) => ({ ...item, usage: _count })), meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  async createLeaveType(user: JwtPayload, dto: CreateLeaveTypeDto) {
    const orgId = this.getOrgId(user);
    const code = dto.code.trim().toUpperCase();

    const duplicate = await this.prisma.leaveType.findFirst({
      where: { organizationId: orgId, code },
    });
    if (duplicate) throw new BadRequestException('Leave type code already exists');

    let created: LeaveType;
    try {
      created = await this.prisma.leaveType.create({
      data: {
        organizationId: orgId,
        code,
        name: dto.name.trim(),
        description: dto.description ?? null,
        paid: dto.paid,
        annualEntitlementDays: dto.annualEntitlementDays,
        carryForwardDays: dto.carryForwardDays ?? 0,
        maxConsecutiveDays: dto.maxConsecutiveDays ?? null,
        advanceNoticeDays: dto.advanceNoticeDays ?? 0,
        requiresDocument: dto.requiresDocument ?? false,
        isActive: dto.isActive ?? true,
      },
      });
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') throw new ConflictException('Leave type code already exists');
      throw error;
    }

    await this.audit(user, 'leave.type.create', 'LeaveType', created.id, { id: created.id, code: created.code, name: created.name });
    return created;
  }

  async updateLeaveType(user: JwtPayload, id: string, dto: UpdateLeaveTypeDto) {
    const orgId = this.getOrgId(user);

    const existing = await this.prisma.leaveType.findFirst({
      where: { id, organizationId: orgId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Leave type not found');

    const code = dto.code?.trim().toUpperCase();
    if (code && code !== existing.code) {
      const duplicate = await this.prisma.leaveType.findFirst({
        where: { organizationId: orgId, code, id: { not: id } },
      });
      if (duplicate) throw new BadRequestException('Leave type code already exists');
    }

    const updated = await this.prisma.leaveType.update({
      where: { id },
      data: {
        code: code ?? existing.code,
        name: dto.name !== undefined ? dto.name.trim() : existing.name,
        description: dto.description !== undefined ? dto.description : existing.description,
        paid: dto.paid !== undefined ? dto.paid : existing.paid,
        annualEntitlementDays: dto.annualEntitlementDays !== undefined ? dto.annualEntitlementDays : existing.annualEntitlementDays,
        carryForwardDays: dto.carryForwardDays !== undefined ? dto.carryForwardDays : existing.carryForwardDays,
        maxConsecutiveDays: dto.maxConsecutiveDays !== undefined ? dto.maxConsecutiveDays : existing.maxConsecutiveDays,
        advanceNoticeDays: dto.advanceNoticeDays !== undefined ? dto.advanceNoticeDays : existing.advanceNoticeDays,
        requiresDocument: dto.requiresDocument !== undefined ? dto.requiresDocument : existing.requiresDocument,
        isActive: dto.isActive !== undefined ? dto.isActive : existing.isActive,
      },
    });

    await this.audit(
      user,
      'leave.type.update',
      'LeaveType',
      id,
      { code: updated.code, name: updated.name, isActive: updated.isActive },
      { code: existing.code, name: existing.name, isActive: existing.isActive },
    );
    return updated;
  }

  async deleteLeaveType(user: JwtPayload, id: string) {
    const orgId = this.getOrgId(user);

    const existing = await this.prisma.leaveType.findFirst({
      where: { id, organizationId: orgId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Leave type not found');

    const hasHistorical = await this.prisma.leaveApplication.count({
      where: { organizationId: orgId, leaveTypeId: id },
    });
    if (hasHistorical > 0) {
      throw new BadRequestException('Leave type has historical applications and cannot be removed');
    }

    const updated = await this.prisma.leaveType.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });

    await this.audit(user, 'leave.type.delete', 'LeaveType', id, { code: updated.code });
    return { deleted: true, id };
  }

  // ---- Leave balances ----

  async listBalances(user: JwtPayload, query: QueryLeaveBalancesDto): Promise<LeavePaginatedResult<any>> {
    return this.withDevelopmentDiagnostics('listBalances', () => this.listBalancesQuery(user, query));
  }

  private async listBalancesQuery(user: JwtPayload, query: QueryLeaveBalancesDto): Promise<LeavePaginatedResult<any>> {
    const orgId = this.getOrgId(user);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const skip = (page - 1) * pageSize;

    const where: Prisma.LeaveBalanceWhereInput = { organizationId: orgId };
    const canViewOrganization = user.permissions?.includes('leave.manage.balances') ?? false;
    let targetEmployeeId: string | undefined;

    if (query.employeeId || !canViewOrganization) {
      const { employee } = await this.resolveEmployee(
        user,
        query.employeeId,
        'leave.manage.balances',
      );
      where.employeeProfileId = employee.id;
      targetEmployeeId = employee.id;
    }

    if (targetEmployeeId) {
      const year = query.periodStart ? this.toDateOnly(query.periodStart).getUTCFullYear() : new Date().getUTCFullYear();
      await this.syncEmployeeDepartmentPolicies(user, orgId, targetEmployeeId, year);
    }

    if (query.leaveTypeId) {
      const leaveType = await this.resolveLeaveType(orgId, query.leaveTypeId);
      where.leaveTypeId = leaveType.id;
    }

    if (query.periodStart) {
      where.periodStart = this.toDateOnly(query.periodStart);
    }
    if (query.periodEnd) {
      where.periodEnd = this.toDateOnly(query.periodEnd);
    }
    const [items, total] = await this.prisma.$transaction([
      this.prisma.leaveBalance.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          leaveType: { select: { id: true, name: true, code: true, paid: true } },
          employeeProfile: {
            select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true, email: true } } },
          },
        },
      }),
      this.prisma.leaveBalance.count({ where }),
    ]);

    return { data: items, meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  async getEmployeeBalances(user: JwtPayload, employeeId: string): Promise<LeavePaginatedResult<any>> {
    return this.listBalances(user, { employeeId, page: 1, pageSize: 50 } as any);
  }

  async listDepartmentPolicies(user: JwtPayload, year: number) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException('Policy year must be between 2000 and 2100');
    return this.prisma.departmentLeavePolicy.findMany({
      where: { organizationId: this.getOrgId(user), year },
      include: { department: { select: { id: true, name: true } }, leaveType: { select: { id: true, name: true, code: true } } },
      orderBy: [{ department: { name: 'asc' } }, { leaveType: { name: 'asc' } }],
    });
  }

  async setDepartmentPolicy(user: JwtPayload, dto: DepartmentLeavePolicyDto) {
    const orgId = this.getOrgId(user);
    const department = await this.prisma.department.findFirst({ where: { id: dto.departmentId, organizationId: orgId, deletedAt: null }, select: { id: true } });
    if (!department) throw new NotFoundException('Department not found in this organization');
    const leaveType = await this.resolveLeaveType(orgId, dto.leaveTypeId);
    const periodStart = new Date(Date.UTC(dto.year, 0, 1));
    const periodEnd = new Date(Date.UTC(dto.year, 11, 31));
    const entitlement = Number(dto.entitlementDays);
    const policy = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.departmentLeavePolicy.upsert({
        where: { organizationId_departmentId_leaveTypeId_year: { organizationId: orgId, departmentId: department.id, leaveTypeId: leaveType.id, year: dto.year } },
        create: { organizationId: orgId, departmentId: department.id, leaveTypeId: leaveType.id, year: dto.year, entitlementDays: entitlement },
        update: { entitlementDays: entitlement },
        include: { department: { select: { id: true, name: true } }, leaveType: { select: { id: true, name: true, code: true } } },
      });
      const employees = await tx.employeeProfile.findMany({ where: { organizationId: orgId, departmentId: department.id, deletedAt: null }, select: { id: true } });
      for (const employee of employees) {
        const balance = await tx.leaveBalance.findUnique({
          where: { organizationId_employeeProfileId_leaveTypeId_periodStart_periodEnd: { organizationId: orgId, employeeProfileId: employee.id, leaveTypeId: leaveType.id, periodStart, periodEnd } },
        });
        const adjustment = Number(balance?.adjustmentDays ?? 0);
        const accrued = Number(balance?.accruedDays ?? 0);
        const used = Number(balance?.usedDays ?? 0);
        const pending = Number(balance?.pendingDays ?? 0);
        const available = entitlement + accrued + adjustment - used - pending;
        const updated = balance
          ? await tx.leaveBalance.update({ where: { id: balance.id }, data: { entitlementDays: entitlement, availableDays: available } })
          : await tx.leaveBalance.create({ data: { organizationId: orgId, employeeProfileId: employee.id, leaveTypeId: leaveType.id, periodStart, periodEnd, entitlementDays: entitlement, availableDays: available } });
        const entitlementChange = entitlement - Number(balance?.entitlementDays ?? 0);
        if (!balance || entitlementChange !== 0) {
          await tx.leaveBalanceLedger.create({ data: { organizationId: orgId, leaveBalanceId: updated.id, employeeProfileId: employee.id, leaveTypeId: leaveType.id, transactionType: LeaveTransactionType.ENTITLEMENT, days: entitlementChange || entitlement, balanceAfter: available, reason: `Department policy allocation for ${dto.year}`, createdById: user.sub } });
        }
      }
      return saved;
    });
    await this.audit(user, 'leave.department-policy.set', 'DepartmentLeavePolicy', policy.id, { departmentId: department.id, leaveTypeId: leaveType.id, year: dto.year, entitlementDays: entitlement });
    return policy;
  }

  private async currentBalance(tx: Prisma.TransactionClient, orgId: string, employeeId: string, leaveTypeId: string, onDate: Date) {
    return tx.leaveBalance.findFirst({
      where: {
        organizationId: orgId,
        employeeProfileId: employeeId,
        leaveTypeId,
        periodStart: { lte: onDate },
        periodEnd: { gte: onDate },
      },
    });
  }

  private async balanceForDepartmentPolicy(tx: Prisma.TransactionClient, user: JwtPayload, orgId: string, employeeId: string, leaveTypeId: string, onDate: Date) {
    const year = onDate.getUTCFullYear();
    const periodStart = new Date(Date.UTC(year, 0, 1));
    const periodEnd = new Date(Date.UTC(year, 11, 31));
    const employee = await tx.employeeProfile.findFirst({ where: { id: employeeId, organizationId: orgId, deletedAt: null }, select: { departmentId: true } });
    if (!employee?.departmentId) return this.currentBalance(tx, orgId, employeeId, leaveTypeId, onDate);
    const policy = await tx.departmentLeavePolicy.findUnique({
      where: { organizationId_departmentId_leaveTypeId_year: { organizationId: orgId, departmentId: employee.departmentId, leaveTypeId, year } },
      select: { entitlementDays: true },
    });
    if (!policy) return this.currentBalance(tx, orgId, employeeId, leaveTypeId, onDate);

    const balance = await tx.leaveBalance.findUnique({
      where: { organizationId_employeeProfileId_leaveTypeId_periodStart_periodEnd: { organizationId: orgId, employeeProfileId: employeeId, leaveTypeId, periodStart, periodEnd } },
    });
    const entitlement = Number(policy.entitlementDays);
    const accrued = Number(balance?.accruedDays ?? 0);
    const adjustment = Number(balance?.adjustmentDays ?? 0);
    const used = Number(balance?.usedDays ?? 0);
    const pending = Number(balance?.pendingDays ?? 0);
    const available = entitlement + accrued + adjustment - used - pending;
    const saved = balance
      ? await tx.leaveBalance.update({ where: { id: balance.id }, data: { entitlementDays: entitlement, availableDays: available } })
      : await tx.leaveBalance.create({ data: { organizationId: orgId, employeeProfileId: employeeId, leaveTypeId, periodStart, periodEnd, entitlementDays: entitlement, availableDays: available } });
    const entitlementChange = entitlement - Number(balance?.entitlementDays ?? 0);
    if (!balance || entitlementChange !== 0) {
      await tx.leaveBalanceLedger.create({ data: { organizationId: orgId, leaveBalanceId: saved.id, employeeProfileId: employeeId, leaveTypeId, transactionType: LeaveTransactionType.ENTITLEMENT, days: entitlementChange || entitlement, balanceAfter: available, reason: `Department policy allocation for ${year}`, createdById: user.sub } });
    }
    return saved;
  }

  private async syncEmployeeDepartmentPolicies(user: JwtPayload, orgId: string, employeeId: string, year: number) {
    const periodStart = new Date(Date.UTC(year, 0, 1));
    await this.prisma.$transaction(async (tx) => {
      const employee = await tx.employeeProfile.findFirst({ where: { id: employeeId, organizationId: orgId, deletedAt: null }, select: { departmentId: true } });
      if (!employee?.departmentId) return;
      const policies = await tx.departmentLeavePolicy.findMany({ where: { organizationId: orgId, departmentId: employee.departmentId, year }, select: { leaveTypeId: true } });
      for (const policy of policies) {
        await this.balanceForDepartmentPolicy(tx, user, orgId, employeeId, policy.leaveTypeId, periodStart);
      }
    });
  }

  async adjustBalance(user: JwtPayload, dto: AdjustBalanceDto) {
    const orgId = this.getOrgId(user);
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { id: dto.employeeId, organizationId: orgId, deletedAt: null },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const leaveType = await this.resolveLeaveType(orgId, dto.leaveTypeId);

    const amount = Number(dto.amount);
    if (Number.isNaN(amount)) throw new BadRequestException('Invalid adjustment amount');

    const result = await this.prisma.$transaction(async (tx: any) => {
      const balance = await tx.leaveBalance.findFirst({
        where: { organizationId: orgId, employeeProfileId: employee.id, leaveTypeId: leaveType.id },
        orderBy: { periodStart: 'desc' },
      });
      if (!balance) {
        if (amount <= 0) throw new NotFoundException('No leave allocation exists to adjust. Create a positive initial allocation first.');
        const today = this.todayUtcStart();
        const periodStart = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
        const periodEnd = new Date(Date.UTC(today.getUTCFullYear(), 11, 31));
        const initialized = await tx.leaveBalance.upsert({
          where: { organizationId_employeeProfileId_leaveTypeId_periodStart_periodEnd: { organizationId: orgId, employeeProfileId: employee.id, leaveTypeId: leaveType.id, periodStart, periodEnd } },
          create: { organizationId: orgId, employeeProfileId: employee.id, leaveTypeId: leaveType.id, periodStart, periodEnd, entitlementDays: 0, adjustmentDays: amount, availableDays: amount },
          update: { adjustmentDays: { increment: amount }, availableDays: { increment: amount } },
        });
        await tx.leaveBalanceLedger.create({ data: { organizationId: orgId, leaveBalanceId: initialized.id, employeeProfileId: employee.id, leaveTypeId: leaveType.id, transactionType: dto.transactionType ?? LeaveTransactionType.ADJUSTMENT, days: amount, balanceAfter: initialized.availableDays, reason: dto.reason, createdById: user.sub } });
        await this.audit(user, 'leave.balance.initialize', 'LeaveBalance', initialized.id, { amount, balanceAfter: Number(initialized.availableDays), leaveTypeId: leaveType.id, employeeId: employee.id });
        return initialized;
      }

      const available = Number(balance.availableDays);
      if (amount < 0 && available + amount < 0) {
        throw new BadRequestException('Insufficient available balance for adjustment');
      }

      if (amount < 0) {
        const updated = await tx.leaveBalance.updateMany({
          where: { id: balance.id, availableDays: { gte: -amount } },
          data: {
            availableDays: { decrement: -amount },
            adjustmentDays: { increment: -amount },
          },
        });
        if (updated.count === 0) throw new ConflictException('Concurrent modification prevented');
      } else {
        await tx.leaveBalance.updateMany({
          where: { id: balance.id },
          data: {
            availableDays: { increment: amount },
            adjustmentDays: { increment: amount },
          },
        });
      }

      const balanceAfter = available + amount;
      await tx.leaveBalanceLedger.create({
        data: {
          organizationId: orgId,
          leaveBalanceId: balance.id,
          employeeProfileId: employee.id,
          leaveTypeId: leaveType.id,
          transactionType: dto.transactionType ?? LeaveTransactionType.ADJUSTMENT,
          days: amount,
          balanceAfter,
          reason: dto.reason,
          createdById: user.sub,
        },
      });

      await this.audit(user, 'leave.balance.adjust', 'LeaveBalance', balance.id, { amount, balanceAfter });

      return balance;
    });

    return result;
  }

  // ---- Leave applications ----

  async listApplications(user: JwtPayload, query: QueryLeaveApplicationsDto): Promise<LeavePaginatedResult<any>> {
    return this.withDevelopmentDiagnostics('listApplications', () => this.listApplicationsQuery(user, query));
  }

  async listMyApplications(user: JwtPayload, query: QueryLeaveApplicationsDto): Promise<LeavePaginatedResult<any>> {
    const { employee } = await this.resolveEmployee(user);
    return this.withDevelopmentDiagnostics('listMyApplications', () => this.listApplicationsQuery(user, { ...query, employeeId: employee.id }));
  }

  private async listApplicationsQuery(user: JwtPayload, query: QueryLeaveApplicationsDto): Promise<LeavePaginatedResult<any>> {
    const orgId = this.getOrgId(user);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const skip = (page - 1) * pageSize;

    const where: Prisma.LeaveApplicationWhereInput = { organizationId: orgId };
    const canViewOrganization = user.permissions?.includes('leave.approve') ?? false;

    if (query.employeeId || !canViewOrganization) {
      const { employee } = await this.resolveEmployee(user, query.employeeId, 'leave.approve');
      where.employeeProfileId = employee.id;
    }

    if (query.leaveTypeId) {
      const leaveType = await this.resolveLeaveType(orgId, query.leaveTypeId);
      where.leaveTypeId = leaveType.id;
    }

    if (query.status) where.status = query.status;

    if (query.dateFrom || query.dateTo) {
      where.AND = [];
      if (query.dateFrom) where.AND.push({ startDate: { gte: this.toDateOnly(query.dateFrom) } });
      if (query.dateTo) where.AND.push({ endDate: { lte: this.toDateOnly(query.dateTo) } });
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.leaveApplication.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          leaveType: { select: { id: true, code: true, name: true, paid: true } },
          employeeProfile: {
            select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true, email: true } } },
          },
          approvals: { orderBy: { level: 'asc' } },
        },
      }),
      this.prisma.leaveApplication.count({ where }),
    ]);

    return { data: items, meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  async getApplication(user: JwtPayload, id: string) {
    const orgId = this.getOrgId(user);
    const canViewOrganization = user.permissions?.includes('leave.approve') ?? false;
    const application = await this.prisma.leaveApplication.findFirst({
      where: {
        id,
        organizationId: orgId,
        ...(!canViewOrganization ? { employeeProfile: { userId: user.sub } } : {}),
      },
      include: {
        leaveType: { select: { id: true, code: true, name: true, paid: true } },
        employeeProfile: {
          select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true, email: true } } },
        },
        approvals: { orderBy: { level: 'asc' } },
        balanceLedgerEntries: true,
      },
    });
    if (!application) throw new NotFoundException('Leave application not found');
    return application;
  }

  async createApplication(user: JwtPayload, dto: CreateLeaveApplicationDto) {
    const { orgId, employee } = await this.resolveEmployee(user, dto.employeeId);
    const leaveType = await this.resolveLeaveType(orgId, dto.leaveTypeId);
    if (!leaveType.isActive) throw new BadRequestException('Leave type is inactive');

    const start = this.toDateOnly(dto.startDate);
    const end = this.toDateOnly(dto.endDate);
    if (end < start) throw new BadRequestException('End date must be on or after start date');

    const halfDayPeriod = dto.halfDayPeriod ?? LeaveHalfDayPeriod.FULL_DAY;
    if (halfDayPeriod !== LeaveHalfDayPeriod.FULL_DAY && start.getTime() !== end.getTime()) {
      throw new BadRequestException('Half-day requests must be for a single day');
    }

    const daysRequested = this.calculateDaysRequested(start, end, halfDayPeriod);

    if (leaveType.maxConsecutiveDays && daysRequested > leaveType.maxConsecutiveDays) {
      throw new BadRequestException(`Leave request exceeds maximum consecutive days (${leaveType.maxConsecutiveDays})`);
    }

    const noticeDays = Number(leaveType.advanceNoticeDays ?? 0);
    if (noticeDays > 0) {
      const today = this.todayUtcStart();
      const earliest = new Date(today.getTime() + noticeDays * 86400000);
      if (start < earliest) throw new BadRequestException(`Leave must be requested at least ${noticeDays} day(s) in advance`);
    }

    // requiresDocument is acknowledged; supporting-attachment submission is deferred to a later phase.

    let application: LeaveApplication;
    try {
      application = await this.prisma.$transaction(async (tx: any) => {
        const overlapping = await tx.leaveApplication.findFirst({
          where: {
            organizationId: orgId,
            employeeProfileId: employee.id,
            status: { in: [LeaveStatus.PENDING, LeaveStatus.APPROVED] },
            startDate: { lte: end },
            endDate: { gte: start },
          },
          select: { id: true },
        });
        if (overlapping) throw new ConflictException('This request overlaps an existing pending or approved leave application');
        const balance = await this.balanceForDepartmentPolicy(tx, user, orgId, employee.id, leaveType.id, start);
        if (!balance) throw new NotFoundException('No leave allocation is configured for this leave type and period. Ask your organization administrator to initialize your leave balance from the organization policy.');

        const available = Number(balance.availableDays);
        if (available < daysRequested) throw new BadRequestException('Insufficient leave balance');

        const updated = await tx.leaveBalance.updateMany({
          where: { id: balance.id, availableDays: { gte: daysRequested } },
          data: {
            pendingDays: { increment: daysRequested },
            availableDays: { decrement: daysRequested },
          },
        });
        if (updated.count === 0) throw new ConflictException('Concurrent modification prevented');

        const created = await tx.leaveApplication.create({
          data: {
            organizationId: orgId,
            employeeProfileId: employee.id,
            leaveTypeId: leaveType.id,
            startDate: start,
            endDate: end,
            halfDayPeriod,
            daysRequested,
            reason: dto.reason,
            status: LeaveStatus.PENDING,
            submittedAt: new Date(),
          },
        });

        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: employee.id,
            leaveTypeId: leaveType.id,
            leaveApplicationId: created.id,
            transactionType: LeaveTransactionType.USAGE_RESERVATION,
            days: daysRequested,
            balanceAfter: available - daysRequested,
            reason: `Reservation for leave application ${created.id}`,
            createdById: user.sub,
          },
        });

        const employeeWithManager = await tx.employeeProfile.findUnique({
          where: { id: employee.id },
          select: { manager: { select: { userId: true } } },
        });
        if (employeeWithManager?.manager?.userId) {
          await tx.leaveApproval.create({
            data: {
              leaveApplicationId: created.id,
              approverId: employeeWithManager.manager.userId,
              level: 1,
            },
          });
        }

        return created;
      });
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException || error instanceof ConflictException) {
        throw error;
      }
      throw new BadRequestException(error instanceof Error ? error.message : 'Failed to create leave application');
    }

    await this.audit(user, 'leave.application.create', 'LeaveApplication', application.id, {
      leaveTypeId: leaveType.id,
      daysRequested,
      halfDayPeriod,
    });
    await this.notifyHr(orgId, user.sub, `leave:${application.id}:submitted`, 'LEAVE_SUBMITTED', 'New leave request', 'An employee submitted a leave request for review.', application.id);

    return application;
  }
  async listPendingApprovals(user: JwtPayload) {
    const orgId = this.getOrgId(user);
    return this.prisma.leaveApproval.findMany({
      where: {
        approverId: user.sub,
        status: LeaveApprovalStatus.PENDING,
        leaveApplication: { organizationId: orgId, status: LeaveStatus.PENDING },
      },
      orderBy: { createdAt: 'asc' },
      include: {
        leaveApplication: {
          include: {
            leaveType: { select: { id: true, code: true, name: true, paid: true } },
            employeeProfile: {
              select: { id: true, employeeId: true, userId: true, user: { select: { firstName: true, lastName: true, email: true } } },
            },
            approvals: { orderBy: { level: 'asc' } },
          },
        },
      },
    });
  }

  async approveApplication(user: JwtPayload, id: string, comment?: string) {
    const orgId = this.getOrgId(user);

    let result: { application: any; finalized: boolean };
    try {
      result = await this.prisma.$transaction(async (tx: any) => {
        const application = await tx.leaveApplication.findFirst({
          where: { id, organizationId: orgId },
          include: { approvals: true, employeeProfile: true },
        });
        if (!application) throw new NotFoundException('Leave application not found');
        if (application.status !== LeaveStatus.PENDING) throw new BadRequestException('Leave application is not pending');

        const approval = application.approvals.find((a: any) => a.approverId === user.sub && a.status === LeaveApprovalStatus.PENDING);
        if (!approval) throw new ForbiddenException('You are not an approver for this application');

        const pendingLevels = application.approvals.filter((a: any) => a.status === LeaveApprovalStatus.PENDING).map((a: any) => a.level);
        const currentLevel = Math.min(...pendingLevels);
        if (approval.level !== currentLevel) throw new BadRequestException('A previous approval level is still pending');

        const approvalUpdate = await tx.leaveApproval.updateMany({
          where: { id: approval.id, status: LeaveApprovalStatus.PENDING },
          data: { status: LeaveApprovalStatus.APPROVED, comment: comment ?? null, actedAt: new Date() },
        });
        if (approvalUpdate.count === 0) throw new ConflictException('Approval already processed');

        const remainingPending = application.approvals.filter((a: any) => a.id !== approval.id && a.status === LeaveApprovalStatus.PENDING);
        if (remainingPending.length > 0) {
          return { application, finalized: false };
        }

        await tx.leaveApplication.update({
          where: { id },
          data: { status: LeaveStatus.APPROVED, reviewedById: user.sub, reviewedAt: new Date(), reviewComment: comment ?? null },
        });

        const balance = await this.currentBalance(tx, orgId, application.employeeProfileId, application.leaveTypeId, application.startDate);
        if (!balance) throw new NotFoundException('No leave balance found for the requested leave period');

        const days = Number(application.daysRequested);
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { pendingDays: { decrement: days }, usedDays: { increment: days } },
        });

        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: application.employeeProfileId,
            leaveTypeId: application.leaveTypeId,
            leaveApplicationId: id,
            transactionType: LeaveTransactionType.USAGE_CONFIRMATION,
            days,
            balanceAfter: Number(balance.availableDays),
            reason: `Confirmation for leave application ${id}`,
            createdById: user.sub,
          },
        });

        await this.syncAttendanceOnApproval(tx, orgId, application);

        const updated = await tx.leaveApplication.findFirst({
          where: { id, organizationId: orgId },
          include: { leaveType: true, employeeProfile: { include: { user: true } }, approvals: { orderBy: { level: 'asc' } } },
        });
        return { application: updated, finalized: true };
      });
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException || error instanceof ForbiddenException || error instanceof ConflictException) {
        throw error;
      }
      throw new BadRequestException(error instanceof Error ? error.message : 'Failed to approve leave application');
    }

    await this.audit(user, 'leave.application.approve', 'LeaveApplication', id, { comment: comment ?? null, finalized: result.finalized });
    if (result.finalized) {
      await this.notifyHr(orgId, user.sub, `leave:${id}:approved`, 'LEAVE_APPROVED', 'Leave request approved', 'A leave request was approved.', id);
      const applicant = await this.prisma.employeeProfile.findFirst({ where: { id: result.application.employeeProfileId, organizationId: orgId }, select: { userId: true } });
      if (applicant?.userId) await this.notifications.createForRecipients([{ organizationId: orgId, recipientUserId: applicant.userId, eventKey: `leave:${id}:approved`, eventType: 'LEAVE_APPROVED', title: 'Leave request approved', message: 'Your leave request was approved.', relatedEntityType: 'LeaveApplication', relatedEntityId: id }]);
    }
    return result.application;
  }

  async rejectApplication(user: JwtPayload, id: string, reason: string) {
    const orgId = this.getOrgId(user);

    let result: any;
    try {
      result = await this.prisma.$transaction(async (tx: any) => {
        const application = await tx.leaveApplication.findFirst({
          where: { id, organizationId: orgId },
          include: { approvals: true },
        });
        if (!application) throw new NotFoundException('Leave application not found');
        if (application.status !== LeaveStatus.PENDING) throw new BadRequestException('Leave application is not pending');

        const approval = application.approvals.find((a: any) => a.approverId === user.sub && a.status === LeaveApprovalStatus.PENDING);
        if (!approval) throw new ForbiddenException('You are not an approver for this application');

        const pendingLevels = application.approvals.filter((a: any) => a.status === LeaveApprovalStatus.PENDING).map((a: any) => a.level);
        const currentLevel = Math.min(...pendingLevels);
        if (approval.level !== currentLevel) throw new BadRequestException('A previous approval level is still pending');

        const approvalUpdate = await tx.leaveApproval.updateMany({
          where: { id: approval.id, status: LeaveApprovalStatus.PENDING },
          data: { status: LeaveApprovalStatus.REJECTED, comment: reason, actedAt: new Date() },
        });
        if (approvalUpdate.count === 0) throw new ConflictException('Approval already processed');

        await tx.leaveApplication.update({
          where: { id },
          data: { status: LeaveStatus.REJECTED, reviewedById: user.sub, reviewedAt: new Date(), reviewComment: reason },
        });

        const balance = await this.currentBalance(tx, orgId, application.employeeProfileId, application.leaveTypeId, application.startDate);
        if (!balance) throw new NotFoundException('No leave balance found for the requested leave period');

        const days = Number(application.daysRequested);
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { pendingDays: { decrement: days }, availableDays: { increment: days } },
        });

        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: application.employeeProfileId,
            leaveTypeId: application.leaveTypeId,
            leaveApplicationId: id,
            transactionType: LeaveTransactionType.USAGE_RELEASE,
            days: -days,
            balanceAfter: Number(balance.availableDays) + days,
            reason: `Release for rejected leave application ${id}`,
            createdById: user.sub,
          },
        });

        const updated = await tx.leaveApplication.findFirst({
          where: { id, organizationId: orgId },
          include: { leaveType: true, employeeProfile: { include: { user: true } }, approvals: { orderBy: { level: 'asc' } } },
        });
        return updated;
      });
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException || error instanceof ForbiddenException || error instanceof ConflictException) {
        throw error;
      }
      throw new BadRequestException(error instanceof Error ? error.message : 'Failed to reject leave application');
    }

    await this.audit(user, 'leave.application.reject', 'LeaveApplication', id, { reason });
    await this.notifyHr(orgId, user.sub, `leave:${id}:rejected`, 'LEAVE_REJECTED', 'Leave request rejected', 'A leave request was rejected.', id);
    const applicant = await this.prisma.employeeProfile.findFirst({ where: { id: result.employeeProfileId, organizationId: orgId }, select: { userId: true } });
    if (applicant?.userId) await this.notifications.createForRecipients([{ organizationId: orgId, recipientUserId: applicant.userId, eventKey: `leave:${id}:rejected`, eventType: 'LEAVE_REJECTED', title: 'Leave request rejected', message: 'Your leave request was not approved.', relatedEntityType: 'LeaveApplication', relatedEntityId: id }]);
    return result;
  }

  async cancelApplication(user: JwtPayload, id: string, reason?: string) {
    const orgId = this.getOrgId(user);

    const result = await this.prisma.$transaction(async (tx: any) => {
      const application = await tx.leaveApplication.findFirst({
        where: { id, organizationId: orgId },
        include: { employeeProfile: true },
      });
      if (!application) throw new NotFoundException('Leave application not found');
      if (application.status === LeaveStatus.CANCELLED) throw new ConflictException('Leave application already cancelled');
      if (application.status === LeaveStatus.REJECTED) throw new BadRequestException('Rejected leave applications cannot be cancelled');

      const canManage = user.permissions?.includes('leave.cancel');
      const isOwner = application.employeeProfile?.userId === user.sub;
      if (!canManage && !isOwner) throw new ForbiddenException('You cannot cancel this leave application');

      const days = Number(application.daysRequested);

      if (application.status === LeaveStatus.PENDING) {
        const balance = await this.currentBalance(tx, orgId, application.employeeProfileId, application.leaveTypeId, application.startDate);
        if (!balance) throw new NotFoundException('No leave balance found for the requested leave period');

        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { pendingDays: { decrement: days }, availableDays: { increment: days } },
        });

        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: application.employeeProfileId,
            leaveTypeId: application.leaveTypeId,
            leaveApplicationId: id,
            transactionType: LeaveTransactionType.USAGE_RELEASE,
            days: -days,
            balanceAfter: Number(balance.availableDays) + days,
            reason: reason ?? `Cancellation of leave application ${id}`,
            createdById: user.sub,
          },
        });
      } else if (application.status === LeaveStatus.APPROVED) {
        const balance = await this.currentBalance(tx, orgId, application.employeeProfileId, application.leaveTypeId, application.startDate);
        if (!balance) throw new NotFoundException('No leave balance found for the requested leave period');

        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { usedDays: { decrement: days }, availableDays: { increment: days } },
        });

        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: application.employeeProfileId,
            leaveTypeId: application.leaveTypeId,
            leaveApplicationId: id,
            transactionType: LeaveTransactionType.USAGE_RELEASE,
            days: -days,
            balanceAfter: Number(balance.availableDays) + days,
            reason: reason ?? `Cancellation of approved leave application ${id}`,
            createdById: user.sub,
          },
        });

        await this.removeAttendanceOnCancellation(tx, orgId, application);
      }

      await tx.leaveApplication.update({
        where: { id },
        data: { status: LeaveStatus.CANCELLED, cancelledAt: new Date(), cancellationReason: reason ?? null },
      });

      const updated = await tx.leaveApplication.findFirst({
        where: { id, organizationId: orgId },
        include: { leaveType: true, employeeProfile: { include: { user: true } }, approvals: { orderBy: { level: 'asc' } } },
      });
      return updated;
    });

    await this.audit(user, 'leave.application.cancel', 'LeaveApplication', id, { reason: reason ?? null });
    return result;
  }

  private async syncAttendanceOnApproval(tx: any, orgId: string, application: any) {
    const start = new Date(application.startDate);
    const end = new Date(application.endDate);
    const isHalfDay = application.halfDayPeriod !== LeaveHalfDayPeriod.FULL_DAY;

    for (let cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      const dateOnly = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate()));
      const existing = await tx.attendanceRecord.findUnique({
        where: { organizationId_employeeProfileId_date: { organizationId: orgId, employeeProfileId: application.employeeProfileId, date: dateOnly } },
      });
      if (existing) continue;

      const status = isHalfDay && dateOnly.getTime() === start.getTime() ? AttendanceStatus.HALF_DAY : AttendanceStatus.ON_LEAVE;
      await tx.attendanceRecord.create({
        data: {
          organizationId: orgId,
          employeeProfileId: application.employeeProfileId,
          date: dateOnly,
          status,
          source: AttendanceSource.SYSTEM,
          notes: `Approved leave ${application.id}`,
        },
      });
    }
  }

  private async removeAttendanceOnCancellation(tx: any, orgId: string, application: any) {
    const start = new Date(application.startDate);
    const end = new Date(application.endDate);
    const dates: Date[] = [];
    for (let cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      dates.push(new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate())));
    }

    await tx.attendanceRecord.deleteMany({
      where: {
        organizationId: orgId,
        employeeProfileId: application.employeeProfileId,
        date: { in: dates },
        source: AttendanceSource.SYSTEM,
        checkInAt: null,
        checkOutAt: null,
        status: { in: [AttendanceStatus.ON_LEAVE, AttendanceStatus.HALF_DAY] },
      },
    });
  }

}
