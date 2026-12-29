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
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { PayrollApplicabilityStatus, PayrollPeriodStatus, Prisma } from '@prisma/client';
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
  CreateVariablePayDto,
  PayrollBankConfigurationDto,
  PreparePayrollBankExportDto,
  CreatePayrollAdjustmentDto,
  CreatePayrollPeriodDto,
  CreateSalaryComponentDto,
  CreateSalaryStructureDto,
  RecordPayrollPaymentDto,
  ReversePayrollPaymentDto,
  ReviewPayrollAdjustmentDto,
  ReviewVariablePayDto,
  UpdateVariablePayDto,
  UpdatePayrollPaymentStatusDto,
  PayrollPeriodQueryDto,
} from './dtos';
import { EmployeePayrollPrivateDetailsDto } from './dto/employee-payroll-private-details.dto';
import { EmployeeTaxDeclarationDto } from './dto/employee-tax-declaration.dto';
import { PayrollApplicabilityStatusDto, PayrollStatutoryConfigurationDto } from './dto/payroll-statutory-configuration.dto';
import { EmailService } from '../email/email.service';
import { dateOnlyInTimeZone, payrollEmployeeDateWindow, payrollPeriodIsProjected, payrollWindowDateKeys } from './payroll-attendance-window';
import { organizationPreferences } from '../common/organization-preferences';
import { calculateStatutoryDeductions, selectStatutoryRuleVersion, statutoryRuleFingerprint, StatutoryRuleError, type StatutoryRuleVersion, type StatutoryScheme } from './statutory-rule-engine';
import { classifyDailyAttendance } from '../attendance/attendance-summary';
import { AttendanceReconciliationEngine } from '../attendance/attendance-reconciliation';
import { countLeaveDays, type LeavePolicyRules } from '../leave/leave-policy-calculation';
import { CreateStatutoryRuleVersionDto, ExpireStatutoryRuleVersionDto, UpdateStatutoryRuleVersionDto } from './dto/statutory-rule-version.dto';
import { PayrollBankAdapterRegistry, type PayrollBankConfiguration } from './bank-adapter';

type Tx = Prisma.TransactionClient;
type PeriodTransition = Extract<PayrollPeriodStatus, 'REVIEWED' | 'PENDING_APPROVAL' | 'APPROVED' | 'FINALIZED'>;
type RuleVersionStatus = 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'ACTIVE' | 'EXPIRED' | 'RETIRED';
type StatutoryRuleRecord = { id: string; organizationId: string; scheme: string; jurisdiction: string; taxYear: string; classification: string; status: RuleVersionStatus; effectiveFrom: Date; effectiveTo: Date | null; rules: unknown };
type StatutoryRuleModel = {
  create(args: { data: Record<string, unknown> }): Promise<StatutoryRuleRecord>;
  findFirst(args: unknown): Promise<StatutoryRuleRecord | null>;
  findFirstOrThrow(args: unknown): Promise<StatutoryRuleRecord>;
  updateMany(args: unknown): Promise<{ count: number }>;
};
const RULE_STATUS = { DRAFT: 'DRAFT', PENDING_REVIEW: 'PENDING_REVIEW', APPROVED: 'APPROVED', ACTIVE: 'ACTIVE', EXPIRED: 'EXPIRED', RETIRED: 'RETIRED' } as const;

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

function resolveApplicability(
  status: PayrollApplicabilityStatusDto | undefined,
  legacyApplicable: boolean | undefined,
  label: string,
  reason: string | null | undefined,
) {
  const resolvedStatus = status ?? (legacyApplicable === true ? 'APPLICABLE' : 'UNVERIFIED');
  const applicable = resolvedStatus === 'APPLICABLE';
  if (legacyApplicable !== undefined && legacyApplicable !== applicable) {
    throw new BadRequestException(`${label} applicability status conflicts with its legacy applies flag`);
  }
  const normalizedReason = reason?.trim() || null;
  if (resolvedStatus === 'NOT_APPLICABLE' && !normalizedReason) {
    throw new BadRequestException(`A reason is required when ${label} is marked not applicable`);
  }
  if (resolvedStatus === 'APPLICABLE' && !normalizedReason) {
    throw new BadRequestException(`An evidence reference is required when ${label} is marked applicable`);
  }
  return { status: resolvedStatus as PayrollApplicabilityStatus, applicable, reason: normalizedReason };
}

function profileApplicabilityStatus(
  status: PayrollApplicabilityStatus | null | undefined,
  legacyApplicable: boolean,
): PayrollApplicabilityStatus {
  return status ?? (legacyApplicable ? PayrollApplicabilityStatus.APPLICABLE : PayrollApplicabilityStatus.UNVERIFIED);
}

