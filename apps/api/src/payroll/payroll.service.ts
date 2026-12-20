import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { PayrollPeriodStatus, Prisma } from '@prisma/client';
import { JwtPayload } from '../auth/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { renderPayslipPdf } from './payslip-pdf';
import { createZip } from './zip-archive';
import { DocumentStorage } from '../documents/document-storage';
import { NotificationsService } from '../notifications/notifications.service';
import { OrganizationBrandingService, type OrganizationBranding } from '../documents/organization-branding.service';
import { hasCurrentDocumentBranding, isCurrentPayslipLayout } from '../common/branded-document-pdf';
import {
  AddSalaryStructureComponentDto,
  AssignSalaryStructureDto,
  CreatePayrollPeriodDto,
  CreateSalaryComponentDto,
  CreateSalaryStructureDto,
  PayrollPeriodQueryDto,
} from './dtos';
import { EmployeePayrollPrivateDetailsDto } from './dto/employee-payroll-private-details.dto';
import { EmailService } from '../email/email.service';

type Tx = Prisma.TransactionClient;
type PeriodTransition = Exclude<PayrollPeriodStatus, 'DRAFT' | 'CALCULATED'>;

const MONEY_ZERO = new Prisma.Decimal(0);

function safeArchiveName(value: string): string {
  const safe = value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 100);
  return safe || 'Employee';
}

