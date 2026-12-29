import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  Optional,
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
import { EmailService } from '../email/email.service';
import { calculateLeaveBalance, diagnoseLeaveBalanceDiscrepancy } from './leave-balance-calculation';
import { CreateLeavePolicyDto } from './dto/create-leave-policy.dto';
import { accruedEntitlementDays, countLeaveDays, validateLeavePolicy } from './leave-policy-calculation';
import { ReconcileLeaveBalanceDto } from './dto/reconcile-leave-balance.dto';
import { organizationLocalDate } from '../common/organization-timezone';

export interface LeavePaginatedResult<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

@Injectable()
export class LeaveService {
  private readonly logger = new Logger(LeaveService.name);

  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService, @Optional() private readonly email?: EmailService) {}

  private async queueLeaveEmail(input: { organizationId: string; recipient?: string | null; employeeName?: string; applicationId: string; event: 'submitted' | 'approved' | 'rejected'; subject: string; message: string }) {
    if (!input.recipient || !this.email) return;
    try {
      await this.email.enqueue(this.prisma, { organizationId: input.organizationId, recipient: input.recipient, category: 'LEAVE', templateKey: 'transactional_notice', data: { employeeName: input.employeeName ?? 'there', subject: input.subject, message: input.message }, idempotencyKey: `leave:${input.applicationId}:email:${input.event}`, relatedEntityType: 'LeaveApplication', relatedEntityId: input.applicationId });
    } catch {
      this.logger.warn(JSON.stringify({ event: 'leave.email.enqueue_failed', applicationId: input.applicationId, kind: input.event }));
    }
  }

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
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true } }, profileDetails: { select: { exitDate: true } } },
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

  async getEffectivePolicy(user: JwtPayload, leaveTypeId: string, onDate?: string) {
    const orgId = this.getOrgId(user);
    await this.resolveLeaveType(orgId, leaveTypeId);
    const effectiveDate = onDate ? this.toDateOnly(onDate) : await this.todayForOrganization(orgId);
    return this.prisma.leavePolicy.findFirst({ where: { organizationId: orgId, leaveTypeId, effectiveFrom: { lte: effectiveDate } }, orderBy: { effectiveFrom: 'desc' } });
  }

  async createPolicyVersion(user: JwtPayload, leaveTypeId: string, dto: CreateLeavePolicyDto) {
    const orgId = this.getOrgId(user);
    await this.resolveLeaveType(orgId, leaveTypeId);
    const effectiveFrom = this.toDateOnly(dto.effectiveFrom);
    const { effectiveFrom: _effectiveFrom, ...policyFields } = dto;
    const policy = { ...policyFields, weeklyOffDays: dto.weeklyOffDays ?? [] };
    const issue = validateLeavePolicy(policy);
    if (issue) throw new BadRequestException(issue);
    try {
      const created = await this.prisma.leavePolicy.create({ data: { organizationId: orgId, leaveTypeId, effectiveFrom, ...policy, createdById: user.sub } });
      await this.audit(user, 'leave.policy.create', 'LeavePolicy', created.id, { leaveTypeId, effectiveFrom: effectiveFrom.toISOString().slice(0, 10) });
      return created;
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') throw new ConflictException('A leave policy already exists for this type and effective date.');
      throw error;
    }
  }

  private async policyForDate(orgId: string, leaveTypeId: string, date: Date) {
    const policy = await this.prisma.leavePolicy.findFirst({ where: { organizationId: orgId, leaveTypeId, effectiveFrom: { lte: date } }, orderBy: { effectiveFrom: 'desc' } });
    if (!policy) throw new BadRequestException('Leave policy is not configured for this leave type and date. An authorized administrator must add an effective policy before this request can be calculated.');
    const issue = validateLeavePolicy(policy as any);
    if (issue) throw new BadRequestException(`Leave policy needs correction: ${issue}`);
    return policy;
  }

  private async todayForOrganization(organizationId: string): Promise<Date> {
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings)
      ? organization.settings as Record<string, unknown> : {};
    const languageSettings = settings.languageSettings && typeof settings.languageSettings === 'object' && !Array.isArray(settings.languageSettings)
      ? settings.languageSettings as Record<string, unknown> : {};
    const configuredZone = typeof settings.timezone === 'string' && settings.timezone.trim()
      ? settings.timezone.trim()
      : typeof languageSettings.timezone === 'string' && languageSettings.timezone.trim() ? languageSettings.timezone.trim() : null;
    const country = typeof settings.companyCountry === 'string' ? settings.companyCountry.trim().toLowerCase() : '';
    let timeZone = configuredZone ?? (country === 'india' ? 'Asia/Kolkata' : 'UTC');
    try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { timeZone = 'UTC'; }
    return this.toDateOnly(organizationLocalDate(new Date(), timeZone));
  }

  private async accrualHolidayDates(organizationId: string, asOf: Date, client: any = this.prisma): Promise<Set<string>> {
    const from = new Date(Date.UTC(asOf.getUTCFullYear() - 1, 0, 1));
    const holidays = await client.organizationHoliday.findMany({ where: { organizationId, status: 'ACTIVE', date: { gte: from, lte: asOf } }, select: { date: true } });
    return new Set(holidays.map((holiday: { date: Date }) => holiday.date.toISOString().slice(0, 10)));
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
          policies: { orderBy: { effectiveFrom: 'desc' }, take: 20, select: { id: true, effectiveFrom: true, annualEntitlementDays: true, accrualFrequency: true, monthlyAccrualPostingDay: true, annualAccrualMonth: true, annualAccrualDay: true, joinerProrationRule: true, exitProrationRule: true, prorationRounding: true, effectiveDateRule: true, carryForwardEligible: true, carryForwardCapDays: true, carryForwardExpiryMonths: true, dayCountingMode: true, countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: true, partialDayAllowed: true } },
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
          leavePolicy: { select: { id: true, effectiveFrom: true, annualEntitlementDays: true, accrualFrequency: true, monthlyAccrualPostingDay: true, annualAccrualMonth: true, annualAccrualDay: true, joinerProrationRule: true, exitProrationRule: true, prorationRounding: true, effectiveDateRule: true, carryForwardEligible: true, carryForwardCapDays: true, carryForwardExpiryMonths: true, dayCountingMode: true, countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: true, partialDayAllowed: true } },
          carryForwardLots: { select: { id: true, grantDays: true, remainingDays: true, expiresAt: true } },
          ledgerEntries: { select: { id: true, transactionType: true, leaveApplicationId: true, days: true } },
          consumptions: { select: { id: true, leaveApplicationId: true, restoredAt: true, type: true, days: true } },
          leaveType: { select: { id: true, name: true, code: true, paid: true } },
          employeeProfile: {
            select: { id: true, employeeId: true, hireDate: true, profileDetails: { select: { exitDate: true } }, user: { select: { firstName: true, lastName: true, email: true } } },
          },
        },
      }),
      this.prisma.leaveBalance.count({ where }),
    ]);
    const asOf = await this.todayForOrganization(orgId);
    const holidayDates = await this.accrualHolidayDates(orgId, asOf);
    const data = items.map((item) => {
      const policy = item.leavePolicy;
      const calculated = this.calculateBalanceRecord(item, policy, asOf, holidayDates);
      return { ...item, ...calculated };
    });
    return { data, meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  private calculateBalanceRecord(item: any, policy: any, asOf: Date, holidayDates: Set<string> = new Set()) {
    if (!item.leavePolicyId || !policy) return { availableDays: null, balanceValid: false, balanceIssue: 'This balance has no linked policy version. Ask an authorized administrator to reconcile the legacy balance before using it.' };
    const policyIssue = validateLeavePolicy(policy as any);
    if (policyIssue) return { availableDays: null, balanceValid: false, balanceIssue: `Leave policy configuration required: ${policyIssue}` };
    const scheduledAccrual = accruedEntitlementDays(Number(item.entitlementDays), policy.accrualFrequency, policy.effectiveFrom, asOf, item.employeeProfile?.hireDate, { ...policy, holidayDates }, item.employeeProfile?.profileDetails?.exitDate);
    const hasLots = Array.isArray(item.carryForwardLots);
    const legacyExpired = Boolean(item.carryForwardExpiresAt && item.carryForwardExpiresAt <= asOf);
    const activeLotRemainder = hasLots ? item.carryForwardLots.filter((lot: any) => lot.expiresAt > asOf).reduce((sum: number, lot: any) => sum + Number(lot.remainingDays), 0) : 0;
    const trackedLotGrants = hasLots ? item.carryForwardLots.reduce((sum: number, lot: any) => sum + Number(lot.grantDays), 0) : 0;
    const storedCarryForward = Number(item.carryForwardDays ?? 0);
    const legacyCarryForward = Math.max(0, storedCarryForward - trackedLotGrants);
    const carryForwardSourceMismatch = storedCarryForward + 0.000001 < trackedLotGrants;
    const carryForward = activeLotRemainder + legacyCarryForward;
    const expiredLegacy = legacyExpired ? legacyCarryForward : 0;
    const entitlementDays = policy.accrualFrequency === 'NONE' ? scheduledAccrual : 0;
    const accruedDays = Number(item.accruedDays) + (policy.accrualFrequency === 'NONE' ? 0 : scheduledAccrual);
    const openingBalanceDays = Number(item.openingBalanceDays ?? 0);
    const adjustmentDays = Number(item.adjustmentDays);
    const usedDays = Number(item.usedDays);
    const pendingDays = Number(item.pendingDays);
    const balance = calculateLeaveBalance({ entitlementDays, accruedDays, openingBalanceDays, adjustmentDays, usedDays, carryForwardConsumedDays: Number(item.carryForwardConsumedDays ?? 0), pendingDays, carryForwardDays: carryForward, expiredCarryForwardDays: expiredLegacy, asOf });
    const ledger = Array.isArray(item.ledgerEntries) ? item.ledgerEntries : [];
    const consumption = Array.isArray(item.consumptions) ? item.consumptions.filter((entry: any) => !entry.restoredAt) : [];
    const reconciliationDiagnostic = diagnoseLeaveBalanceDiscrepancy({
      reportedAvailableDays: Number(item.availableDays ?? balance.availableDays), entitlementDays, accruedDays, openingBalanceDays, adjustmentDays, usedDays, pendingDays, carryForwardDays: carryForward, carryForwardConsumedDays: Number(item.carryForwardConsumedDays ?? 0),
      sourceRecordIds: {
        policy: [policy.id],
        opening: openingBalanceDays === 0 ? [] : item.reconciledAt ? [item.id] : [],
        accrual: [...ledger.filter((entry: any) => entry.transactionType === LeaveTransactionType.ACCRUAL).map((entry: any) => entry.id), ...(scheduledAccrual > 0 ? [policy.id] : [])],
        carryForward: [...ledger.filter((entry: any) => [LeaveTransactionType.CARRY_FORWARD, LeaveTransactionType.EXPIRY].includes(entry.transactionType)).map((entry: any) => entry.id), ...(item.carryForwardLots ?? []).map((lot: any) => lot.id).filter(Boolean)],
        consumption: [...ledger.filter((entry: any) => [LeaveTransactionType.USAGE_CONFIRMATION, LeaveTransactionType.USAGE_RELEASE].includes(entry.transactionType)).map((entry: any) => entry.id), ...consumption.map((entry: any) => entry.id)],
        pending: ledger.filter((entry: any) => entry.transactionType === LeaveTransactionType.USAGE_RESERVATION).map((entry: any) => entry.id),
        adjustment: ledger.filter((entry: any) => entry.transactionType === LeaveTransactionType.ADJUSTMENT).map((entry: any) => entry.id),
      },
    });
    if (carryForwardSourceMismatch) {
      reconciliationDiagnostic.status = 'MISMATCH';
      reconciliationDiagnostic.diagnostic = 'Stored carry-forward total is less than its linked lot grants; verify the adjustment and lot ledger before using this balance.';
    }
    return { annualEntitlementDays: Number(item.entitlementDays), entitlementDays, accruedDays, openingBalanceDays, adjustmentDays, usedDays, pendingDays, requestableDays: balance.requestableDays, effectivePolicy: policy, scheduledAccruedDays: scheduledAccrual, availableDays: balance.availableDays, balanceValid: balance.valid && !carryForwardSourceMismatch, balanceIssue: carryForwardSourceMismatch ? 'Stored carry-forward total is less than its linked lot grants.' : balance.issue, reconciliationDiagnostic };
  }

  private async currentCalculatedAvailable(tx: any, organizationId: string, balance: any, policy: any, employeeProfile: any): Promise<number> {
    const asOf = await this.todayForOrganization(organizationId);
    const holidayDates = await this.accrualHolidayDates(organizationId, asOf, tx);
    const carryForward = await this.carryForwardParts(tx, organizationId, balance.id, asOf, balance);
    const calculated = this.calculateBalanceRecord({ ...balance, employeeProfile, carryForwardLots: carryForward.lots }, policy, asOf, holidayDates);
    const overReserved = calculated.balanceIssue === 'Pending leave reservations exceed the remaining entitlement.';
    if ((!calculated.balanceValid && !overReserved) || !Number.isFinite(Number(calculated.availableDays)) || Number(calculated.availableDays) < 0) throw new BadRequestException(calculated.balanceIssue ?? 'Leave balance sources need reconciliation before this request can be reviewed.');
    return Number(calculated.availableDays);
  }

  private async carryForwardParts(tx: any, organizationId: string, leaveBalanceId: string, asOf: Date, legacy?: { carryForwardDays?: unknown; carryForwardExpiresAt?: Date | null }) {
    const lots = await tx.leaveCarryForwardLot.findMany({ where: { organizationId, leaveBalanceId }, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], select: { id: true, grantDays: true, remainingDays: true, expiresAt: true } });
    if (legacy) {
      const trackedLotGrants = lots.reduce((sum: number, lot: any) => sum + Number(lot.grantDays), 0);
      const storedCarryForward = Number(legacy.carryForwardDays ?? 0);
      if (storedCarryForward + 0.000001 < trackedLotGrants) throw new BadRequestException('Stored carry-forward total is less than its linked lot grants. Reconcile the balance before using these cohorts.');
      const legacyRemainder = Math.max(0, storedCarryForward - trackedLotGrants);
      const expired = legacy.carryForwardExpiresAt && legacy.carryForwardExpiresAt <= asOf ? legacyRemainder : 0;
      const activeLotRemainder = lots.filter((lot: any) => lot.expiresAt > asOf).reduce((sum: number, lot: any) => sum + Number(lot.remainingDays), 0);
      return { carryForwardDays: activeLotRemainder + legacyRemainder, expiredCarryForwardDays: expired, legacyCarryForwardDays: legacyRemainder, lots };
    }
    return {
      carryForwardDays: lots.filter((lot: any) => lot.expiresAt > asOf).reduce((sum: number, lot: any) => sum + Number(lot.remainingDays), 0),
      expiredCarryForwardDays: 0,
      legacyCarryForwardDays: 0,
      lots,
    };
  }

  private async consumeCarryForwardLots(tx: any, organizationId: string, leaveBalanceId: string, days: number, at: Date) {
    const { lots } = await this.carryForwardParts(tx, organizationId, leaveBalanceId, at);
    let remainingToConsume = days;
    const allocations: Array<{ lotId: string; days: number }> = [];
    for (const lot of lots) {
      if (remainingToConsume <= 0) break;
      if (lot.expiresAt <= at) continue;
      const available = Number(lot.remainingDays);
      const consumed = Math.min(available, remainingToConsume);
      if (consumed <= 0) continue;
      const updated = await tx.leaveCarryForwardLot.updateMany({ where: { id: lot.id, organizationId, remainingDays: { gte: consumed }, expiresAt: { gt: at } }, data: { remainingDays: { decrement: consumed } } });
      if (updated.count !== 1) throw new ConflictException('Carry-forward balance changed concurrently. Refresh and retry.');
      remainingToConsume = Math.round((remainingToConsume - consumed) * 100) / 100;
      allocations.push({ lotId: lot.id, days: consumed });
    }
    return allocations;
  }

  async calculateBalanceSummaryForReport(organizationId: string, filters: { employeeProfileId?: string; departmentId?: string; designationId?: string } = {}) {
    const asOf = await this.todayForOrganization(organizationId);
    const holidayDates = await this.accrualHolidayDates(organizationId, asOf);
    const where: Prisma.LeaveBalanceWhereInput = { organizationId, ...(filters.employeeProfileId ? { employeeProfileId: filters.employeeProfileId } : {}), employeeProfile: { deletedAt: null, ...(filters.departmentId ? { departmentId: filters.departmentId } : {}), ...(filters.designationId ? { designationId: filters.designationId } : {}) } };
    let cursor: string | undefined;
    let availableDays = 0; let usedDays = 0; let pendingDays = 0; let annualEntitlementDays = 0; let invalidBalances = 0;
    const byLeaveType = new Map<string, { type: string; availableDays: number; usedDays: number; pendingDays: number }>();
    while (true) {
      const page = await this.prisma.leaveBalance.findMany({ where, orderBy: { id: 'asc' }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), take: 500, select: { id: true, leavePolicyId: true, leavePolicy: { select: { id: true, effectiveFrom: true, annualEntitlementDays: true, accrualFrequency: true, monthlyAccrualPostingDay: true, annualAccrualMonth: true, annualAccrualDay: true, joinerProrationRule: true, exitProrationRule: true, prorationRounding: true, effectiveDateRule: true, carryForwardEligible: true, carryForwardCapDays: true, carryForwardExpiryMonths: true, dayCountingMode: true, countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: true, partialDayAllowed: true } }, entitlementDays: true, openingBalanceDays: true, accruedDays: true, adjustmentDays: true, usedDays: true, pendingDays: true, carryForwardDays: true, carryForwardConsumedDays: true, carryForwardExpiresAt: true, carryForwardLots: { select: { grantDays: true, remainingDays: true, expiresAt: true } }, leaveType: { select: { name: true } }, employeeProfile: { select: { hireDate: true, profileDetails: { select: { exitDate: true } } } } } });
      const sourceRows = page.length ? await this.prisma.leaveBalance.findMany({ where: { organizationId, id: { in: page.map((item) => item.id) } }, select: { id: true, reconciledAt: true, carryForwardLots: { select: { id: true, grantDays: true, remainingDays: true, expiresAt: true } }, ledgerEntries: { select: { id: true, transactionType: true, leaveApplicationId: true } }, consumptions: { select: { id: true, leaveApplicationId: true, restoredAt: true } } } }) : [];
      const sourcesByBalanceId = new Map(sourceRows.map((item) => [item.id, item]));
      for (const item of page) {
        const policy = item.leavePolicy;
        const result = this.calculateBalanceRecord({ ...item, ...sourcesByBalanceId.get(item.id) }, policy, asOf, holidayDates);
        if (result.balanceValid !== true) { invalidBalances += 1; continue; }
        const available = Number(result.availableDays); const used = Number(item.usedDays); const pending = Number(item.pendingDays);
        availableDays += available; usedDays += used; pendingDays += pending;
        annualEntitlementDays += Number(result.annualEntitlementDays ?? 0);
        const prior = byLeaveType.get(item.leaveType.name) ?? { type: item.leaveType.name, availableDays: 0, usedDays: 0, pendingDays: 0 };
        prior.availableDays += available; prior.usedDays += used; prior.pendingDays += pending; byLeaveType.set(item.leaveType.name, prior);
      }
      if (page.length < 500) break;
      cursor = page[page.length - 1]?.id;
    }
    return { availableDays, usedDays, pendingDays, annualEntitlementDays: invalidBalances === 0 ? annualEntitlementDays : null, invalidBalances, byLeaveType: [...byLeaveType.values()] };
  }

  async getEmployeeBalances(user: JwtPayload, employeeId: string): Promise<LeavePaginatedResult<any>> {
    return this.listBalances(user, { employeeId, page: 1, pageSize: 50 } as any);
  }

  async getMyBalances(user: JwtPayload): Promise<LeavePaginatedResult<any>> {
    const { employee } = await this.resolveEmployee(user);
    return this.listBalances(user, { employeeId: employee.id, page: 1, pageSize: 50 } as any);
  }

  async reviewBalanceReconciliation(user: JwtPayload, balanceId: string) {
    const organizationId = this.getOrgId(user);
    const balance = await this.prisma.leaveBalance.findFirst({ where: { id: balanceId, organizationId }, include: { leaveType: { select: { id: true, name: true, code: true, paid: true } }, employeeProfile: { select: { id: true, employeeId: true, hireDate: true, user: { select: { firstName: true, lastName: true } } } }, ledgerEntries: { orderBy: { createdAt: 'asc' }, take: 200 } } });
    if (!balance) throw new NotFoundException('Leave balance not found in this organization.');
    const policies = await this.prisma.leavePolicy.findMany({ where: { organizationId, leaveTypeId: balance.leaveTypeId, effectiveFrom: { lte: balance.periodStart } }, orderBy: { effectiveFrom: 'desc' }, take: 50 });
    const history = await this.prisma.auditLog.findMany({ where: { organizationId, entityType: 'LeaveBalance', entityId: balance.id, action: 'leave.balance.reconcile' }, orderBy: { createdAt: 'desc' }, take: 20, select: { userId: true, createdAt: true, oldValues: true, newValues: true } });
    return { balance, eligiblePolicies: policies, reconciliationHistory: history, alreadyReconciled: Boolean(balance.reconciledAt), blockers: !balance.leavePolicyId ? [] : ['This balance already has a policy link.'] };
  }

  async reconcileBalance(user: JwtPayload, dto: ReconcileLeaveBalanceDto) {
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx: any) => {
      const balance = await tx.leaveBalance.findFirst({ where: { id: dto.balanceId, organizationId }, include: { employeeProfile: { select: { id: true, hireDate: true, profileDetails: { select: { exitDate: true } } } } } });
      if (!balance) throw new NotFoundException('Leave balance not found in this organization.');
      if (balance.leavePolicyId || balance.reconciledAt) throw new ConflictException('This leave balance has already been reconciled.');
      const policy = await tx.leavePolicy.findFirst({ where: { id: dto.leavePolicyId, organizationId, leaveTypeId: balance.leaveTypeId, effectiveFrom: { lte: balance.periodStart } } });
      if (!policy) throw new BadRequestException('Select a policy version for this leave type that was effective at the balance period start.');
      const issue = validateLeavePolicy(policy as any);
      if (issue) throw new BadRequestException(`Selected policy needs correction: ${issue}`);
      if (Number(balance.carryForwardDays) > 0 && !balance.carryForwardExpiresAt) throw new BadRequestException('Existing carry-forward has no recorded expiry. Resolve its historical grant and expiry before reconciliation; no expiry will be invented.');
      const asOf = await this.todayForOrganization(organizationId);
      const holidayDates = await this.accrualHolidayDates(organizationId, asOf, tx);
      const scheduled = accruedEntitlementDays(Number(policy.annualEntitlementDays), policy.accrualFrequency, policy.effectiveFrom, asOf, balance.employeeProfile.hireDate, { ...policy, holidayDates }, balance.employeeProfile.profileDetails?.exitDate);
      const activeCarry = balance.carryForwardExpiresAt && balance.carryForwardExpiresAt <= asOf ? 0 : Number(balance.carryForwardDays);
      const expiredCarry = activeCarry === 0 ? Number(balance.carryForwardDays) : 0;
      const calculation = calculateLeaveBalance({ entitlementDays: policy.accrualFrequency === 'NONE' ? scheduled : 0, accruedDays: Number(balance.accruedDays) + (policy.accrualFrequency === 'NONE' ? 0 : scheduled), openingBalanceDays: dto.openingBalanceDays, adjustmentDays: Number(balance.adjustmentDays), usedDays: Number(balance.usedDays), carryForwardConsumedDays: Number(balance.carryForwardConsumedDays ?? 0), pendingDays: Number(balance.pendingDays), carryForwardDays: activeCarry, expiredCarryForwardDays: expiredCarry, asOf });
      if (!calculation.valid) throw new BadRequestException(calculation.issue ?? 'Balance components need correction before reconciliation.');
      const updated = await tx.leaveBalance.updateMany({ where: { id: balance.id, organizationId, leavePolicyId: null, reconciledAt: null }, data: { leavePolicyId: policy.id, entitlementDays: Number(policy.annualEntitlementDays), openingBalanceDays: dto.openingBalanceDays, reconciledAt: new Date(), reconciledById: user.sub, availableDays: calculation.availableDays } });
      if (updated.count !== 1) throw new ConflictException('This balance was reconciled concurrently. Refresh to review its current state.');
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'leave.balance.reconcile', entityType: 'LeaveBalance', entityId: balance.id, oldValues: { leavePolicyId: balance.leavePolicyId, openingBalanceDays: Number(balance.openingBalanceDays ?? 0), availableDays: Number(balance.availableDays) }, newValues: { leavePolicyId: policy.id, openingBalanceDays: dto.openingBalanceDays, availableDays: calculation.availableDays, usedDays: Number(balance.usedDays), pendingDays: Number(balance.pendingDays), carryForwardDays: Number(balance.carryForwardDays), carryForwardExpiresAt: balance.carryForwardExpiresAt?.toISOString() ?? null } } });
      return { balanceId: balance.id, leavePolicyId: policy.id, openingBalanceDays: dto.openingBalanceDays, calculation };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async previewBalanceReconciliation(user: JwtPayload, dto: ReconcileLeaveBalanceDto) {
    const organizationId = this.getOrgId(user);
    const balance = await this.prisma.leaveBalance.findFirst({ where: { id: dto.balanceId, organizationId }, include: { employeeProfile: { select: { hireDate: true, profileDetails: { select: { exitDate: true } } } } } });
    if (!balance) throw new NotFoundException('Leave balance not found in this organization.');
    if (balance.leavePolicyId || balance.reconciledAt) throw new ConflictException('This leave balance has already been reconciled.');
    const policy = await this.prisma.leavePolicy.findFirst({ where: { id: dto.leavePolicyId, organizationId, leaveTypeId: balance.leaveTypeId, effectiveFrom: { lte: balance.periodStart } } });
    if (!policy) throw new BadRequestException('Select a policy version for this leave type that was effective at the balance period start.');
    const issue = validateLeavePolicy(policy as any);
    if (issue) throw new BadRequestException(`Selected policy needs correction: ${issue}`);
    if (Number(balance.carryForwardDays) > 0 && !balance.carryForwardExpiresAt) throw new BadRequestException('Existing carry-forward has no recorded expiry. Resolve its historical grant and expiry before reconciliation.');
    const asOf = await this.todayForOrganization(organizationId);
    const holidayDates = await this.accrualHolidayDates(organizationId, asOf);
    const scheduled = accruedEntitlementDays(Number(policy.annualEntitlementDays), policy.accrualFrequency, policy.effectiveFrom, asOf, balance.employeeProfile.hireDate, { ...policy, holidayDates }, balance.employeeProfile.profileDetails?.exitDate);
    const expired = Boolean(balance.carryForwardExpiresAt && balance.carryForwardExpiresAt <= asOf);
    const calculation = calculateLeaveBalance({ entitlementDays: policy.accrualFrequency === 'NONE' ? scheduled : 0, accruedDays: Number(balance.accruedDays) + (policy.accrualFrequency === 'NONE' ? 0 : scheduled), openingBalanceDays: dto.openingBalanceDays, adjustmentDays: Number(balance.adjustmentDays), usedDays: Number(balance.usedDays), carryForwardConsumedDays: Number(balance.carryForwardConsumedDays ?? 0), pendingDays: Number(balance.pendingDays), carryForwardDays: expired ? 0 : Number(balance.carryForwardDays), expiredCarryForwardDays: expired ? Number(balance.carryForwardDays) : 0, asOf });
    if (!calculation.valid) throw new BadRequestException(calculation.issue ?? 'Balance components need correction before reconciliation.');
    return { balanceId: balance.id, policyId: policy.id, openingBalanceDays: dto.openingBalanceDays, calculation, components: { policyEntitlementDays: Number(policy.annualEntitlementDays), scheduledAccrualDays: scheduled, accruedDays: Number(balance.accruedDays), usedDays: Number(balance.usedDays), pendingDays: Number(balance.pendingDays), carryForwardDays: Number(balance.carryForwardDays), adjustments: Number(balance.adjustmentDays) } };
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
        const asOf = await this.todayForOrganization(orgId);
        const carryForward = balance ? await this.carryForwardParts(tx, orgId, balance.id, asOf, balance) : { carryForwardDays: 0, expiredCarryForwardDays: 0 };
        const available = calculateLeaveBalance({ entitlementDays: entitlement, accruedDays: accrued, openingBalanceDays: Number(balance?.openingBalanceDays ?? 0), adjustmentDays: adjustment, usedDays: used, carryForwardConsumedDays: Number(balance?.carryForwardConsumedDays ?? 0), pendingDays: pending, carryForwardDays: carryForward.carryForwardDays, expiredCarryForwardDays: carryForward.expiredCarryForwardDays, asOf }).availableDays;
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
    const employee = await tx.employeeProfile.findFirst({ where: { id: employeeId, organizationId: orgId, deletedAt: null }, select: { departmentId: true } });
    const existingForDate = await this.currentBalance(tx, orgId, employeeId, leaveTypeId, onDate);
    if (existingForDate) {
      if (!existingForDate.leavePolicyId) throw new BadRequestException('This legacy leave balance is not linked to a policy version. Ask an authorized administrator to reconcile it before applying.');
      return existingForDate;
    }
    const leavePolicy = await tx.leavePolicy.findFirst({ where: { organizationId: orgId, leaveTypeId, effectiveFrom: { lte: onDate } }, orderBy: { effectiveFrom: 'desc' } });
    if (!leavePolicy) return this.currentBalance(tx, orgId, employeeId, leaveTypeId, onDate);
    const nextPolicy = await tx.leavePolicy.findFirst({ where: { organizationId: orgId, leaveTypeId, effectiveFrom: { gt: leavePolicy.effectiveFrom } }, orderBy: { effectiveFrom: 'asc' }, select: { effectiveFrom: true } });
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const periodStart = leavePolicy.effectiveFrom > yearStart ? leavePolicy.effectiveFrom : yearStart;
    const yearEnd = new Date(Date.UTC(year, 11, 31));
    const policyEnd = nextPolicy && nextPolicy.effectiveFrom <= yearEnd ? new Date(nextPolicy.effectiveFrom.getTime() - 86400000) : yearEnd;
    const periodEnd = policyEnd < yearEnd ? policyEnd : yearEnd;
    const departmentPolicy = employee?.departmentId ? await tx.departmentLeavePolicy.findUnique({
      where: { organizationId_departmentId_leaveTypeId_year: { organizationId: orgId, departmentId: employee.departmentId, leaveTypeId, year } },
      select: { entitlementDays: true },
    }) : null;

    const balance = await tx.leaveBalance.findUnique({
      where: { organizationId_employeeProfileId_leaveTypeId_periodStart_periodEnd: { organizationId: orgId, employeeProfileId: employeeId, leaveTypeId, periodStart, periodEnd } },
    });
    // A matching legacy allocation is preserved exactly. New policy periods are allocated once and linked to their immutable version.
    if (balance && !balance.leavePolicyId) return balance;
    const entitlement = Number(departmentPolicy?.entitlementDays ?? leavePolicy.annualEntitlementDays);
    const accrued = Number(balance?.accruedDays ?? 0);
    const adjustment = Number(balance?.adjustmentDays ?? 0);
    const used = Number(balance?.usedDays ?? 0);
    const pending = Number(balance?.pendingDays ?? 0);
    const asOf = await this.todayForOrganization(orgId);
    const carryForward = balance ? await this.carryForwardParts(tx, orgId, balance.id, asOf, balance) : { carryForwardDays: 0, expiredCarryForwardDays: 0 };
    const available = calculateLeaveBalance({ entitlementDays: entitlement, accruedDays: accrued, openingBalanceDays: Number(balance?.openingBalanceDays ?? 0), adjustmentDays: adjustment, usedDays: used, carryForwardConsumedDays: Number(balance?.carryForwardConsumedDays ?? 0), pendingDays: pending, carryForwardDays: carryForward.carryForwardDays, expiredCarryForwardDays: carryForward.expiredCarryForwardDays, asOf }).availableDays;
    const saved = balance
      ? balance
      : await tx.leaveBalance.create({ data: { organizationId: orgId, employeeProfileId: employeeId, leaveTypeId, leavePolicyId: leavePolicy.id, periodStart, periodEnd, entitlementDays: entitlement, availableDays: available } });
    const entitlementChange = entitlement - Number(balance?.entitlementDays ?? 0);
    if (!balance || entitlementChange !== 0) {
      await tx.leaveBalanceLedger.create({ data: { organizationId: orgId, leaveBalanceId: saved.id, employeeProfileId: employeeId, leaveTypeId, transactionType: LeaveTransactionType.ENTITLEMENT, days: entitlementChange || entitlement, balanceAfter: available, reason: `Effective leave policy allocation for ${periodStart.toISOString().slice(0, 10)}`, createdById: user.sub } });
    }
    return saved;
  }

  private async syncEmployeeDepartmentPolicies(user: JwtPayload, orgId: string, employeeId: string, year: number) {
    const asOf = await this.todayForOrganization(orgId);
    await this.prisma.$transaction(async (tx) => {
      const [versionedPolicies, departmentPolicies] = await Promise.all([
        tx.leavePolicy.findMany({ where: { organizationId: orgId, effectiveFrom: { lte: asOf } }, distinct: ['leaveTypeId'], orderBy: [{ leaveTypeId: 'asc' }, { effectiveFrom: 'desc' }], select: { leaveTypeId: true } }),
        tx.departmentLeavePolicy.findMany({ where: { organizationId: orgId, year }, select: { leaveTypeId: true } }),
      ]);
      const leaveTypeIds = new Set([...versionedPolicies, ...departmentPolicies].map((policy: { leaveTypeId: string }) => policy.leaveTypeId));
      for (const leaveTypeId of leaveTypeIds) {
        await this.balanceForDepartmentPolicy(tx, user, orgId, employeeId, leaveTypeId, asOf);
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
    if (!Number.isFinite(amount)) throw new BadRequestException('Invalid balance amount');
    const transactionType = dto.transactionType ?? LeaveTransactionType.ADJUSTMENT;
    if (transactionType !== LeaveTransactionType.ADJUSTMENT && transactionType !== LeaveTransactionType.ACCRUAL && transactionType !== LeaveTransactionType.CARRY_FORWARD && transactionType !== LeaveTransactionType.EXPIRY) {
      throw new BadRequestException('This transaction type is not a supported manual balance operation.');
    }
    if (transactionType === LeaveTransactionType.CARRY_FORWARD && amount <= 0) throw new BadRequestException('Carry-forward grants must be positive.');
    if (transactionType === LeaveTransactionType.CARRY_FORWARD && !dto.sourceReference?.trim()) throw new BadRequestException('A unique source reference is required for each carry-forward grant.');
    if (transactionType === LeaveTransactionType.EXPIRY && amount >= 0) throw new BadRequestException('Expiry transactions must be negative.');
    const balanceField = transactionType === LeaveTransactionType.ACCRUAL ? 'accruedDays' : transactionType === LeaveTransactionType.CARRY_FORWARD || transactionType === LeaveTransactionType.EXPIRY ? 'carryForwardDays' : 'adjustmentDays';
    const policy = transactionType === LeaveTransactionType.CARRY_FORWARD || transactionType === LeaveTransactionType.EXPIRY
      ? await this.policyForDate(orgId, leaveType.id, await this.todayForOrganization(orgId)) : null;

    const result = await this.prisma.$transaction(async (tx: any) => {
      const balance = await tx.leaveBalance.findFirst({
        where: { organizationId: orgId, employeeProfileId: employee.id, leaveTypeId: leaveType.id },
        orderBy: { periodStart: 'desc' },
      });
      if (!balance) {
        if (transactionType === LeaveTransactionType.CARRY_FORWARD) throw new NotFoundException('Carry-forward requires an existing balance linked to an explicit leave policy.');
        if (transactionType === LeaveTransactionType.EXPIRY) throw new NotFoundException('No carry-forward balance exists to expire.');
        if (amount <= 0) throw new NotFoundException('No leave allocation exists to adjust. Create a positive initial allocation first.');
        const today = await this.todayForOrganization(orgId);
        const periodStart = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
        const periodEnd = new Date(Date.UTC(today.getUTCFullYear(), 11, 31));
        const initialized = await tx.leaveBalance.upsert({
          where: { organizationId_employeeProfileId_leaveTypeId_periodStart_periodEnd: { organizationId: orgId, employeeProfileId: employee.id, leaveTypeId: leaveType.id, periodStart, periodEnd } },
          create: { organizationId: orgId, employeeProfileId: employee.id, leaveTypeId: leaveType.id, periodStart, periodEnd, entitlementDays: 0, [balanceField]: amount, availableDays: amount },
          update: { [balanceField]: { increment: amount }, availableDays: { increment: amount } },
        });
        await tx.leaveBalanceLedger.create({ data: { organizationId: orgId, leaveBalanceId: initialized.id, employeeProfileId: employee.id, leaveTypeId: leaveType.id, transactionType, days: amount, balanceAfter: initialized.availableDays, reason: dto.reason, createdById: user.sub } });
        await this.audit(user, 'leave.balance.initialize', 'LeaveBalance', initialized.id, { amount, balanceAfter: Number(initialized.availableDays), leaveTypeId: leaveType.id, employeeId: employee.id });
        return initialized;
      }

      if (transactionType === LeaveTransactionType.CARRY_FORWARD) {
        if (!policy?.carryForwardEligible) throw new BadRequestException('Carry-forward is disabled by the effective leave policy.');
        if (!balance.leavePolicyId) throw new BadRequestException('This legacy balance must be reconciled to an explicit policy before carry-forward can be granted.');
        const granted = (await this.carryForwardParts(tx, orgId, balance.id, await this.todayForOrganization(orgId), balance)).carryForwardDays;
        if (granted + amount > Number(policy.carryForwardCapDays)) throw new BadRequestException('Carry-forward amount exceeds the configured cap.');
      }
      const now = await this.todayForOrganization(orgId);
      const carryForward = await this.carryForwardParts(tx, orgId, balance.id, now, balance);
      if (transactionType === LeaveTransactionType.EXPIRY && -amount > carryForward.legacyCarryForwardDays) throw new BadRequestException('Manual expiry can only reduce legacy carry-forward without linked lots; tracked cohorts expire from their recorded lot dates.');
      if (transactionType === LeaveTransactionType.EXPIRY && (!balance.carryForwardExpiresAt || balance.carryForwardExpiresAt > now)) throw new BadRequestException('Carry-forward cannot be expired before its configured expiry date.');
      const available = calculateLeaveBalance({ entitlementDays: Number(balance.entitlementDays), accruedDays: Number(balance.accruedDays), openingBalanceDays: Number(balance.openingBalanceDays ?? 0), adjustmentDays: Number(balance.adjustmentDays), usedDays: Number(balance.usedDays), carryForwardConsumedDays: Number(balance.carryForwardConsumedDays ?? 0), pendingDays: Number(balance.pendingDays), carryForwardDays: carryForward.carryForwardDays, expiredCarryForwardDays: carryForward.expiredCarryForwardDays, asOf: now }).availableDays;
      const nextExpiry = transactionType === LeaveTransactionType.CARRY_FORWARD && policy?.carryForwardExpiryMonths
        ? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + policy.carryForwardExpiryMonths, new Date().getUTCDate())) : undefined;
      if (amount < 0 && transactionType !== LeaveTransactionType.EXPIRY && available + amount < Number(balance.pendingDays ?? 0)) {
        throw new BadRequestException('Insufficient available balance for adjustment');
      }

      if (amount < 0 && transactionType !== LeaveTransactionType.EXPIRY) {
        const updated = await tx.leaveBalance.updateMany({
          where: { id: balance.id, availableDays: { gte: -amount }, pendingDays: balance.pendingDays },
          data: {
            availableDays: { decrement: -amount },
            [balanceField]: { increment: amount },
          },
        });
        if (updated.count === 0) throw new ConflictException('Concurrent modification prevented');
      } else if (transactionType === LeaveTransactionType.EXPIRY) {
        const updated = await tx.leaveBalance.updateMany({ where: { id: balance.id, carryForwardDays: { gte: -amount } }, data: { carryForwardDays: { decrement: -amount }, availableDays: Math.max(0, available) } });
        if (updated.count === 0) throw new ConflictException('Concurrent modification prevented');
      } else {
        const updated = await tx.leaveBalance.updateMany({
          where: { id: balance.id, organizationId: orgId },
          data: {
            availableDays: { increment: amount },
            [balanceField]: { increment: amount },
          },
        });
        if (updated.count === 0) throw new ConflictException('Concurrent modification prevented or carry-forward cap reached.');
      }

      if (transactionType === LeaveTransactionType.CARRY_FORWARD && policy && nextExpiry) {
        try {
          await tx.leaveCarryForwardLot.create({ data: { organizationId: orgId, employeeProfileId: employee.id, leaveTypeId: leaveType.id, leavePolicyId: policy.id, leaveBalanceId: balance.id, grantDays: amount, remainingDays: amount, grantDate: now, expiresAt: nextExpiry, sourceReference: dto.sourceReference!.trim(), createdById: user.sub } });
        } catch (error) {
          if ((error as { code?: string })?.code === 'P2002') throw new ConflictException('This carry-forward grant reference has already been used.');
          throw error;
        }
      }

      const balanceAfter = transactionType === LeaveTransactionType.EXPIRY ? Math.max(0, available) : Math.max(0, available + amount);
      await tx.leaveBalanceLedger.create({
        data: {
          organizationId: orgId,
          leaveBalanceId: balance.id,
          employeeProfileId: employee.id,
          leaveTypeId: leaveType.id,
          transactionType,
          days: amount,
          balanceAfter,
          reason: dto.reason,
          createdById: user.sub,
        },
      });

      await this.audit(user, 'leave.balance.adjust', 'LeaveBalance', balance.id, { amount, balanceAfter });

      return balance;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Leave balance changed concurrently. Refresh the balance before retrying this adjustment.');
      throw error;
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
            select: { id: true, employeeId: true, hireDate: true, user: { select: { firstName: true, lastName: true, email: true } } },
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
    const policy = await this.policyForDate(orgId, leaveType.id, start);
    const nextPolicy = await this.prisma.leavePolicy.findFirst({ where: { organizationId: orgId, leaveTypeId: leaveType.id, effectiveFrom: { gt: start, lte: end } }, select: { id: true } });
    if (nextPolicy) throw new BadRequestException('The requested dates cross a leave policy effective date. Submit separate requests so each policy period is calculated correctly.');
    if (employee.hireDate && start < this.toDateOnly(employee.hireDate.toISOString().slice(0, 10))) throw new BadRequestException('Leave cannot start before the employee joining date');
    if (employee.profileDetails?.exitDate && end > this.toDateOnly(employee.profileDetails.exitDate.toISOString().slice(0, 10))) throw new BadRequestException('Leave cannot extend beyond the employee exit date');
    if (employee.employmentStatus === 'TERMINATED' && !employee.profileDetails?.exitDate) throw new BadRequestException('Leave cannot be requested for a terminated employee without a recorded exit date.');

    const halfDayPeriod = dto.halfDayPeriod ?? LeaveHalfDayPeriod.FULL_DAY;
    const holidayRows = await this.prisma.organizationHoliday.findMany({ where: { organizationId: orgId, status: 'ACTIVE', date: { gte: start, lte: end } }, select: { date: true } });
    let daysRequested: number;
    try {
      daysRequested = countLeaveDays(start, end, policy as any, new Set(holidayRows.map((holiday) => holiday.date.toISOString().slice(0, 10))), halfDayPeriod !== LeaveHalfDayPeriod.FULL_DAY);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Leave dates could not be calculated using the configured policy.');
    }
    if (daysRequested <= 0) throw new BadRequestException('The selected dates contain no leave days under the configured policy.');

    if (leaveType.maxConsecutiveDays && daysRequested > leaveType.maxConsecutiveDays) {
      throw new BadRequestException(`Leave request exceeds maximum consecutive days (${leaveType.maxConsecutiveDays})`);
    }

    const noticeDays = Number(leaveType.advanceNoticeDays ?? 0);
    if (noticeDays > 0) {
      const today = await this.todayForOrganization(orgId);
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
        const balance = leaveType.paid ? await this.balanceForDepartmentPolicy(tx, user, orgId, employee.id, leaveType.id, start) : null;
        if (leaveType.paid && !balance) throw new NotFoundException('No leave allocation is configured for this leave type and period. Ask your organization administrator to initialize your leave balance from the organization policy.');
        const today = await this.todayForOrganization(orgId);
        const accrualHolidayDates = balance ? await this.accrualHolidayDates(orgId, today, tx) : new Set<string>();
        const policyAccrual = balance ? accruedEntitlementDays(Number(balance.entitlementDays), policy.accrualFrequency, policy.effectiveFrom, today, employee.hireDate, { ...policy, holidayDates: accrualHolidayDates }, employee.profileDetails?.exitDate) : 0;
        const carryForward = balance ? await this.carryForwardParts(tx, orgId, balance.id, today, balance) : null;
        const calculated = balance ? calculateLeaveBalance({ entitlementDays: policy.accrualFrequency === 'NONE' ? policyAccrual : 0, accruedDays: Number(balance.accruedDays) + (policy.accrualFrequency === 'NONE' ? 0 : policyAccrual), openingBalanceDays: Number(balance.openingBalanceDays ?? 0), adjustmentDays: Number(balance.adjustmentDays), usedDays: Number(balance.usedDays), carryForwardConsumedDays: Number(balance.carryForwardConsumedDays ?? 0), pendingDays: Number(balance.pendingDays), carryForwardDays: carryForward!.carryForwardDays, expiredCarryForwardDays: carryForward!.expiredCarryForwardDays, asOf: today }) : null;
        if (calculated && !calculated.valid) throw new BadRequestException(calculated.issue ?? 'Leave balance needs correction before applying.');
        const available = calculated?.availableDays ?? 0;
        const requestable = calculated?.requestableDays ?? 0;
        if (leaveType.paid && requestable < daysRequested) throw new BadRequestException('Insufficient leave balance after pending applications');

        if (balance) {
          const updated = await tx.leaveBalance.updateMany({
            where: { id: balance.id, availableDays: balance.availableDays, pendingDays: balance.pendingDays },
            data: { pendingDays: { increment: daysRequested }, availableDays: available },
          });
          if (updated.count === 0) throw new ConflictException('Concurrent modification prevented');
        }

        const created = await tx.leaveApplication.create({
          data: {
            organizationId: orgId,
            employeeProfileId: employee.id,
            leaveTypeId: leaveType.id,
            leavePolicyId: policy.id,
            startDate: start,
            endDate: end,
            halfDayPeriod,
            daysRequested,
            reason: dto.reason,
            status: LeaveStatus.PENDING,
            submittedAt: new Date(),
          },
        });

        if (balance) await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: employee.id,
            leaveTypeId: leaveType.id,
            leaveApplicationId: created.id,
            transactionType: LeaveTransactionType.USAGE_RESERVATION,
            days: daysRequested,
            balanceAfter: available,
            reason: `Reservation for leave application ${created.id}`,
            createdById: user.sub,
          },
        });

        const employeeWithManager = await tx.employeeProfile.findUnique({
          where: { id: employee.id },
          select: { manager: { select: { userId: true } } },
        });
        const approverId = employeeWithManager?.manager?.userId;
        const eligibleApprover = approverId && approverId !== user.sub ? await tx.organizationMembership.findFirst({
          where: { organizationId: orgId, userId: approverId, isActive: true, accountAccessStatus: 'ACTIVE', role: { permissions: { some: { permission: { key: 'leave.approve' } } } } },
          select: { userId: true },
        }) : null;
        if (eligibleApprover) {
          await tx.leaveApproval.create({
            data: {
              leaveApplicationId: created.id,
              approverId: eligibleApprover.userId,
              level: 1,
            },
          });
        } else {
          throw new BadRequestException('Leave approval is not configured for this employee. Assign an active manager with the leave.approve permission in this organization.');
        }

        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException || error instanceof ConflictException) {
        throw error;
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Leave request changed concurrently. Refresh the balance and try again.');
      throw new BadRequestException(error instanceof Error ? error.message : 'Failed to create leave application');
    }

    await this.audit(user, 'leave.application.create', 'LeaveApplication', application.id, {
      leaveTypeId: leaveType.id,
      daysRequested,
      halfDayPeriod,
    });
    await this.notifyHr(orgId, user.sub, `leave:${application.id}:submitted`, 'LEAVE_SUBMITTED', 'New leave request', 'An employee submitted a leave request for review.', application.id);
    await this.queueLeaveEmail({ organizationId: orgId, recipient: employee.user?.email, employeeName: `${employee.user?.firstName ?? ''} ${employee.user?.lastName ?? ''}`.trim(), applicationId: application.id, event: 'submitted', subject: 'Leave request received', message: 'Your leave request was submitted for review.' });

    return application;
  }
  async listPendingApprovals(user: JwtPayload) {
    const orgId = this.getOrgId(user);
    const items = await this.prisma.leaveApproval.findMany({
      where: {
        approverId: user.sub,
        status: LeaveApprovalStatus.PENDING,
        leaveApplication: { organizationId: orgId, status: LeaveStatus.PENDING },
      },
      take: 100,
      orderBy: { createdAt: 'asc' },
      include: {
        leaveApplication: {
          include: {
            leaveType: { select: { id: true, code: true, name: true, paid: true } },
            leavePolicy: { select: { id: true, effectiveFrom: true, annualEntitlementDays: true, accrualFrequency: true, monthlyAccrualPostingDay: true, annualAccrualMonth: true, annualAccrualDay: true, joinerProrationRule: true, exitProrationRule: true, prorationRounding: true, effectiveDateRule: true, carryForwardEligible: true, carryForwardCapDays: true, carryForwardExpiryMonths: true, dayCountingMode: true, countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: true, partialDayAllowed: true } },
            employeeProfile: {
              select: { id: true, employeeId: true, userId: true, hireDate: true, profileDetails: { select: { exitDate: true } }, user: { select: { firstName: true, lastName: true, email: true } } },
            },
            approvals: { orderBy: { level: 'asc' } },
          },
        },
      },
    });
    if (!items.length) return items;
    const applications = items.map((item: any) => item.leaveApplication);
    const balances = await this.prisma.leaveBalance.findMany({
      where: { organizationId: orgId, OR: applications.map((application: any) => ({ employeeProfileId: application.employeeProfileId, leaveTypeId: application.leaveTypeId, periodStart: { lte: application.startDate }, periodEnd: { gte: application.startDate } })) },
      select: { id: true, employeeProfileId: true, leaveTypeId: true, leavePolicyId: true, periodStart: true, periodEnd: true, entitlementDays: true, openingBalanceDays: true, accruedDays: true, adjustmentDays: true, usedDays: true, pendingDays: true, carryForwardDays: true, carryForwardConsumedDays: true, carryForwardExpiresAt: true, reconciledAt: true, carryForwardLots: { select: { id: true, grantDays: true, remainingDays: true, expiresAt: true } }, ledgerEntries: { select: { id: true, transactionType: true, leaveApplicationId: true } }, consumptions: { select: { id: true, leaveApplicationId: true, restoredAt: true } } },
    });
    const asOf = await this.todayForOrganization(orgId);
    const holidayDates = await this.accrualHolidayDates(orgId, asOf);
    return items.map((item: any) => {
      const application = item.leaveApplication;
      const balance = balances.find((row: any) => row.employeeProfileId === application.employeeProfileId && row.leaveTypeId === application.leaveTypeId && row.periodStart <= application.startDate && row.periodEnd >= application.startDate);
      const calculatedBalance = balance ? this.calculateBalanceRecord({ ...balance, employeeProfile: application.employeeProfile }, application.leavePolicy, asOf, holidayDates) : { availableDays: null, balanceValid: false, balanceIssue: 'No balance is allocated for this employee and leave type.' };
      return { ...item, leaveApplication: { ...application, balance: calculatedBalance } };
    });
  }

  async approveApplication(user: JwtPayload, id: string, comment?: string) {
    const orgId = this.getOrgId(user);

    let result: { application: any; finalized: boolean };
    try {
      result = await this.prisma.$transaction(async (tx: any) => {
        const application = await tx.leaveApplication.findFirst({
          where: { id, organizationId: orgId },
          include: { approvals: true, employeeProfile: { select: { userId: true, hireDate: true, profileDetails: { select: { exitDate: true } } } }, leaveType: { select: { paid: true } }, leavePolicy: true },
        });
        if (!application) throw new NotFoundException('Leave application not found');
        if (application.status !== LeaveStatus.PENDING) throw new BadRequestException('Leave application is not pending');
        if (application.employeeProfile?.userId === user.sub) throw new ForbiddenException('You cannot approve your own leave request');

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

        const days = Number(application.daysRequested);
        const balance = application.leaveType?.paid === false ? null : await this.currentBalance(tx, orgId, application.employeeProfileId, application.leaveTypeId, application.startDate);
        if (application.leaveType?.paid !== false && !balance) throw new NotFoundException('No leave balance found for the requested leave period');
        const availableBeforeApproval = balance
          ? application.leavePolicy
            ? await this.currentCalculatedAvailable(tx, orgId, balance, application.leavePolicy, application.employeeProfile)
            : Number.isFinite(Number(balance.availableDays)) ? Number(balance.availableDays) + Number(balance.pendingDays ?? 0) : days
          : 0;
        if (balance) {
          if (!application.leavePolicyId) throw new BadRequestException('The approved request has no recorded policy version. Reconcile its history before finalizing approval.');
          const requestableBeforeApproval = availableBeforeApproval - Number(balance.pendingDays ?? 0);
          if (!Number.isFinite(availableBeforeApproval) || availableBeforeApproval < days || requestableBeforeApproval < -0.000001) throw new BadRequestException('Leave balance sources cannot support this approval while pending requests are reserved. Reconcile the balance before finalizing approval.');
          const carryAllocations = await this.consumeCarryForwardLots(tx, orgId, balance.id, days, await this.todayForOrganization(orgId));
          const carryDays = Math.round(carryAllocations.reduce((sum, allocation) => sum + allocation.days, 0) * 100) / 100;
          for (const allocation of carryAllocations) await tx.leaveApplicationConsumption.create({ data: { organizationId: orgId, employeeProfileId: application.employeeProfileId, leaveApplicationId: application.id, leaveBalanceId: balance.id, leavePolicyId: application.leavePolicyId, carryForwardLotId: allocation.lotId, type: 'CARRY_FORWARD', allocationKey: `LOT:${allocation.lotId}`, days: allocation.days, consumedById: user.sub } });
          const baseDays = Math.round((days - carryDays) * 100) / 100;
          if (baseDays > 0) await tx.leaveApplicationConsumption.create({ data: { organizationId: orgId, employeeProfileId: application.employeeProfileId, leaveApplicationId: application.id, leaveBalanceId: balance.id, leavePolicyId: application.leavePolicyId, type: 'BASE_BALANCE', allocationKey: 'BASE', days: baseDays, consumedById: user.sub } });
          const consumed = await tx.leaveBalance.updateMany({ where: { id: balance.id, organizationId: orgId, pendingDays: { gte: days }, usedDays: balance.usedDays }, data: { pendingDays: { decrement: days }, usedDays: { increment: days }, availableDays: availableBeforeApproval - days, carryForwardConsumedDays: { increment: carryDays } } });
          if (consumed.count !== 1) throw new ConflictException('Leave balance changed while approving this request. Refresh and retry.');
        }

        if (balance) await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: application.employeeProfileId,
            leaveTypeId: application.leaveTypeId,
            leaveApplicationId: id,
            transactionType: LeaveTransactionType.USAGE_CONFIRMATION,
            days,
            balanceAfter: availableBeforeApproval - days,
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
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException || error instanceof ForbiddenException || error instanceof ConflictException) {
        throw error;
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Leave approval changed concurrently. Refresh the application and balance before retrying.');
      throw new BadRequestException(error instanceof Error ? error.message : 'Failed to approve leave application');
    }

    await this.audit(user, 'leave.application.approve', 'LeaveApplication', id, { comment: comment ?? null, finalized: result.finalized });
    if (result.finalized) {
      await this.notifyHr(orgId, user.sub, `leave:${id}:approved`, 'LEAVE_APPROVED', 'Leave request approved', 'A leave request was approved.', id);
      const applicant = await this.prisma.employeeProfile.findFirst({ where: { id: result.application.employeeProfileId, organizationId: orgId }, select: { userId: true, user: { select: { email: true, firstName: true, lastName: true } } } });
      if (applicant?.userId) await this.notifications.createForRecipients([{ organizationId: orgId, recipientUserId: applicant.userId, eventKey: `leave:${id}:approved`, eventType: 'LEAVE_APPROVED', title: 'Leave request approved', message: 'Your leave request was approved.', relatedEntityType: 'LeaveApplication', relatedEntityId: id }]);
      await this.queueLeaveEmail({ organizationId: orgId, recipient: applicant?.user?.email, employeeName: `${applicant?.user?.firstName ?? ''} ${applicant?.user?.lastName ?? ''}`.trim(), applicationId: id, event: 'approved', subject: 'Leave request approved', message: 'Your leave request was approved.' });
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
          include: { approvals: true, employeeProfile: { select: { userId: true, hireDate: true, profileDetails: { select: { exitDate: true } } } }, leaveType: { select: { paid: true } }, leavePolicy: true },
        });
        if (!application) throw new NotFoundException('Leave application not found');
        if (application.status !== LeaveStatus.PENDING) throw new BadRequestException('Leave application is not pending');
        if (application.employeeProfile?.userId === user.sub) throw new ForbiddenException('You cannot review your own leave request');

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

        const days = Number(application.daysRequested);
        const balance = application.leaveType?.paid === false ? null : await this.currentBalance(tx, orgId, application.employeeProfileId, application.leaveTypeId, application.startDate);
        if (application.leaveType?.paid !== false && !balance) throw new NotFoundException('No leave balance found for the requested leave period');
        if (balance) {
          const confirmedAvailable = application.leavePolicy
            ? await this.currentCalculatedAvailable(tx, orgId, balance, application.leavePolicy, application.employeeProfile)
            : Number(balance.availableDays) + days;
          const released = await tx.leaveBalance.updateMany({ where: { id: balance.id, organizationId: orgId, pendingDays: { gte: days } }, data: { pendingDays: { decrement: days }, ...(Number.isFinite(confirmedAvailable) ? { availableDays: confirmedAvailable } : {}) } });
          if (released.count !== 1) throw new ConflictException('Pending leave reservation changed concurrently. Refresh and reconcile before retrying.');
        }

        if (balance) await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: application.employeeProfileId,
            leaveTypeId: application.leaveTypeId,
            leaveApplicationId: id,
            transactionType: LeaveTransactionType.USAGE_RELEASE,
            days: -days,
            balanceAfter: application.leavePolicy ? await this.currentCalculatedAvailable(tx, orgId, { ...balance, pendingDays: Number(balance.pendingDays) - days }, application.leavePolicy, application.employeeProfile) : Number(balance.availableDays) + days,
            reason: `Release for rejected leave application ${id}`,
            createdById: user.sub,
          },
        });

        const updated = await tx.leaveApplication.findFirst({
          where: { id, organizationId: orgId },
          include: { leaveType: true, employeeProfile: { include: { user: true } }, approvals: { orderBy: { level: 'asc' } } },
        });
        return updated;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException || error instanceof ForbiddenException || error instanceof ConflictException) {
        throw error;
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Leave review changed concurrently. Refresh the application and balance before retrying.');
      throw new BadRequestException(error instanceof Error ? error.message : 'Failed to reject leave application');
    }

    await this.audit(user, 'leave.application.reject', 'LeaveApplication', id, { reason });
    await this.notifyHr(orgId, user.sub, `leave:${id}:rejected`, 'LEAVE_REJECTED', 'Leave request rejected', 'A leave request was rejected.', id);
    const applicant = await this.prisma.employeeProfile.findFirst({ where: { id: result.employeeProfileId, organizationId: orgId }, select: { userId: true, user: { select: { email: true, firstName: true, lastName: true } } } });
    if (applicant?.userId) await this.notifications.createForRecipients([{ organizationId: orgId, recipientUserId: applicant.userId, eventKey: `leave:${id}:rejected`, eventType: 'LEAVE_REJECTED', title: 'Leave request rejected', message: 'Your leave request was not approved.', relatedEntityType: 'LeaveApplication', relatedEntityId: id }]);
    await this.queueLeaveEmail({ organizationId: orgId, recipient: applicant?.user?.email, employeeName: `${applicant?.user?.firstName ?? ''} ${applicant?.user?.lastName ?? ''}`.trim(), applicationId: id, event: 'rejected', subject: 'Leave request decision', message: 'Your leave request was not approved. Sign in to review the request.' });
    return result;
  }

  async cancelApplication(user: JwtPayload, id: string, reason?: string) {
    const orgId = this.getOrgId(user);

    const result = await this.prisma.$transaction(async (tx: any) => {
      const application = await tx.leaveApplication.findFirst({
        where: { id, organizationId: orgId },
        include: { employeeProfile: { select: { userId: true, hireDate: true, profileDetails: { select: { exitDate: true } } } }, leaveType: { select: { paid: true } }, leavePolicy: true },
      });
      if (!application) throw new NotFoundException('Leave application not found');
      if (application.status === LeaveStatus.CANCELLED) throw new ConflictException('Leave application already cancelled');
      if (application.status === LeaveStatus.REJECTED) throw new BadRequestException('Rejected leave applications cannot be cancelled');

      const canManage = user.permissions?.includes('leave.cancel');
      const isOwner = application.employeeProfile?.userId === user.sub;
      if (!canManage && !isOwner) throw new ForbiddenException('You cannot cancel this leave application');

      const cancelledAt = new Date();
      const claimed = await tx.leaveApplication.updateMany({ where: { id, organizationId: orgId, status: application.status }, data: { status: LeaveStatus.CANCELLED, cancelledAt, cancellationReason: reason ?? null } });
      if (claimed.count !== 1) throw new ConflictException('This leave application was already changed by another request. Refresh and retry.');

      const days = Number(application.daysRequested);

      if (application.status === LeaveStatus.PENDING && application.leaveType?.paid !== false) {
        const balance = await this.currentBalance(tx, orgId, application.employeeProfileId, application.leaveTypeId, application.startDate);
        if (!balance) throw new NotFoundException('No leave balance found for the requested leave period');
        const confirmedAvailable = application.leavePolicy
          ? await this.currentCalculatedAvailable(tx, orgId, balance, application.leavePolicy, application.employeeProfile)
          : Number(balance.availableDays) + days;
        const released = await tx.leaveBalance.updateMany({ where: { id: balance.id, organizationId: orgId, pendingDays: { gte: days } }, data: { pendingDays: { decrement: days }, ...(Number.isFinite(confirmedAvailable) ? { availableDays: confirmedAvailable } : {}) } });
        if (released.count !== 1) throw new ConflictException('Pending leave reservation changed concurrently. Refresh and retry.');

        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: application.employeeProfileId,
            leaveTypeId: application.leaveTypeId,
            leaveApplicationId: id,
            transactionType: LeaveTransactionType.USAGE_RELEASE,
            days: -days,
            balanceAfter: Number.isFinite(confirmedAvailable) ? confirmedAvailable : Number(balance.availableDays),
            reason: reason ?? `Cancellation of leave application ${id}`,
            createdById: user.sub,
          },
        });
      } else if (application.status === LeaveStatus.APPROVED && application.leaveType?.paid !== false) {
        const balance = await this.currentBalance(tx, orgId, application.employeeProfileId, application.leaveTypeId, application.startDate);
        if (!balance) throw new NotFoundException('No leave balance found for the requested leave period');
        const allocations = await tx.leaveApplicationConsumption.findMany({ where: { organizationId: orgId, leaveApplicationId: id }, orderBy: [{ type: 'asc' }, { allocationKey: 'asc' }] });
        if (allocations.length === 0) throw new BadRequestException('This approved leave predates consumption tracking or has inconsistent history. An authorized balance reconciliation is required; no cohort will be guessed.');
        const allocatedDays = Math.round(allocations.reduce((sum: number, allocation: any) => sum + Number(allocation.days), 0) * 100) / 100;
        if (Math.abs(allocatedDays - days) > 0.001 || allocations.some((allocation: any) => allocation.leaveBalanceId !== balance.id || allocation.employeeProfileId !== application.employeeProfileId || allocation.leavePolicyId !== application.leavePolicyId || allocation.restoredAt)) {
          throw new BadRequestException('Approved leave consumption history is incomplete or inconsistent. Reconcile the record before cancelling.');
        }
        const markedAllocations = await tx.leaveApplicationConsumption.updateMany({ where: { organizationId: orgId, leaveApplicationId: id, restoredAt: null }, data: { restoredAt: cancelledAt, restoredById: user.sub } });
        if (markedAllocations.count !== allocations.length) throw new ConflictException('This leave consumption was already restored.');
        let carryDays = 0;
        let availableRestoration = 0;
        for (const allocation of allocations) {
          if (allocation.type === 'BASE_BALANCE') {
            if (allocation.carryForwardLotId) throw new BadRequestException('Base balance consumption references a carry-forward cohort. Reconcile this record before cancelling.');
            availableRestoration += Number(allocation.days);
          } else if (allocation.type === 'CARRY_FORWARD' && allocation.carryForwardLotId) {
            const lot = await tx.leaveCarryForwardLot.findFirst({ where: { id: allocation.carryForwardLotId, organizationId: orgId } });
            if (!lot || lot.employeeProfileId !== application.employeeProfileId || lot.leaveBalanceId !== balance.id || lot.leavePolicyId !== allocation.leavePolicyId) throw new BadRequestException('The original carry-forward cohort is missing or inconsistent. Reconcile this record before cancelling.');
            const restored = await tx.leaveCarryForwardLot.updateMany({ where: { id: lot.id, organizationId: orgId, remainingDays: { lte: Number(lot.grantDays) - Number(allocation.days) } }, data: { remainingDays: { increment: allocation.days } } });
            if (restored.count !== 1) throw new BadRequestException('The original cohort cannot be restored without exceeding its grant. Reconcile this record before cancelling.');
            carryDays += Number(allocation.days);
            if (lot.expiresAt > await this.todayForOrganization(orgId)) availableRestoration += Number(allocation.days);
          } else {
            throw new BadRequestException('Approved leave consumption has an unknown allocation type. Reconcile this record before cancelling.');
          }
        }
        const updatedBalance = await tx.leaveBalance.updateMany({ where: { id: balance.id, organizationId: orgId, usedDays: { gte: days }, carryForwardConsumedDays: { gte: carryDays } }, data: { usedDays: { decrement: days }, carryForwardConsumedDays: { decrement: carryDays }, availableDays: { increment: availableRestoration } } });
        if (updatedBalance.count !== 1) throw new ConflictException('Leave balance changed concurrently or consumption history does not match. Refresh and reconcile before retrying.');

        let balanceAfter = Number(balance.availableDays) + availableRestoration;
        if (application.leavePolicy) {
          const refreshedBalance = await tx.leaveBalance.findFirst({ where: { id: balance.id, organizationId: orgId } });
          if (!refreshedBalance) throw new ConflictException('Leave balance changed while restoring approved leave. Reconcile before retrying.');
          balanceAfter = await this.currentCalculatedAvailable(tx, orgId, refreshedBalance, application.leavePolicy, application.employeeProfile);
          const normalized = await tx.leaveBalance.updateMany({ where: { id: balance.id, organizationId: orgId, usedDays: refreshedBalance.usedDays, pendingDays: refreshedBalance.pendingDays }, data: { availableDays: balanceAfter } });
          if (normalized.count !== 1) throw new ConflictException('Leave balance changed while restoring approved leave. Refresh and retry.');
        }

        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: orgId,
            leaveBalanceId: balance.id,
            employeeProfileId: application.employeeProfileId,
            leaveTypeId: application.leaveTypeId,
            leaveApplicationId: id,
            transactionType: LeaveTransactionType.USAGE_RELEASE,
            days: -days,
            balanceAfter,
            reason: reason ?? `Cancellation of approved leave application ${id}`,
            createdById: user.sub,
          },
        });

      }
      if (application.status === LeaveStatus.APPROVED) {
        await this.removeAttendanceOnCancellation(tx, orgId, application);
      }

      await tx.auditLog.create({ data: { organizationId: orgId, userId: user.sub, action: 'leave.application.cancel', entityType: 'LeaveApplication', entityId: id, oldValues: { status: application.status }, newValues: { status: LeaveStatus.CANCELLED, reason: reason ?? null, restoredAt: cancelledAt.toISOString() } } });

      const updated = await tx.leaveApplication.findFirst({
        where: { id, organizationId: orgId },
        include: { leaveType: true, employeeProfile: { include: { user: true } }, approvals: { orderBy: { level: 'asc' } } },
      });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Leave cancellation changed concurrently. Refresh the application and balance before retrying.');
      throw error;
    });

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