function roundMoney(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

@Injectable()
export class PayrollService {
  private readonly logger = new Logger(PayrollService.name);
  constructor(private readonly prisma: PrismaService, @Optional() private readonly documentStorage?: DocumentStorage, @Optional() private readonly notifications?: NotificationsService, @Optional() private readonly organizationBranding?: OrganizationBrandingService, @Optional() private readonly email?: EmailService, @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationEngine, @Optional() private readonly bankAdapters?: PayrollBankAdapterRegistry) {}

  private getOrgId(user: JwtPayload): string {
    if (!user.orgId) throw new ForbiddenException('No organization context');
    return user.orgId;
  }

  private requireOrganizationPayrollAdmin(user: JwtPayload): string {
    const organizationId = this.getOrgId(user);
    if (user.role !== 'org_admin' && user.role !== 'admin') {
      throw new ForbiddenException('Organization Admin permission is required for payroll approval and financial operations');
    }
    return organizationId;
  }

  private requirePayrollPermission(user: JwtPayload, permission: string) {
    if (user.role !== 'org_admin' && user.role !== 'admin' && !user.permissions.includes(permission)) throw new ForbiddenException('Payroll permission is required for this action');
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

  private encryptStatutoryIdentifiers(organizationId: string, value: PayrollStatutoryConfigurationDto): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.payrollEncryptionKey(), iv);
    cipher.setAAD(Buffer.from(`organization-payroll-statutory:v1:${organizationId}`));
    const identifiers = { pfEstablishmentCode: value.pfEstablishmentCode, esiEstablishmentCode: value.esiEstablishmentCode, professionTaxJurisdiction: value.professionTaxJurisdiction };
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(identifiers), 'utf8'), cipher.final()]);
    return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${encrypted.toString('base64')}`;
  }

  private decryptStatutoryIdentifiers(organizationId: string, payload: string): Record<string, string | null | undefined> {
    try {
      const [version, ivText, tagText, encryptedText] = payload.split(':');
      if (version !== 'v1' || !ivText || !tagText || !encryptedText) throw new Error('invalid format');
      const decipher = createDecipheriv('aes-256-gcm', this.payrollEncryptionKey(), Buffer.from(ivText, 'base64'));
      decipher.setAAD(Buffer.from(`organization-payroll-statutory:v1:${organizationId}`));
      decipher.setAuthTag(Buffer.from(tagText, 'base64'));
      const plain = Buffer.concat([decipher.update(Buffer.from(encryptedText, 'base64')), decipher.final()]).toString('utf8');
      return JSON.parse(plain) as Record<string, string | null | undefined>;
    } catch {
      throw new InternalServerErrorException('Organization statutory configuration could not be decrypted');
    }
  }

  async getStatutoryConfiguration(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    const profile = await this.prisma.organizationPayrollStatutoryProfile.findUnique({ where: { organizationId }, select: { state: true, taxYear: true, pfApplicable: true, pfApplicabilityStatus: true, pfApplicabilityReason: true, esiApplicable: true, esiApplicabilityStatus: true, esiApplicabilityReason: true, professionTaxApplicable: true, professionTaxApplicabilityStatus: true, professionTaxApplicabilityReason: true, tdsApplicable: true, tdsApplicabilityStatus: true, tdsApplicabilityReason: true, encryptedIdentifiers: true, updatedAt: true } });
    if (!profile) return { configured: false, configuration: null };
    const identifiers = this.decryptStatutoryIdentifiers(organizationId, profile.encryptedIdentifiers);
    return { configured: true, configuration: { state: profile.state, taxYear: profile.taxYear, pfApplicable: profile.pfApplicable, pfApplicabilityStatus: profile.pfApplicabilityStatus, pfApplicabilityReason: profile.pfApplicabilityReason, esiApplicable: profile.esiApplicable, esiApplicabilityStatus: profile.esiApplicabilityStatus, esiApplicabilityReason: profile.esiApplicabilityReason, professionTaxApplicable: profile.professionTaxApplicable, professionTaxApplicabilityStatus: profile.professionTaxApplicabilityStatus, professionTaxApplicabilityReason: profile.professionTaxApplicabilityReason, tdsApplicable: profile.tdsApplicable, tdsApplicabilityStatus: profile.tdsApplicabilityStatus, tdsApplicabilityReason: profile.tdsApplicabilityReason, pfEstablishmentConfigured: !!identifiers.pfEstablishmentCode, esiEstablishmentConfigured: !!identifiers.esiEstablishmentCode, professionTaxJurisdictionConfigured: !!identifiers.professionTaxJurisdiction }, updatedAt: profile.updatedAt };
  }

  async updateStatutoryConfiguration(user: JwtPayload, dto: PayrollStatutoryConfigurationDto) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    const state = dto.state.trim();
    if (!state) throw new BadRequestException('Organization state is required');
    const pf = resolveApplicability(dto.pfApplicabilityStatus, dto.pfApplicable, 'PF', dto.pfApplicabilityReason);
    const esi = resolveApplicability(dto.esiApplicabilityStatus, dto.esiApplicable, 'ESI', dto.esiApplicabilityReason);
    const professionTax = resolveApplicability(dto.professionTaxApplicabilityStatus, dto.professionTaxApplicable, 'profession tax', dto.professionTaxApplicabilityReason);
    const tds = resolveApplicability(dto.tdsApplicabilityStatus, dto.tdsApplicable, 'TDS', dto.tdsApplicabilityReason);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.organizationPayrollStatutoryProfile.findUnique({ where: { organizationId }, select: { encryptedIdentifiers: true } });
      const existingIdentifiers = existing ? this.decryptStatutoryIdentifiers(organizationId, existing.encryptedIdentifiers) : {};
      const identifiers = {
        ...existingIdentifiers,
        pfEstablishmentCode: dto.pfEstablishmentCode?.trim() || existingIdentifiers.pfEstablishmentCode,
        esiEstablishmentCode: dto.esiEstablishmentCode?.trim() || existingIdentifiers.esiEstablishmentCode,
        professionTaxJurisdiction: dto.professionTaxJurisdiction?.trim() || existingIdentifiers.professionTaxJurisdiction,
      };
      if (pf.applicable && !identifiers.pfEstablishmentCode) throw new BadRequestException('PF establishment configuration is required when PF applies');
      if (esi.applicable && !identifiers.esiEstablishmentCode) throw new BadRequestException('ESI establishment configuration is required when ESI applies');
      if (professionTax.applicable && !identifiers.professionTaxJurisdiction) throw new BadRequestException('Profession tax jurisdiction is required when PT applies');
      const encryptedIdentifiers = this.encryptStatutoryIdentifiers(organizationId, { ...dto, ...identifiers });
      const profile = await tx.organizationPayrollStatutoryProfile.upsert({
        where: { organizationId },
        create: { organizationId, state, taxYear: dto.taxYear, pfApplicable: pf.applicable, pfApplicabilityStatus: pf.status, pfApplicabilityReason: pf.reason, esiApplicable: esi.applicable, esiApplicabilityStatus: esi.status, esiApplicabilityReason: esi.reason, professionTaxApplicable: professionTax.applicable, professionTaxApplicabilityStatus: professionTax.status, professionTaxApplicabilityReason: professionTax.reason, tdsApplicable: tds.applicable, tdsApplicabilityStatus: tds.status, tdsApplicabilityReason: tds.reason, encryptedIdentifiers, updatedById: user.sub },
        update: { state, taxYear: dto.taxYear, pfApplicable: pf.applicable, pfApplicabilityStatus: pf.status, pfApplicabilityReason: pf.reason, esiApplicable: esi.applicable, esiApplicabilityStatus: esi.status, esiApplicabilityReason: esi.reason, professionTaxApplicable: professionTax.applicable, professionTaxApplicabilityStatus: professionTax.status, professionTaxApplicabilityReason: professionTax.reason, tdsApplicable: tds.applicable, tdsApplicabilityStatus: tds.status, tdsApplicabilityReason: tds.reason, encryptedIdentifiers, updatedById: user.sub },
        select: { updatedAt: true },
      });
      await this.audit(tx, user, 'payroll.statutory.configuration.update', 'OrganizationPayrollStatutoryProfile', organizationId, undefined, { state, taxYear: dto.taxYear, pfApplicable: pf.applicable, pfApplicabilityStatus: pf.status, pfApplicabilityReason: pf.reason, esiApplicable: esi.applicable, esiApplicabilityStatus: esi.status, esiApplicabilityReason: esi.reason, professionTaxApplicable: professionTax.applicable, professionTaxApplicabilityStatus: professionTax.status, professionTaxApplicabilityReason: professionTax.reason, tdsApplicable: tds.applicable, tdsApplicabilityStatus: tds.status, tdsApplicabilityReason: tds.reason });
      return { configured: true, configuration: { state, taxYear: dto.taxYear, pfApplicable: pf.applicable, pfApplicabilityStatus: pf.status, pfApplicabilityReason: pf.reason, esiApplicable: esi.applicable, esiApplicabilityStatus: esi.status, esiApplicabilityReason: esi.reason, professionTaxApplicable: professionTax.applicable, professionTaxApplicabilityStatus: professionTax.status, professionTaxApplicabilityReason: professionTax.reason, tdsApplicable: tds.applicable, tdsApplicabilityStatus: tds.status, tdsApplicabilityReason: tds.reason, pfEstablishmentConfigured: !!identifiers.pfEstablishmentCode, esiEstablishmentConfigured: !!identifiers.esiEstablishmentCode, professionTaxJurisdictionConfigured: !!identifiers.professionTaxJurisdiction }, updatedAt: profile.updatedAt };
    });
  }

  async listStatutoryRuleVersions(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    return this.prisma.payrollStatutoryRuleVersion.findMany({ where: { organizationId }, orderBy: [{ scheme: 'asc' }, { jurisdiction: 'asc' }, { effectiveFrom: 'desc' }] });
  }

  async statutoryRuleVersionHistory(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const rule = await this.prisma.payrollStatutoryRuleVersion.findFirst({ where: { id, organizationId }, select: { id: true } });
    if (!rule) throw new NotFoundException('Statutory rule version not found');
    return this.prisma.auditLog.findMany({ where: { organizationId, entityType: 'PayrollStatutoryRuleVersion', entityId: id }, orderBy: { createdAt: 'asc' }, select: { id: true, action: true, userId: true, createdAt: true, oldValues: true, newValues: true } });
  }

  async createStatutoryRuleVersion(user: JwtPayload, dto: CreateStatutoryRuleVersionDto) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { syntheticPayrollTestOnly: true } });
    if (dto.classification === 'SYNTHETIC_TEST_ONLY' && !organization?.syntheticPayrollTestOnly) throw new ForbiddenException('Synthetic rules can only be configured for an explicitly designated synthetic test organization.');
    if (dto.effectiveTo && new Date(dto.effectiveTo) < new Date(dto.effectiveFrom)) throw new BadRequestException('Rule effective-to date must not precede effective-from date.');
    const created = await this.prisma.$transaction(async (tx) => {
      const model = (tx as unknown as { payrollStatutoryRuleVersion: StatutoryRuleModel }).payrollStatutoryRuleVersion;
      const rule = await model.create({ data: { organizationId, scheme: dto.scheme, jurisdiction: dto.jurisdiction.trim(), taxYear: dto.taxYear.trim(), classification: dto.classification, status: RULE_STATUS.DRAFT, effectiveFrom: dateOnly(dto.effectiveFrom), effectiveTo: dto.effectiveTo ? dateOnly(dto.effectiveTo) : null, sourceUrl: dto.sourceUrl.trim(), rules: dto.rules, createdById: user.sub } });
      await this.audit(tx, user, 'payroll.statutory-rule.create', 'PayrollStatutoryRuleVersion', rule.id, undefined, { scheme: rule.scheme, jurisdiction: rule.jurisdiction, taxYear: rule.taxYear, classification: rule.classification, effectiveFrom: rule.effectiveFrom.toISOString().slice(0, 10), effectiveTo: rule.effectiveTo?.toISOString().slice(0, 10) ?? null });
      return rule;
    });
    return created;
  }

  async updateStatutoryRuleVersion(user: JwtPayload, id: string, dto: UpdateStatutoryRuleVersionDto) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    const model = (this.prisma as unknown as { payrollStatutoryRuleVersion: StatutoryRuleModel }).payrollStatutoryRuleVersion;
    const existing = await model.findFirst({ where: { id, organizationId } });
    if (!existing) throw new NotFoundException('Statutory rule version not found');
    if (existing.status !== RULE_STATUS.DRAFT) throw new ConflictException('Submitted statutory rule versions are immutable. Create a new draft version for changes.');
    const effectiveFrom = dto.effectiveFrom ? dateOnly(dto.effectiveFrom) : existing.effectiveFrom;
    const effectiveTo = dto.effectiveTo === undefined ? existing.effectiveTo : dto.effectiveTo ? dateOnly(dto.effectiveTo) : null;
    if (effectiveTo && effectiveTo < effectiveFrom) throw new BadRequestException('Rule effective-to date must not precede effective-from date.');
    return this.prisma.$transaction(async (tx) => {
      const model = (tx as unknown as { payrollStatutoryRuleVersion: StatutoryRuleModel }).payrollStatutoryRuleVersion;
      const changed = await model.updateMany({ where: { id, organizationId, status: RULE_STATUS.DRAFT }, data: { jurisdiction: dto.jurisdiction?.trim(), taxYear: dto.taxYear?.trim(), effectiveFrom, effectiveTo, sourceUrl: dto.sourceUrl?.trim(), rules: dto.rules } });
      if (changed.count !== 1) throw new ConflictException('Rule version was submitted or changed concurrently; reload before editing.');
      const updated = await model.findFirstOrThrow({ where: { id, organizationId } });
      await this.audit(tx, user, 'payroll.statutory-rule.update-draft', 'PayrollStatutoryRuleVersion', id, { effectiveFrom: existing.effectiveFrom.toISOString().slice(0, 10), effectiveTo: existing.effectiveTo?.toISOString().slice(0, 10) ?? null, rules: existing.rules as Prisma.InputJsonValue }, { effectiveFrom: updated.effectiveFrom.toISOString().slice(0, 10), effectiveTo: updated.effectiveTo?.toISOString().slice(0, 10) ?? null, rules: updated.rules as Prisma.InputJsonValue });
      return updated;
    });
  }

  private async transitionStatutoryRule(user: JwtPayload, id: string, expected: RuleVersionStatus, next: RuleVersionStatus, expireAt?: Date) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    return this.prisma.$transaction(async (tx) => {
      const model = (tx as unknown as { payrollStatutoryRuleVersion: StatutoryRuleModel }).payrollStatutoryRuleVersion;
      if (next === RULE_STATUS.ACTIVE || next === RULE_STATUS.EXPIRED) await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
      const rule = await model.findFirst({ where: { id, organizationId } });
      if (!rule) throw new NotFoundException('Statutory rule version not found');
      if (rule.status !== expected) throw new ConflictException(`Rule version must be ${expected} before it can move to ${next}.`);
      if (next === RULE_STATUS.ACTIVE) {
        const overlap = await model.findFirst({ where: { organizationId, scheme: rule.scheme, jurisdiction: rule.jurisdiction, classification: rule.classification, status: RULE_STATUS.ACTIVE, id: { not: id }, effectiveFrom: { lte: rule.effectiveTo ?? new Date('9999-12-31T00:00:00.000Z') }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: rule.effectiveFrom } }] }, select: { id: true } });
        if (overlap) throw new ConflictException('An active rule version overlaps this effective date range.');
      }
      if (next === RULE_STATUS.EXPIRED && (!expireAt || !Number.isFinite(expireAt.getTime()) || expireAt < rule.effectiveFrom || expireAt > new Date())) throw new ConflictException('Expiration requires an effective-to date between the rule start and today.');
      const now = new Date();
      const changed = await model.updateMany({ where: { id, organizationId, status: expected }, data: { status: next, ...(next === RULE_STATUS.PENDING_REVIEW ? { submittedAt: now, submittedById: user.sub } : {}), ...(next === RULE_STATUS.APPROVED ? { reviewedAt: now, reviewedById: user.sub, verifiedAt: now, verifiedById: user.sub } : {}), ...(next === RULE_STATUS.ACTIVE ? { activatedAt: now, activatedById: user.sub } : {}), ...(next === RULE_STATUS.EXPIRED ? { effectiveTo: expireAt, expiredAt: now, expiredById: user.sub } : {}), ...(next === RULE_STATUS.RETIRED ? { retiredAt: now, retiredById: user.sub } : {}) } });
      if (changed.count !== 1) throw new ConflictException('Rule version changed concurrently; reload and retry.');
      await this.audit(tx, user, `payroll.statutory-rule.${next.toLowerCase()}`, 'PayrollStatutoryRuleVersion', id, { status: expected, effectiveTo: rule.effectiveTo?.toISOString().slice(0, 10) ?? null }, { status: next, effectiveTo: next === RULE_STATUS.EXPIRED ? expireAt?.toISOString().slice(0, 10) : rule.effectiveTo?.toISOString().slice(0, 10) ?? null, actorId: user.sub, at: now.toISOString() });
      return model.findFirstOrThrow({ where: { id, organizationId } });
    });
  }

  submitStatutoryRuleVersion(user: JwtPayload, id: string) { return this.transitionStatutoryRule(user, id, RULE_STATUS.DRAFT, RULE_STATUS.PENDING_REVIEW); }
  approveStatutoryRuleVersion(user: JwtPayload, id: string) { return this.transitionStatutoryRule(user, id, RULE_STATUS.PENDING_REVIEW, RULE_STATUS.APPROVED); }
  activateStatutoryRuleVersion(user: JwtPayload, id: string) { return this.transitionStatutoryRule(user, id, RULE_STATUS.APPROVED, RULE_STATUS.ACTIVE); }
  expireStatutoryRuleVersion(user: JwtPayload, id: string, dto: ExpireStatutoryRuleVersionDto) { return this.transitionStatutoryRule(user, id, RULE_STATUS.ACTIVE, RULE_STATUS.EXPIRED, dateOnly(dto.effectiveTo)); }
  retireStatutoryRuleVersion(user: JwtPayload, id: string) { return this.transitionStatutoryRule(user, id, RULE_STATUS.ACTIVE, RULE_STATUS.RETIRED); }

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
      throw new BadRequestException({ code: 'SALARY_ASSIGNMENT_INVALID_DATE_RANGE', message: 'Salary assignment end date must not precede its start date.' });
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
        select: { id: true, effectiveFrom: true, effectiveTo: true, salaryStructure: { select: { name: true } } },
      });
      if (overlaps) throw new ConflictException({
        code: 'SALARY_ASSIGNMENT_DATE_OVERLAP',
        message: 'This employee already has a salary assignment covering part of the selected effective period. Choose a non-overlapping date range.',
        details: { conflictingAssignment: { id: overlaps.id, effectiveFrom: overlaps.effectiveFrom, effectiveTo: overlaps.effectiveTo, salaryStructureName: overlaps.salaryStructure.name } },
      });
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
        select: { id: true, effectiveFrom: true, effectiveTo: true, salaryStructure: { select: { name: true } } },
      });
      if (nextAssignment && effectiveTo >= nextAssignment.effectiveFrom) {
        throw new ConflictException({
          code: 'SALARY_ASSIGNMENT_DATE_OVERLAP',
          message: 'This employee already has a salary assignment covering part of the selected effective period. Choose a non-overlapping date range.',
          details: { conflictingAssignment: { id: nextAssignment.id, effectiveFrom: nextAssignment.effectiveFrom, effectiveTo: nextAssignment.effectiveTo, salaryStructureName: nextAssignment.salaryStructure.name } },
        });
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
    if (user.role === 'hr_manager') {
      throw new ForbiddenException('HR does not have access to private bank, tax, or statutory employee data');
    }
    await this.findAccessiblePayrollEmployee(user, organizationId, employeeProfileId);
    const privateDetails = await this.prisma.employeePayrollPrivateDetails.findUnique({
      where: { employeeProfileId_organizationId: { employeeProfileId, organizationId } },
      select: { encryptedDetails: true },
    });
    return privateDetails
      ? this.decryptPayrollDetails(organizationId, employeeProfileId, privateDetails.encryptedDetails)
      : {};
  }

  async getMyTaxDeclaration(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { userId: user.sub, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee profile not found');
    const details = await this.findEmployeePayrollPrivateDetails(user, employee.id);
    return {
      taxRegime: details.taxRegime ?? null,
      previousEmployerTaxableSalary: details.previousEmployerTaxableSalary ?? null,
      previousEmployerTds: details.previousEmployerTds ?? null,
      annualProjectedTaxableIncome: details.annualProjectedTaxableIncome ?? null,
      declared80C: details.declared80C ?? null,
      declared80D: details.declared80D ?? null,
      annualRentPaid: details.annualRentPaid ?? null,
      housingLoanInterest: details.housingLoanInterest ?? null,
    };
  }

  async updateMyTaxDeclaration(user: JwtPayload, dto: EmployeeTaxDeclarationDto) {
    const organizationId = this.getOrgId(user);
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { userId: user.sub, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee profile not found');
    const saved = await this.updateEmployeePayrollPrivateDetails(
      user,
      employee.id,
      dto as EmployeePayrollPrivateDetailsDto,
    );
    return {
      taxRegime: saved.taxRegime ?? null,
      previousEmployerTaxableSalary: saved.previousEmployerTaxableSalary ?? null,
      previousEmployerTds: saved.previousEmployerTds ?? null,
      annualProjectedTaxableIncome: saved.annualProjectedTaxableIncome ?? null,
      declared80C: saved.declared80C ?? null,
      declared80D: saved.declared80D ?? null,
      annualRentPaid: saved.annualRentPaid ?? null,
      housingLoanInterest: saved.housingLoanInterest ?? null,
    };
  }

  async getEmployeePayrollProfile(user: JwtPayload, employeeProfileId: string) {
    const organizationId = this.getOrgId(user);
    if (user.role === 'hr_manager') {
      throw new ForbiddenException('HR does not have access to private payroll and financial employee data');
    }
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
      const details = { ...previous, ...dto } as EmployeePayrollPrivateDetailsDto & { taxDeclarationsReviewedById?: string | null; taxDeclarationsReviewedAt?: string | null };
      const employeeDeclarationFields = ['taxRegime', 'previousEmployerTaxableSalary', 'previousEmployerTds', 'annualProjectedTaxableIncome', 'declared80C', 'declared80D', 'annualRentPaid', 'housingLoanInterest'];
      const declarationChangedByEmployee = user.role === 'employee' && employeeDeclarationFields.some((field) => dto[field as keyof EmployeePayrollPrivateDetailsDto] !== undefined);
      if (declarationChangedByEmployee) {
        details.taxDeclarationsStatus = 'UNVERIFIED';
        details.taxDeclarationsReviewedById = null;
        details.taxDeclarationsReviewedAt = null;
        details.taxDeclarationsReviewReason = null;
      } else if (dto.taxDeclarationsStatus === 'APPROVED' || dto.taxDeclarationsStatus === 'REJECTED') {
        details.taxDeclarationsReviewedById = user.sub;
        details.taxDeclarationsReviewedAt = new Date().toISOString();
        if (dto.taxDeclarationsStatus === 'REJECTED' && !details.taxDeclarationsReviewReason?.trim()) throw new BadRequestException('A review reason is required when tax declarations are rejected.');
      }
      if (details.pfMembershipStatus === 'VERIFIED_MEMBER' && !details.uan?.trim()) throw new BadRequestException('A verified PF member must have the employee’s real UAN recorded');
      if (details.pfMembershipStatus === 'VERIFIED_NOT_COVERED' && !details.pfMembershipReason?.trim()) throw new BadRequestException('A reason or evidence reference is required when the employee is verified as not covered by PF');
      if (details.esiCoverageStatus === 'VERIFIED_MEMBER' && !details.esiInsuranceNumber?.trim()) throw new BadRequestException('A verified ESI member must have the employee’s real insurance number recorded');
      if (details.esiCoverageStatus === 'VERIFIED_NOT_COVERED' && !details.esiCoverageReason?.trim()) throw new BadRequestException('A reason or evidence reference is required when the employee is verified as not covered by ESI');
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

  async findVariablePay(user: JwtPayload, filters: { payrollPeriodId?: string; employeeProfileId?: string; status?: string } = {}) {
    if (filters.status && !['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(filters.status)) throw new BadRequestException('Variable-pay status filter is invalid');
    if (user.role !== 'employee') this.requirePayrollPermission(user, 'payroll.view');
    const organizationId = this.getOrgId(user);
    let employeeFilter = filters.employeeProfileId;
    if (user.role === 'employee') {
      const own = await this.prisma.employeeProfile.findFirst({ where: { userId: user.sub, organizationId, deletedAt: null }, select: { id: true } });
      if (!own || (filters.employeeProfileId && filters.employeeProfileId !== own.id)) throw new ForbiddenException('You can only view your own variable-pay records');
      employeeFilter = own.id;
    }
    return this.prisma.payrollVariablePay.findMany({
      where: { organizationId, ...(filters.payrollPeriodId ? { payrollPeriodId: filters.payrollPeriodId } : {}), ...(employeeFilter ? { employeeProfileId: employeeFilter } : {}), ...(filters.status ? { status: filters.status as never } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: { employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } }, createdBy: { select: { id: true, firstName: true, lastName: true } }, reviewedBy: { select: { id: true, firstName: true, lastName: true } } },
    });
  }

  async findVariablePayHistory(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const entry = await this.prisma.payrollVariablePay.findFirst({ where: { id, organizationId }, select: { id: true, employeeProfileId: true } });
    if (!entry) throw new NotFoundException('Variable-pay entry not found');
    if (user.role === 'employee') {
      const own = await this.prisma.employeeProfile.findFirst({ where: { id: entry.employeeProfileId, userId: user.sub, organizationId, deletedAt: null }, select: { id: true } });
      if (!own) throw new ForbiddenException('You can only view your own variable-pay history');
    } else this.requirePayrollPermission(user, 'payroll.view');
    return this.prisma.auditLog.findMany({ where: { organizationId, entityType: 'PayrollVariablePay', entityId: id, action: { startsWith: 'payroll.variable_pay.' } }, orderBy: { createdAt: 'asc' }, select: { action: true, createdAt: true, user: { select: { firstName: true, lastName: true } }, oldValues: true, newValues: true } });
  }

  async findPayrollPeriodHistory(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const period = await this.prisma.payrollPeriod.findFirst({ where: { id, organizationId }, select: { id: true } });
    if (!period) throw new NotFoundException('Payroll period not found');
    this.requirePayrollPermission(user, 'payroll.view');
    return this.prisma.auditLog.findMany({ where: { organizationId, entityType: 'PayrollPeriod', entityId: id, action: { startsWith: 'payroll.period.' } }, orderBy: { createdAt: 'asc' }, select: { action: true, createdAt: true, user: { select: { firstName: true, lastName: true } }, oldValues: true, newValues: true } });
  }

  private payrollBankConfiguration(settings: unknown): { config: PayrollBankConfiguration | null; status: 'NOT_CONFIGURED' | 'CONFIGURED' | 'CONFIGURATION_REQUIRED'; supportedAdapters: Array<{ providerId: string; formatId: string }> } {
    const root = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings as Record<string, unknown> : {};
    const saved = root.payrollBanking && typeof root.payrollBanking === 'object' && !Array.isArray(root.payrollBanking) ? root.payrollBanking as Record<string, unknown> : null;
    const supportedAdapters = this.bankAdapters?.list() ?? [];
    if (!saved) return { config: null, status: 'NOT_CONFIGURED', supportedAdapters };
    const config = saved as unknown as PayrollBankConfiguration;
    return { config, status: this.bankAdapters?.get(config.providerId, config.formatId) ? 'CONFIGURED' : 'CONFIGURATION_REQUIRED', supportedAdapters };
  }

  async getPayrollBankConfiguration(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
    const state = this.payrollBankConfiguration(organization?.settings);
    return { status: state.status, config: state.config ? { providerId: state.config.providerId, formatId: state.config.formatId, currency: state.config.currency, fieldMappings: state.config.fieldMappings, credentialConfigured: Boolean(state.config.credentialReference) } : null, supportedAdapters: state.supportedAdapters };
  }

  async updatePayrollBankConfiguration(user: JwtPayload, dto: PayrollBankConfigurationDto) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
    if (!organization) throw new NotFoundException('Organization not found');
    const adapter = this.bankAdapters?.get(dto.providerId, dto.formatId);
    const fieldMappings = Object.fromEntries(Object.entries({ accountNumber: dto.accountNumberField, bankCode: dto.bankCodeField, beneficiary: dto.beneficiaryField, amount: dto.amountField, currency: dto.currencyField }).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !!entry[1].trim()));
    const config: PayrollBankConfiguration = { providerId: dto.providerId, formatId: dto.formatId, currency: dto.currency, fieldMappings, ...(dto.credentialReference ? { credentialReference: dto.credentialReference } : {}) };
    const issues = adapter ? adapter.validateConfiguration(config) : [{ field: 'providerId', message: 'No reviewed adapter is registered for this provider and format. Production bank export remains disabled until the official format is supplied and approved.' }];
    const root = organization.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    const updatedSettings = { ...root, payrollBanking: config } as unknown as Prisma.InputJsonObject;
    await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id: organizationId }, data: { settings: updatedSettings } });
      await this.audit(tx, user, 'payroll.bank_configuration.update', 'Organization', organizationId, undefined, { providerId: config.providerId, formatId: config.formatId, currency: config.currency, status: issues.length ? 'CONFIGURATION_REQUIRED' : 'CONFIGURED', credentialReferenceConfigured: Boolean(config.credentialReference) });
    });
    return { status: issues.length ? 'CONFIGURATION_REQUIRED' : 'CONFIGURED', config: { providerId: config.providerId, formatId: config.formatId, currency: config.currency, fieldMappings: config.fieldMappings, credentialConfigured: Boolean(config.credentialReference) }, issues, supportedAdapters: this.bankAdapters?.list() ?? [] };
  }

  async preparePayrollBankExport(user: JwtPayload, periodId: string, dto: PreparePayrollBankExportDto) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
    const state = this.payrollBankConfiguration(organization?.settings);
    if (!state.config) throw new ConflictException('Configure an organization bank provider and approved export format before preparing a payroll export.');
    const adapter = this.bankAdapters?.get(state.config.providerId, state.config.formatId);
    if (!adapter) throw new ConflictException('The configured bank format has no registered, approved adapter. Production export remains disabled until the official bank specification is supplied and approved.');
    const period = await this.prisma.payrollPeriod.findFirst({ where: { id: periodId, organizationId, status: PayrollPeriodStatus.FINALIZED }, select: { id: true, startDate: true, endDate: true } });
    if (!period) throw new ConflictException('Bank export preparation requires finalized payroll.');
    const records = await this.prisma.payrollRecord.findMany({ where: { organizationId, payrollPeriodId: periodId }, orderBy: { employeeProfile: { employeeId: 'asc' } }, include: { employeeProfile: { select: { id: true, employeeId: true, userId: true, user: { select: { firstName: true, lastName: true } }, payrollPrivateDetails: { select: { encryptedDetails: true } } } } } });
    const issues: Array<{ employeeProfileId?: string; field: string; message: string }> = [];
    const instructions = records.map((record) => {
      const details = record.employeeProfile.payrollPrivateDetails ? this.decryptPayrollDetails(organizationId, record.employeeProfile.id, record.employeeProfile.payrollPrivateDetails.encryptedDetails) : {};
      const instruction = { employeeProfileId: record.employeeProfile.id, amount: record.netPay.toFixed(2), currency: record.currency, accountNumber: typeof details.accountNumber === 'string' ? details.accountNumber : null, bankName: typeof details.bankName === 'string' ? details.bankName : null, bankCode: typeof details.ifscCode === 'string' ? details.ifscCode : null, reference: `${period.startDate.toISOString().slice(0, 7)}-${record.employeeProfile.employeeId}` };
      issues.push(...adapter.validatePayment(instruction));
      if (record.currency !== state.config!.currency) issues.push({ employeeProfileId: record.employeeProfile.id, field: 'currency', message: 'Payroll record currency does not match the configured export currency.' });
      return instruction;
    });
    const existingPayments = records.length ? await this.prisma.payrollPayment.findMany({ where: { organizationId, payrollRecordId: { in: records.map((record) => record.id) }, status: 'RECORDED' }, select: { id: true, payrollRecordId: true, executionStatus: true } }) : [];
    if (existingPayments.length) issues.push({ field: 'payments', message: 'Payment records already exist for one or more employees. Reconcile the existing ledger before any provider batch to prevent duplicate payments.' });
    if (!records.length) issues.push({ field: 'records', message: 'No finalized payroll records exist in this period.' });
    if (issues.length) throw new BadRequestException({ code: 'PAYROLL_BANK_EXPORT_VALIDATION_FAILED', message: 'Bank export validation failed. No export was generated.', issues });
    if (dto.submitToProvider && !adapter.submit) throw new ConflictException('The configured adapter supports export preparation only; provider submission is not configured.');
    const output = dto.submitToProvider ? null : await adapter.renderExport(instructions, state.config);
    const exportHash = createHash('sha256').update(output?.content ?? JSON.stringify(instructions)).digest('hex');
    let exportId: string;
    try {
      const exportEntry = await this.prisma.$transaction(async (tx) => {
        const where = { organizationId, payrollPeriodId: periodId, providerId: state.config!.providerId, formatId: state.config!.formatId };
        const priorExport = await tx.payrollBankExport.findFirst({ where });
        if (priorExport) {
          if (!dto.submitToProvider || priorExport.status !== 'GENERATED') throw new ConflictException('A bank export already exists for this finalized payroll and format. Duplicate generation or submission is blocked.');
          const claimed = await tx.payrollBankExport.updateMany({ where: { id: priorExport.id, organizationId, status: 'GENERATED' }, data: { status: 'PREPARED', idempotencyKey: dto.idempotencyKey, exportHash } });
          if (!claimed.count) throw new ConflictException('The payroll export was already submitted or claimed by another request');
        }
        const created = priorExport ? { ...priorExport, id: priorExport.id } : await tx.payrollBankExport.create({ data: { organizationId, payrollPeriodId: periodId, providerId: state.config!.providerId, formatId: state.config!.formatId, currency: state.config!.currency, exportHash, idempotencyKey: dto.idempotencyKey, status: dto.submitToProvider ? 'PREPARED' : 'GENERATED', createdById: user.sub } });
        if (!dto.submitToProvider) await this.audit(tx, user, 'payroll.bank_export.generated', 'PayrollBankExport', created.id, undefined, { payrollPeriodId: periodId, providerId: state.config!.providerId, formatId: state.config!.formatId, currency: state.config!.currency, exportHash, recordCount: records.length, paymentStatusChanged: false });
        return created;
      });
      exportId = exportEntry.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('This payroll export request was already processed. Use a new approved review workflow for any correction.');
      throw error;
    }
    if (!dto.submitToProvider) return { content: output!.content, contentType: output!.contentType, extension: output!.extension, exportHash, recordCount: records.length, generatedOnly: true };
    try {
      const submitted = await adapter.submit!(instructions, dto.idempotencyKey, state.config);
      const paymentDate = dateOnly(new Date().toISOString());
      await this.prisma.$transaction(async (tx) => {
        await tx.payrollBankExport.update({ where: { id: exportId }, data: { status: submitted.status === 'FAILED' ? 'FAILED' : 'SUBMITTED', providerReference: submitted.providerReference, failureReason: submitted.failureReason ?? null } });
        await tx.payrollPayment.createMany({ data: records.map((record) => ({ organizationId, payrollRecordId: record.id, amount: record.netPay, currency: record.currency, paymentDate, method: 'BANK_TRANSFER', referenceNumber: submitted.providerReference, providerReference: submitted.providerReference, executionStatus: submitted.status, failureReason: submitted.status === 'FAILED' ? submitted.failureReason ?? 'Provider reported payment failure' : null, idempotencyKey: createHash('sha256').update(`${dto.idempotencyKey}:${record.employeeProfileId}`).digest('hex'), createdById: user.sub })) });
        await this.syncPeriodPaymentStatus(tx, organizationId, periodId);
        await this.audit(tx, user, 'payroll.bank_export.submitted', 'PayrollBankExport', exportId, { status: 'PREPARED' }, { status: submitted.status, providerReference: submitted.providerReference, recordCount: records.length });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { exportId, status: submitted.status, providerReference: submitted.providerReference, recordCount: records.length, generatedOnly: false };
    } catch (error) {
      await this.prisma.payrollBankExport.update({ where: { id: exportId }, data: { status: 'SUBMISSION_UNKNOWN', failureReason: 'Provider handoff outcome is unknown; reconcile provider state before retrying.' } }).catch(() => undefined);
      throw error instanceof ConflictException ? error : new ServiceUnavailableException('The configured provider handoff did not complete. Check the provider before retrying; request idempotency was preserved.');
    }
  }

  async createVariablePay(user: JwtPayload, dto: CreateVariablePayDto) {
    this.requirePayrollPermission(user, 'payroll.calculate');
    const organizationId = this.getOrgId(user);
    const amount = new Prisma.Decimal(dto.amount);
    if (!amount.gt(0)) throw new BadRequestException('Variable pay amount must be greater than zero');
    const start = dateOnly(dto.effectiveDate);
    if (!Number.isFinite(start.getTime())) throw new BadRequestException('Effective date is invalid');
    return this.prisma.$transaction(async (tx) => {
      const period = await tx.payrollPeriod.findFirst({ where: { id: dto.payrollPeriodId, organizationId }, select: { id: true, startDate: true, endDate: true, status: true } });
      if (!period) throw new NotFoundException('Payroll period not found');
      if (period.status === 'REVIEWED' || period.status === 'PENDING_APPROVAL' || period.status === 'APPROVED' || period.status === 'FINALIZED') throw new ConflictException('Variable pay cannot be added after payroll review has started');
      if (start < period.startDate || start > period.endDate) throw new BadRequestException('Effective date must fall within the selected payroll period');
      const employee = await tx.employeeProfile.findFirst({ where: { id: dto.employeeProfileId, organizationId, deletedAt: null }, select: { id: true } });
      if (!employee) throw new NotFoundException('Employee not found');
      const entry = await tx.payrollVariablePay.create({ data: { organizationId, payrollPeriodId: period.id, employeeProfileId: employee.id, earningType: dto.earningType.trim(), amount, currency: dto.currency, effectiveDate: start, description: dto.description.trim(), supportingReference: dto.supportingReference?.trim() || null, createdById: user.sub } });
      await this.audit(tx, user, 'payroll.variable_pay.create', 'PayrollVariablePay', entry.id, undefined, { payrollPeriodId: period.id, employeeProfileId: employee.id, earningType: entry.earningType, amount: amount.toFixed(2), currency: entry.currency });
      return entry;
    });
  }

  async updateVariablePay(user: JwtPayload, id: string, dto: UpdateVariablePayDto) {
    this.requirePayrollPermission(user, 'payroll.calculate');
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.payrollVariablePay.findFirst({ where: { id, organizationId }, include: { payrollPeriod: { select: { status: true, startDate: true, endDate: true } } } });
      if (!existing) throw new NotFoundException('Variable-pay entry not found');
      if (existing.status !== 'DRAFT' || existing.payrollPeriod.status === 'REVIEWED' || existing.payrollPeriod.status === 'PENDING_APPROVAL' || existing.payrollPeriod.status === 'APPROVED' || existing.payrollPeriod.status === 'FINALIZED') throw new ConflictException('Only draft variable-pay entries may be edited before payroll review');
      const data = { ...(dto.earningType !== undefined ? { earningType: dto.earningType.trim() } : {}), ...(dto.amount !== undefined ? { amount: new Prisma.Decimal(dto.amount) } : {}), ...(dto.effectiveDate !== undefined ? { effectiveDate: dateOnly(dto.effectiveDate) } : {}), ...(dto.description !== undefined ? { description: dto.description.trim() } : {}), ...(dto.supportingReference !== undefined ? { supportingReference: dto.supportingReference.trim() || null } : {}) };
      if (data.amount && !data.amount.gt(0)) throw new BadRequestException('Variable pay amount must be greater than zero');
      if (data.effectiveDate && (data.effectiveDate < existing.payrollPeriod.startDate || data.effectiveDate > existing.payrollPeriod.endDate)) throw new BadRequestException('Effective date must fall within the selected payroll period');
      const updated = await tx.payrollVariablePay.updateMany({ where: { id, organizationId, status: 'DRAFT' }, data });
      if (!updated.count) throw new ConflictException('Variable-pay entry changed; reload and try again');
      const saved = await tx.payrollVariablePay.findFirst({ where: { id, organizationId } });
      await this.audit(tx, user, 'payroll.variable_pay.update', 'PayrollVariablePay', id, { status: existing.status }, { changedFields: Object.keys(data) });
      return saved;
    });
  }

  async submitVariablePay(user: JwtPayload, id: string) {
    this.requirePayrollPermission(user, 'payroll.calculate');
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.payrollVariablePay.updateMany({ where: { id, organizationId, createdById: user.sub, status: 'DRAFT', payrollPeriod: { status: { in: ['DRAFT', 'CALCULATED'] } } }, data: { status: 'PENDING_APPROVAL', submittedAt: new Date() } });
      if (!changed.count) throw new ConflictException('Only your draft variable-pay entries for an open payroll period can be submitted');
      const entry = await tx.payrollVariablePay.findFirst({ where: { id, organizationId } });
      await this.audit(tx, user, 'payroll.variable_pay.submit', 'PayrollVariablePay', id, { status: 'DRAFT' }, { status: 'PENDING_APPROVAL' });
      return entry;
    });
  }

  async reviewVariablePay(user: JwtPayload, id: string, approve: boolean, dto: ReviewVariablePayDto) {
    this.requirePayrollPermission(user, 'payroll.approve');
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.payrollVariablePay.findFirst({ where: { id, organizationId }, select: { id: true, status: true, createdById: true, payrollPeriodId: true, payrollPeriod: { select: { status: true } } } });
      if (!existing) throw new NotFoundException('Variable-pay entry not found');
      if (existing.createdById === user.sub) throw new ForbiddenException('Variable-pay creators cannot approve or reject their own request');
      if (['REVIEWED', 'PENDING_APPROVAL', 'APPROVED', 'FINALIZED'].includes(existing.payrollPeriod.status)) throw new ConflictException('Variable pay cannot be approved after payroll review has started');
      if (existing.status !== 'PENDING_APPROVAL') throw new ConflictException('Only pending variable-pay entries can be reviewed');
      const updated = await tx.payrollVariablePay.updateMany({ where: { id, organizationId, status: 'PENDING_APPROVAL' }, data: { status: approve ? 'APPROVED' : 'REJECTED', reviewedById: user.sub, reviewedAt: new Date(), reviewReason: dto.reason.trim() } });
      if (!updated.count) throw new ConflictException('Variable-pay request was already reviewed');
      const saved = await tx.payrollVariablePay.findFirst({ where: { id, organizationId } });
      await this.audit(tx, user, approve ? 'payroll.variable_pay.approve' : 'payroll.variable_pay.reject', 'PayrollVariablePay', id, { status: 'PENDING_APPROVAL' }, { status: approve ? 'APPROVED' : 'REJECTED', reason: dto.reason.trim() });
      return saved;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async cancelVariablePay(user: JwtPayload, id: string) {
    this.requirePayrollPermission(user, 'payroll.calculate');
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.payrollVariablePay.updateMany({ where: { id, organizationId, createdById: user.sub, status: { in: ['DRAFT', 'PENDING_APPROVAL'] }, payrollPeriod: { status: { in: ['DRAFT', 'CALCULATED'] } } }, data: { status: 'CANCELLED' } });
      if (!changed.count) throw new ConflictException('Only your draft or pending variable-pay entries for an open payroll period can be cancelled');
      await this.audit(tx, user, 'payroll.variable_pay.cancel', 'PayrollVariablePay', id, undefined, { status: 'CANCELLED' });
      return { id, status: 'CANCELLED' };
    });
  }

  async calculatePayrollPeriod(user: JwtPayload, id: string, employeeProfileIds?: string[]) {
    return this.computePayrollPeriod(user, id, employeeProfileIds, false);
  }

  async previewPayrollPeriod(user: JwtPayload, id: string, employeeProfileIds?: string[]) {
    return this.computePayrollPeriod(user, id, employeeProfileIds, true);
  }

  private async computePayrollPeriod(user: JwtPayload, id: string, employeeProfileIds: string[] | undefined, preview: boolean) {
    const organizationId = this.getOrgId(user);
    if (employeeProfileIds && employeeProfileIds.length === 0) {
      throw new BadRequestException('Select at least one employee to calculate payroll');
    }
    return this.prisma.$transaction(async (tx) => {
      if (preview) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      else await tx.$queryRaw<{ id: string }[]>`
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
      if (preview && period.status !== PayrollPeriodStatus.DRAFT) {
        const saved = await tx.payrollRecord.findMany({
          where: { organizationId, payrollPeriodId: id, ...(employeeProfileIds?.length ? { employeeProfileId: { in: [...new Set(employeeProfileIds)] } } : {}) },
          orderBy: { employeeProfile: { employeeId: 'asc' } },
          include: { employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } } },
        });
        const currencies = [...new Set(saved.map((record) => record.currency))];
        const totalsByCurrency = currencies.map((currency) => {
          const currencyRecords = saved.filter((record) => record.currency === currency);
          const sum = (key: 'grossEarnings' | 'totalDeductions' | 'netPay') => roundMoney(currencyRecords.reduce((total, record) => total.plus(record[key]), MONEY_ZERO)).toFixed(2);
          return { currency, estimatedGross: sum('grossEarnings'), estimatedDeductions: sum('totalDeductions'), estimatedNet: sum('netPay') };
        });
        const employees = saved.map((record) => ({
          employeeProfileId: record.employeeProfile.id,
          employeeId: record.employeeProfile.employeeId,
          employeeName: `${record.employeeProfile.user.firstName} ${record.employeeProfile.user.lastName}`.trim(),
          salaryStructure: record.salaryStructureId,
          salaryStructureId: record.salaryStructureId,
          currency: record.currency,
          grossEarnings: record.grossEarnings.toFixed(2),
          deductions: record.totalDeductions.toFixed(2),
          netPay: record.netPay.toFixed(2),
          unpaidDays: record.unpaidDays.toFixed(2),
          calculationDetails: record.calculationDetails,
          status: 'READY' as const,
          blockingIssues: [],
          warnings: [],
        }));
        const soleCurrencyTotals = totalsByCurrency.length === 1 ? totalsByCurrency[0] : null;
        return {
          period: { id: period.id, startDate: period.startDate, endDate: period.endDate, status: period.status },
          classification: 'FINALIZABLE',
          calculationTimestamp: new Date().toISOString(),
          calculationTimeZone: 'UTC',
          actualAttendanceThroughDate: period.endDate,
          projectedRemainingStartDate: null,
          employees,
          summary: { selectedEmployees: employees.length, readyEmployees: employees.length, employeesRequiringCorrection: 0, blockedEmployees: 0, estimatedGross: soleCurrencyTotals?.estimatedGross ?? null, estimatedDeductions: soleCurrencyTotals?.estimatedDeductions ?? null, estimatedNet: soleCurrencyTotals?.estimatedNet ?? null, totalsByCurrency, totalsIncludeReadyEmployeesOnly: true },
          mutating: false,
          source: 'persisted-payroll-snapshot',
        };
      }
      if (period.status !== PayrollPeriodStatus.DRAFT && period.status !== PayrollPeriodStatus.CALCULATED) {
        throw new ConflictException('Only draft or calculated payroll periods may be calculated');
      }
      const expectedPeriodEnd = new Date(Date.UTC(period.startDate.getUTCFullYear(), period.startDate.getUTCMonth() + 1, 0));
      if (period.startDate.getUTCDate() !== 1 || period.endDate.getUTCFullYear() !== period.startDate.getUTCFullYear()
        || period.endDate.getUTCMonth() !== period.startDate.getUTCMonth() || period.endDate.getTime() !== expectedPeriodEnd.getTime()) {
        throw new BadRequestException('Payroll periods must cover one complete calendar month');
      }
      const daysInPeriod = calendarDays(period.startDate, period.endDate);
      const organizationSettings = await tx.organization.findUnique({ where: { id: organizationId }, select: { settings: true, syntheticPayrollTestOnly: true } });
      const organizationSettingsJson = organizationSettings?.settings && typeof organizationSettings.settings === 'object' && !Array.isArray(organizationSettings.settings)
        ? organizationSettings.settings as Record<string, unknown> : {};
      const calculationTimeZone = typeof organizationSettingsJson.timezone === 'string' && organizationSettingsJson.timezone.trim() ? organizationSettingsJson.timezone.trim() : 'UTC';
      const asOfDate = dateOnlyInTimeZone(new Date(), calculationTimeZone);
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
          profileDetails: { select: { exitDate: true } },
          user: { select: { firstName: true, lastName: true } },
          employmentRecords: { select: { effectiveFrom: true, employmentStatus: true }, orderBy: { effectiveFrom: 'asc' } },
        },
      });
      if (employeeProfileIds?.length) {
        const requested = new Set(employeeProfileIds);
        if (employees.length !== requested.size) throw new NotFoundException('One or more selected employees were not found in this organization');
      }
      const [holidays, shiftAssignments] = await Promise.all([
        tx.organizationHoliday.findMany({ where: { organizationId, status: 'ACTIVE', date: { gte: period.startDate, lte: period.endDate } }, select: { id: true, date: true, paid: true, branchId: true, departmentId: true } }),
        tx.employeeShiftAssignment.findMany({ where: { organizationId, effectiveFrom: { lte: period.endDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: period.startDate } }] }, select: { id: true, employeeProfileId: true, departmentId: true, effectiveFrom: true, effectiveTo: true, shift: { select: { id: true, workdays: true } } } }),
      ]);
      const configuredDaysValue = Array.isArray(attendancePolicy.workdays) ? attendancePolicy.workdays : organizationSettingsJson.workingDays;
      const configuredWorkdays = Array.isArray(configuredDaysValue) && configuredDaysValue.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) ? [...new Set(configuredDaysValue as number[])] : [];
      const hasConfiguredWorkdays = configuredWorkdays.length > 0;
      const statutoryProfile = await tx.organizationPayrollStatutoryProfile.findUnique({ where: { organizationId }, select: { state: true, taxYear: true, pfApplicable: true, pfApplicabilityStatus: true, pfApplicabilityReason: true, esiApplicable: true, esiApplicabilityStatus: true, esiApplicabilityReason: true, professionTaxApplicable: true, professionTaxApplicabilityStatus: true, professionTaxApplicabilityReason: true, tdsApplicable: true, tdsApplicabilityStatus: true, tdsApplicabilityReason: true } });
      const statutoryConfigurationIssues: Array<{ code: string; message: string }> = [];
      const selectedStatutoryRules: Partial<Record<StatutoryScheme, StatutoryRuleVersion>> = {};
      if (!statutoryProfile) statutoryConfigurationIssues.push({ code: 'ORGANIZATION_STATUTORY_CONFIGURATION_MISSING', message: 'Set the organization state, tax year and applicability for PF, ESI, profession tax and TDS before payroll can be finalized.' });
      if (statutoryProfile) {
        const schemes = [
          { label: 'PF', code: 'PF' as const, status: profileApplicabilityStatus(statutoryProfile.pfApplicabilityStatus, statutoryProfile.pfApplicable), reason: statutoryProfile.pfApplicabilityReason },
          { label: 'ESI', code: 'ESI' as const, status: profileApplicabilityStatus(statutoryProfile.esiApplicabilityStatus, statutoryProfile.esiApplicable), reason: statutoryProfile.esiApplicabilityReason },
          { label: 'profession tax', code: 'PT' as const, status: profileApplicabilityStatus(statutoryProfile.professionTaxApplicabilityStatus, statutoryProfile.professionTaxApplicable), reason: statutoryProfile.professionTaxApplicabilityReason },
          { label: 'salary TDS', code: 'TDS' as const, status: profileApplicabilityStatus(statutoryProfile.tdsApplicabilityStatus, statutoryProfile.tdsApplicable), reason: statutoryProfile.tdsApplicabilityReason },
        ];
        for (const scheme of schemes) {
          if (scheme.status === PayrollApplicabilityStatus.UNVERIFIED) {
            statutoryConfigurationIssues.push({ code: `${scheme.code}_APPLICABILITY_UNVERIFIED`, message: `Verify and record whether ${scheme.label} applies to this organization before payroll can be calculated.` });
          } else if (scheme.status === PayrollApplicabilityStatus.APPLICABLE) {
            const execution = process.env.NODE_ENV === 'production' ? 'production' : process.env.NODE_ENV === 'test' ? 'test' : 'non_test';
            try {
              const versions = await tx.payrollStatutoryRuleVersion.findMany({ where: { organizationId, scheme: scheme.code, jurisdiction: statutoryProfile.state } });
              const selected = selectStatutoryRuleVersion(versions as never[], { organizationId, scheme: scheme.code, jurisdiction: statutoryProfile.state, periodStart: period.startDate, periodEnd: period.endDate, syntheticOrganization: organizationSettings?.syntheticPayrollTestOnly === true, execution });
              selectedStatutoryRules[scheme.code] = selected;
            } catch (error) {
              const code = error instanceof StatutoryRuleError ? error.code : 'RULE_SELECTION_FAILED';
              const message = error instanceof Error ? error.message : `No verified effective ${scheme.code} rule version is available.`;
              statutoryConfigurationIssues.push({ code: `${scheme.code}_${code}`, message });
            }
          } else if (!scheme.reason?.trim()) {
            statutoryConfigurationIssues.push({ code: `${scheme.code}_NOT_APPLICABLE_REASON_MISSING`, message: `Add the reason for marking ${scheme.label} not applicable before payroll can be calculated.` });
          }
        }
      }
      if (!preview && statutoryConfigurationIssues.length) {
        throw new ConflictException(`Payroll generation is blocked: ${statutoryConfigurationIssues.map((issue) => issue.message).join(' ')}`);
      }

      const approvedVariablePay = await tx.payrollVariablePay.findMany({
        where: { organizationId, payrollPeriodId: id, status: 'APPROVED', ...(employeeProfileIds?.length ? { employeeProfileId: { in: [...new Set(employeeProfileIds)] } } : {}) },
        orderBy: [{ employeeProfileId: 'asc' }, { effectiveDate: 'asc' }, { id: 'asc' }],
        select: { id: true, employeeProfileId: true, earningType: true, amount: true, currency: true, effectiveDate: true, description: true, supportingReference: true },
      });
      const variablePayByEmployee = new Map<string, typeof approvedVariablePay>();
      for (const variable of approvedVariablePay) variablePayByEmployee.set(variable.employeeProfileId, [...(variablePayByEmployee.get(variable.employeeProfileId) ?? []), variable]);
      const records: Prisma.PayrollRecordCreateManyInput[] = [];
      const previewResults: Array<{
        employeeProfileId: string;
        employeeId: string;
        employeeName: string;
        salaryStructure: string | null;
        salaryStructureId: string | null;
        currency: string | null;
        grossEarnings: string | null;
        deductions: string | null;
        netPay: string | null;
        unpaidDays: string | null;
        calculationDetails: Prisma.JsonValue | null;
        status: 'READY' | 'BLOCKED';
        blockingIssues: Array<{ code: string; message: string }>;
        warnings: Array<{ code: string; message: string }>;
      }> = [];
      for (const employee of employees) {
        try {
        const terminalStatuses = new Set(['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE']);
        const eligibleDateKeys = new Set<string>();
        const employmentRecords = (employee as typeof employee & { employmentRecords?: Array<{ effectiveFrom: Date; employmentStatus: string | null }> }).employmentRecords ?? [];
        if (!employmentRecords.length && terminalStatuses.has(employee.employmentStatus)) {
          if (preview) previewResults.push({ employeeProfileId: employee.id, employeeId: employee.employeeId, employeeName: `${employee.user?.firstName} ${employee.user?.lastName}`.trim(), salaryStructure: null, salaryStructureId: null, currency: null, grossEarnings: null, deductions: null, netPay: null, unpaidDays: null, calculationDetails: null, status: 'BLOCKED', blockingIssues: [{ code: 'NO_ELIGIBLE_EMPLOYMENT_DAYS', message: 'Employee has no eligible employment days in this payroll period.' }], warnings: [] });
          continue;
        }
        const hireDate = employee.hireDate instanceof Date ? employee.hireDate : period.startDate;
        const employeeWindow = payrollEmployeeDateWindow({ periodStart: period.startDate, periodEnd: period.endDate, hireDate, exitDate: employee.profileDetails?.exitDate ?? null, asOfDate });
        for (const dayKey of payrollWindowDateKeys(employeeWindow.eligibleStart, employeeWindow.eligibleEnd)) {
          const day = dateOnly(dayKey);
          const transition = employmentRecords.filter((item) => item.effectiveFrom <= day && item.employmentStatus).at(-1);
          const status = transition?.employmentStatus ?? 'ACTIVE';
          if (!terminalStatuses.has(status) || (terminalStatuses.has(status) && transition?.effectiveFrom.toISOString().slice(0, 10) === dayKey)) {
            eligibleDateKeys.add(dayKey);
          }
        }
        if (!eligibleDateKeys.size) {
          if (preview) previewResults.push({ employeeProfileId: employee.id, employeeId: employee.employeeId, employeeName: `${employee.user?.firstName} ${employee.user?.lastName}`.trim(), salaryStructure: null, salaryStructureId: null, currency: null, grossEarnings: null, deductions: null, netPay: null, unpaidDays: null, calculationDetails: null, status: 'BLOCKED', blockingIssues: [{ code: 'NO_ELIGIBLE_EMPLOYMENT_DAYS', message: 'Employee has no eligible employment days in this payroll period.' }], warnings: [] });
          continue;
        }
        const employeeHolidays = holidays
          .filter((holiday) => (!holiday.branchId || holiday.branchId === employee.branchId) && (!holiday.departmentId || holiday.departmentId === employee.departmentId))
          .map((holiday) => ({ id: holiday.id, date: holiday.date.toISOString().slice(0, 10), paid: holiday.paid }));
        const paidHolidayDates = new Set(employeeHolidays.filter((holiday) => holiday.paid).map((holiday) => holiday.date));
        const unpaidHolidayDates = new Set(employeeHolidays.filter((holiday) => !holiday.paid && !paidHolidayDates.has(holiday.date)).map((holiday) => holiday.date));
        const employeeShifts = shiftAssignments.filter((item) => item.employeeProfileId === employee.id || (!item.employeeProfileId && item.departmentId === employee.departmentId)).sort((left, right) => right.effectiveFrom.getTime() - left.effectiveFrom.getTime());
        const shiftAssignmentForDate = (date: Date) => {
          const timestamp = date.getTime();
          const effective = employeeShifts.filter((item) => item.effectiveFrom.getTime() <= timestamp && (!item.effectiveTo || item.effectiveTo.getTime() >= timestamp));
          const individual = effective.filter((item) => item.employeeProfileId === employee.id);
          const department = effective.filter((item) => !item.employeeProfileId && item.departmentId === employee.departmentId);
          if (individual.length > 1 || department.length > 1) throw new ConflictException(`Employee ${employee.employeeId} has overlapping shift assignments on ${date.toISOString().slice(0, 10)}; reconcile the schedule before payroll.`);
          return individual[0] ?? department[0];
        };
        const workdaysForDate = (date: Date): number[] | null => {
          const assigned = shiftAssignmentForDate(date);
          if (assigned?.shift.workdays.length) return assigned.shift.workdays;
          return hasConfiguredWorkdays ? configuredWorkdays : null;
        };
        const unconfiguredScheduleDate = [...eligibleDateKeys].find((key) => workdaysForDate(dateOnly(key)) === null);
        if (unconfiguredScheduleDate) throw new ConflictException(`Employee ${employee.employeeId} has no configured workdays or effective shift schedule on ${unconfiguredScheduleDate}. Configure the organization workdays or assign a shift before payroll.`);
        const isWorkday = (date: Date) => workdaysForDate(date)?.includes(date.getUTCDay()) ?? false;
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
          if (matches.length > 1) throw new ConflictException(`Employee ${employee.employeeId} has overlapping salary assignments on ${dayKey}`);
          if (matches.length === 0) throw new ConflictException(`Employee ${employee.employeeId} has a salary assignment coverage gap on ${dayKey}`);
          eligibleAssignments.set(dayKey, matches[0]!);
        }
        const attendance = employeeWindow.requiredAttendanceStart && employeeWindow.requiredAttendanceEnd
          ? await tx.attendanceRecord.findMany({
            where: { organizationId, employeeProfileId: employee.id, date: { gte: employeeWindow.requiredAttendanceStart, lte: employeeWindow.requiredAttendanceEnd } },
            select: { id: true, date: true, status: true, lateMinutes: true, source: true, correctionReason: true, correctedById: true, shiftId: true, shift: { select: { workdays: true } }, checkInAt: true, checkOutAt: true, breaks: { select: { startedAt: true, endedAt: true } } },
          }) : [];
        const approvedOvertime = await tx.overtimeRequest.findMany({
          where: { organizationId, employeeProfileId: employee.id, status: 'APPROVED', date: { gte: period.startDate, lte: period.endDate } },
          select: { date: true, requestedMinutes: true }, orderBy: { date: 'asc' },
        });
        const approvedLeaves = await tx.leaveApplication.findMany({
          where: {
            organizationId,
            employeeProfileId: employee.id,
            status: 'APPROVED',
            startDate: { lte: period.endDate },
            endDate: { gte: period.startDate },
          },
          select: { id: true, startDate: true, endDate: true, halfDayPeriod: true, daysRequested: true, leavePolicyId: true, leavePolicy: { select: { dayCountingMode: true, countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: true, partialDayAllowed: true } }, leaveType: { select: { paid: true } } },
        });
        const leaveDayByDate = new Map<string, { applicationId: string; paid: boolean; days: number }>();
        if (approvedLeaves.length) {
          const leaveStart = new Date(Math.min(...approvedLeaves.map((leave) => leave.startDate.getTime())));
          const leaveEnd = new Date(Math.max(...approvedLeaves.map((leave) => leave.endDate.getTime())));
          const leaveHolidayRows = await tx.organizationHoliday.findMany({ where: { organizationId, status: 'ACTIVE', date: { gte: leaveStart, lte: leaveEnd } }, select: { date: true, departmentId: true, branchId: true } });
          const leaveHolidayDates = new Set(leaveHolidayRows.filter((holiday) => (!holiday.departmentId || holiday.departmentId === employee.departmentId) && (!holiday.branchId || holiday.branchId === employee.branchId)).map((holiday) => holiday.date.toISOString().slice(0, 10)));
          for (const leave of approvedLeaves) {
            if (!leave.leavePolicyId || !leave.leavePolicy) throw new ConflictException(`Approved leave ${leave.id} has no recorded policy version; payroll cannot infer the dates consumed.`);
            const policy = leave.leavePolicy as LeavePolicyRules;
            const halfDay = leave.halfDayPeriod !== 'FULL_DAY';
            if (halfDay && leave.startDate.toISOString().slice(0, 10) !== leave.endDate.toISOString().slice(0, 10)) throw new ConflictException(`Approved half-day leave ${leave.id} spans multiple dates; reconcile the leave source before payroll.`);
            let calculatedDays: number;
            try { calculatedDays = countLeaveDays(leave.startDate, leave.endDate, policy, leaveHolidayDates, halfDay); }
            catch { throw new ConflictException(`Approved leave ${leave.id} has invalid day-counting policy data; payroll is blocked until the leave record is reviewed.`); }
            if (Math.abs(calculatedDays - Number(leave.daysRequested)) > 0.001) throw new ConflictException(`Approved leave ${leave.id} requests ${Number(leave.daysRequested).toFixed(2)} days but its recorded policy calculates ${calculatedDays.toFixed(2)} days; reconcile the leave source before payroll.`);
            const leaveStartInPeriod = new Date(Math.max(leave.startDate.getTime(), period.startDate.getTime()));
            const leaveEndInPeriod = new Date(Math.min(leave.endDate.getTime(), period.endDate.getTime()));
            for (let day = leaveStartInPeriod; day <= leaveEndInPeriod; day = new Date(day.getTime() + 86_400_000)) {
              const key = day.toISOString().slice(0, 10);
              const dayCount = halfDay
                ? day.getTime() === leave.startDate.getTime() ? countLeaveDays(day, day, policy, leaveHolidayDates, true) : 0
                : countLeaveDays(day, day, policy, leaveHolidayDates, false);
              if (dayCount <= 0) continue;
              if (leaveDayByDate.has(key)) throw new ConflictException(`Approved leave applications overlap for employee ${employee.employeeId} on ${key}; reconcile the leave source before payroll.`);
              leaveDayByDate.set(key, { applicationId: leave.id, paid: leave.leaveType.paid, days: dayCount });
            }
          }
        }
        const paidLeaveDates = new Set([...leaveDayByDate].filter(([, leave]) => leave.paid).map(([key]) => key));

        const attendanceRecordsByDate = new Map<string, typeof attendance[number]>();
        for (const record of attendance) {
          const key = record.date.toISOString().slice(0, 10);
          if (attendanceRecordsByDate.has(key)) {
            throw new ConflictException(`Employee ${employee.employeeId} has duplicate attendance records on ${key}; reconcile the source records before payroll.`);
          }
          attendanceRecordsByDate.set(key, record);
        }
        const classifyPayrollDay = (key: string) => {
          const date = dateOnly(key);
          const leave = approvedLeaves.find((item) => item.startDate <= date && item.endDate >= date);
          const leaveDay = leaveDayByDate.get(key);
          const halfDayLeave = Boolean(leaveDay && leaveDay.days < 1);
          const attendanceRecord = attendanceRecordsByDate.get(key);
          const assignedWorkdays = workdaysForDate(date);
          const workdays = attendanceRecord?.shift?.workdays?.length ? attendanceRecord.shift.workdays : assignedWorkdays ?? [];
          const classificationInput = {
            date: key,
            future: key > asOfDate.toISOString().slice(0, 10),
            holiday: employeeHolidays.some((item) => item.date === key),
            employee: {
              id: employee.id,
              employeeId: employee.employeeId,
              hireDate,
              exitDate: employee.profileDetails?.exitDate ?? null,
              employmentStatus: employee.employmentStatus,
              departmentId: employee.departmentId,
              branchId: employee.branchId,
            },
            workdays,
            scheduleConfigured: workdays.length > 0,
            attendance: attendanceRecord ? { ...attendanceRecord, breaks: attendanceRecord.breaks ?? [] } : null,
            approvedLeave: Boolean(leaveDay),
            approvedLeavePaid: leaveDay?.paid,
            approvedLeaveHalfDay: halfDayLeave,
            approvedLeaveDays: leaveDay?.days ?? 0,
            sources: { ...(attendanceRecord ? { attendanceRecordId: attendanceRecord.id, attendanceSource: attendanceRecord.source, correctionReason: attendanceRecord.correctionReason, correctedById: attendanceRecord.correctedById, shiftId: attendanceRecord.shiftId } : {}), ...(leaveDay ? { leaveApplicationIds: [leaveDay.applicationId] } : {}) },
          };
          return this.attendanceReconciliation?.classifyDay(classificationInput) ?? classifyDailyAttendance(classificationInput);
        };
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
        for (const [key, leave] of leaveDayByDate) {
          const date = dateOnly(key);
          if (leave.paid || !eligibleDateKeys.has(key) || !isWorkday(date) || paidHolidayDates.has(key) || unpaidHolidayDates.has(key)) continue;
          setLeaveDeduction(date, leave.days);
        }
        if (applyAttendanceDeductions && employee.hireDate instanceof Date) for (const key of eligibleDateKeys) {
          const classification = classifyPayrollDay(key);
          if (classification.status !== 'ABSENT' && classification.status !== 'HALF_DAY') continue;
          const date = dateOnly(key);
          if (!isWorkday(date) || paidHolidayDates.has(key) || unpaidHolidayDates.has(key) || leaveDayByDate.has(key)) continue;
          const amount = classification.status === 'ABSENT' ? 1 : 0.5;
          attendanceDeductionByDate.set(key, Math.max(attendanceDeductionByDate.get(key) ?? 0, amount));
          setDayDeduction(date, amount);
        }
        else if (applyAttendanceDeductions) for (const record of attendance) {
          const key = record.date.toISOString().slice(0, 10);
          if ((record.status === 'ABSENT' || record.status === 'HALF_DAY') && eligibleDateKeys.has(key) && isWorkday(record.date) && !paidHolidayDates.has(key) && !unpaidHolidayDates.has(key) && !leaveDayByDate.has(key)) {
            const amount = record.status === 'ABSENT' ? 1 : 0.5;
            attendanceDeductionByDate.set(key, Math.max(attendanceDeductionByDate.get(key) ?? 0, amount));
            setDayDeduction(record.date, amount);
          }
        }
        const attendanceIssues: Array<{ date: string; reason: 'MISSING_ATTENDANCE' }> = [];
        // EmployeeProfile.hireDate is required in the database. The guard keeps lightweight service mocks from inventing dates.
        const employeeHireDate = (employee as typeof employee & { hireDate?: Date }).hireDate;
        if (employeeHireDate instanceof Date) {
          for (const key of payrollWindowDateKeys(employeeWindow.requiredAttendanceStart, employeeWindow.requiredAttendanceEnd)) {
            const day = dateOnly(key);
            if (!eligibleDateKeys.has(key) || !isWorkday(day) || paidHolidayDates.has(key) || unpaidHolidayDates.has(key) || leaveDayByDate.has(key) || unpaidLeaveDeductionByDate.has(key)) continue;
            const classification = classifyPayrollDay(key);
            if (classification.status === 'ABSENT' || classification.status === 'INCOMPLETE' || classification.invalidRecord) attendanceIssues.push({ date: key, reason: 'MISSING_ATTENDANCE' });
          }
        }
        if (!preview && attendanceIssues.length) {
          throw new ConflictException(`Employee ${employee.employeeId} has missing attendance for ${attendanceIssues.map((issue) => issue.date).join(', ')}. Resolve attendance before calculating payroll.`);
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
        if (new Set(segments.map((segment) => segment.assignment.salaryStructure.currency)).size > 1) {
          throw new ConflictException(`Employee ${employee.employeeId} has salary assignments in different currencies within this period`);
        }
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
        const employeeVariablePay = variablePayByEmployee.get(employee.id) ?? [];
        for (const variable of employeeVariablePay) {
          if (variable.currency !== segments[0]!.assignment.salaryStructure.currency) throw new ConflictException(`Approved variable pay ${variable.id} currency does not match employee ${employee.employeeId} payroll currency`);
          const amount = roundMoney(variable.amount);
          grossEarnings = grossEarnings.plus(amount);
          lines.push({ code: `VARIABLE_${variable.earningType.toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').slice(0, 35)}`, type: 'EARNING', calculation: 'APPROVED_VARIABLE_PAY', amount: amount.toFixed(2), effectiveFrom: variable.effectiveDate.toISOString().slice(0, 10), effectiveTo: variable.effectiveDate.toISOString().slice(0, 10), salaryStructure: variable.earningType });
        }
        const structure = segments[0]!.assignment.salaryStructure;
        grossEarnings = roundMoney(grossEarnings);
        totalDeductions = roundMoney(totalDeductions);
        const syntheticCalculation = process.env.NODE_ENV === 'test' && organizationSettings?.syntheticPayrollTestOnly === true;
        const pfApplies = statutoryProfile && profileApplicabilityStatus(statutoryProfile.pfApplicabilityStatus, statutoryProfile.pfApplicable) === PayrollApplicabilityStatus.APPLICABLE;
        const esiApplies = statutoryProfile && profileApplicabilityStatus(statutoryProfile.esiApplicabilityStatus, statutoryProfile.esiApplicable) === PayrollApplicabilityStatus.APPLICABLE;
        const tdsApplies = statutoryProfile && profileApplicabilityStatus(statutoryProfile.tdsApplicabilityStatus, statutoryProfile.tdsApplicable) === PayrollApplicabilityStatus.APPLICABLE;
        const privateDetailsRecord = !syntheticCalculation && (pfApplies || esiApplies || tdsApplies)
          ? await tx.employeePayrollPrivateDetails.findUnique({ where: { employeeProfileId_organizationId: { employeeProfileId: employee.id, organizationId } }, select: { encryptedDetails: true } }) : null;
        const privateDetails = privateDetailsRecord ? this.decryptPayrollDetails(organizationId, employee.id, privateDetailsRecord.encryptedDetails) : {};
        const componentAmounts = lines.reduce<Record<string, number>>((result, line) => {
          if (line.type === 'EARNING') result[line.code] = Math.round(((result[line.code] ?? 0) + Number(line.amount) + Number.EPSILON) * 100) / 100;
          return result;
        }, {});
        // The payroll base is the employee's BASIC pay when the salary structure stores it separately from components.
        if (componentAmounts.BASIC === undefined) componentAmounts.BASIC = basePay.toNumber();
        let statutoryCalculation: ReturnType<typeof calculateStatutoryDeductions> | null = null;
        let tdsCalculationMetadata: Prisma.InputJsonObject | null = null;
        try {
          const employeeRules: Partial<Record<StatutoryScheme, StatutoryRuleVersion>> = { ...selectedStatutoryRules };
          if (!syntheticCalculation) {
            if (privateDetails.pfMembershipStatus !== 'VERIFIED_MEMBER') delete employeeRules.PF;
            if (privateDetails.esiCoverageStatus !== 'VERIFIED_MEMBER') delete employeeRules.ESI;
            if (!privateDetails.annualProjectedTaxableIncome) delete employeeRules.TDS;
          }
          const declarationsApproved = privateDetails.taxDeclarationsStatus === 'APPROVED';
          let previouslyWithheldTds = declarationsApproved && privateDetails.previousEmployerTds ? Number(privateDetails.previousEmployerTds) : 0;
          let completedTdsPeriods = 0;
          const tdsRules = employeeRules.TDS?.rules && typeof employeeRules.TDS.rules === 'object' && !Array.isArray(employeeRules.TDS.rules) ? employeeRules.TDS.rules as Record<string, unknown> : {};
          const taxConfigurations = Array.isArray(tdsRules.taxConfigurations) ? tdsRules.taxConfigurations : [];
          const taxConfiguration = taxConfigurations.map((item) => item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {}).find((item) => item.regime === privateDetails.taxRegime && item.taxYear === statutoryProfile?.taxYear);
          if (employeeRules.TDS && taxConfiguration && typeof taxConfiguration.taxYearStart === 'string') {
            const taxYearStart = dateOnly(taxConfiguration.taxYearStart);
            if (!Number.isFinite(taxYearStart.getTime())) throw new StatutoryRuleError('INVALID_RULE', 'TDS tax-year start is invalid.');
            const priorRecords = await tx.payrollRecord.findMany({ where: { organizationId, employeeProfileId: employee.id, payrollPeriod: { organizationId, status: PayrollPeriodStatus.FINALIZED, startDate: { gte: taxYearStart, lt: period.startDate }, endDate: { lt: period.startDate } } }, select: { calculationDetails: true } });
            completedTdsPeriods = priorRecords.length;
            previouslyWithheldTds += priorRecords.reduce((sum, priorRecord) => {
              const priorDetails = priorRecord.calculationDetails && typeof priorRecord.calculationDetails === 'object' && !Array.isArray(priorRecord.calculationDetails) ? priorRecord.calculationDetails as Record<string, unknown> : {};
              const priorStatutory = priorDetails.statutory && typeof priorDetails.statutory === 'object' && !Array.isArray(priorDetails.statutory) ? priorDetails.statutory as Record<string, unknown> : {};
              const priorEmployee = priorStatutory.employeeContributions && typeof priorStatutory.employeeContributions === 'object' && !Array.isArray(priorStatutory.employeeContributions) ? priorStatutory.employeeContributions as Record<string, unknown> : {};
              const priorVersions = priorStatutory.ruleVersions && typeof priorStatutory.ruleVersions === 'object' && !Array.isArray(priorStatutory.ruleVersions) ? priorStatutory.ruleVersions as Record<string, unknown> : {};
              const priorTdsVersion = priorVersions.TDS && typeof priorVersions.TDS === 'object' ? priorVersions.TDS as Record<string, unknown> : {};
              if (!Object.hasOwn(priorEmployee, 'TDS') || typeof priorTdsVersion.id !== 'string' || typeof priorTdsVersion.rulesHash !== 'string') throw new StatutoryRuleError('TDS_PRIOR_SNAPSHOT_UNVERIFIED', 'A prior finalized payroll has no verifiable TDS rule snapshot; cumulative calculation is blocked.');
              const amount = Number(priorEmployee.TDS ?? 0);
              if (!Number.isFinite(amount) || amount < 0) throw new StatutoryRuleError('TDS_PRIOR_SNAPSHOT_UNVERIFIED', 'A prior finalized payroll has an invalid TDS amount; cumulative calculation is blocked.');
              return sum + amount;
            }, 0);
          }
          statutoryCalculation = calculateStatutoryDeductions(employeeRules, { gross: grossEarnings.toNumber(), components: componentAmounts, periodMonths: 1, ...(privateDetails.annualProjectedTaxableIncome ? { annualizedTaxableEarnings: Number(privateDetails.annualProjectedTaxableIncome) } : {}), ...(privateDetails.taxRegime ? { taxRegime: privateDetails.taxRegime } : {}), ...(statutoryProfile?.taxYear ? { taxYear: statutoryProfile.taxYear } : {}), declarations: declarationsApproved ? { declared80C: privateDetails.declared80C ? Number(privateDetails.declared80C) : 0, declared80D: privateDetails.declared80D ? Number(privateDetails.declared80D) : 0, annualRentPaid: privateDetails.annualRentPaid ? Number(privateDetails.annualRentPaid) : 0, housingLoanInterest: privateDetails.housingLoanInterest ? Number(privateDetails.housingLoanInterest) : 0 } : {}, previouslyWithheldTds, completedPeriods: completedTdsPeriods });
          if (employeeRules.TDS) tdsCalculationMetadata = { taxRegime: privateDetails.taxRegime ?? null, taxYear: statutoryProfile?.taxYear ?? null, taxYearStart: typeof taxConfiguration?.taxYearStart === 'string' ? taxConfiguration.taxYearStart : null, completedPeriods: completedTdsPeriods, priorWithholding: previouslyWithheldTds, declarationStatus: privateDetails.taxDeclarationsStatus ?? 'UNVERIFIED', declarationsApplied: declarationsApproved } as Prisma.InputJsonObject;
          for (const scheme of ['PF', 'ESI', 'PT', 'TDS'] as const) {
            const amount = statutoryCalculation.employeeContributions[scheme];
            if (amount > 0) {
              totalDeductions = totalDeductions.plus(amount);
              lines.push({ code: `STATUTORY_${scheme}`, type: 'DEDUCTION', calculation: 'RULE_VERSION', amount: amount.toFixed(2), effectiveFrom: period.startDate.toISOString().slice(0, 10), effectiveTo: period.endDate.toISOString().slice(0, 10), salaryStructure: structure.name });
            }
          }
          totalDeductions = roundMoney(totalDeductions);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Statutory rule calculation failed.';
          statutoryConfigurationIssues.push({ code: 'STATUTORY_CALCULATION_INVALID', message });
          if (!preview) throw new ConflictException(`Payroll generation is blocked: ${message}`);
        }
        const netPay = roundMoney(grossEarnings.minus(totalDeductions));
        if (netPay.isNegative()) {
          throw new BadRequestException(`Configured deductions exceed gross earnings for employee ${employee.employeeId}`);
        }
        const attendanceReconciliation = [...eligibleDateKeys].sort().map((key) => {
          const date = dateOnly(key);
          const classification = classifyPayrollDay(key);
          const attendanceRecord = attendanceRecordsByDate.get(key);
          const leave = leaveDayByDate.get(key);
          const assignment = shiftAssignmentForDate(date);
          const holidayRows = employeeHolidays.filter((item) => item.date === key);
          return {
            date: key,
            classification: classification.status,
            attendanceRecord: attendanceRecord ? { id: attendanceRecord.id, status: attendanceRecord.status, source: attendanceRecord.source, shiftId: attendanceRecord.shiftId, checkInAt: attendanceRecord.checkInAt?.toISOString() ?? null, checkOutAt: attendanceRecord.checkOutAt?.toISOString() ?? null, lateMinutes: attendanceRecord.lateMinutes, correctionReason: attendanceRecord.correctionReason, correctedById: attendanceRecord.correctedById } : null,
            leaveApplication: leave ? { id: leave.applicationId, paid: leave.paid, countedDays: leave.days } : null,
            holidayRecords: holidayRows.map((holiday) => ({ id: holiday.id, paid: holiday.paid })),
            shiftAssignmentId: assignment?.id ?? null,
            shiftId: assignment?.shift.id ?? attendanceRecord?.shiftId ?? null,
            scheduleSource: attendanceRecord?.shift?.workdays?.length ? 'attendance-shift' : assignment?.shift.workdays.length ? 'employee-shift-assignment' : hasConfiguredWorkdays ? 'organization-policy' : 'unconfigured',
            workdays: workdaysForDate(date) ?? [],
            deductionDays: deductionByDate.get(key) ?? 0,
            attendanceDeductionDays: attendanceDeductionByDate.get(key) ?? 0,
            unpaidLeaveDeductionDays: unpaidLeaveDeductionByDate.get(key) ?? 0,
          };
        });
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
            attendanceWindow: {
              calculationTimeZone,
              cutoffDate: asOfDate.toISOString().slice(0, 10),
              requiredStart: employeeWindow.requiredAttendanceStart?.toISOString().slice(0, 10) ?? null,
              requiredEnd: employeeWindow.requiredAttendanceEnd?.toISOString().slice(0, 10) ?? null,
              projectedStart: employeeWindow.projectedStart?.toISOString().slice(0, 10) ?? null,
              projectedEnd: employeeWindow.projectedEnd?.toISOString().slice(0, 10) ?? null,
              projected: payrollPeriodIsProjected(period.endDate, asOfDate),
            },
            unpaidDays: unpaidDaysNumber,
            attendanceIssues,
            attendanceReconciliation: {
              engineVersion: 1,
              payrollCutoffDate: asOfDate.toISOString().slice(0, 10),
              days: attendanceReconciliation,
            },
            basePay: basePay.toFixed(2),
            attendanceDeduction: {
              days: attendanceDeductionDays,
              basePayReduction: attendanceBasePayReduction.toFixed(2),
              dates: [...attendanceDeductionByDate.keys()].filter((date) => (attendanceDeductionByDate.get(date) ?? 0) > (unpaidLeaveDeductionByDate.get(date) ?? 0)),
              includedInBasePayProration: true,
            },
            components: lines,
            variablePay: employeeVariablePay.map((variable) => ({ id: variable.id, earningType: variable.earningType, amount: roundMoney(variable.amount).toFixed(2), currency: variable.currency, effectiveDate: variable.effectiveDate.toISOString().slice(0, 10), description: variable.description, supportingReference: variable.supportingReference, statusAtCalculation: 'APPROVED' })),
            statutory: statutoryCalculation ? {
              ruleVersions: Object.fromEntries(Object.entries(selectedStatutoryRules).map(([scheme, version]) => [scheme, { id: version?.id, rulesHash: version ? statutoryRuleFingerprint(version) : null, classification: version?.classification, jurisdiction: version?.jurisdiction, taxYear: version?.taxYear, effectiveFrom: version?.effectiveFrom.toISOString().slice(0, 10), effectiveTo: version?.effectiveTo?.toISOString().slice(0, 10) ?? null }])),
              employeeContributions: statutoryCalculation.employeeContributions,
              employerContributions: statutoryCalculation.employerContributions,
              calculation: { currency: structure.currency, grossEarnings: grossEarnings.toFixed(2), periodMonths: 1, roundedTo: '0.01', ruleClassification: Object.values(selectedStatutoryRules)[0]?.classification ?? null, tds: tdsCalculationMetadata },
            } : null,
            approvedOvertime: {
              minutes: approvedOvertime.reduce((sum, item) => sum + item.requestedMinutes, 0),
              entries: approvedOvertime.map((item) => ({ date: item.date.toISOString().slice(0, 10), minutes: item.requestedMinutes })),
              monetaryEarningsApplied: false,
              reason: 'No verified organization overtime rate or salary component is configured.',
            },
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
        {
          const employeeStatutoryIssues: Array<{ code: string; message: string }> = [];
          if ((pfApplies || esiApplies || tdsApplies) && !syntheticCalculation) {
            if (pfApplies) {
              if (!privateDetails.pfMembershipStatus || privateDetails.pfMembershipStatus === 'UNVERIFIED') employeeStatutoryIssues.push({ code: 'EMPLOYEE_PF_MEMBERSHIP_UNVERIFIED', message: 'Verify this employee’s PF membership and eligibility before payroll; no PF deduction is calculated while it is unverified.' });
              if (privateDetails.pfMembershipStatus === 'VERIFIED_MEMBER' && !privateDetails.uan?.trim()) employeeStatutoryIssues.push({ code: 'EMPLOYEE_PF_UAN_MISSING', message: 'Record the employee’s real UAN before calculating PF.' });
              if (privateDetails.pfMembershipStatus === 'VERIFIED_NOT_COVERED' && !privateDetails.pfMembershipReason?.trim()) employeeStatutoryIssues.push({ code: 'EMPLOYEE_PF_COVERAGE_REASON_MISSING', message: 'Record the evidence or reason for this employee’s verified PF non-coverage.' });
            }
            if (esiApplies) {
              if (!privateDetails.esiCoverageStatus || privateDetails.esiCoverageStatus === 'UNVERIFIED') employeeStatutoryIssues.push({ code: 'EMPLOYEE_ESI_COVERAGE_UNVERIFIED', message: 'Verify this employee’s ESI coverage before payroll; no ESI deduction is calculated while it is unverified.' });
              if (privateDetails.esiCoverageStatus === 'VERIFIED_MEMBER' && !privateDetails.esiInsuranceNumber?.trim()) employeeStatutoryIssues.push({ code: 'EMPLOYEE_ESI_NUMBER_MISSING', message: 'Record the employee’s real ESIC insurance number before calculating ESI.' });
              if (privateDetails.esiCoverageStatus === 'VERIFIED_NOT_COVERED' && !privateDetails.esiCoverageReason?.trim()) employeeStatutoryIssues.push({ code: 'EMPLOYEE_ESI_COVERAGE_REASON_MISSING', message: 'Record the evidence or reason for this employee’s verified ESI non-coverage.' });
            }
            if (tdsApplies) {
              if (!privateDetails.taxRegime) employeeStatutoryIssues.push({ code: 'EMPLOYEE_TAX_REGIME_MISSING', message: 'Select the employee-specific tax regime before calculating salary TDS.' });
              if (!privateDetails.annualProjectedTaxableIncome) employeeStatutoryIssues.push({ code: 'EMPLOYEE_PROJECTED_TAXABLE_INCOME_MISSING', message: 'Enter the employee annual projected taxable income for this tax year before calculating salary TDS.' });
              if (privateDetails.taxDeclarationsStatus !== 'APPROVED') employeeStatutoryIssues.push({ code: 'EMPLOYEE_TAX_DECLARATIONS_UNVERIFIED', message: 'An authorized payroll reviewer must approve the employee tax regime and declaration before official TDS can be finalized.' });
            }
          }
          const issues = [
            ...attendanceIssues.map((issue) => ({ code: issue.reason, message: `Attendance is missing for ${issue.date}. Resolve attendance before finalizing payroll.` })),
            ...statutoryConfigurationIssues,
            ...employeeStatutoryIssues,
          ];
          if (!preview && issues.length) throw new ConflictException(`Payroll generation is blocked for employee ${employee.employeeId}: ${issues.map((issue) => issue.message).join(' ')}`);
          if (preview) previewResults.push({
            employeeProfileId: employee.id,
            employeeId: employee.employeeId,
            employeeName: `${employee.user?.firstName} ${employee.user?.lastName}`.trim(),
            salaryStructure: structure.name,
            salaryStructureId: structure.id,
            currency: structure.currency,
            grossEarnings: grossEarnings.toFixed(2),
            deductions: totalDeductions.toFixed(2),
            netPay: netPay.toFixed(2),
            unpaidDays: new Prisma.Decimal(unpaidDaysNumber).toFixed(2),
            calculationDetails: records.at(-1)!.calculationDetails as Prisma.JsonValue,
            status: issues.length ? 'BLOCKED' : 'READY',
            blockingIssues: issues,
            warnings: [],
          });
        }
        } catch (error) {
          if (!preview || (!(error instanceof ConflictException) && !(error instanceof BadRequestException))) throw error;
          const message = error.message;
          const code = message.includes('no salary assignment') ? 'MISSING_SALARY_ASSIGNMENT'
            : message.includes('overlapping salary assignments') ? 'SALARY_ASSIGNMENT_DATE_OVERLAP'
              : message.includes('salary assignment coverage gap') ? 'SALARY_ASSIGNMENT_COVERAGE_GAP'
              : message.includes('deductions exceed gross') ? 'DEDUCTIONS_EXCEED_GROSS' : 'PAYROLL_VALIDATION_FAILED';
          previewResults.push({
            employeeProfileId: employee.id,
            employeeId: employee.employeeId,
            employeeName: `${employee.user?.firstName} ${employee.user?.lastName}`.trim(),
            salaryStructure: null,
            salaryStructureId: null,
            currency: null,
            grossEarnings: null,
            deductions: null,
            netPay: null,
            unpaidDays: null,
            calculationDetails: null,
            status: 'BLOCKED',
            blockingIssues: [{ code, message }],
            warnings: [],
          });
        }
      }
      if (preview) {
        const ready = previewResults.filter((result) => result.status === 'READY');
        const totalsByCurrency = [...new Set(ready.map((result) => result.currency).filter((value): value is string => !!value))].map((currency) => {
          const currencyReady = ready.filter((result) => result.currency === currency);
          const total = (key: 'grossEarnings' | 'deductions' | 'netPay') => roundMoney(currencyReady.reduce((sum, result) => sum.plus(result[key] ?? '0'), MONEY_ZERO)).toFixed(2);
          return { currency, estimatedGross: total('grossEarnings'), estimatedDeductions: total('deductions'), estimatedNet: total('netPay') };
        });
        const singleCurrency = totalsByCurrency.length === 1 ? totalsByCurrency[0] : null;
        return {
          period: { id: period.id, startDate: period.startDate, endDate: period.endDate, status: period.status },
          classification: previewResults.some((result) => result.status === 'BLOCKED') ? 'BLOCKED' : payrollPeriodIsProjected(period.endDate, asOfDate) ? 'PROJECTED' : 'FINALIZABLE',
          calculationTimestamp: new Date().toISOString(),
          calculationTimeZone,
          actualAttendanceThroughDate: asOfDate < period.endDate ? asOfDate : period.endDate,
          projectedRemainingStartDate: payrollPeriodIsProjected(period.endDate, asOfDate) ? new Date(Math.max(period.startDate.getTime(), asOfDate.getTime() + 86_400_000)) : null,
          employees: previewResults,
          summary: { selectedEmployees: employees.length, readyEmployees: ready.length, employeesRequiringCorrection: previewResults.length - ready.length, blockedEmployees: previewResults.length - ready.length, estimatedGross: singleCurrency?.estimatedGross ?? null, estimatedDeductions: singleCurrency?.estimatedDeductions ?? null, estimatedNet: singleCurrency?.estimatedNet ?? null, totalsByCurrency, totalsIncludeReadyEmployeesOnly: true },
          mutating: false,
        };
      }
      await tx.payrollRecord.deleteMany({ where: { organizationId, payrollPeriodId: id, ...(employeeProfileIds?.length ? { employeeProfileId: { in: [...new Set(employeeProfileIds)] } } : {}) } });
      if (records.length) await tx.payrollRecord.createMany({ data: records });
      const calculationUpdateData = { status: PayrollPeriodStatus.CALCULATED, calculatedById: user.sub };
      const updated = await tx.payrollPeriod.update({
        where: { id },
        data: calculationUpdateData as unknown as Prisma.PayrollPeriodUpdateInput,
      });
      await this.audit(tx, user, 'payroll.period.calculate', 'PayrollPeriod', id, {
        status: period.status,
      }, {
        status: updated.status,
        recordCount: records.length,
      });
      return { period: updated, recordCount: records.length };
    }, { maxWait: 10_000, timeout: 30_000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async transitionPayrollPeriod(user: JwtPayload, id: string, next: PeriodTransition) {
    const organizationId = next === 'APPROVED' || next === 'FINALIZED'
      ? this.requireOrganizationPayrollAdmin(user)
      : this.getOrgId(user);
    const requiredPrevious: Record<PeriodTransition, PayrollPeriodStatus> = {
      REVIEWED: PayrollPeriodStatus.CALCULATED,
      PENDING_APPROVAL: PayrollPeriodStatus.REVIEWED,
      APPROVED: PayrollPeriodStatus.PENDING_APPROVAL,
      FINALIZED: PayrollPeriodStatus.APPROVED,
    };
    const finalized = await this.prisma.$transaction(async (tx) => {
      const lockedPeriod = await tx.$queryRaw<{ id: string; createdById: string; calculatedById: string | null }[]>`
        SELECT "id", "createdById", "calculatedById"
        FROM "PayrollPeriod"
        WHERE "id" = ${id} AND "organizationId" = ${organizationId}
        FOR UPDATE
      `;
      const existing = await tx.payrollPeriod.findFirst({
        where: { id, organizationId },
        select: { id: true, status: true, startDate: true, endDate: true },
      });
      if (!existing) throw new NotFoundException('Payroll period not found');
      if (existing.status !== requiredPrevious[next]) {
        throw new ConflictException(`Payroll period must be ${requiredPrevious[next]} before it can be ${next}`);
      }
      const actorMetadata = lockedPeriod[0];
      if (next === 'APPROVED' && actorMetadata && (actorMetadata.createdById === user.sub || actorMetadata.calculatedById === user.sub)) {
        throw new ForbiddenException('Payroll creators and calculators cannot approve their own payroll');
      }
      if (next === 'FINALIZED') {
        if (!(existing.endDate instanceof Date)) throw new ConflictException('Payroll period end date is unavailable; finalization is blocked.');
        const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { settings: true, syntheticPayrollTestOnly: true } });
        const settings = org?.settings && typeof org.settings === 'object' && !Array.isArray(org.settings) ? org.settings as Record<string, unknown> : {};
        const timeZone = organizationPreferences(settings).timeZone;
        if (dateOnlyInTimeZone(new Date(), timeZone) <= dateOnly(existing.endDate.toISOString())) {
          throw new ConflictException('Payroll cannot be finalized before the payroll period has ended in the organization timezone.');
        }
      }
      if (next === 'FINALIZED') {
        const organizationBoundary = await tx.organization.findUnique({ where: { id: organizationId }, select: { syntheticPayrollTestOnly: true } });
        const statutoryProfile = await tx.organizationPayrollStatutoryProfile.findUnique({
          where: { organizationId },
          select: {
            state: true, taxYear: true,
            pfApplicable: true, pfApplicabilityStatus: true, pfApplicabilityReason: true,
            esiApplicable: true, esiApplicabilityStatus: true, esiApplicabilityReason: true,
            professionTaxApplicable: true, professionTaxApplicabilityStatus: true, professionTaxApplicabilityReason: true,
            tdsApplicable: true, tdsApplicabilityStatus: true, tdsApplicabilityReason: true,
          },
        });
        const statutoryIssues: string[] = [];
        const finalizationRules: Partial<Record<StatutoryScheme, { id: string; rulesHash: string }>> = {};
        if (!statutoryProfile) {
          statutoryIssues.push('organization statutory applicability is not configured');
        } else {
          const schemes = [
            { name: 'PF', code: 'PF' as const, status: profileApplicabilityStatus(statutoryProfile.pfApplicabilityStatus, statutoryProfile.pfApplicable), reason: statutoryProfile.pfApplicabilityReason },
            { name: 'ESI', code: 'ESI' as const, status: profileApplicabilityStatus(statutoryProfile.esiApplicabilityStatus, statutoryProfile.esiApplicable), reason: statutoryProfile.esiApplicabilityReason },
            { name: 'PT', code: 'PT' as const, status: profileApplicabilityStatus(statutoryProfile.professionTaxApplicabilityStatus, statutoryProfile.professionTaxApplicable), reason: statutoryProfile.professionTaxApplicabilityReason },
            { name: 'TDS', code: 'TDS' as const, status: profileApplicabilityStatus(statutoryProfile.tdsApplicabilityStatus, statutoryProfile.tdsApplicable), reason: statutoryProfile.tdsApplicabilityReason },
          ];
          for (const scheme of schemes) {
            if (scheme.status === PayrollApplicabilityStatus.UNVERIFIED) statutoryIssues.push(`${scheme.name} applicability is unverified`);
            else if (scheme.status === PayrollApplicabilityStatus.APPLICABLE) {
              try {
                const versions = await tx.payrollStatutoryRuleVersion.findMany({ where: { organizationId, scheme: scheme.code, jurisdiction: statutoryProfile.state } });
                const selected = selectStatutoryRuleVersion(versions as never[], { organizationId, scheme: scheme.code, jurisdiction: statutoryProfile.state, periodStart: existing.startDate, periodEnd: existing.endDate, syntheticOrganization: organizationBoundary?.syntheticPayrollTestOnly === true, execution: process.env.NODE_ENV === 'production' ? 'production' : process.env.NODE_ENV === 'test' ? 'test' : 'non_test' });
                finalizationRules[scheme.code] = { id: selected.id, rulesHash: statutoryRuleFingerprint(selected) };
              } catch (error) { statutoryIssues.push(`${scheme.name}: ${error instanceof Error ? error.message : 'effective verified calculation rule is unavailable'}`); }
            }
            else if (!scheme.reason?.trim()) statutoryIssues.push(`${scheme.name} non-applicability has no reason`);
          }
        }
        const records = await tx.payrollRecord.findMany({ where: { organizationId, payrollPeriodId: id }, select: { employeeProfileId: true, calculationDetails: true } });
        for (const record of records) {
          const details = record.calculationDetails && typeof record.calculationDetails === 'object' && !Array.isArray(record.calculationDetails) ? record.calculationDetails as Record<string, unknown> : {};
          const statutory = details.statutory && typeof details.statutory === 'object' && !Array.isArray(details.statutory) ? details.statutory as Record<string, unknown> : {};
          const ruleVersions = statutory.ruleVersions && typeof statutory.ruleVersions === 'object' && !Array.isArray(statutory.ruleVersions) ? statutory.ruleVersions as Record<string, unknown> : {};
          for (const [scheme, expected] of Object.entries(finalizationRules)) {
            const snapshot = ruleVersions[scheme] && typeof ruleVersions[scheme] === 'object' ? ruleVersions[scheme] as Record<string, unknown> : {};
            if (snapshot.id !== expected?.id || snapshot.rulesHash !== expected?.rulesHash) statutoryIssues.push(`${scheme} rule version snapshot is missing, stale, or altered for employee ${record.employeeProfileId}`);
          }
        }
        if (statutoryIssues.length) {
          throw new ConflictException(`Payroll cannot be finalized: ${statutoryIssues.join('; ')}.`);
        }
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

  private async paymentBalance(tx: Tx, organizationId: string, recordId: string, netPay: Prisma.Decimal) {
    const [payments, adjustments] = await Promise.all([
      tx.payrollPayment.aggregate({ where: { organizationId, payrollRecordId: recordId, status: 'RECORDED', executionStatus: 'PAID' }, _sum: { amount: true } }),
      tx.payrollAdjustment.aggregate({ where: { organizationId, payrollRecordId: recordId, status: 'APPROVED' }, _sum: { amount: true } }),
    ]);
    const adjustedAmount = roundMoney(netPay.plus(adjustments._sum.amount ?? MONEY_ZERO));
    const paidAmount = roundMoney(payments._sum.amount ?? MONEY_ZERO);
    return {
      adjustedAmount: adjustedAmount.toFixed(2),
      paidAmount: paidAmount.toFixed(2),
      outstandingAmount: roundMoney(adjustedAmount.minus(paidAmount)).toFixed(2),
      status: paidAmount.isZero() ? 'UNPAID' : paidAmount.equals(adjustedAmount) ? 'PAID' : 'PARTIALLY_PAID',
    };
  }

  private async paymentBalances(tx: Pick<Tx, 'payrollPayment' | 'payrollAdjustment'> | PrismaService, organizationId: string, records: Array<{ id: string; netPay: Prisma.Decimal }>) {
    const balances = new Map<string, { adjustedAmount: string; paidAmount: string; outstandingAmount: string; status: string }>();
    const executionStatuses = new Set<string>();
    if (!records.length) return { balances, executionStatuses };
    const recordIds = records.map((record) => record.id);
    const [paymentGroups, adjustmentGroups] = await Promise.all([
      tx.payrollPayment.groupBy({ by: ['payrollRecordId', 'executionStatus'], where: { organizationId, payrollRecordId: { in: recordIds }, status: 'RECORDED' }, _sum: { amount: true }, _count: { _all: true } }),
      tx.payrollAdjustment.groupBy({ by: ['payrollRecordId'], where: { organizationId, payrollRecordId: { in: recordIds }, status: 'APPROVED' }, _sum: { amount: true } }),
    ]);
    for (const row of paymentGroups) executionStatuses.add(row.executionStatus);
    for (const record of records) {
      const paidAmount = roundMoney(paymentGroups.filter((row) => row.payrollRecordId === record.id && row.executionStatus === 'PAID').reduce((sum, row) => sum.plus(row._sum.amount ?? MONEY_ZERO), MONEY_ZERO));
      const adjustmentAmount = roundMoney(adjustmentGroups.find((row) => row.payrollRecordId === record.id)?._sum.amount ?? MONEY_ZERO);
      const adjustedAmount = roundMoney(record.netPay.plus(adjustmentAmount));
      balances.set(record.id, { adjustedAmount: adjustedAmount.toFixed(2), paidAmount: paidAmount.toFixed(2), outstandingAmount: roundMoney(adjustedAmount.minus(paidAmount)).toFixed(2), status: paidAmount.isZero() ? 'UNPAID' : paidAmount.equals(adjustedAmount) ? 'PAID' : 'PARTIALLY_PAID' });
    }
    return { balances, executionStatuses };
  }

  private async syncPeriodPaymentStatus(tx: Tx, organizationId: string, periodId: string) {
    const records = await tx.payrollRecord.findMany({ where: { organizationId, payrollPeriodId: periodId }, select: { id: true, netPay: true } });
    if (!records.length) return;
    const { balances: balancesById, executionStatuses: states } = await this.paymentBalances(tx, organizationId, records);
    const balances = records.map((record) => balancesById.get(record.id)!);
    const paid = balances.some((balance) => new Prisma.Decimal(balance.paidAmount).gt(0));
    const allPaid = balances.every((balance) => balance.status === 'PAID');
    const pending = states.has('PENDING');
    const processing = states.has('PROCESSING');
    const failed = states.has('FAILED');
    const cancelled = states.has('CANCELLED');
    const paymentStatus = allPaid ? 'PAID' : paid ? 'PARTIALLY_PAID' : processing ? 'PROCESSING' : pending ? 'PENDING' : failed ? 'FAILED' : cancelled ? 'CANCELLED' : 'NOT_INITIATED';
    await tx.payrollPeriod.update({ where: { id: periodId }, data: { paymentStatus } });
  }

  async updatePayrollPaymentStatus(user: JwtPayload, paymentId: string, dto: UpdatePayrollPaymentStatusDto) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    if ((dto.status === 'FAILED' || dto.status === 'CANCELLED') && !dto.reason?.trim()) throw new BadRequestException('A reason is required for failed or cancelled payments');
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.payrollPayment.findFirst({
        where: { id: paymentId, organizationId },
        include: { payrollRecord: { select: { id: true, payrollPeriodId: true, netPay: true, payrollPeriod: { select: { status: true } } } } },
      });
      if (!existing) throw new NotFoundException('Payroll payment not found');
      if (existing.payrollRecord.payrollPeriod.status !== PayrollPeriodStatus.FINALIZED) throw new ConflictException('Payment status can only change for finalized payroll');
      const transitions: Record<string, string[]> = { PENDING: ['PROCESSING', 'PAID', 'FAILED', 'CANCELLED'], PROCESSING: ['PAID', 'FAILED', 'CANCELLED'] };
      if (!transitions[existing.executionStatus]?.includes(dto.status)) throw new ConflictException(`Payment cannot transition from ${existing.executionStatus} to ${dto.status}`);
      const changed = await tx.payrollPayment.updateMany({ where: { id: paymentId, organizationId, executionStatus: existing.executionStatus }, data: { executionStatus: dto.status, failureReason: dto.status === 'FAILED' || dto.status === 'CANCELLED' ? dto.reason!.trim() : null, ...(dto.providerReference ? { providerReference: dto.providerReference.trim() } : {}), ...(dto.reconciliationStatus ? { reconciliationStatus: dto.reconciliationStatus.trim() } : {}) } });
      if (!changed.count) throw new ConflictException('Payment status changed concurrently; reload and retry');
      await this.syncPeriodPaymentStatus(tx, organizationId, existing.payrollRecord.payrollPeriodId);
      const saved = await tx.payrollPayment.findFirst({ where: { id: paymentId, organizationId } });
      await this.audit(tx, user, 'payroll.payment.status', 'PayrollPayment', paymentId, { executionStatus: existing.executionStatus }, { executionStatus: dto.status, reason: dto.reason?.trim() ?? null, providerReference: dto.providerReference?.trim() ?? null });
      return saved;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async refreshPayrollPaymentStatus(user: JwtPayload, paymentId: string) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    const payment = await this.prisma.payrollPayment.findFirst({ where: { id: paymentId, organizationId }, select: { id: true, executionStatus: true, providerReference: true } });
    if (!payment) throw new NotFoundException('Payroll payment not found');
    if (!payment.providerReference) throw new ConflictException('Payment has no provider reference to query');
    const state = await this.getPayrollBankConfiguration(user);
    const adapter = state.config ? this.bankAdapters?.get(state.config.providerId, state.config.formatId) : null;
    if (!adapter?.getStatus) throw new ConflictException('The configured provider adapter does not support payment status retrieval');
    const provider = await adapter.getStatus(payment.providerReference);
    if (provider.status !== payment.executionStatus) await this.updatePayrollPaymentStatus(user, paymentId, { status: provider.status, reason: provider.failureReason });
    return { id: paymentId, status: provider.status, failureReason: provider.failureReason ?? null };
  }

  async reconcilePayrollPayment(user: JwtPayload, paymentId: string) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    const payment = await this.prisma.payrollPayment.findFirst({ where: { id: paymentId, organizationId }, select: { id: true, executionStatus: true, providerReference: true } });
    if (!payment) throw new NotFoundException('Payroll payment not found');
    if (payment.executionStatus !== 'PAID' || !payment.providerReference) throw new ConflictException('Only provider-confirmed paid transactions with a provider reference can be reconciled');
    const state = await this.getPayrollBankConfiguration(user);
    const adapter = state.config ? this.bankAdapters?.get(state.config.providerId, state.config.formatId) : null;
    if (!adapter?.reconcile) throw new ConflictException('The configured provider adapter does not support reconciliation');
    const result = await adapter.reconcile(payment.providerReference);
    await this.prisma.$transaction(async (tx) => {
      await tx.payrollPayment.updateMany({ where: { id: paymentId, organizationId, executionStatus: 'PAID' }, data: { reconciliationStatus: result.reconciled ? 'RECONCILED' : 'UNRECONCILED', ...(result.reference ? { providerReference: result.reference } : {}) } });
      await this.audit(tx, user, 'payroll.payment.reconcile', 'PayrollPayment', paymentId, undefined, { reconciliationStatus: result.reconciled ? 'RECONCILED' : 'UNRECONCILED', providerReference: result.reference ?? payment.providerReference });
    });
    return { id: paymentId, reconciliationStatus: result.reconciled ? 'RECONCILED' : 'UNRECONCILED', reference: result.reference ?? null };
  }

  async recordPayrollPayment(user: JwtPayload, recordId: string, dto: RecordPayrollPaymentDto) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    const amount = new Prisma.Decimal(dto.amount);
    if (!amount.greaterThan(0)) throw new BadRequestException('Payment amount must be greater than zero');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PayrollRecord" WHERE "id" = ${recordId} AND "organizationId" = ${organizationId} FOR UPDATE`;
      const record = await tx.payrollRecord.findFirst({ where: { id: recordId, organizationId }, select: { id: true, payrollPeriodId: true, currency: true, netPay: true, payrollPeriod: { select: { status: true } } } });
      if (!record) throw new NotFoundException('Payroll record not found');
      if (record.payrollPeriod.status !== PayrollPeriodStatus.FINALIZED) throw new ConflictException('Payments may only be recorded against finalized payroll');
      const prior = await tx.payrollPayment.findFirst({ where: { organizationId, idempotencyKey: dto.idempotencyKey } });
      if (prior) {
        const paymentDate = dateOnly(dto.paymentDate);
        const requestedReference = dto.referenceNumber?.trim() || null;
        if (prior.payrollRecordId !== recordId || !prior.amount.equals(amount) || prior.currency !== record.currency ||
            prior.paymentDate.toISOString().slice(0, 10) !== paymentDate.toISOString().slice(0, 10) ||
            prior.method !== dto.method || prior.referenceNumber !== requestedReference) {
          throw new ConflictException('Idempotency key was already used for a different payment');
        }
        return { payment: prior, balance: { ...(await this.paymentBalance(tx, organizationId, recordId, record.netPay)), currency: record.currency }, recordedAsTransfer: false };
      }
      const balance = await this.paymentBalance(tx, organizationId, recordId, record.netPay);
      if (amount.greaterThan(balance.outstandingAmount)) throw new ConflictException(`Payment exceeds outstanding balance of ${balance.outstandingAmount} ${record.currency}`);
      const payment = await tx.payrollPayment.create({ data: { organizationId, payrollRecordId: recordId, amount, currency: record.currency, paymentDate: dateOnly(dto.paymentDate), method: dto.method, referenceNumber: dto.referenceNumber?.trim() || null, idempotencyKey: dto.idempotencyKey, createdById: user.sub } });
      await this.syncPeriodPaymentStatus(tx, organizationId, record.payrollPeriodId);
      const updatedBalance = await this.paymentBalance(tx, organizationId, recordId, record.netPay);
      await this.audit(tx, user, 'payroll.payment.record', 'PayrollPayment', payment.id, undefined, { payrollRecordId: recordId, amount: amount.toFixed(2), currency: record.currency, method: dto.method, paymentDate: dto.paymentDate });
      return { payment, balance: { ...updatedBalance, currency: record.currency }, recordedAsTransfer: false };
    });
  }

  async findPayrollPayments(user: JwtPayload, recordId: string) {
    const organizationId = this.getOrgId(user);
    const record = await this.prisma.payrollRecord.findFirst({ where: { id: recordId, organizationId }, select: { id: true, netPay: true, currency: true } });
    if (!record) throw new NotFoundException('Payroll record not found');
    const [payments, balance] = await Promise.all([
      this.prisma.payrollPayment.findMany({ where: { organizationId, payrollRecordId: recordId }, orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }] }),
      this.prisma.$transaction((tx) => this.paymentBalance(tx, organizationId, recordId, record.netPay)),
    ]);
    return { payments, balance: { ...balance, currency: record.currency }, transferExecutedBySystem: false };
  }

  async reversePayrollPayment(user: JwtPayload, paymentId: string, dto: ReversePayrollPaymentDto) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    return this.prisma.$transaction(async (tx) => {
      const initial = await tx.payrollPayment.findFirst({ where: { id: paymentId, organizationId }, select: { payrollRecordId: true, payrollRecord: { select: { payrollPeriodId: true } } } });
      if (!initial) throw new NotFoundException('Payroll payment not found');
      await tx.$queryRaw`SELECT "id" FROM "PayrollRecord" WHERE "id" = ${initial.payrollRecordId} AND "organizationId" = ${organizationId} FOR UPDATE`;
      const payment = await tx.payrollPayment.findFirst({ where: { id: paymentId, organizationId } });
      if (!payment) throw new NotFoundException('Payroll payment not found');
      if (payment.status !== 'RECORDED') throw new ConflictException('Only recorded payments can be reversed');
      const reversed = await tx.payrollPayment.update({ where: { id: paymentId }, data: { status: 'REVERSED', reversedById: user.sub, reversedAt: new Date(), reversalReason: dto.reason.trim() } });
      await this.syncPeriodPaymentStatus(tx, organizationId, initial.payrollRecord.payrollPeriodId);
      await this.audit(tx, user, 'payroll.payment.reverse', 'PayrollPayment', paymentId, { status: payment.status }, { status: reversed.status, reason: dto.reason.trim() });
      return reversed;
    });
  }

  async createPayrollAdjustment(user: JwtPayload, dto: CreatePayrollAdjustmentDto) {
    const organizationId = this.getOrgId(user);
    const amount = new Prisma.Decimal(dto.amount);
    if (amount.isZero()) throw new BadRequestException('Adjustment amount must not be zero');
    return this.prisma.$transaction(async (tx) => {
      const record = await tx.payrollRecord.findFirst({ where: { id: dto.payrollRecordId, organizationId }, select: { id: true, currency: true, payrollPeriod: { select: { status: true } } } });
      if (!record) throw new NotFoundException('Payroll record not found');
      if (record.payrollPeriod.status !== PayrollPeriodStatus.FINALIZED) throw new ConflictException('Adjustments require an original finalized payroll record');
      const adjustment = await tx.payrollAdjustment.create({ data: { organizationId, payrollRecordId: record.id, amount, currency: record.currency, reason: dto.reason.trim(), supportingDetails: dto.supportingDetails.trim(), requestedById: user.sub } });
      await this.audit(tx, user, 'payroll.adjustment.request', 'PayrollAdjustment', adjustment.id, undefined, { payrollRecordId: record.id, amount: amount.toFixed(2), reason: dto.reason.trim() });
      return adjustment;
    });
  }

  async reviewPayrollAdjustment(user: JwtPayload, adjustmentId: string, approve: boolean, dto: ReviewPayrollAdjustmentDto) {
    const organizationId = this.requireOrganizationPayrollAdmin(user);
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.payrollAdjustment.findFirst({ where: { id: adjustmentId, organizationId }, select: { id: true, payrollRecordId: true, status: true, amount: true, currency: true, requestedById: true } });
      if (!request) throw new NotFoundException('Payroll adjustment not found');
      if (request.requestedById === user.sub) throw new ForbiddenException('Adjustment requesters cannot approve or reject their own requests');
      await tx.$queryRaw`SELECT "id" FROM "PayrollRecord" WHERE "id" = ${request.payrollRecordId} AND "organizationId" = ${organizationId} FOR UPDATE`;
      const adjustment = await tx.payrollAdjustment.findFirst({ where: { id: adjustmentId, organizationId }, include: { payrollRecord: { select: { netPay: true, currency: true } } } });
      if (!adjustment) throw new NotFoundException('Payroll adjustment not found');
      if (adjustment.status !== 'PENDING') throw new ConflictException('Only pending adjustments can be reviewed');
      if (approve) {
        const [existingAdjustments, payments] = await Promise.all([
          tx.payrollAdjustment.aggregate({ where: { organizationId, payrollRecordId: adjustment.payrollRecordId, status: 'APPROVED' }, _sum: { amount: true } }),
          tx.payrollPayment.aggregate({ where: { organizationId, payrollRecordId: adjustment.payrollRecordId, status: 'RECORDED', executionStatus: 'PAID' }, _sum: { amount: true } }),
        ]);
        const adjustedPay = roundMoney(adjustment.payrollRecord.netPay.plus(existingAdjustments._sum.amount ?? MONEY_ZERO).plus(adjustment.amount));
        if (adjustedPay.isNegative()) throw new ConflictException('Adjustment would make adjusted payroll negative');
        if ((payments._sum.amount ?? MONEY_ZERO).greaterThan(adjustedPay)) throw new ConflictException('Adjustment would reduce payroll below the amount already recorded as paid');
      }
      const reviewed = await tx.payrollAdjustment.update({ where: { id: adjustmentId }, data: { status: approve ? 'APPROVED' : 'REJECTED', reviewedById: user.sub, reviewedAt: new Date(), reviewReason: dto.reason.trim() } });
      await this.audit(tx, user, approve ? 'payroll.adjustment.approve' : 'payroll.adjustment.reject', 'PayrollAdjustment', adjustmentId, { status: adjustment.status }, { status: reviewed.status, reason: dto.reason.trim() });
      return reviewed;
    });
  }

  async findPayrollAdjustments(user: JwtPayload, recordId: string) {
    const organizationId = this.getOrgId(user);
    const record = await this.prisma.payrollRecord.findFirst({ where: { id: recordId, organizationId }, select: { id: true } });
    if (!record) throw new NotFoundException('Payroll record not found');
    return this.prisma.payrollAdjustment.findMany({ where: { organizationId, payrollRecordId: recordId }, orderBy: { createdAt: 'desc' }, include: { requestedBy: { select: { firstName: true, lastName: true } }, reviewedBy: { select: { firstName: true, lastName: true } } } });
  }

  async getPeriodPaymentSummary(user: JwtPayload, periodId: string) {
    const organizationId = this.getOrgId(user);
    const period = await this.prisma.payrollPeriod.findFirst({ where: { id: periodId, organizationId }, select: { id: true, status: true, paymentStatus: true } });
    if (!period) throw new NotFoundException('Payroll period not found');
    const records = await this.prisma.payrollRecord.findMany({
      where: { organizationId, payrollPeriodId: periodId },
      orderBy: { employeeProfile: { employeeId: 'asc' } },
      select: { id: true, employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } }, netPay: true, currency: true },
    });
    const { balances } = await this.paymentBalances(this.prisma, organizationId, records);
    const details = records.map((record) => ({
      payrollRecordId: record.id,
      employeeProfileId: record.employeeProfile.id,
      employeeId: record.employeeProfile.employeeId,
      employeeName: `${record.employeeProfile.user.firstName} ${record.employeeProfile.user.lastName}`.trim(),
      ...balances.get(record.id)!,
      currency: record.currency,
    }));
    const totalsByCurrency = [...new Set(details.map((item) => item.currency))].map((currency) => {
      const items = details.filter((item) => item.currency === currency);
      const sum = (key: 'adjustedAmount' | 'paidAmount' | 'outstandingAmount') => roundMoney(items.reduce((value, item) => value.plus(item[key]), MONEY_ZERO)).toFixed(2);
      return { currency, adjustedAmount: sum('adjustedAmount'), paidAmount: sum('paidAmount'), outstandingAmount: sum('outstandingAmount') };
    });
    return { period, records: details, totalsByCurrency, transferExecutedBySystem: false };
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
    const statutory = details.statutory && typeof details.statutory === 'object' && !Array.isArray(details.statutory) ? details.statutory as Record<string, unknown> : {};
    const employerShares = statutory.employerContributions && typeof statutory.employerContributions === 'object' && !Array.isArray(statutory.employerContributions) ? statutory.employerContributions as Record<string, unknown> : {};
    const ruleVersions = statutory.ruleVersions && typeof statutory.ruleVersions === 'object' && !Array.isArray(statutory.ruleVersions) ? statutory.ruleVersions as Record<string, unknown> : {};
    const attendanceWindow = details.attendanceWindow && typeof details.attendanceWindow === 'object' && !Array.isArray(details.attendanceWindow) ? details.attendanceWindow as Record<string, unknown> : {};
    const calculation = statutory.calculation && typeof statutory.calculation === 'object' && !Array.isArray(statutory.calculation) ? statutory.calculation as Record<string, unknown> : {};
    const calculationNotes = [
      `Attendance cutoff: ${String(attendanceWindow.requiredStart ?? 'not recorded')} through ${String(attendanceWindow.requiredEnd ?? 'not recorded')}`,
      `Employer contributions (not deducted from net): ${Object.entries(employerShares).map(([scheme, amount]) => `${scheme} ${String(amount)}`).join(', ') || 'none calculated'}`,
      `Rule versions: ${Object.entries(ruleVersions).map(([scheme, value]) => { const version = value && typeof value === 'object' ? value as Record<string, unknown> : {}; return `${scheme} ${String(version.id ?? 'missing')}`; }).join(', ') || 'none selected'}; rounding ${String(calculation.roundedTo ?? 'currency default')}`,
    ];
    const period = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(record.payrollPeriod.startDate);
    const monthlyBaseSalary = record.monthlyBaseSalary ?? record.basePay;
    return renderPayslipPdf({ branding, employee: `${record.employeeProfile.user.firstName} ${record.employeeProfile.user.lastName}`, employeeId: record.employeeProfile.employeeId, department: record.employeeProfile.department?.name, designation: record.employeeProfile.designation?.name, period, currency: record.currency, monthlyBaseSalary: monthlyBaseSalary.toFixed(2), earnings, deductions, grossEarnings: record.grossEarnings.toFixed(2), totalDeductions: record.totalDeductions.toFixed(2), workingDays: String(details.calendarDays ?? '—'), paidDays: String(Math.max(0, paidDays)), unpaidDays: record.unpaidDays.toFixed(2), netPay: record.netPay.toFixed(2), status: record.payrollPeriod.status, calculationNotes });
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