function dateOnly(value: string): Date {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

function calendarDays(start: Date, end: Date): number {
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

function roundMoney(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

@Injectable()
export class PayrollService {
  private readonly logger = new Logger(PayrollService.name);
  constructor(private readonly prisma: PrismaService, @Optional() private readonly documentStorage?: DocumentStorage, @Optional() private readonly notifications?: NotificationsService, @Optional() private readonly organizationBranding?: OrganizationBrandingService, @Optional() private readonly email?: EmailService) {}

  private getOrgId(user: JwtPayload): string {
    if (!user.orgId) throw new ForbiddenException('No organization context');
    return user.orgId;
  }

  private async findAccessiblePayrollEmployee(user: JwtPayload, organizationId: string, employeeProfileId: string) {
    const role = user.role?.toLowerCase() ?? '';
    if (role === 'employee') {
      const employee = await this.prisma.employeeProfile.findFirst({
        where: { id: employeeProfileId, userId: user.sub, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!employee) throw new NotFoundException('Employee not found');
      return employee;
    }
    if (role.includes('manager') && role !== 'hr_manager' && role !== 'org_admin') {
      const manager = await this.prisma.employeeProfile.findFirst({
        where: { userId: user.sub, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!manager) throw new NotFoundException('Employee not found');
      const visited = new Set([manager.id]);
      let frontier = [manager.id];
      while (frontier.length > 0) {
        const reports = await this.prisma.employeeProfile.findMany({
          where: { organizationId, deletedAt: null, managerId: { in: frontier } },
          select: { id: true },
        });
        frontier = reports.map((report) => report.id).filter((id) => !visited.has(id));
        frontier.forEach((id) => visited.add(id));
      }
      if (!visited.has(employeeProfileId)) throw new NotFoundException('Employee not found');
    }
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { id: employeeProfileId, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    return employee;
  }

  private payrollEncryptionKey(): Buffer {
    const value = process.env.FILE_STORAGE_ENCRYPTION_KEY?.trim();
    if (!value || !/^[a-f0-9]{64}$/i.test(value)) {
      throw new ServiceUnavailableException('Secure payroll detail storage is not configured');
    }
    return Buffer.from(value, 'hex');
  }

  private encryptPayrollDetails(organizationId: string, employeeProfileId: string, details: EmployeePayrollPrivateDetailsDto): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.payrollEncryptionKey(), iv);
    cipher.setAAD(Buffer.from(`employee-payroll-private:v1:${organizationId}:${employeeProfileId}`));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(details), 'utf8'), cipher.final()]);
    return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${encrypted.toString('base64')}`;
  }

  private decryptPayrollDetails(organizationId: string, employeeProfileId: string, payload: string): EmployeePayrollPrivateDetailsDto {
    const key = this.payrollEncryptionKey();
    try {
      const [version, ivText, tagText, encryptedText] = payload.split(':');
      if (version !== 'v1' || !ivText || !tagText || !encryptedText) throw new Error('Unsupported encrypted payroll details');
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64'));
      decipher.setAAD(Buffer.from(`employee-payroll-private:v1:${organizationId}:${employeeProfileId}`));
      decipher.setAuthTag(Buffer.from(tagText, 'base64'));
      const plaintext = Buffer.concat([decipher.update(Buffer.from(encryptedText, 'base64')), decipher.final()]);
      return JSON.parse(plaintext.toString('utf8')) as EmployeePayrollPrivateDetailsDto;
    } catch {
      throw new InternalServerErrorException('Private payroll details could not be decrypted');
    }
  }

  private async audit(
    tx: Tx,
    user: JwtPayload,
    action: string,
    entityType: string,
    entityId: string,
    oldValues?: Prisma.InputJsonValue,
    newValues?: Prisma.InputJsonValue,
  ) {
    await tx.auditLog.create({
      data: {
        userId: user.sub,
        organizationId: user.orgId,
        action,
        entityType,
        entityId,
        oldValues,
        newValues,
      },
    });
  }

  async dashboard(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    const [periods, employees, totalActiveEmployees, latestPeriod] = await Promise.all([
      this.prisma.payrollPeriod.groupBy({
        by: ['status'],
        where: { organizationId },
        _count: { _all: true },
      }),
      this.prisma.employeeProfile.count({
        where: {
          organizationId,
          deletedAt: null,
          employmentStatus: 'ACTIVE',
          salaryAssignments: { some: { effectiveTo: null } },
        },
      }),
      this.prisma.employeeProfile.count({
        where: { organizationId, deletedAt: null, employmentStatus: 'ACTIVE' },
      }),
      this.prisma.payrollPeriod.findFirst({
        where: { organizationId },
        orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
        select: { id: true, startDate: true, endDate: true, status: true },
      }),
    ]);
    return {
      activeSalaryAssignments: employees,
      totalActiveEmployees,
      periods: Object.fromEntries(periods.map((item) => [item.status, item._count._all])),
      latestPeriod,
    };
  }

  async createSalaryStructure(user: JwtPayload, dto: CreateSalaryStructureDto) {
    const organizationId = this.getOrgId(user);
    if (!Intl.supportedValuesOf('currency').includes(dto.currency)) {
      throw new BadRequestException('Select a supported ISO 4217 currency');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const structure = await tx.salaryStructure.create({
          data: {
            organizationId,
            name: dto.name.trim(),
            currency: dto.currency,
            monthlyBaseSalary: new Prisma.Decimal(dto.monthlyBaseSalary),
          },
        });
        await this.audit(tx, user, 'payroll.salary-structure.create', 'SalaryStructure', structure.id, undefined, {
          name: structure.name,
          currency: structure.currency,
        });
        return structure;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A salary structure with this name already exists');
      }
      throw error;
    }
  }

  async findSalaryStructures(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    return this.prisma.salaryStructure.findMany({
      where: { organizationId, isActive: true },
      orderBy: { name: 'asc' },
      include: {
        components: {
          include: { salaryComponent: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  }

  async createSalaryComponent(user: JwtPayload, dto: CreateSalaryComponentDto) {
    const organizationId = this.getOrgId(user);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const component = await tx.salaryComponent.create({
          data: {
            organizationId,
            code: dto.code.trim(),
            name: dto.name.trim(),
            type: dto.type,
            calculation: dto.calculation,
            defaultAmount: new Prisma.Decimal(dto.defaultAmount),
          },
        });
        await this.audit(tx, user, 'payroll.salary-component.create', 'SalaryComponent', component.id, undefined, {
          code: component.code,
          type: component.type,
          calculation: component.calculation,
        });
        return component;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A salary component with this code already exists');
      }
      throw error;
    }
  }

  async findSalaryComponents(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    return this.prisma.salaryComponent.findMany({
      where: { organizationId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async addSalaryStructureComponent(
    user: JwtPayload,
    salaryStructureId: string,
    dto: AddSalaryStructureComponentDto,
  ) {
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const structure = await tx.salaryStructure.findFirst({
        where: { id: salaryStructureId, organizationId, isActive: true },
        select: { id: true },
      });
      if (!structure) throw new NotFoundException('Salary structure not found');
      const component = await tx.salaryComponent.findFirst({
        where: { id: dto.salaryComponentId, organizationId, isActive: true },
        select: { id: true },
      });
      if (!component) throw new NotFoundException('Salary component not found');
      const item = await tx.salaryStructureComponent.create({
        data: {
          organizationId,
          salaryStructureId,
          salaryComponentId: component.id,
          amount: new Prisma.Decimal(dto.amount),
        },
      });
      await this.audit(tx, user, 'payroll.salary-structure.component.add', 'SalaryStructureComponent', item.id, undefined, {
        salaryStructureId,
        salaryComponentId: component.id,
      });
      return item;
    });
  }

  async assignSalaryStructure(user: JwtPayload, dto: AssignSalaryStructureDto) {
    return this.saveSalaryAssignment(user, dto, false);
  }

  async replaceSalaryAssignment(user: JwtPayload, dto: AssignSalaryStructureDto) {
    return this.saveSalaryAssignment(user, dto, true);
  }

  private async saveSalaryAssignment(user: JwtPayload, dto: AssignSalaryStructureDto, replaceCurrent: boolean) {
    const organizationId = this.getOrgId(user);
    const effectiveFrom = dateOnly(dto.effectiveFrom);
    const effectiveTo = dto.effectiveTo ? dateOnly(dto.effectiveTo) : null;
    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw new BadRequestException('Salary assignment end date must not precede its start date');
    }
    const salaryType = dto.salaryType ?? 'MONTHLY';
    const salaryAmount = dto.salaryAmount ? new Prisma.Decimal(dto.salaryAmount) : null;
    let monthlyBaseSalaryOverride: Prisma.Decimal | null = null;
    if (salaryType === 'MONTHLY') {
      monthlyBaseSalaryOverride = salaryAmount;
      if (dto.monthlyEquivalent) throw new BadRequestException('Monthly equivalent is only valid for hourly salary');
    } else if (salaryType === 'ANNUAL') {
      if (!salaryAmount) throw new BadRequestException('Annual salary amount is required');
      monthlyBaseSalaryOverride = salaryAmount.dividedBy(12).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      if (dto.monthlyEquivalent) throw new BadRequestException('Annual salary is converted to monthly pay automatically');
    } else {
      if (!salaryAmount || !dto.monthlyEquivalent) {
        throw new BadRequestException('Hourly pay requires both an hourly rate and an explicit monthly equivalent');
      }
      monthlyBaseSalaryOverride = new Prisma.Decimal(dto.monthlyEquivalent);
    }
    return this.prisma.$transaction(async (tx) => {
      const lockedEmployees = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id"
        FROM "EmployeeProfile"
        WHERE "id" = ${dto.employeeProfileId}
          AND "organizationId" = ${organizationId}
          AND "deletedAt" IS NULL
        FOR UPDATE
      `;
      if (lockedEmployees.length === 0) throw new NotFoundException('Employee not found');
      const structure = await tx.salaryStructure.findFirst({
        where: { id: dto.salaryStructureId, organizationId, isActive: true },
        select: { id: true },
      });
      if (!structure) throw new NotFoundException('Salary structure not found');
      if (replaceCurrent) {
        const current = await tx.employeeSalaryAssignment.findFirst({
          where: {
            organizationId,
            employeeProfileId: dto.employeeProfileId,
            effectiveFrom: { lt: effectiveFrom },
            effectiveTo: null,
          },
          orderBy: { effectiveFrom: 'desc' },
        });
        if (current) {
          const previousDay = new Date(effectiveFrom.getTime() - 86_400_000);
          if (previousDay < current.effectiveFrom) {
            throw new ConflictException('A replacement salary assignment must start after the current assignment begins');
          }
          await tx.employeeSalaryAssignment.update({
            where: { id: current.id },
            data: { effectiveTo: previousDay },
          });
          await this.audit(tx, user, 'payroll.salary-assignment.end', 'EmployeeSalaryAssignment', current.id, undefined, {
            effectiveTo: previousDay.toISOString(),
            replacedByAssignment: true,
          });
        }
      }
      const overlaps = await tx.employeeSalaryAssignment.findFirst({
        where: {
          organizationId,
          employeeProfileId: dto.employeeProfileId,
          effectiveFrom: { lte: effectiveTo ?? new Date('9999-12-31T00:00:00.000Z') },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: effectiveFrom } }],
        },
        select: { id: true },
      });
      if (overlaps) throw new ConflictException('Salary assignment dates overlap an existing assignment');
      const assignment = await tx.employeeSalaryAssignment.create({
        data: {
          organizationId,
          employeeProfileId: dto.employeeProfileId,
          salaryStructureId: structure.id,
          salaryType,
          salaryAmount,
          monthlyBaseSalaryOverride,
          annualCtc: dto.annualCtc ? new Prisma.Decimal(dto.annualCtc) : null,
          effectiveFrom,
          effectiveTo,
        },
      });
      await this.audit(tx, user, 'payroll.salary-assignment.create', 'EmployeeSalaryAssignment', assignment.id, undefined, {
        employeeProfileId: dto.employeeProfileId,
        salaryStructureId: structure.id,
      });
      return assignment;
    });
  }

  async endSalaryAssignment(user: JwtPayload, id: string, effectiveToValue: string) {
    const organizationId = this.getOrgId(user);
    const effectiveTo = dateOnly(effectiveToValue);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.employeeSalaryAssignment.findFirst({
        where: { id, organizationId },
      });
      if (!existing) throw new NotFoundException('Salary assignment not found');
      if (effectiveTo < existing.effectiveFrom) {
        throw new BadRequestException('Assignment end date must not precede its start date');
      }
      if (existing.effectiveTo && effectiveTo > existing.effectiveTo) {
        throw new ConflictException('An ended salary assignment cannot be extended');
      }
      const nextAssignment = await tx.employeeSalaryAssignment.findFirst({
        where: {
          organizationId,
          employeeProfileId: existing.employeeProfileId,
          effectiveFrom: { gt: existing.effectiveFrom },
        },
        orderBy: { effectiveFrom: 'asc' },
        select: { effectiveFrom: true },
      });
      if (nextAssignment && effectiveTo >= nextAssignment.effectiveFrom) {
        throw new ConflictException('Assignment end date overlaps the next salary assignment');
      }
      const updated = await tx.employeeSalaryAssignment.update({
        where: { id },
        data: { effectiveTo },
      });
      await this.audit(tx, user, 'payroll.salary-assignment.end', 'EmployeeSalaryAssignment', id, undefined, {
        effectiveTo: updated.effectiveTo?.toISOString() ?? null,
      });
      return updated;
    });
  }

  async findSalaryAssignments(user: JwtPayload, employeeProfileId?: string) {
    const organizationId = this.getOrgId(user);
    if (employeeProfileId) {
      const employee = await this.prisma.employeeProfile.findFirst({
        where: { id: employeeProfileId, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!employee) throw new NotFoundException('Employee not found');
    }
    return this.prisma.employeeSalaryAssignment.findMany({
      where: { organizationId, ...(employeeProfileId ? { employeeProfileId } : {}) },
      orderBy: [{ employeeProfileId: 'asc' }, { effectiveFrom: 'desc' }],
      include: {
        employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } },
        salaryStructure: { select: { id: true, name: true, currency: true, monthlyBaseSalary: true } },
      },
    });
  }

  async findEmployeePayrollPrivateDetails(user: JwtPayload, employeeProfileId: string) {
    const organizationId = this.getOrgId(user);
    await this.findAccessiblePayrollEmployee(user, organizationId, employeeProfileId);
    const privateDetails = await this.prisma.employeePayrollPrivateDetails.findUnique({
      where: { employeeProfileId_organizationId: { employeeProfileId, organizationId } },
      select: { encryptedDetails: true },
    });
    return privateDetails
      ? this.decryptPayrollDetails(organizationId, employeeProfileId, privateDetails.encryptedDetails)
      : {};
  }

  async getEmployeePayrollProfile(user: JwtPayload, employeeProfileId: string) {
    const organizationId = this.getOrgId(user);
    await this.findAccessiblePayrollEmployee(user, organizationId, employeeProfileId);
    const [assignments, privateRecord, latestFinalized] = await Promise.all([
      this.prisma.employeeSalaryAssignment.findMany({
        where: { organizationId, employeeProfileId },
        orderBy: { effectiveFrom: 'desc' },
        include: {
          salaryStructure: {
            select: {
              id: true,
              name: true,
              currency: true,
              monthlyBaseSalary: true,
              components: {
                orderBy: { createdAt: 'asc' },
                select: {
                  amount: true,
                  salaryComponent: { select: { code: true, name: true, type: true, calculation: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.employeePayrollPrivateDetails.findUnique({
        where: { employeeProfileId_organizationId: { employeeProfileId, organizationId } },
        select: { encryptedDetails: true },
      }),
      this.prisma.payrollRecord.findFirst({
        where: {
          organizationId,
          employeeProfileId,
          payrollPeriod: { status: 'FINALIZED' },
        },
        orderBy: { payrollPeriod: { startDate: 'desc' } },
        select: {
          currency: true,
          grossEarnings: true,
          totalDeductions: true,
          netPay: true,
          payrollPeriod: { select: { startDate: true, endDate: true } },
        },
      }),
    ]);
    return {
      assignments,
      privateDetails: privateRecord
        ? this.decryptPayrollDetails(organizationId, employeeProfileId, privateRecord.encryptedDetails)
        : {},
      latestFinalizedPayroll: latestFinalized,
    };
  }

  async updateEmployeePayrollPrivateDetails(
    user: JwtPayload,
    employeeProfileId: string,
    dto: EmployeePayrollPrivateDetailsDto,
  ) {
    const organizationId = this.getOrgId(user);
    await this.findAccessiblePayrollEmployee(user, organizationId, employeeProfileId);
    return this.prisma.$transaction(async (tx) => {
      const employee = await tx.employeeProfile.findFirst({
        where: { id: employeeProfileId, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!employee) throw new NotFoundException('Employee not found');
      const current = await tx.employeePayrollPrivateDetails.findUnique({
        where: { employeeProfileId_organizationId: { employeeProfileId, organizationId } },
        select: { encryptedDetails: true },
      });
      const previous = current
        ? this.decryptPayrollDetails(organizationId, employeeProfileId, current.encryptedDetails)
        : {};
      const details = { ...previous, ...dto };
      const changedFields = Object.keys(dto).filter((field) => dto[field as keyof EmployeePayrollPrivateDetailsDto] !== undefined);
      if (changedFields.length === 0) return previous;
      const encryptedDetails = this.encryptPayrollDetails(organizationId, employeeProfileId, details);
      await tx.employeePayrollPrivateDetails.upsert({
        where: { employeeProfileId_organizationId: { employeeProfileId, organizationId } },
        create: { organizationId, employeeProfileId, encryptedDetails },
        update: { encryptedDetails },
      });
      await this.audit(
        tx,
        user,
        'payroll.employee-private-details.update',
        'EmployeePayrollPrivateDetails',
        employeeProfileId,
        undefined,
        { changedFields },
      );
      return details;
    });
  }

  async createPayrollPeriod(user: JwtPayload, dto: CreatePayrollPeriodDto) {
    const organizationId = this.getOrgId(user);
    const startDate = dateOnly(dto.startDate);
    const endDate = dateOnly(dto.endDate);
    const lastDate = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, 0));
    if (
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      startDate.getUTCDate() !== 1 ||
      startDate.getUTCFullYear() !== endDate.getUTCFullYear() ||
      startDate.getUTCMonth() !== endDate.getUTCMonth() ||
      endDate.getTime() !== lastDate.getTime()
    ) {
      throw new BadRequestException('Payroll periods must cover one complete calendar month');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const period = await tx.payrollPeriod.create({
          data: { organizationId, startDate, endDate, createdById: user.sub },
        });
        await this.audit(tx, user, 'payroll.period.create', 'PayrollPeriod', period.id, undefined, {
          status: period.status,
          startDate: period.startDate.toISOString(),
          endDate: period.endDate.toISOString(),
        });
        return period;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A payroll period already exists for these dates');
      }
      throw error;
    }
  }

  async findPayrollPeriods(user: JwtPayload, query: PayrollPeriodQueryDto) {
    const organizationId = this.getOrgId(user);
    return this.prisma.payrollPeriod.findMany({
      where: { organizationId, ...(query.status ? { status: query.status as PayrollPeriodStatus } : {}) },
      orderBy: { startDate: 'desc' },
      include: { _count: { select: { records: true } } },
    });
  }

  async calculatePayrollPeriod(user: JwtPayload, id: string, employeeProfileIds?: string[]) {
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
        SELECT "id"
        FROM "PayrollPeriod"
        WHERE "id" = ${id} AND "organizationId" = ${organizationId}
        FOR UPDATE
      `;
      const period = await tx.payrollPeriod.findFirst({
        where: { id, organizationId },
        select: { id: true, status: true, startDate: true, endDate: true },
      });
      if (!period) throw new NotFoundException('Payroll period not found');
      if (period.status !== PayrollPeriodStatus.DRAFT && period.status !== PayrollPeriodStatus.CALCULATED) {
        throw new ConflictException('Only draft or calculated payroll periods may be calculated');
      }
      const daysInPeriod = calendarDays(period.startDate, period.endDate);
      const organizationSettings = await tx.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
      const organizationSettingsJson = organizationSettings?.settings && typeof organizationSettings.settings === 'object' && !Array.isArray(organizationSettings.settings)
        ? organizationSettings.settings as Record<string, unknown> : {};
      const attendancePolicy = organizationSettingsJson.attendancePolicy && typeof organizationSettingsJson.attendancePolicy === 'object' && !Array.isArray(organizationSettingsJson.attendancePolicy)
        ? organizationSettingsJson.attendancePolicy as Record<string, unknown> : {};
      const applyAttendanceDeductions = attendancePolicy.payrollAttendanceDeduction !== 'NONE';
      const employees = await tx.employeeProfile.findMany({
        where: {
          organizationId,
          deletedAt: null,
          ...(employeeProfileIds?.length ? { id: { in: [...new Set(employeeProfileIds)] } } : {}),
        },
        select: {
          id: true, employeeId: true, branchId: true, departmentId: true, hireDate: true, employmentStatus: true,
          employmentRecords: { select: { effectiveFrom: true, employmentStatus: true }, orderBy: { effectiveFrom: 'asc' } },
        },
      });
      if (employeeProfileIds?.length) {
        const requested = new Set(employeeProfileIds);
        if (employees.length !== requested.size) throw new NotFoundException('One or more selected employees were not found in this organization');
      }
      const [holidays, shiftAssignments] = await Promise.all([
        tx.organizationHoliday.findMany({ where: { organizationId, status: 'ACTIVE', date: { gte: period.startDate, lte: period.endDate } }, select: { date: true, paid: true, branchId: true, departmentId: true } }),
        tx.employeeShiftAssignment.findMany({ where: { organizationId, effectiveFrom: { lte: period.endDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: period.startDate } }] }, select: { employeeProfileId: true, effectiveFrom: true, effectiveTo: true, shift: { select: { workdays: true } } } }),
      ]);
      const configuredWorkdays = Array.isArray(attendancePolicy.workdays) && attendancePolicy.workdays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) ? attendancePolicy.workdays as number[] : [1, 2, 3, 4, 5];

      const records: Prisma.PayrollRecordCreateManyInput[] = [];
      for (const employee of employees) {
        const terminalStatuses = new Set(['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE']);
        const eligibleDateKeys = new Set<string>();
        const employmentRecords = (employee as typeof employee & { employmentRecords?: Array<{ effectiveFrom: Date; employmentStatus: string | null }> }).employmentRecords ?? [];
        if (!employmentRecords.length && terminalStatuses.has(employee.employmentStatus)) continue;
        const hireDate = employee.hireDate instanceof Date ? employee.hireDate : period.startDate;
        for (let day = new Date(Math.max(hireDate.getTime(), period.startDate.getTime())); day <= period.endDate; day = new Date(day.getTime() + 86_400_000)) {
          const dayKey = day.toISOString().slice(0, 10);
          const transition = employmentRecords.filter((item) => item.effectiveFrom <= day && item.employmentStatus).at(-1);
          const status = transition?.employmentStatus ?? 'ACTIVE';
          if (!terminalStatuses.has(status) || (terminalStatuses.has(status) && transition?.effectiveFrom.toISOString().slice(0, 10) === dayKey)) {
            eligibleDateKeys.add(dayKey);
          }
        }
        if (!eligibleDateKeys.size) continue;
        const employeeHolidays = holidays
          .filter((holiday) => (!holiday.branchId || holiday.branchId === employee.branchId) && (!holiday.departmentId || holiday.departmentId === employee.departmentId))
          .map((holiday) => ({ date: holiday.date.toISOString().slice(0, 10), paid: holiday.paid }));
        const paidHolidayDates = new Set(employeeHolidays.filter((holiday) => holiday.paid).map((holiday) => holiday.date));
        const unpaidHolidayDates = new Set(employeeHolidays.filter((holiday) => !holiday.paid && !paidHolidayDates.has(holiday.date)).map((holiday) => holiday.date));
        const employeeShifts = shiftAssignments.filter((item) => item.employeeProfileId === employee.id).sort((left, right) => right.effectiveFrom.getTime() - left.effectiveFrom.getTime());
        const isWorkday = (date: Date) => {
          const timestamp = date.getTime(); const assigned = employeeShifts.find((item) => item.effectiveFrom.getTime() <= timestamp && (!item.effectiveTo || item.effectiveTo.getTime() >= timestamp));
          const workdays = assigned?.shift.workdays ?? configuredWorkdays;
          return workdays.includes(date.getUTCDay());
        };
        const assignments = await tx.employeeSalaryAssignment.findMany({
          where: {
            organizationId,
            employeeProfileId: employee.id,
            effectiveFrom: { lte: period.endDate },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: period.startDate } }],
          },
          include: {
            salaryStructure: {
              include: {
                components: {
                  include: { salaryComponent: true },
                },
              },
            },
          },
        });
        if (!assignments.length) throw new ConflictException(`Employee ${employee.employeeId} has no salary assignment for this period`);
        assignments.sort((left, right) => left.effectiveFrom.getTime() - right.effectiveFrom.getTime());
        const assignmentForDate = (day: Date) => assignments.filter((item) => item.effectiveFrom <= day && (!item.effectiveTo || item.effectiveTo >= day));
        const eligibleAssignments = new Map<string, typeof assignments[number]>();
        for (const dayKey of eligibleDateKeys) {
          const matches = assignmentForDate(dateOnly(dayKey));
          if (matches.length !== 1) throw new ConflictException(`Employee ${employee.employeeId} must have exactly one salary assignment on ${dayKey}`);
          eligibleAssignments.set(dayKey, matches[0]!);
        }
        const attendance = await tx.attendanceRecord.findMany({
          where: {
            organizationId,
            employeeProfileId: employee.id,
            date: { gte: period.startDate, lte: period.endDate },
          },
          select: { date: true, status: true, lateMinutes: true, shiftId: true, checkInAt: true, checkOutAt: true },
        });
        const approvedLeaves = await tx.leaveApplication.findMany({
          where: {
            organizationId,
            employeeProfileId: employee.id,
            status: 'APPROVED',
            startDate: { lte: period.endDate },
            endDate: { gte: period.startDate },
          },
          select: { startDate: true, endDate: true, halfDayPeriod: true, daysRequested: true, leaveType: { select: { paid: true } } },
        });
        const unpaidLeaves = approvedLeaves.filter((leave) => !leave.leaveType.paid);
        const paidLeaveDates = new Set<string>();
        for (const leave of approvedLeaves.filter((item) => item.leaveType.paid)) {
          const start = new Date(Math.max(leave.startDate.getTime(), period.startDate.getTime())); const end = new Date(Math.min(leave.endDate.getTime(), period.endDate.getTime()));
          if (leave.daysRequested.equals(0.5)) paidLeaveDates.add(start.toISOString().slice(0, 10));
          else for (let day = start; day <= end; day = new Date(day.getTime() + 86_400_000)) paidLeaveDates.add(day.toISOString().slice(0, 10));
        }

        const deductionByDate = new Map<string, number>();
        const unpaidLeaveDeductionByDate = new Map<string, number>();
        const attendanceDeductionByDate = new Map<string, number>();
        const setDayDeduction = (date: Date, amount: number) => {
          const key = date.toISOString().slice(0, 10);
          deductionByDate.set(key, Math.max(deductionByDate.get(key) ?? 0, amount));
        };
        const setLeaveDeduction = (date: Date, amount: number) => {
          const key = date.toISOString().slice(0, 10);
          unpaidLeaveDeductionByDate.set(key, Math.max(unpaidLeaveDeductionByDate.get(key) ?? 0, amount));
          setDayDeduction(date, amount);
        };
        for (const dayKey of unpaidHolidayDates) {
          const date = dateOnly(dayKey);
          if (eligibleDateKeys.has(dayKey) && isWorkday(date) && !paidHolidayDates.has(dayKey) && !paidLeaveDates.has(dayKey)) setDayDeduction(date, 1);
        }
        for (const leave of unpaidLeaves) {
          const start = new Date(Math.max(leave.startDate.getTime(), period.startDate.getTime()));
          const end = new Date(Math.min(leave.endDate.getTime(), period.endDate.getTime()));
          if (leave.daysRequested.lessThanOrEqualTo(0)) continue;
          if (leave.daysRequested.equals(0.5)) {
            const key = start.toISOString().slice(0, 10);
            if (!eligibleDateKeys.has(key) || !isWorkday(start) || paidHolidayDates.has(key) || unpaidHolidayDates.has(key)) continue;
            setLeaveDeduction(start, 0.5);
            continue;
          }
          for (let day = start; day <= end; day = new Date(day.getTime() + 86_400_000)) {
            const key = day.toISOString().slice(0, 10);
            if (!eligibleDateKeys.has(key) || !isWorkday(day) || paidHolidayDates.has(key) || unpaidHolidayDates.has(key)) continue;
            setLeaveDeduction(day, 1);
          }
        }
        if (applyAttendanceDeductions) for (const record of attendance) {
          if (record.status === 'ABSENT' || record.status === 'HALF_DAY') {
            const key = record.date.toISOString().slice(0, 10);
            if (!eligibleDateKeys.has(key) || !isWorkday(record.date) || paidHolidayDates.has(key) || unpaidHolidayDates.has(key) || paidLeaveDates.has(key)) continue;
            const amount = record.status === 'ABSENT' ? 1 : 0.5;
            attendanceDeductionByDate.set(key, Math.max(attendanceDeductionByDate.get(key) ?? 0, amount));
            setDayDeduction(record.date, amount);
          }
        }
        const attendanceByDate = new Map(attendance.map((record) => [record.date.toISOString().slice(0, 10), record]));
        const attendanceIssues: Array<{ date: string; reason: 'MISSING_ATTENDANCE' }> = [];
        // EmployeeProfile.hireDate is required in the database. The guard keeps lightweight service mocks from inventing dates.
        const employeeHireDate = (employee as typeof employee & { hireDate?: Date }).hireDate;
        if (employeeHireDate instanceof Date) {
          const firstEmploymentDay = new Date(Math.max(employeeHireDate.getTime(), period.startDate.getTime()));
          for (let day = firstEmploymentDay; day <= period.endDate; day = new Date(day.getTime() + 86_400_000)) {
            const key = day.toISOString().slice(0, 10);
            if (!eligibleDateKeys.has(key) || !isWorkday(day) || paidHolidayDates.has(key) || unpaidHolidayDates.has(key) || paidLeaveDates.has(key) || unpaidLeaveDeductionByDate.has(key)) continue;
            if (!attendanceByDate.has(key)) attendanceIssues.push({ date: key, reason: 'MISSING_ATTENDANCE' });
          }
        }
        const attendanceDeductionDays = [...attendanceDeductionByDate].reduce((sum, [date, amount]) => sum + Math.max(0, amount - (unpaidLeaveDeductionByDate.get(date) ?? 0)), 0);
        const eligibleDays = eligibleDateKeys.size;
        const unpaidDaysNumber = Math.min(eligibleDays, [...deductionByDate.values()].reduce((sum, days) => sum + days, 0));
        const segments = assignments.map((assignment) => {
          const dates = [...eligibleAssignments].filter(([, value]) => value.id === assignment.id).map(([date]) => date);
          const deductions = dates.reduce((sum, date) => sum + (deductionByDate.get(date) ?? 0), 0);
          const payableDays = Math.max(0, dates.length - deductions);
          const monthlyBase = new Prisma.Decimal(assignment.monthlyBaseSalaryOverride ?? assignment.salaryStructure.monthlyBaseSalary);
          const ratio = new Prisma.Decimal(payableDays).dividedBy(daysInPeriod);
          return { assignment, dates, monthlyBase, payableDays, ratio };
        }).filter((segment) => segment.dates.length > 0);
        const basePay = roundMoney(segments.reduce((sum, segment) => sum.plus(segment.monthlyBase.mul(segment.ratio)), MONEY_ZERO));
        const weightedMonthlyBase = eligibleDays ? segments.reduce((sum, segment) => sum.plus(segment.monthlyBase.mul(segment.dates.length)), MONEY_ZERO).dividedBy(eligibleDays).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : MONEY_ZERO;
        const attendanceBasePayReduction = roundMoney(segments.reduce((sum, segment) => {
          const days = segment.dates.reduce((count, date) => count + Math.max(0, (attendanceDeductionByDate.get(date) ?? 0) - (unpaidLeaveDeductionByDate.get(date) ?? 0)), 0);
          return sum.plus(segment.monthlyBase.mul(days).dividedBy(daysInPeriod));
        }, MONEY_ZERO));
        let grossEarnings = basePay;
        let totalDeductions = MONEY_ZERO;
        const lines: Array<{ code: string; type: string; calculation: string; amount: string; effectiveFrom: string; effectiveTo: string; salaryStructure: string }> = [];
        for (const segment of segments) for (const item of segment.assignment.salaryStructure.components) {
          const component = item.salaryComponent;
          const value = new Prisma.Decimal(item.amount);
          const monthlyAmount = component.calculation === 'FIXED' ? value : segment.monthlyBase.mul(value).dividedBy(100);
          const amount = roundMoney(monthlyAmount.mul(segment.ratio));
          lines.push({ code: component.code, type: component.type, calculation: component.calculation, amount: amount.toFixed(2), effectiveFrom: segment.dates[0]!, effectiveTo: segment.dates.at(-1)!, salaryStructure: segment.assignment.salaryStructure.name });
          if (component.type === 'EARNING') grossEarnings = grossEarnings.plus(amount); else totalDeductions = totalDeductions.plus(amount);
        }
        const structure = segments[0]!.assignment.salaryStructure;
        grossEarnings = roundMoney(grossEarnings);
        totalDeductions = roundMoney(totalDeductions);
        const netPay = roundMoney(grossEarnings.minus(totalDeductions));
        if (netPay.isNegative()) {
          throw new BadRequestException(`Configured deductions exceed gross earnings for employee ${employee.employeeId}`);
        }
        records.push({
          organizationId,
          payrollPeriodId: period.id,
          employeeProfileId: employee.id,
          salaryStructureId: structure.id,
          currency: structure.currency,
          monthlyBaseSalary: weightedMonthlyBase,
          basePay,
          grossEarnings,
          totalDeductions,
          netPay,
          unpaidDays: new Prisma.Decimal(unpaidDaysNumber).toDecimalPlaces(2),
          calculationDetails: {
            calendarDays: daysInPeriod,
            eligibleEmploymentDays: eligibleDays,
            employmentDates: { first: [...eligibleDateKeys].sort()[0], last: [...eligibleDateKeys].sort().at(-1) },
            unpaidDays: unpaidDaysNumber,
            attendanceIssues,
            basePay: basePay.toFixed(2),
            attendanceDeduction: {
              days: attendanceDeductionDays,
              basePayReduction: attendanceBasePayReduction.toFixed(2),
              dates: [...attendanceDeductionByDate.keys()].filter((date) => (attendanceDeductionByDate.get(date) ?? 0) > (unpaidLeaveDeductionByDate.get(date) ?? 0)),
              includedInBasePayProration: true,
            },
            components: lines,
            salarySegments: segments.map((segment) => ({ salaryStructureId: segment.assignment.salaryStructure.id, salaryStructure: segment.assignment.salaryStructure.name, effectiveFrom: segment.dates[0], effectiveTo: segment.dates.at(-1), eligibleDays: segment.dates.length, payableDays: segment.payableDays, monthlyBaseSalary: segment.monthlyBase.toFixed(2), basePay: roundMoney(segment.monthlyBase.mul(segment.ratio)).toFixed(2) })),
            attendanceEvents: attendance.filter((record) => ['ABSENT', 'HALF_DAY', 'LATE'].includes(record.status)).map((record) => ({
              date: record.date.toISOString().slice(0, 10), status: record.status, lateMinutes: record.lateMinutes,
              shiftId: record.shiftId, checkInAt: record.checkInAt?.toISOString() ?? null, checkOutAt: record.checkOutAt?.toISOString() ?? null,
              deductionDays: record.status === 'ABSENT' ? 1 : record.status === 'HALF_DAY' ? 0.5 : 0,
              deductionApplied: applyAttendanceDeductions && (attendanceDeductionByDate.get(record.date.toISOString().slice(0, 10)) ?? 0) > (unpaidLeaveDeductionByDate.get(record.date.toISOString().slice(0, 10)) ?? 0),
              payrollReview: record.status === 'LATE' && attendancePolicy.lateAffectsPayroll === true,
            })),
            paidHolidayDates: [...paidHolidayDates].sort(),
            paidHolidayCount: paidHolidayDates.size,
            unpaidHolidayDates: [...unpaidHolidayDates].sort(),
            unpaidHolidayCount: [...unpaidHolidayDates].filter((date) => isWorkday(dateOnly(date)) && !paidLeaveDates.has(date)).length,
            deductionsApplied: 'configured salary-structure components only',
          },
        });
      }
      await tx.payrollRecord.deleteMany({ where: { organizationId, payrollPeriodId: id, ...(employeeProfileIds?.length ? { employeeProfileId: { in: [...new Set(employeeProfileIds)] } } : {}) } });
      if (records.length) await tx.payrollRecord.createMany({ data: records });
      const updated = await tx.payrollPeriod.update({
        where: { id },
        data: { status: PayrollPeriodStatus.CALCULATED },
      });
      await this.audit(tx, user, 'payroll.period.calculate', 'PayrollPeriod', id, {
        status: period.status,
      }, {
        status: updated.status,
        recordCount: records.length,
      });
      return { period: updated, recordCount: records.length };
    });
  }

  async transitionPayrollPeriod(user: JwtPayload, id: string, next: PeriodTransition) {
    const organizationId = this.getOrgId(user);
    const requiredPrevious: Record<PeriodTransition, PayrollPeriodStatus> = {
      REVIEWED: PayrollPeriodStatus.CALCULATED,
      APPROVED: PayrollPeriodStatus.REVIEWED,
      FINALIZED: PayrollPeriodStatus.APPROVED,
    };
    const finalized = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
        SELECT "id"
        FROM "PayrollPeriod"
        WHERE "id" = ${id} AND "organizationId" = ${organizationId}
        FOR UPDATE
      `;
      const existing = await tx.payrollPeriod.findFirst({
        where: { id, organizationId },
        select: { id: true, status: true },
      });
      if (!existing) throw new NotFoundException('Payroll period not found');
      if (existing.status !== requiredPrevious[next]) {
        throw new ConflictException(`Payroll period must be ${requiredPrevious[next]} before it can be ${next}`);
      }
      if (next === 'FINALIZED') {
        const records = await tx.payrollRecord.findMany({
          where: { organizationId, payrollPeriodId: id },
          select: { employeeProfileId: true, calculationDetails: true },
        });
        const unresolved = records.flatMap((record) => {
          const details = record.calculationDetails && typeof record.calculationDetails === 'object' && !Array.isArray(record.calculationDetails)
            ? record.calculationDetails as Record<string, unknown> : {};
          const issues = Array.isArray(details.attendanceIssues) ? details.attendanceIssues : [];
          return issues.length ? [{ employeeProfileId: record.employeeProfileId, count: issues.length }] : [];
        });
        if (unresolved.length) {
          const issueCount = unresolved.reduce((sum, item) => sum + item.count, 0);
          throw new ConflictException(`Payroll cannot be finalized: ${issueCount} missing workday attendance record(s) need resolution`);
        }
      }
      const timestamp = new Date();
      const updated = await tx.payrollPeriod.update({
        where: { id },
        data: {
          status: next,
          ...(next === 'REVIEWED' ? { reviewedById: user.sub, reviewedAt: timestamp } : {}),
          ...(next === 'APPROVED' ? { approvedById: user.sub, approvedAt: timestamp } : {}),
          ...(next === 'FINALIZED' ? { finalizedById: user.sub, finalizedAt: timestamp } : {}),
        },
      });
      await this.audit(tx, user, `payroll.period.${next.toLowerCase()}`, 'PayrollPeriod', id, {
        status: existing.status,
      }, {
        status: updated.status,
      });
      return updated;
    });
    if (next === 'FINALIZED' && this.notifications) {
      const records = await this.prisma.payrollRecord.findMany({ where: { organizationId, payrollPeriodId: id }, select: { id: true, employeeProfile: { select: { userId: true } } } });
      await this.notifications.createForRecipients(records.map((record) => ({ organizationId, recipientUserId: record.employeeProfile.userId, eventKey: `payslip-available:${record.id}`, eventType: 'PAYSLIP_AVAILABLE', title: 'Your payslip is available', message: 'Your finalized payslip is ready to view and download in Payroll.', relatedEntityType: 'PayrollRecord', relatedEntityId: record.id })));
    }
    if (next === 'FINALIZED' && this.email) {
      try {
        const period = await this.prisma.payrollPeriod.findFirst({ where: { id, organizationId, status: PayrollPeriodStatus.FINALIZED }, select: { startDate: true, endDate: true } });
        const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
        if (period) {
          const total = await this.prisma.payrollRecord.count({ where: { organizationId, payrollPeriodId: id } });
          for (let skip = 0; skip < total; skip += 50) {
            const records = await this.prisma.payrollRecord.findMany({ where: { organizationId, payrollPeriodId: id }, orderBy: { employeeProfile: { employeeId: 'asc' } }, skip, take: 50, select: { id: true, employeeProfile: { select: { employeeId: true, user: { select: { firstName: true, lastName: true, email: true } } } } } });
            await Promise.all(records.map((record) => this.email!.enqueue(this.prisma, { organizationId, recipient: record.employeeProfile.user.email, category: 'PAYSLIP', templateKey: 'payslip_available', idempotencyKey: `payslip-generated:${record.id}`, relatedEntityType: 'PayrollRecord', relatedEntityId: record.id, data: { companyName: organization?.name ?? 'your organization', employeeName: `${record.employeeProfile.user.firstName} ${record.employeeProfile.user.lastName}`, employeeId: record.employeeProfile.employeeId, payrollMonth: new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(period.startDate), payrollYear: String(period.startDate.getUTCFullYear()), generatedAt: new Date().toISOString().slice(0, 10), payslipUrl: `${(process.env.APP_URL || process.env.PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '')}/payroll` } })));
          }
        }
      } catch (error) {
        this.logger.warn(JSON.stringify({ event: 'payroll.payslip_email.enqueue_failed', periodId: id, code: error instanceof Prisma.PrismaClientKnownRequestError ? error.code : 'EMAIL_QUEUE_ERROR' }));
      }
    }
    return finalized;
  }

  async findPeriodRecords(user: JwtPayload, periodId: string) {
    const organizationId = this.getOrgId(user);
    const period = await this.prisma.payrollPeriod.findFirst({
      where: { id: periodId, organizationId },
      select: { id: true },
    });
    if (!period) throw new NotFoundException('Payroll period not found');
    return this.prisma.payrollRecord.findMany({
      where: { organizationId, payrollPeriodId: periodId },
      orderBy: { employeeProfile: { employeeId: 'asc' } },
      include: {
        employeeProfile: {
          select: {
            id: true,
            employeeId: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });
  }

  async findPayrollRecord(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const record = await this.prisma.payrollRecord.findFirst({
      where: { id, organizationId },
      include: {
        payrollPeriod: { select: { id: true, startDate: true, endDate: true, status: true } },
        employeeProfile: {
          select: {
            id: true,
            employeeId: true,
            userId: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });
    if (!record) throw new NotFoundException('Payroll record not found');
    const managerAccess = user.permissions.includes('payroll.view');
    if (record.employeeProfile.userId !== user.sub && !managerAccess) {
      throw new ForbiddenException('You cannot access this payslip');
    }
    if (record.payrollPeriod.status !== PayrollPeriodStatus.FINALIZED && !managerAccess) {
      throw new ForbiddenException('Payslips are available after payroll is finalized');
    }
    if (managerAccess || await this.hasDetailedPayslips(organizationId)) return { ...record, payslipDetailLevel: 'DETAILED' };
    const { calculationDetails: _calculationDetails, ...standard } = record;
    return { ...standard, payslipDetailLevel: 'STANDARD' };
  }

  async payslipPdf(user: JwtPayload, id: string): Promise<Buffer> {
    const organizationId = this.getOrgId(user);
    const record = await this.prisma.payrollRecord.findFirst({ where: { id, organizationId }, include: { payrollPeriod: true, employeeProfile: { include: { user: { select: { id: true, firstName: true, lastName: true } }, department: { select: { name: true } }, designation: { select: { name: true } } } } } });
    if (!record) throw new NotFoundException('Payslip not found');
    const managerAccess = user.permissions.includes('payroll.view');
    if (record.employeeProfile.user.id !== user.sub && !managerAccess) throw new ForbiddenException('You cannot access this payslip');
    if (record.payrollPeriod.status !== PayrollPeriodStatus.FINALIZED) throw new ForbiddenException('Payslips are available after payroll is finalized');
    const branding = await this.getOrganizationBranding(organizationId);
    // Reuse a stored PDF only for the immutable finalized payroll snapshot. Legacy records
    // or documents generated under older branding are safely regenerated and persisted.
    if (record.payslipStorageKey && this.documentStorage) {
      try {
        const storedPdf = await this.documentStorage.read(record.payslipStorageKey);
        if (hasCurrentDocumentBranding(storedPdf, branding) && isCurrentPayslipLayout(storedPdf)) return storedPdf;
      } catch { /* regenerate a missing or invalid private file */ }
    }
    return this.persistGeneratedPayslip(record, branding);
  }

  async bulkPayslipZip(user: JwtPayload, periodId: string) {
    const organizationId = this.getOrgId(user);
    if (!user.permissions.includes('payroll.view')) throw new ForbiddenException('Payroll viewing permission is required for bulk payslips');
    const period = await this.prisma.payrollPeriod.findFirst({ where: { id: periodId, organizationId, status: PayrollPeriodStatus.FINALIZED }, select: { id: true } });
    if (!period) throw new NotFoundException('Finalized payroll period not found');
    const total = await this.prisma.payrollRecord.count({ where: { organizationId, payrollPeriodId: periodId } });
    if (total > 1000) throw new BadRequestException('Bulk payslip download is limited to 1,000 employees per archive. Filter or split the payroll period before retrying.');
    const branding = await this.getOrganizationBranding(organizationId);
    const entries: Array<{ name: string; data: Buffer }> = []; const report = ['employee_id,employee_name,result,detail'];
    for (let skip = 0; skip < total; skip += 50) {
      const records = await this.prisma.payrollRecord.findMany({ where: { organizationId, payrollPeriodId: periodId }, orderBy: { employeeProfile: { employeeId: 'asc' } }, skip, take: 50, include: { payrollPeriod: true, employeeProfile: { include: { user: { select: { firstName: true, lastName: true } }, department: { select: { name: true } }, designation: { select: { name: true } } } } } });
      for (const record of records) {
        try {
          let pdf: Buffer;
          if (record.payslipStorageKey && this.documentStorage) {
            try {
              const storedPdf = await this.documentStorage.read(record.payslipStorageKey);
              pdf = hasCurrentDocumentBranding(storedPdf, branding) && isCurrentPayslipLayout(storedPdf) ? storedPdf : await this.persistGeneratedPayslip(record, branding);
            } catch { pdf = await this.persistGeneratedPayslip(record, branding); }
          } else pdf = await this.persistGeneratedPayslip(record, branding);
          const employeeName = `${record.employeeProfile.user.firstName} ${record.employeeProfile.user.lastName}`;
          entries.push({ name: `${safeArchiveName(employeeName)}_Payslip_${record.payrollPeriod.startDate.toISOString().slice(0, 7)}.pdf`, data: pdf });
          report.push(`${record.employeeProfile.employeeId},"${employeeName.replaceAll('"', "'")}",success,generated`);
        }
        catch (error) { report.push(`${record.employeeProfile.employeeId},"${record.employeeProfile.user.firstName} ${record.employeeProfile.user.lastName}",failed,"${error instanceof Error ? error.message.replaceAll('"', "'") : 'generation failed'}"`); }
      }
    }
    entries.push({ name: 'generation-report.csv', data: Buffer.from(report.join('\r\n'), 'utf8') });
    const successful = entries.length - 1; const failed = report.length - 1 - successful;
    await this.prisma.auditLog.create({ data: { organizationId, userId: user.sub, action: 'payroll.payslips.bulk_download', entityType: 'PayrollPeriod', entityId: periodId, newValues: { successful, failed } } });
    return { archive: createZip(entries), successful, failed };
  }

  private async getOrganizationBranding(organizationId: string): Promise<OrganizationBranding> {
    if (!this.organizationBranding) throw new ServiceUnavailableException('Organization branding service is unavailable');
    return this.organizationBranding.resolve(organizationId);
  }

  private async persistGeneratedPayslip(record: any, branding: OrganizationBranding): Promise<Buffer> {
    const pdf = this.renderRecordPdf(record, branding);
    if (!this.documentStorage) return pdf;
    const stored = await this.documentStorage.save({ buffer: pdf, size: pdf.length, mimetype: 'application/pdf', originalname: `payslip-${record.id}.pdf` }, { organizationId: record.organizationId, ownerId: record.employeeProfileId, category: 'payslips' });
    try { await this.prisma.payrollRecord.update({ where: { id: record.id }, data: { payslipStorageKey: stored.storageKey } }); }
    catch (error) { await this.documentStorage.remove(stored.storageKey); throw error; }
    return pdf;
  }

  private renderRecordPdf(record: any, branding: OrganizationBranding): Buffer {
    const details = record.calculationDetails && typeof record.calculationDetails === 'object' && !Array.isArray(record.calculationDetails) ? record.calculationDetails as Record<string, unknown> : {};
    const components = Array.isArray(details.components) ? details.components as Array<Record<string, unknown>> : [];
    const paidDays = Number(details.calendarDays ?? 0) - Number(record.unpaidDays);
    const earnings = [{ label: 'Base pay', amount: record.basePay.toFixed(2) }, ...components.filter((item) => item.type === 'EARNING').map((item) => ({ label: String(item.code ?? 'Earning'), amount: String(item.amount ?? '0.00') }))];
    const deductions = components.filter((item) => item.type === 'DEDUCTION').map((item) => ({ label: String(item.code ?? 'Deduction'), amount: String(item.amount ?? '0.00') }));
    const period = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(record.payrollPeriod.startDate);
    const monthlyBaseSalary = record.monthlyBaseSalary ?? record.basePay;
    return renderPayslipPdf({ branding, employee: `${record.employeeProfile.user.firstName} ${record.employeeProfile.user.lastName}`, employeeId: record.employeeProfile.employeeId, department: record.employeeProfile.department?.name, designation: record.employeeProfile.designation?.name, period, currency: record.currency, monthlyBaseSalary: monthlyBaseSalary.toFixed(2), earnings, deductions, grossEarnings: record.grossEarnings.toFixed(2), totalDeductions: record.totalDeductions.toFixed(2), workingDays: String(details.calendarDays ?? '—'), paidDays: String(Math.max(0, paidDays)), unpaidDays: record.unpaidDays.toFixed(2), netPay: record.netPay.toFixed(2), status: record.payrollPeriod.status });
  }

  private async hasDetailedPayslips(organizationId: string): Promise<boolean> {
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true } });
    const snapshot = subscription?.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
      ? subscription.entitlements as Record<string, unknown>
      : subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements)
        ? subscription.plan.entitlements as Record<string, unknown> : {};
    return snapshot.detailedPayslips === true;
  }

  async findMyPayrollRecords(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { organizationId, userId: user.sub, deletedAt: null },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee profile not found');
    const [records, detailed] = await Promise.all([this.prisma.payrollRecord.findMany({
      where: {
        organizationId,
        employeeProfileId: employee.id,
        payrollPeriod: { is: { status: PayrollPeriodStatus.FINALIZED } },
      },
      orderBy: { payrollPeriod: { startDate: 'desc' } },
      include: {
        payrollPeriod: { select: { startDate: true, endDate: true, status: true } },
        employeeProfile: { select: { employeeId: true, user: { select: { firstName: true, lastName: true } } } },
      },
    }), this.hasDetailedPayslips(organizationId)]);
    return records.map((record) => {
      if (detailed) return { ...record, payslipDetailLevel: 'DETAILED' };
      const { calculationDetails: _calculationDetails, ...standard } = record;
      return { ...standard, payslipDetailLevel: 'STANDARD' };
    });
  }

  async getPeriodSummary(user: JwtPayload, periodId: string) {
    const organizationId = this.getOrgId(user);
    const period = await this.prisma.payrollPeriod.findFirst({
      where: { id: periodId, organizationId },
      select: { id: true, status: true, startDate: true, endDate: true },
    });
    if (!period) throw new NotFoundException('Payroll period not found');
    const totals = await this.prisma.payrollRecord.groupBy({
      by: ['currency'],
      where: { organizationId, payrollPeriodId: periodId },
      _count: { _all: true },
      _sum: { grossEarnings: true, totalDeductions: true, netPay: true, unpaidDays: true },
    });
    return {
      period,
      employeeCount: totals.reduce((count, item) => count + item._count._all, 0),
      totals: totals.map((item) => ({
        currency: item.currency,
        grossEarnings: item._sum.grossEarnings?.toString() ?? '0.00',
        deductions: item._sum.totalDeductions?.toString() ?? '0.00',
        netPay: item._sum.netPay?.toString() ?? '0.00',
        unpaidDays: item._sum.unpaidDays?.toString() ?? '0.00',
      })),
    };
  }
}
