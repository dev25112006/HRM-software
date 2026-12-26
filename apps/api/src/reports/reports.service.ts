import { BadRequestException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { AttendanceStatus, Prisma } from '@prisma/client';
import { JwtPayload } from '../auth/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ReportQueryDto } from './reports.dto';
import { renderCsv, renderXlsx, Table } from '../common/tabular-files';
import { renderBrandedDocumentPdf } from '../common/branded-document-pdf';
import { OrganizationBrandingService } from '../documents/organization-branding.service';
import { AttendanceSummaryService } from '../attendance/attendance-summary.service';
import type { DailyAttendanceClassification } from '../attendance/attendance-summary';
import { calculateProductiveMinutes } from '../attendance/attendance-calculation';
import { LeaveService } from '../leave/leave.service';
import { organizationWallTimeToUtc } from '../common/organization-timezone';

type Actor = JwtPayload;
type Context = { organizationId: string; roleKey: string; permissions: string[] };
type AttendanceReportHistory = { date: Date; status: string; lateMinutes: number; checkInAt: Date | null; checkOutAt: Date | null; invalidRecord: boolean; actualWorkMinutes: number | null; employeeId: string; firstName: string; lastName: string; department: string; designation: string };
const reportCell = (value: unknown): string => {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value)) return value.map(reportCell).join('; ');
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const firstName = typeof record.firstName === 'string' ? record.firstName.trim() : '';
    const lastName = typeof record.lastName === 'string' ? record.lastName.trim() : '';
    if (firstName || lastName) return [firstName, lastName].filter(Boolean).join(' ');
    return Object.values(record).map(reportCell).filter(Boolean).join('; ');
  }
  return String(value);
};
const PERMISSION: Record<string, string> = {
  workforce: 'employees.view', attendance: 'attendance.view', leave: 'leave.view', payroll: 'payroll.view',
  recruitment: 'recruitment.view.dashboard', documents: 'documents.view', vendors: 'vendors.view',
  projects: 'projects.view', assets: 'assets.manage', helpdesk: 'helpdesk.manage', training: 'training.manage', onboarding: 'lifecycle.view',
  offboarding: 'lifecycle.view', engagement: 'engagement.view',
};
const REPORT_MODULE_ENTITLEMENT: Record<string, { module: string; flag?: string }> = {
  workforce: { module: 'employees' }, attendance: { module: 'attendance' }, leave: { module: 'leave' }, payroll: { module: 'payroll' }, recruitment: { module: 'recruitment' },
  documents: { module: 'documents' }, vendors: { module: 'vendors' }, projects: { module: 'projects' }, assets: { module: 'asset-management', flag: 'assetManagement' },
  helpdesk: { module: 'employee-helpdesk', flag: 'employeeHelpdesk' }, training: { module: 'training-development', flag: 'trainingDevelopment' }, onboarding: { module: 'onboarding-offboarding' },
  offboarding: { module: 'onboarding-offboarding' }, engagement: { module: 'employee-engagement' },
};
const REPORT_EXPORT_FIELDS: Record<string, Record<string, string | string[]>> = {
  workforce: { headcount: ['total', 'active', 'inactive'], directory: 'rows', 'employee-status': 'byStatus', department: 'byDepartment', designation: 'byDesignation', 'employment-type': 'byEmploymentType', joiners: 'joinersByMonth', 'joiner-register': 'recentJoiners', 'exit-summary': 'exits', 'probation-status': 'probationRows', 'confirmation-due': 'confirmationDueRows', tenure: 'tenureByBand' },
  attendance: { 'daily-register': 'history', 'status-summary': 'byStatus', department: 'byDepartment', 'late-arrivals': 'history', absenteeism: 'history', 'monthly-summary': 'trendByStatus', 'early-departures': 'history' },
  leave: { 'leave-register': 'recentApplications', status: 'byStatus', type: 'byType', department: 'byDepartment', balances: 'balanceSummary', 'monthly-trends': 'byMonthAndType' },
  payroll: { register: 'rows', summary: 'totals', 'period-status': 'byStatus', 'monthly-cost': 'byMonth', 'department-cost': 'byDepartment' },
  recruitment: { pipeline: 'applicationsByStage', 'application-register': 'applicationRows', 'opening-status': 'jobsByStatus', 'application-trend': 'applicationsByMonth', 'hiring-activity': 'hiringActivity' },
  documents: { verification: 'currentVersionsByStatus', department: 'byDepartment', 'completion-summary': 'completion' },
  vendors: { register: 'rows', status: 'byStatus', category: 'byCategory', purchases: 'purchases', 'purchases-by-vendor': 'purchasesByVendor' },
  projects: { tasks: 'rows', 'task-status': 'byTaskStatus', 'project-status': 'byProjectStatus', 'overdue-tasks': 'overdueRows' },
  assets: { inventory: 'rows', status: 'byStatus', category: 'byCategory', 'assignment-status': 'assignmentsByStatus', 'active-assignments': 'activeAssignments', 'assignment-history': 'historyRows' },
  helpdesk: { register: 'rows', status: 'byStatus', priority: 'byPriority', category: 'byCategory', 'monthly-trend': 'createdByMonth' },
  training: { programs: 'rows', completion: 'byStatus', department: 'byDepartment', 'completion-summary': 'trainingSummary' },
  onboarding: { cases: 'rows', status: 'byStatus', 'task-status': 'requiredTasksByStatus' },
  offboarding: { 'case-register': 'rows', 'employee-separation': 'separationRows', 'separation-trend': 'separationsByMonth', 'clearance-status': 'requiredTasksByStatus', 'pending-clearance': 'pendingTasks' },
  engagement: { status: 'byStatus', type: 'byType', audience: 'byAudience', trend: 'createdByMonth' },
};

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService, @Optional() private readonly organizationBranding?: OrganizationBrandingService, @Optional() private readonly attendanceSummary?: AttendanceSummaryService, @Optional() private readonly leaveService?: LeaveService) {}

  private range(query: ReportQueryDto) {
    const from = query.from ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(query.from) ? `${query.from}T00:00:00.000Z` : query.from) : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const to = query.to ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(query.to) ? `${query.to}T23:59:59.999Z` : query.to) : new Date();
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from > to) throw new BadRequestException('Invalid report date range');
    if (to.getTime() - from.getTime() > 366 * 3 * 24 * 60 * 60 * 1000) throw new BadRequestException('Report date range cannot exceed three years');
    return { from, to };
  }

  private async timestampRange(organizationId: string, query: ReportQueryDto) {
    const utcRange = this.range(query);
    const organization = await this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null }, select: { settings: true } });
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    const configuredTimeZone = typeof settings.timezone === 'string' ? settings.timezone : 'UTC';
    let timeZone = 'UTC';
    try { new Intl.DateTimeFormat('en', { timeZone: configuredTimeZone }); timeZone = configuredTimeZone; } catch { /* Invalid legacy setting: use UTC. */ }
    const from = query.from && /^\d{4}-\d{2}-\d{2}$/.test(query.from) ? organizationWallTimeToUtc(query.from, '00:00', timeZone) : utcRange.from;
    let to = utcRange.to;
    if (query.to && /^\d{4}-\d{2}-\d{2}$/.test(query.to)) {
      const nextDay = new Date(`${query.to}T00:00:00.000Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      to = new Date(organizationWallTimeToUtc(nextDay.toISOString().slice(0, 10), '00:00', timeZone).getTime() - 1);
    }
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from > to) throw new BadRequestException('Invalid report date range');
    if (to.getTime() - from.getTime() > 366 * 3 * 24 * 60 * 60 * 1000) throw new BadRequestException('Report date range cannot exceed three years');
    return { from, to };
  }

  private async context(actor: Actor): Promise<Context> {
    if (!actor.orgId) throw new ForbiddenException('Organization context is required');
    // JwtAuthGuard has already loaded the active tenant membership and current
    // grants for this request. Re-reading them here adds another remote DB
    // round trip to every report endpoint and is redundant authorization work.
    if (!actor.role) throw new ForbiddenException('No active organization membership');
    return { organizationId: actor.orgId, roleKey: actor.role, permissions: actor.permissions };
  }

  private async authorize(actor: Actor, section: string): Promise<Context> {
    const context = await this.context(actor);
    if (context.roleKey === 'employee') throw new ForbiddenException('Management reports are not available to employees');
    const required = PERMISSION[section];
    if (context.roleKey !== 'org_admin' && (!required || (!context.permissions.includes(required) && !(section === 'projects' && context.permissions.includes('projects.manage'))))) throw new ForbiddenException(`Missing ${required ?? 'report'} permission`);
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId: context.organizationId }, include: { plan: { select: { isActive: true, entitlements: true } } } });
    const now = new Date();
    const expiry = subscription?.status === 'TRIAL' ? subscription.trialEndsAt : subscription?.endsAt;
    if (!subscription || !['ACTIVE', 'TRIAL'].includes(subscription.status) || (expiry && expiry <= now) || !subscription.plan.isActive) throw new ForbiddenException('An active organization subscription is required for reports');
    const configured = subscription.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements) ? subscription.entitlements as Record<string, unknown> : {};
    const plan = subscription.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
    const entitlements = { ...plan, ...configured };
    const modules = entitlements.modules;
    const requiredModule = REPORT_MODULE_ENTITLEMENT[section];
    if (requiredModule && ((requiredModule.flag && entitlements[requiredModule.flag] === false) || (Array.isArray(modules) && modules.every((value) => typeof value === 'string') && !modules.includes(requiredModule.module) && entitlements[requiredModule.flag ?? ''] !== true))) {
      throw new ForbiddenException(`The organization plan does not include ${section} reports`);
    }
    return context;
  }

  async filterOptions(actor: Actor, query: ReportQueryDto) {
    const ctx = await this.context(actor);
    if (ctx.roleKey === 'employee' || (ctx.roleKey !== 'org_admin' && !Object.values(PERMISSION).some((permission) => ctx.permissions.includes(permission)))) {
      throw new ForbiddenException('Missing Reports permission');
    }
    const [departments, designations, earliestEmployee, organization] = await Promise.all([
      this.prisma.department.findMany({ where: { organizationId: ctx.organizationId, isActive: true, deletedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      this.prisma.designation.findMany({ where: { organizationId: ctx.organizationId, isActive: true, deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}) }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      this.prisma.employeeProfile.aggregate({ where: { organizationId: ctx.organizationId, deletedAt: null }, _min: { hireDate: true } }),
      this.prisma.organization.findFirst({ where: { id: ctx.organizationId, deletedAt: null }, select: { settings: true } }),
    ]);
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    const candidateTimeZone = typeof settings.timezone === 'string' ? settings.timezone : 'UTC';
    let timeZone = 'UTC';
    try { new Intl.DateTimeFormat('en', { timeZone: candidateTimeZone }); timeZone = candidateTimeZone; } catch { /* Invalid legacy setting: use UTC. */ }
    const currentYear = new Date().getUTCFullYear();
    const firstYear = Math.min(currentYear, Math.max(currentYear - 30, earliestEmployee._min.hireDate?.getUTCFullYear() ?? currentYear));
    return { years: Array.from({ length: currentYear - firstYear + 1 }, (_, index) => currentYear - index), departments, designations, weekStartsOn: 'monday' as const, timeZone };
  }

  private employeeWhere(organizationId: string, query: ReportQueryDto): Prisma.EmployeeProfileWhereInput {
    return { organizationId, deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}), ...(query.employmentType ? { employmentType: query.employmentType as Prisma.EnumEmploymentTypeFilter['equals'] } : {}) };
  }

  async overview(actor: Actor, query: ReportQueryDto) {
    const ctx = await this.context(actor);
    if (ctx.roleKey === 'employee') throw new ForbiddenException('Use personal reports');
    if (ctx.roleKey !== 'org_admin' && !ctx.permissions.includes('reports.view')) {
      throw new ForbiddenException('Missing reports.view permission');
    }
    const [subscription, organization] = await Promise.all([
      this.prisma.tenantSubscription.findUnique({ where: { organizationId: ctx.organizationId }, include: { plan: { select: { entitlements: true } } } }),
      this.prisma.organization.findFirst({ where: { id: ctx.organizationId, deletedAt: null }, select: { name: true } }),
    ]);
    const catalog = subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
    const snapshot = subscription?.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements) ? subscription.entitlements as Record<string, unknown> : {};
    const entitlements = { ...catalog, ...snapshot };
    const modules = Array.isArray(snapshot.modules) ? snapshot.modules : catalog.modules;
    const available = Object.entries(PERMISSION).filter(([section, permission]) => {
      if (ctx.roleKey !== 'org_admin' && !ctx.permissions.includes(permission) && !(section === 'projects' && ctx.permissions.includes('projects.manage'))) return false;
      if (!Array.isArray(modules) || !modules.every((value) => typeof value === 'string')) return true; // legacy plan without explicit module list
      const required = REPORT_MODULE_ENTITLEMENT[section]!;
      if (required.flag && entitlements[required.flag] === true) return true;
      return modules.includes(required.module) && (!required.flag || entitlements[required.flag] !== false);
    }).map(([section]) => section);
    const results = await Promise.all(available.map(async (section) => [section, await this.section(actor, section, query)] as const));
    return { scope: 'organization', organizationId: ctx.organizationId, organizationName: organization?.name ?? 'Organization', generatedAt: new Date(), range: this.range(query), sections: Object.fromEntries(results) };
  }

  async basicOverview(actor: Actor, query: ReportQueryDto) {
    const ctx = await this.context(actor);
    if (ctx.roleKey === 'employee') throw new ForbiddenException('Use personal reports');
    if (ctx.roleKey !== 'org_admin' && !ctx.permissions.includes('reports.view')) throw new ForbiddenException('Missing reports.view permission');
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId: ctx.organizationId }, include: { plan: { select: { key: true, entitlements: true } } } });
    const catalog = subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
    const snapshot = subscription?.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements) ? subscription.entitlements as Record<string, unknown> : {};
    const modules = Array.isArray(snapshot.modules) ? snapshot.modules : catalog.modules;
    const basicSections = ['workforce', 'attendance', 'leave', 'documents', 'helpdesk', 'onboarding'];
    const moduleBySection: Record<string, string> = { workforce: 'employees', attendance: 'attendance', leave: 'leave', documents: 'documents', helpdesk: 'employee-helpdesk', onboarding: 'onboarding-offboarding' };
    const available = basicSections.filter((section) => {
      if (ctx.roleKey !== 'org_admin' && !ctx.permissions.includes(PERMISSION[section]!)) return false;
      return !Array.isArray(modules) || modules.some((module) => moduleBySection[section] === module || (section === 'helpdesk' && module === 'helpdesk'));
    });
    const results = await Promise.all(available.map(async (section) => [section, await this.section(actor, section, query)] as const));
    const organization = await this.prisma.organization.findFirst({ where: { id: ctx.organizationId, deletedAt: null }, select: { name: true } });
    return { scope: 'organization', organizationId: ctx.organizationId, organizationName: organization?.name ?? 'Organization', generatedAt: new Date(), range: this.range(query), sections: Object.fromEntries(results) };
  }

  private section(actor: Actor, section: string, query: ReportQueryDto) {
    switch (section) {
      case 'workforce': return this.workforce(actor, query);
      case 'attendance': return this.attendance(actor, query);
      case 'leave': return this.leave(actor, query);
      case 'payroll': return this.payroll(actor, query);
      case 'recruitment': return this.recruitment(actor, query);
      case 'documents': return this.documents(actor, query);
      case 'vendors': return this.vendors(actor, query);
      case 'projects': return this.projects(actor, query);
      case 'assets': return this.assets(actor, query);
      case 'helpdesk': return this.helpdesk(actor, query);
      case 'training': return this.training(actor, query);
      case 'onboarding': return this.onboarding(actor, query);
      case 'offboarding': return this.offboarding(actor, query);
      case 'engagement': return this.engagement(actor, query);
      default: throw new BadRequestException('Unknown report section');
    }
  }

  async workforce(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'workforce');
    const { from, to } = this.range(query);
    if (query.status && !['ACTIVE', 'LEAVE_WITHOUT_PAY', 'TERMINATED', 'RESIGNED', 'RETIRED'].includes(query.status)) throw new BadRequestException('Invalid employment status filter');
    const base = { ...this.employeeWhere(organizationId, query), ...(query.status ? { employmentStatus: query.status as Prisma.EnumEmploymentStatusFilter['equals'] } : {}) };
    const tenureBandsQuery = Promise.all((['<1 year', '1-3 years', '3-5 years', '5+ years'] as const).map((_band, index, all) => {
      const asOf = to;
      const lowerYears = [0, 1, 3, 5][index]!;
      const upperYears = [1, 3, 5, Number.POSITIVE_INFINITY][index]!;
      const olderThanLower = new Date(Date.UTC(asOf.getUTCFullYear() - lowerYears, asOf.getUTCMonth(), asOf.getUTCDate()));
      const newerThanUpper = Number.isFinite(upperYears) ? new Date(Date.UTC(asOf.getUTCFullYear() - upperYears, asOf.getUTCMonth(), asOf.getUTCDate())) : undefined;
      const hireDate = index === 0
        ? { gt: olderThanLower, lte: asOf }
        : index === all.length - 1
          ? { lte: newerThanUpper! }
          : { gt: newerThanUpper!, lte: olderThanLower };
      return this.prisma.employeeProfile.count({ where: { ...this.employeeWhere(organizationId, query), employmentStatus: 'ACTIVE', hireDate } });
    }));
    const [active, inactive, joiners, byStatus, byDepartmentIds, byDesignationIds, byType, hireDays, recentJoiners, rows, exits, probationRows, confirmationDueRows, tenureBands] = await Promise.all([
      this.prisma.employeeProfile.count({ where: { ...base, employmentStatus: 'ACTIVE' } }),
      this.prisma.employeeProfile.count({ where: { ...base, employmentStatus: { not: 'ACTIVE' } } }),
      this.prisma.employeeProfile.count({ where: { ...base, hireDate: { gte: from, lte: to } } }),
      this.prisma.employeeProfile.groupBy({ by: ['employmentStatus'], where: base, _count: { _all: true } }),
      this.prisma.employeeProfile.groupBy({ by: ['departmentId'], where: base, _count: { _all: true }, orderBy: { departmentId: 'asc' } }),
      this.prisma.employeeProfile.groupBy({ by: ['designationId'], where: base, _count: { _all: true } }),
      this.prisma.employeeProfile.groupBy({ by: ['employmentType'], where: base, _count: { _all: true } }),
      this.prisma.employeeProfile.groupBy({ by: ['hireDate'], where: { ...base, hireDate: { gte: from, lte: to } }, _count: { _all: true }, orderBy: { hireDate: 'asc' } }),
      this.prisma.employeeProfile.findMany({ where: { ...base, hireDate: { gte: from, lte: to } }, orderBy: [{ hireDate: 'desc' }, { createdAt: 'desc' }], take: 8, select: { employeeId: true, hireDate: true, user: { select: { firstName: true, lastName: true } }, department: { select: { name: true } }, designation: { select: { name: true } } } }),
      this.prisma.employeeProfile.findMany({ where: base, orderBy: [{ employeeId: 'asc' }], skip: (query.page - 1) * query.limit, take: query.limit, select: { employeeId: true, hireDate: true, employmentType: true, employmentStatus: true, user: { select: { firstName: true, lastName: true } }, department: { select: { name: true } }, designation: { select: { name: true } } } }),
      this.prisma.employmentRecord.count({ where: { organizationId, effectiveTo: { gte: from, lte: to }, employeeProfile: { deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) } } }),
      this.prisma.employeeProfile.findMany({ where: { ...this.employeeWhere(organizationId, query), employmentStatus: 'ACTIVE', profileDetails: { is: { probationEndDate: { gte: from, lte: to } } } }, orderBy: [{ profileDetails: { probationEndDate: 'asc' } }, { employeeId: 'asc' }], skip: (query.page - 1) * query.limit, take: query.limit, select: { employeeId: true, hireDate: true, department: { select: { name: true } }, designation: { select: { name: true } }, user: { select: { firstName: true, lastName: true } }, profileDetails: { select: { probationEndDate: true, confirmationDate: true } } } }),
      this.prisma.employeeProfile.findMany({ where: { ...this.employeeWhere(organizationId, query), employmentStatus: 'ACTIVE', profileDetails: { is: { probationEndDate: { gte: from, lte: to }, confirmationDate: null } } }, orderBy: [{ profileDetails: { probationEndDate: 'asc' } }, { employeeId: 'asc' }], skip: (query.page - 1) * query.limit, take: query.limit, select: { employeeId: true, hireDate: true, department: { select: { name: true } }, designation: { select: { name: true } }, user: { select: { firstName: true, lastName: true } }, profileDetails: { select: { probationEndDate: true, confirmationDate: true } } } }),
      tenureBandsQuery,
    ]);
    const departmentIds = byDepartmentIds.flatMap((row) => row.departmentId ? [row.departmentId] : []);
    const designationIds = byDesignationIds.flatMap((row) => row.designationId ? [row.designationId] : []);
    const [departments, designations] = await Promise.all([
      this.prisma.department.findMany({ where: { organizationId, id: { in: departmentIds } }, select: { id: true, name: true } }),
      this.prisma.designation.findMany({ where: { organizationId, id: { in: designationIds } }, select: { id: true, name: true } }),
    ]);
    const monthCounts = new Map<string, number>();
    for (const row of hireDays) { const month = row.hireDate.toISOString().slice(0, 7); monthCounts.set(month, (monthCounts.get(month) ?? 0) + row._count._all); }
    const total = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    const employeeParts = (user: { firstName: string; lastName: string } | null | undefined) => ({ firstName: user?.firstName?.trim() ?? '', lastName: user?.lastName?.trim() ?? '' });
    const directoryRows = rows.map((row) => ({ employeeId: row.employeeId, ...employeeParts(row.user), hireDate: row.hireDate, employmentType: row.employmentType, employmentStatus: row.employmentStatus, department: row.department?.name ?? 'Unassigned', designation: row.designation?.name ?? 'Unassigned' }));
    const joinerRows = recentJoiners.map((row) => ({ employeeId: row.employeeId, ...employeeParts(row.user), hireDate: row.hireDate, department: row.department?.name ?? 'Unassigned', designation: row.designation?.name ?? 'Unassigned' }));
    const currentDate = new Date();
    const mapProbation = (row: (typeof probationRows)[number]) => ({ employeeId: row.employeeId, ...employeeParts(row.user), department: row.department?.name ?? 'Unassigned', designation: row.designation?.name ?? 'Unassigned', hireDate: row.hireDate, probationEndDate: row.profileDetails?.probationEndDate ?? null, confirmationDate: row.profileDetails?.confirmationDate ?? null, probationStatus: row.profileDetails?.confirmationDate ? 'CONFIRMED' : row.profileDetails?.probationEndDate && row.profileDetails.probationEndDate < currentDate ? 'CONFIRMATION PENDING' : 'IN PROBATION' });
    const tenureByBand = tenureBands.map((count, index) => ({ band: ['<1 year', '1-3 years', '3-5 years', '5+ years'][index]!, count }));
    return { total, active, inactive, joiners, recentJoiners: joinerRows, rows: directoryRows, page: query.page, limit: query.limit, exits, probationRows: probationRows.map(mapProbation), confirmationDueRows: confirmationDueRows.map(mapProbation), tenureByBand, byStatus: byStatus.map((r) => ({ status: r.employmentStatus, count: r._count._all })), byDepartment: byDepartmentIds.map((r) => ({ name: departments.find((d) => d.id === r.departmentId)?.name ?? 'Unassigned', count: r._count._all })), byDesignation: byDesignationIds.map((r) => ({ name: designations.find((d) => d.id === r.designationId)?.name ?? 'Unassigned', count: r._count._all })), byEmploymentType: byType.map((r) => ({ type: r.employmentType, count: r._count._all })), joinersByMonth: [...monthCounts].map(([month, count]) => ({ month, count })) };
  }

  async attendance(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'attendance'); const { from, to } = this.range(query);
    if (query.status && !Object.values(AttendanceStatus).includes(query.status as AttendanceStatus) && query.status !== 'INCOMPLETE') throw new BadRequestException('Invalid attendance status filter');
    const [summaries] = await Promise.all([
      this.attendanceSummary?.summarizeRange(organizationId, from.toISOString().slice(0, 10), to.toISOString().slice(0, 10), { departmentId: query.departmentId, designationId: query.designationId }) ?? Promise.resolve([]),
    ]);
    const counts = { PRESENT: 0, LATE: 0, HALF_DAY: 0, EARLY_LEAVE: 0, ABSENT: 0, ON_LEAVE: 0, INCOMPLETE: 0 };
    const departmentCounts = new Map<string, number>();
    const trendByStatus: Array<{ date: string; status: string; count: number }> = [];
    const trend: Array<{ date: string; count: number }> = [];
    const registered: AttendanceReportHistory[] = [];
    let totalProductiveMinutes = 0;
    const selected = (classification: DailyAttendanceClassification) => {
      const visibleStatus = classification.status === 'APPROVED_LEAVE' ? 'ON_LEAVE' : classification.attendanceStatus ?? classification.status;
      return classification.eligible && classification.status !== 'FUTURE' && (!query.status || visibleStatus === query.status || (query.status === 'PRESENT' && classification.status === 'PRESENT'));
    };
    for (const item of summaries) {
      const daily = { PRESENT: 0, LATE: 0, HALF_DAY: 0, EARLY_LEAVE: 0, ABSENT: 0, ON_LEAVE: 0, INCOMPLETE: 0 };
      const dailyByStatus = new Map<string, number>();
      for (const classification of item.classifications.filter(selected)) {
        const bucket = classification.status === 'APPROVED_LEAVE' ? 'ON_LEAVE' : classification.status === 'INCOMPLETE' ? 'INCOMPLETE' : classification.status === 'ABSENT' ? 'ABSENT' : classification.status === 'LATE' ? 'LATE' : classification.status === 'HALF_DAY' ? 'HALF_DAY' : classification.status === 'EARLY_LEAVE' ? 'EARLY_LEAVE' : 'PRESENT';
        totalProductiveMinutes += classification.productiveMinutes ?? 0;
        daily[bucket] += 1;
        const detailStatus = bucket === 'ON_LEAVE' ? 'ON_LEAVE' : classification.attendanceStatus ?? bucket;
        dailyByStatus.set(detailStatus, (dailyByStatus.get(detailStatus) ?? 0) + 1);
        registered.push({ date: new Date(`${item.date}T00:00:00.000Z`), status: detailStatus, lateMinutes: classification.lateMinutes ?? 0, checkInAt: classification.checkInAt ?? null, checkOutAt: classification.checkOutAt ?? null, invalidRecord: classification.invalidRecord, actualWorkMinutes: classification.productiveMinutes, employeeId: classification.employeeId ?? '', firstName: classification.firstName?.trim() ?? '', lastName: classification.lastName?.trim() ?? '', department: classification.departmentName ?? 'Unassigned', designation: classification.designationName ?? 'Unassigned' });
      }
      for (const [status, count] of Object.entries(dailyByStatus)) if (count) trendByStatus.push({ date: item.date, status, count });
      for (const [status, count] of Object.entries(daily)) counts[status as keyof typeof counts] += count;
      trend.push({ date: item.date, count: Object.values(daily).reduce((sum, count) => sum + count, 0) });
      for (const classification of item.classifications.filter(selected)) {
        const department = classification.departmentName ?? 'Unassigned'; departmentCounts.set(department, (departmentCounts.get(department) ?? 0) + 1);
      }
    }
    const dailyRegister = registered.sort((a, b) => b.date.getTime() - a.date.getTime());
    const page = query.page ?? 1; const limit = query.limit ?? 25;
    const history = dailyRegister.slice((page - 1) * limit, page * limit);
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const present = counts.PRESENT;
    const byStatus = Object.entries(counts).map(([status, count]) => ({ status, count }));
    return { totalRecords: total, present, absent: counts.ABSENT, late: counts.LATE, halfDay: counts.HALF_DAY, earlyLeave: counts.EARLY_LEAVE, incomplete: counts.INCOMPLETE, invalidRecords: summaries.reduce((sum, item) => sum + item.summary.invalidRecords, 0), totalProductiveMinutes, attendancePercent: total ? Math.round(((present + counts.LATE + counts.HALF_DAY + counts.EARLY_LEAVE) / total) * 100) : 0, byStatus, byDepartment: [...departmentCounts].map(([department, count]) => ({ department, count })), trend, trendByStatus, history, page, limit };
  }

  async leave(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'leave'); const { from, to } = this.range(query);
    if (query.status && !['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(query.status)) throw new BadRequestException('Invalid leave status filter');
    const where: Prisma.LeaveApplicationWhereInput = { organizationId, startDate: { gte: from, lte: to }, employeeProfile: { deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) }, ...(query.status ? { status: query.status as Prisma.EnumLeaveStatusFilter['equals'] } : {}) };
    const [byStatus, byType, balances, departmentRows, recentApplications, organization, monthlyByType] = await Promise.all([
      this.prisma.leaveApplication.groupBy({ by: ['status'], where, _count: { _all: true }, _sum: { daysRequested: true } }),
      this.prisma.leaveApplication.groupBy({ by: ['leaveTypeId'], where, _count: { _all: true }, _sum: { daysRequested: true } }),
      this.leaveService ? this.leaveService.calculateBalanceSummaryForReport(organizationId, { departmentId: query.departmentId, designationId: query.designationId }) : this.prisma.leaveBalance.aggregate({ where: { organizationId, employeeProfile: { deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) } }, _sum: { availableDays: true, usedDays: true } }),
      this.prisma.$queryRaw<Array<{ department: string; count: bigint; days: Prisma.Decimal }>>(Prisma.sql`
        SELECT COALESCE(dep."name", 'Unassigned') AS department, COUNT(*)::bigint AS count, COALESCE(SUM(la."daysRequested"), 0)::decimal AS days
        FROM "LeaveApplication" la JOIN "EmployeeProfile" ep ON ep."id" = la."employeeProfileId" AND ep."organizationId" = la."organizationId"
        LEFT JOIN "Department" dep ON dep."id" = ep."departmentId" AND dep."organizationId" = ep."organizationId"
        WHERE la."organizationId" = ${organizationId} AND la."startDate" >= ${from} AND la."startDate" <= ${to} AND ep."deletedAt" IS NULL
        ${query.departmentId ? Prisma.sql`AND ep."departmentId" = ${query.departmentId}` : Prisma.empty}
        ${query.designationId ? Prisma.sql`AND ep."designationId" = ${query.designationId}` : Prisma.empty}
        ${query.status ? Prisma.sql`AND la."status"::text = ${query.status}` : Prisma.empty}
        GROUP BY dep."name" ORDER BY department`),
      this.prisma.leaveApplication.findMany({ where, orderBy: { createdAt: 'desc' }, take: 8, select: { status: true, startDate: true, endDate: true, daysRequested: true, createdAt: true, leaveType: { select: { name: true } }, employeeProfile: { select: { employeeId: true, department: { select: { name: true } }, designation: { select: { name: true } }, user: { select: { firstName: true, lastName: true } } } } } }),
      this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } }),
      this.prisma.leaveApplication.groupBy({ by: ['startDate', 'leaveTypeId'], where, _count: { _all: true }, _sum: { daysRequested: true }, orderBy: { startDate: 'asc' } }),
    ]);
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings)
      ? organization.settings as Record<string, unknown> : {};
    const configuredTimeZone = typeof settings.timezone === 'string' ? settings.timezone : 'UTC';
    let timeZone = 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone: configuredTimeZone }); timeZone = configuredTimeZone; } catch { /* invalid legacy setting: use UTC */ }
    const localDateParts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const localDateText = `${localDateParts.find((part) => part.type === 'year')?.value}-${localDateParts.find((part) => part.type === 'month')?.value}-${localDateParts.find((part) => part.type === 'day')?.value}`;
    const localDate = new Date(`${localDateText}T00:00:00.000Z`);
    const employeesOnApprovedLeave = await this.prisma.leaveApplication.findMany({
      where: { organizationId, status: 'APPROVED', startDate: { lte: localDate }, endDate: { gte: localDate }, employeeProfile: { deletedAt: null } },
      distinct: ['employeeProfileId'], select: { employeeProfileId: true },
    });
    const total = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    const leaveTypeIds = [...new Set([...byType.map((r) => r.leaveTypeId), ...monthlyByType.map((r) => r.leaveTypeId)])];
    const types = await this.prisma.leaveType.findMany({ where: { organizationId, id: { in: leaveTypeIds } }, select: { id: true, name: true } });
    return { total, onLeaveToday: employeesOnApprovedLeave.length, byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all, days: r._sum.daysRequested })), byType: byType.map((r) => ({ type: types.find((t) => t.id === r.leaveTypeId)?.name ?? 'Unknown', count: r._count._all, days: r._sum.daysRequested })), byMonthAndType: monthlyByType.map((r) => ({ month: r.startDate.toISOString().slice(0, 7), type: types.find((t) => t.id === r.leaveTypeId)?.name ?? 'Unknown', count: r._count._all, days: r._sum.daysRequested })), byDepartment: departmentRows.map((r) => ({ department: r.department, count: Number(r.count), days: r.days })), recentApplications: recentApplications.map(({ employeeProfile, leaveType, ...row }) => ({ ...row, leaveType: leaveType.name, employeeId: employeeProfile.employeeId, firstName: employeeProfile.user.firstName, lastName: employeeProfile.user.lastName, department: employeeProfile.department?.name ?? 'Unassigned', designation: employeeProfile.designation?.name ?? 'Unassigned' })), balanceSummary: this.leaveService ? balances : (balances as any)._sum };
  }

  async payroll(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'payroll'); const { from, to } = this.range(query);
    if (query.status && !['DRAFT', 'CALCULATED', 'REVIEWED', 'APPROVED', 'FINALIZED'].includes(query.status)) throw new BadRequestException('Invalid payroll status filter');
    const periodFilter: Prisma.PayrollPeriodWhereInput = { organizationId, startDate: { gte: from, lte: to }, ...(query.status ? { status: query.status as Prisma.EnumPayrollPeriodStatusFilter['equals'] } : {}) };
    const recordFilter: Prisma.PayrollRecordWhereInput = { organizationId, payrollPeriod: { startDate: { gte: from, lte: to }, status: 'FINALIZED' }, employeeProfile: { deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) } };
    const [periods, currencyTotals, monthly, departmentTotals, reportRows] = await Promise.all([
      this.prisma.payrollPeriod.groupBy({ by: ['status'], where: periodFilter, _count: { _all: true } }),
      this.prisma.payrollRecord.groupBy({ by: ['currency'], where: recordFilter, _sum: { grossEarnings: true, totalDeductions: true, netPay: true }, _count: { _all: true } }),
      this.prisma.payrollRecord.groupBy({ by: ['payrollPeriodId', 'currency'], where: recordFilter, _sum: { grossEarnings: true, netPay: true }, _count: { _all: true } }),
      this.prisma.$queryRaw<Array<{ department: string; currency: string; count: bigint; grossEarnings: Prisma.Decimal; deductions: Prisma.Decimal; netPay: Prisma.Decimal }>>(Prisma.sql`
        SELECT COALESCE(dep."name", 'Unassigned') AS department, COUNT(pr."id")::bigint AS count,
          COALESCE(SUM(pr."grossEarnings"), 0)::decimal AS "grossEarnings", COALESCE(SUM(pr."totalDeductions"), 0)::decimal AS deductions,
          COALESCE(SUM(pr."netPay"), 0)::decimal AS "netPay", pr."currency"
        FROM "PayrollRecord" pr JOIN "PayrollPeriod" pp ON pp."id" = pr."payrollPeriodId" AND pp."organizationId" = pr."organizationId"
        JOIN "EmployeeProfile" ep ON ep."id" = pr."employeeProfileId" AND ep."organizationId" = pr."organizationId"
        LEFT JOIN "Department" dep ON dep."id" = ep."departmentId" AND dep."organizationId" = ep."organizationId"
        WHERE pr."organizationId" = ${organizationId} AND ep."deletedAt" IS NULL AND pp."status" = 'FINALIZED'
          AND pp."startDate" >= ${from} AND pp."startDate" <= ${to}
        ${query.departmentId ? Prisma.sql`AND ep."departmentId" = ${query.departmentId}` : Prisma.empty}
        ${query.designationId ? Prisma.sql`AND ep."designationId" = ${query.designationId}` : Prisma.empty}
        GROUP BY dep."name", pr."currency" ORDER BY department, pr."currency"`),
      this.prisma.payrollRecord.findMany({ where: recordFilter, orderBy: [{ payrollPeriod: { startDate: 'desc' } }, { employeeProfile: { employeeId: 'asc' } }], skip: (query.page - 1) * query.limit, take: query.limit, select: { currency: true, monthlyBaseSalary: true, grossEarnings: true, totalDeductions: true, netPay: true, unpaidDays: true, payrollPeriod: { select: { startDate: true, endDate: true } }, employeeProfile: { select: { employeeId: true, user: { select: { firstName: true, lastName: true } }, department: { select: { name: true } }, designation: { select: { name: true } } } } } }),
    ]);
    const periodRows = await this.prisma.payrollPeriod.findMany({ where: { id: { in: monthly.map((r) => r.payrollPeriodId) } }, select: { id: true, startDate: true } });
    const byCurrency = currencyTotals.map((row) => ({ currency: row.currency, processedRecords: row._count._all, grossEarnings: row._sum.grossEarnings, deductions: row._sum.totalDeductions, netPay: row._sum.netPay }));
    const totals = { processedRecords: currencyTotals.reduce((sum, row) => sum + row._count._all, 0), byCurrency, ...(byCurrency.length === 1 ? byCurrency[0] : {}) };
    const rows = reportRows.map(({ employeeProfile, payrollPeriod, totalDeductions, ...record }) => ({ employeeId: employeeProfile.employeeId, firstName: employeeProfile.user.firstName, lastName: employeeProfile.user.lastName, department: employeeProfile.department?.name ?? 'Unassigned', designation: employeeProfile.designation?.name ?? 'Unassigned', periodStart: payrollPeriod.startDate, periodEnd: payrollPeriod.endDate, ...record, deductions: totalDeductions }));
    return { totals, totalRecords: totals.processedRecords, rows, page: query.page, limit: query.limit, byStatus: periods.map((r) => ({ status: r.status, count: r._count._all })), byMonth: monthly.map((r) => ({ month: periodRows.find((p) => p.id === r.payrollPeriodId)?.startDate.toISOString().slice(0, 7) ?? 'Unknown', currency: r.currency, count: r._count._all, grossEarnings: r._sum.grossEarnings, netPay: r._sum.netPay })), byDepartment: departmentTotals.map((r) => ({ ...r, count: Number(r.count) })), note: 'Only finalized payroll totals are included; amounts are kept separate by currency.' };
  }

  async recruitment(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'recruitment'); const { from, to } = await this.timestampRange(organizationId, query);
    const jobDimensions: Prisma.JobOpeningWhereInput = { organizationId, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) };
    const applicationWhere: Prisma.JobApplicationWhereInput = { organizationId, appliedAt: { gte: from, lte: to }, jobOpening: { is: jobDimensions } };
    const [openJobs, openPositions, closedJobs, stages, interviews, jobsByStatus, applicationDates, applicationRows] = await Promise.all([
      this.prisma.jobOpening.count({ where: { ...jobDimensions, isArchived: false, status: { in: ['OPEN', 'ACTIVE', 'PUBLISHED'] }, createdAt: { gte: from, lte: to } } }),
      this.prisma.jobOpening.count({ where: { ...jobDimensions, isArchived: false, status: { in: ['OPEN', 'ACTIVE', 'PUBLISHED'] } } }),
      this.prisma.jobOpening.count({ where: { ...jobDimensions, OR: [{ isArchived: true }, { status: { in: ['CLOSED', 'CANCELLED'] } }], createdAt: { gte: from, lte: to } } }),
      this.prisma.jobApplication.groupBy({ by: ['stage'], where: applicationWhere, _count: { _all: true } }),
      this.prisma.interview.count({ where: { organizationId, createdAt: { gte: from, lte: to }, ...(query.departmentId || query.designationId ? { jobOpening: { is: jobDimensions } } : {}) } }),
      this.prisma.jobOpening.groupBy({ by: ['status'], where: { ...jobDimensions, isArchived: false, createdAt: { gte: from, lte: to } }, _count: { _all: true } }),
      this.prisma.jobApplication.groupBy({ by: ['appliedAt'], where: applicationWhere, _count: { _all: true }, orderBy: { appliedAt: 'asc' } }),
      this.prisma.jobApplication.findMany({ where: applicationWhere, orderBy: { appliedAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit, select: { referenceNumber: true, stage: true, appliedAt: true, source: true, jobOpening: { select: { title: true } } } }),
    ]);
    const applicants = stages.reduce((sum, row) => sum + row._count._all, 0);
    const applicationMonths = new Map<string, number>();
    for (const row of applicationDates) { const month = row.appliedAt.toISOString().slice(0, 7); applicationMonths.set(month, (applicationMonths.get(month) ?? 0) + row._count._all); }
    return { openJobs, openPositions, closedJobs, applicants, interviews, applicationRows, hiringActivity: { openJobs, openPositions, closedJobs, applicants, interviews }, applicationsByStage: stages.map((r) => ({ stage: r.stage, count: r._count._all })), jobsByStatus: jobsByStatus.map((row) => ({ status: row.status, count: row._count._all })), applicationsByMonth: [...applicationMonths].map(([month, count]) => ({ month, count })) };
  }

  async documents(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'documents');
    const grouped = await this.prisma.$queryRaw<Array<{ status: string; count: bigint }>>(Prisma.sql`
      SELECT v."status"::text AS status, COUNT(*)::bigint AS count
      FROM "EmployeeDocument" d JOIN "EmployeeProfile" ep ON ep."id" = d."employeeProfileId" AND ep."organizationId" = d."organizationId" AND ep."deletedAt" IS NULL
      JOIN "DocumentVersion" v ON v."employeeDocumentId" = d."id" AND v."organizationId" = d."organizationId" AND v."version" = d."currentVersionNumber"
      WHERE d."organizationId" = ${organizationId}
      ${query.departmentId ? Prisma.sql`AND ep."departmentId" = ${query.departmentId}` : Prisma.empty}
      ${query.designationId ? Prisma.sql`AND ep."designationId" = ${query.designationId}` : Prisma.empty}
      ${query.status ? Prisma.sql`AND v."status"::text = ${query.status}` : Prisma.empty}
      GROUP BY v."status"`);
    const byStatus = grouped.map((r) => ({ status: r.status, count: Number(r.count) }));
    const completionRows = await this.prisma.$queryRaw<Array<{ required: bigint; approved: bigint; pending: bigint; rejected: bigint; missing: bigint }>>(Prisma.sql`
      WITH required_items AS (
        SELECT ep."id" AS employee_id, dt."id" AS type_id
        FROM "EmployeeProfile" ep
        JOIN "DocumentRequirement" dr ON dr."organizationId" = ep."organizationId" AND dr."isRequired" = TRUE
          AND (dr."departmentId" IS NULL OR dr."departmentId" = ep."departmentId")
          AND (dr."designationId" IS NULL OR dr."designationId" = ep."designationId")
          AND (dr."employmentType" IS NULL OR dr."employmentType"::text = ep."employmentType"::text)
          AND (dr."onboardingStage" IS NULL OR dr."onboardingStage" = 'onboarding')
        JOIN "DocumentType" dt ON dt."id" = dr."documentTypeId" AND dt."organizationId" = dr."organizationId" AND dt."isActive" = TRUE
        WHERE ep."organizationId" = ${organizationId} AND ep."deletedAt" IS NULL
          ${query.departmentId ? Prisma.sql`AND ep."departmentId" = ${query.departmentId}` : Prisma.empty}
          ${query.designationId ? Prisma.sql`AND ep."designationId" = ${query.designationId}` : Prisma.empty}
      ), current_status AS (
        SELECT r.employee_id, r.type_id, v."status"::text AS status, v."expiryDate" FROM required_items r
        LEFT JOIN "EmployeeDocument" d ON d."organizationId" = ${organizationId} AND d."employeeProfileId" = r.employee_id AND d."documentTypeId" = r.type_id
        LEFT JOIN "DocumentVersion" v ON v."employeeDocumentId" = d."id" AND v."organizationId" = d."organizationId" AND v."version" = d."currentVersionNumber"
      )
      SELECT COUNT(*)::bigint AS required,
        COUNT(*) FILTER (WHERE status = 'APPROVED' AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE))::bigint AS approved,
        COUNT(*) FILTER (WHERE status IN ('SUBMITTED', 'UNDER_REVIEW'))::bigint AS pending,
        COUNT(*) FILTER (WHERE status IN ('REJECTED', 'RESUBMISSION_REQUIRED', 'EXPIRED') OR (status = 'APPROVED' AND "expiryDate" < CURRENT_DATE))::bigint AS rejected,
        COUNT(*) FILTER (WHERE status IS NULL)::bigint AS missing
      FROM current_status`);
    const departmentCompletion = await this.prisma.$queryRaw<Array<{ department: string; required: bigint; approved: bigint; incompleteEmployees: bigint }>>(Prisma.sql`
      WITH required_items AS (
        SELECT ep."id" AS employee_id, ep."departmentId" AS department_id, dt."id" AS type_id
        FROM "EmployeeProfile" ep JOIN "DocumentRequirement" dr ON dr."organizationId" = ep."organizationId" AND dr."isRequired" = TRUE
          AND (dr."departmentId" IS NULL OR dr."departmentId" = ep."departmentId") AND (dr."designationId" IS NULL OR dr."designationId" = ep."designationId")
          AND (dr."employmentType" IS NULL OR dr."employmentType"::text = ep."employmentType"::text) AND (dr."onboardingStage" IS NULL OR dr."onboardingStage" = 'onboarding')
        JOIN "DocumentType" dt ON dt."id" = dr."documentTypeId" AND dt."organizationId" = dr."organizationId" AND dt."isActive" = TRUE
        WHERE ep."organizationId" = ${organizationId} AND ep."deletedAt" IS NULL
          ${query.departmentId ? Prisma.sql`AND ep."departmentId" = ${query.departmentId}` : Prisma.empty}
          ${query.designationId ? Prisma.sql`AND ep."designationId" = ${query.designationId}` : Prisma.empty}
      ), current_status AS (
        SELECT r.employee_id, r.department_id, v."status"::text AS status, v."expiryDate" FROM required_items r
        LEFT JOIN "EmployeeDocument" d ON d."organizationId" = ${organizationId} AND d."employeeProfileId" = r.employee_id AND d."documentTypeId" = r.type_id
        LEFT JOIN "DocumentVersion" v ON v."employeeDocumentId" = d."id" AND v."organizationId" = d."organizationId" AND v."version" = d."currentVersionNumber"
      )
      SELECT COALESCE(dep."name", 'Unassigned') AS department, COUNT(*)::bigint AS required,
        COUNT(*) FILTER (WHERE cs.status = 'APPROVED' AND (cs."expiryDate" IS NULL OR cs."expiryDate" >= CURRENT_DATE))::bigint AS approved,
        COUNT(DISTINCT cs.employee_id) FILTER (WHERE cs.status IS DISTINCT FROM 'APPROVED' OR cs."expiryDate" < CURRENT_DATE)::bigint AS "incompleteEmployees"
      FROM current_status cs LEFT JOIN "Department" dep ON dep."id" = cs.department_id AND dep."organizationId" = ${organizationId}
      GROUP BY dep."name" ORDER BY department`);
    const summary = completionRows[0] ?? { required: 0n, approved: 0n, pending: 0n, rejected: 0n, missing: 0n };
    const required = Number(summary.required); const approved = Number(summary.approved);
    return { requiredItems: required, currentVersionsByStatus: byStatus, completion: { hasRequirements: required > 0, required, approved, pending: Number(summary.pending), rejected: Number(summary.rejected), missing: Number(summary.missing), percent: required ? Math.floor((approved / required) * 100) : 0, incompleteEmployees: Number(departmentCompletion.reduce((sum, row) => sum + Number(row.incompleteEmployees), 0)) }, byDepartment: departmentCompletion.map((row) => ({ department: row.department, required: Number(row.required), approved: Number(row.approved), incompleteEmployees: Number(row.incompleteEmployees), percent: Number(row.required) ? Math.floor((Number(row.approved) / Number(row.required)) * 100) : 0 })), contentsExposed: false };
  }

  async vendors(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'vendors');
    if (query.status && !['ACTIVE', 'PENDING', 'ON_HOLD', 'INACTIVE'].includes(query.status)) throw new BadRequestException('Invalid vendor status filter');
    const where: Prisma.VendorWhereInput = { organizationId, archivedAt: null, ...(query.status ? { status: query.status as Prisma.EnumVendorStatusFilter['equals'] } : {}) };
    const { from, to } = await this.timestampRange(organizationId, query);
    const purchaseWhere: Prisma.VendorPurchaseWhereInput = { organizationId, status: 'VALID', purchaseDate: { gte: from, lte: to } };
    const [byStatus, byCategory, rows, created, purchaseGroups] = await Promise.all([
      this.prisma.vendor.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.vendor.groupBy({ by: ['category'], where, _count: { _all: true }, orderBy: { category: 'asc' } }),
      this.prisma.vendor.findMany({ where: { ...where, createdAt: { gte: from, lte: to } }, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit, select: { vendorCode: true, vendorName: true, category: true, status: true, createdAt: true } }),
      this.prisma.vendor.groupBy({ by: ['createdAt'], where: { ...where, createdAt: { gte: from, lte: to } }, _count: { _all: true }, orderBy: { createdAt: 'asc' } }),
      this.prisma.vendorPurchase.groupBy({ by: ['vendorId'], where: purchaseWhere, _sum: { totalAmount: true }, _count: { _all: true } }),
    ]);
    const trends = new Map<string, number>(); for (const row of created) { const month = row.createdAt.toISOString().slice(0, 7); trends.set(month, (trends.get(month) ?? 0) + row._count._all); }
    const total = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    const purchaseCount = purchaseGroups.reduce((sum, row) => sum + row._count._all, 0);
    const purchaseTotal = purchaseGroups.reduce((sum, row) => sum + Number(row._sum.totalAmount ?? 0), 0);
    const purchaseVendors = await this.prisma.vendor.findMany({ where: { organizationId, id: { in: purchaseGroups.map((row) => row.vendorId) } }, select: { id: true, vendorName: true } });
    return { total, byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })), byCategory: byCategory.map((r) => ({ category: r.category, count: r._count._all })), rows, page: query.page, limit: query.limit, trend: [...trends].map(([month, count]) => ({ month, count })), purchases: { count: purchaseCount, totalAmount: purchaseTotal }, purchasesByVendor: purchaseGroups.map((row) => ({ vendor: purchaseVendors.find((vendor) => vendor.id === row.vendorId)?.vendorName ?? 'Unknown vendor', purchaseCount: row._count._all, totalAmount: row._sum.totalAmount })), note: 'Vendor records and valid vendor purchases only. Sales revenue and a formal invoice register are not tracked.' };
  }

  async projects(actor: Actor, query: ReportQueryDto) {
    const ctx = await this.authorize(actor, 'projects'); const { from, to } = await this.timestampRange(ctx.organizationId, query);
    const manage = ctx.roleKey === 'org_admin' || ctx.permissions.includes('projects.manage');
    const projectWhere: Prisma.ProjectWhereInput = { organizationId: ctx.organizationId, archivedAt: null, ...(manage ? {} : { members: { some: { userId: actor.sub } } }) };
    const taskWhere: Prisma.ProjectTaskWhereInput = { organizationId: ctx.organizationId, project: { is: projectWhere }, createdAt: { gte: from, lte: to }, ...(query.status ? { status: query.status as never } : {}), ...(!manage ? { assignees: { some: { userId: actor.sub } } } : {}) };
    const overdueWhere = { ...taskWhere, dueDate: { lt: new Date() }, status: { not: 'COMPLETED' } } satisfies Prisma.ProjectTaskWhereInput;
    const [byStatus, taskStatuses, rows, overdue, overdueRows] = await Promise.all([
      this.prisma.project.groupBy({ by: ['status'], where: projectWhere, _count: { _all: true } }),
      this.prisma.projectTask.groupBy({ by: ['status'], where: taskWhere, _count: { _all: true } }),
      this.prisma.projectTask.findMany({ where: taskWhere, orderBy: { updatedAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit, select: { title: true, status: true, priority: true, createdAt: true, dueDate: true, project: { select: { name: true } }, assignees: { take: 3, select: { user: { select: { firstName: true, lastName: true } } } } } }),
      this.prisma.projectTask.count({ where: overdueWhere }),
      this.prisma.projectTask.findMany({ where: overdueWhere, orderBy: { dueDate: 'asc' }, skip: (query.page - 1) * query.limit, take: query.limit, select: { title: true, status: true, priority: true, createdAt: true, dueDate: true, project: { select: { name: true } }, assignees: { take: 3, select: { user: { select: { firstName: true, lastName: true } } } } } }),
    ]);
    const projects = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    const tasks = taskStatuses.reduce((sum, row) => sum + row._count._all, 0);
    const completed = taskStatuses.find((r) => r.status === 'COMPLETED')?._count._all ?? 0;
    return { projects, byProjectStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })), tasks, completedTasks: completed, overdueTasks: overdue, completionRate: tasks ? Math.round(100 * completed / tasks) : 0, byTaskStatus: taskStatuses.map((r) => ({ status: r.status, count: r._count._all })), rows, overdueRows, page: query.page, limit: query.limit, note: manage ? undefined : 'Project and task rows are limited to projects where you are a member and tasks assigned to you.' };
  }

  async assets(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'assets'); const { from, to } = await this.timestampRange(organizationId, query);
    const where: Prisma.HrAssetWhereInput = { organizationId, ...(query.status ? { status: query.status } : {}) };
    const assignmentWhere: Prisma.HrAssetAssignmentWhereInput = {
      organizationId,
      assignedAt: { gte: from, lte: to },
      employeeProfile: { deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) },
      ...(query.status ? { status: query.status } : {}),
    };
    const [byStatus, byCategory, rows, assignments, historyRows, activeAssignments] = await Promise.all([
      this.prisma.hrAsset.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.hrAsset.groupBy({ by: ['category'], where, _count: { _all: true }, orderBy: { category: 'asc' } }),
      this.prisma.hrAsset.findMany({ where: { ...where, createdAt: { gte: from, lte: to } }, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit, select: { name: true, tagNumber: true, category: true, status: true, createdAt: true, assignments: { where: { returnedAt: null }, take: 1, select: { assignedAt: true, employeeProfile: { select: { employeeId: true, user: { select: { firstName: true, lastName: true } } } } } } } }),
      this.prisma.hrAssetAssignment.groupBy({ by: ['status'], where: assignmentWhere, _count: { _all: true } }),
      this.prisma.hrAssetAssignment.findMany({ where: assignmentWhere, orderBy: [{ assignedAt: 'desc' }], skip: (query.page - 1) * query.limit, take: query.limit, select: { status: true, assignedAt: true, returnedAt: true, conditionAtAssignment: true, conditionAtReturn: true, asset: { select: { name: true, tagNumber: true, category: true } }, employeeProfile: { select: { employeeId: true, user: { select: { firstName: true, lastName: true } }, department: { select: { name: true } }, designation: { select: { name: true } } } } } }),
      this.prisma.hrAssetAssignment.findMany({ where: { ...assignmentWhere, returnedAt: null }, orderBy: [{ assignedAt: 'desc' }], skip: (query.page - 1) * query.limit, take: query.limit, select: { status: true, assignedAt: true, returnedAt: true, conditionAtAssignment: true, conditionAtReturn: true, asset: { select: { name: true, tagNumber: true, category: true } }, employeeProfile: { select: { employeeId: true, user: { select: { firstName: true, lastName: true } }, department: { select: { name: true } }, designation: { select: { name: true } } } } } }),
    ]);
    const total = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    const mapAssignment = ({ employeeProfile, asset, ...assignment }: (typeof historyRows)[number]) => ({ ...assignment, assetName: asset.name, tagNumber: asset.tagNumber, category: asset.category, employeeId: employeeProfile.employeeId, firstName: employeeProfile.user.firstName, lastName: employeeProfile.user.lastName, department: employeeProfile.department?.name ?? 'Unassigned', designation: employeeProfile.designation?.name ?? 'Unassigned' });
    return { total, byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })), byCategory: byCategory.map((r) => ({ category: r.category, count: r._count._all })), assignmentsByStatus: assignments.map((r) => ({ status: r.status, count: r._count._all })), activeAssignments: activeAssignments.map(mapAssignment), historyRows: historyRows.map(mapAssignment), rows, page: query.page, limit: query.limit };
  }

  async helpdesk(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'helpdesk'); const { from, to } = await this.timestampRange(organizationId, query);
    const where: Prisma.SupportTicketWhereInput = { organizationId, createdAt: { gte: from, lte: to }, ...(query.status ? { status: query.status } : {}), ...(query.priority ? { priority: query.priority } : {}), ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { employeeProfile: { designationId: query.designationId, deletedAt: null } } : {}) };
    const [byStatus, byPriority, byCategory, rows, resolution, createdDates] = await Promise.all([
      this.prisma.supportTicket.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.supportTicket.groupBy({ by: ['priority'], where, _count: { _all: true } }), this.prisma.supportTicket.groupBy({ by: ['category'], where, _count: { _all: true } }),
      this.prisma.supportTicket.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit, select: { subject: true, category: true, priority: true, status: true, createdAt: true, resolvedAt: true, department: { select: { name: true } }, employeeProfile: { select: { employeeId: true, user: { select: { firstName: true, lastName: true } } } } } }),
      this.prisma.$queryRaw<Array<{ averageHours: number | null }>>(Prisma.sql`
        SELECT AVG(EXTRACT(EPOCH FROM (st."resolvedAt" - st."createdAt")) / 3600)::float8 AS "averageHours"
        FROM "SupportTicket" st JOIN "EmployeeProfile" ep ON ep."id" = st."employeeProfileId" AND ep."organizationId" = st."organizationId" AND ep."deletedAt" IS NULL
        WHERE st."organizationId" = ${organizationId} AND st."createdAt" >= ${from} AND st."createdAt" <= ${to}
          AND st."resolvedAt" IS NOT NULL ${query.departmentId ? Prisma.sql`AND st."departmentId" = ${query.departmentId}` : Prisma.empty}
          ${query.designationId ? Prisma.sql`AND ep."designationId" = ${query.designationId}` : Prisma.empty}
          ${query.status ? Prisma.sql`AND st."status" = ${query.status}` : Prisma.empty}
          ${query.priority ? Prisma.sql`AND st."priority" = ${query.priority}` : Prisma.empty}`),
      this.prisma.supportTicket.groupBy({ by: ['createdAt'], where, _count: { _all: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    const total = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    const averageResolutionHours = resolution[0]?.averageHours == null ? null : Math.round(resolution[0].averageHours * 10) / 10;
    const ticketMonths = new Map<string, number>();
    for (const row of createdDates) { const month = row.createdAt.toISOString().slice(0, 7); ticketMonths.set(month, (ticketMonths.get(month) ?? 0) + row._count._all); }
    return { total, byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })), byPriority: byPriority.map((r) => ({ priority: r.priority, count: r._count._all })), byCategory: byCategory.map((r) => ({ category: r.category, count: r._count._all })), averageResolutionHours, createdByMonth: [...ticketMonths].map(([month, count]) => ({ month, count })), rows, page: query.page, limit: query.limit, note: 'Average resolution time is the database average of resolved tickets in the selected period.' };
  }

  async training(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'training'); const { from, to } = await this.timestampRange(organizationId, query);
    const where: Prisma.TrainingEnrollmentWhereInput = { organizationId, createdAt: { gte: from, lte: to }, ...(query.status ? { status: query.status } : {}), employeeProfile: { deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) } };
    const [programs, activePrograms, byStatus, rows, byDepartment] = await Promise.all([
      this.prisma.trainingProgram.count({ where: { organizationId, archivedAt: null } }), this.prisma.trainingProgram.count({ where: { organizationId, archivedAt: null, isPublished: true } }),
      this.prisma.trainingEnrollment.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.trainingEnrollment.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit, select: { status: true, createdAt: true, startedAt: true, completedAt: true, program: { select: { title: true, category: true } }, employeeProfile: { select: { employeeId: true, department: { select: { name: true } }, user: { select: { firstName: true, lastName: true } } } } } }),
      this.prisma.trainingEnrollment.groupBy({ by: ['employeeProfileId'], where, _count: { _all: true } }),
    ]);
    const totalEnrollments = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    const completed = byStatus.filter((r) => r.status.toUpperCase() === 'COMPLETED').reduce((n, r) => n + r._count._all, 0);
    const departmentIds = byDepartment.map((r) => r.employeeProfileId);
    const employeeDepartments = await this.prisma.employeeProfile.findMany({ where: { organizationId, id: { in: departmentIds } }, select: { id: true, department: { select: { name: true } } } });
    const departments = new Map<string, number>(); for (const e of employeeDepartments) { const d = e.department?.name ?? 'Unassigned'; departments.set(d, (departments.get(d) ?? 0) + 1); }
    const completionRate = totalEnrollments ? Math.round(100 * completed / totalEnrollments) : 0;
    return { programs, activePrograms, totalEnrollments, completed, completionRate, trainingSummary: { programs, activePrograms, totalEnrollments, completed, completionRate }, byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })), byDepartment: [...departments].map(([department, employees]) => ({ department, employees })), rows, page: query.page, limit: query.limit };
  }

  async onboarding(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'onboarding'); const { from, to } = this.range(query);
    const where: Prisma.EmployeeLifecycleCaseWhereInput = { organizationId, type: 'ONBOARDING', effectiveDate: { gte: from, lte: to }, employeeProfile: { deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) }, status: query.status ? query.status as never : { not: 'CANCELLED' } };
    const [byStatus, rows, pendingTasks, taskTotal, completedTasks, requiredTasksByStatus] = await Promise.all([
      this.prisma.employeeLifecycleCase.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.employeeLifecycleCase.findMany({ where, orderBy: { effectiveDate: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit, select: { title: true, status: true, effectiveDate: true, completedAt: true, employeeProfile: { select: { employeeId: true, department: { select: { name: true } }, user: { select: { firstName: true, lastName: true } } } }, tasks: { where: { required: true }, select: { status: true, dueAt: true } } } }),
      this.prisma.employeeLifecycleTask.count({ where: { organizationId, lifecycleCase: { is: where }, required: true, status: { not: 'COMPLETED' } } }),
      this.prisma.employeeLifecycleTask.count({ where: { organizationId, lifecycleCase: { is: where }, required: true } }),
      this.prisma.employeeLifecycleTask.count({ where: { organizationId, lifecycleCase: { is: where }, required: true, status: 'COMPLETED' } }),
      this.prisma.employeeLifecycleTask.groupBy({ by: ['status'], where: { organizationId, lifecycleCase: { is: where }, required: true }, _count: { _all: true } }),
    ]);
    const total = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    const completed = byStatus.find((r) => r.status === 'COMPLETED')?._count._all ?? 0;
    return { total, completed, inProgress: byStatus.find((r) => r.status === 'IN_PROGRESS')?._count._all ?? 0, pendingApproval: byStatus.find((r) => r.status === 'PENDING_APPROVAL')?._count._all ?? 0, completionRate: total ? Math.round(100 * completed / total) : 0, pendingTasks, taskCompletionRate: taskTotal ? Math.round(100 * completedTasks / taskTotal) : 0, requiredTasksByStatus: requiredTasksByStatus.map((row) => ({ status: row.status, count: row._count._all })), byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })), rows, page: query.page, limit: query.limit, note: 'Onboarding cases only. Completion duration is not shown because case creation and effective dates represent different workflow events.' };
  }

  async offboarding(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'offboarding');
    const { from, to } = this.range(query);
    const where: Prisma.EmployeeLifecycleCaseWhereInput = {
      organizationId,
      type: 'OFFBOARDING',
      effectiveDate: { gte: from, lte: to },
      employeeProfile: { deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) },
      ...(query.status ? { status: query.status as never } : {}),
    };
    const employmentWhere: Prisma.EmploymentRecordWhereInput = {
      organizationId,
      effectiveTo: { not: null, gte: from, lte: to },
      employeeProfile: { deletedAt: null, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) },
    };
    const [byStatus, cases, pendingTasks, requiredTasksByStatus, separations, separationRows] = await Promise.all([
      this.prisma.employeeLifecycleCase.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.employeeLifecycleCase.findMany({ where, orderBy: { effectiveDate: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit, select: { title: true, status: true, separationType: true, effectiveDate: true, lastWorkingDate: true, completedAt: true, employeeProfile: { select: { employeeId: true, department: { select: { name: true } }, designation: { select: { name: true } }, user: { select: { firstName: true, lastName: true } } } }, tasks: { where: { required: true }, select: { status: true, dueAt: true } } } }),
      this.prisma.employeeLifecycleTask.count({ where: { organizationId, lifecycleCase: { is: where }, required: true, status: { not: 'COMPLETED' } } }),
      this.prisma.employeeLifecycleTask.groupBy({ by: ['status'], where: { organizationId, lifecycleCase: { is: where }, required: true }, _count: { _all: true } }),
      this.prisma.employmentRecord.groupBy({ by: ['effectiveTo'], where: employmentWhere, _count: { _all: true }, orderBy: { effectiveTo: 'asc' } }),
      this.prisma.employeeProfile.findMany({
        where: { organizationId, deletedAt: null, profileDetails: { is: { exitDate: { gte: from, lte: to } } }, ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.designationId ? { designationId: query.designationId } : {}) },
        orderBy: { profileDetails: { exitDate: 'desc' } }, skip: (query.page - 1) * query.limit, take: query.limit,
        select: { employeeId: true, employmentStatus: true, hireDate: true, user: { select: { firstName: true, lastName: true } }, department: { select: { name: true } }, designation: { select: { name: true } }, profileDetails: { select: { exitDate: true } } },
      }),
    ]);
    const monthCounts = new Map<string, number>();
    for (const row of separations) {
      if (!row.effectiveTo) continue;
      const month = row.effectiveTo.toISOString().slice(0, 7);
      monthCounts.set(month, (monthCounts.get(month) ?? 0) + row._count._all);
    }
    const rows = cases.map(({ employeeProfile, tasks, ...lifecycleCase }) => ({
      ...lifecycleCase,
      employeeId: employeeProfile.employeeId,
      firstName: employeeProfile.user.firstName,
      lastName: employeeProfile.user.lastName,
      department: employeeProfile.department?.name ?? 'Unassigned',
      designation: employeeProfile.designation?.name ?? 'Unassigned',
      requiredTaskCount: tasks.length,
      completedTaskCount: tasks.filter((task) => task.status === 'COMPLETED').length,
    }));
    return {
      total: byStatus.reduce((sum, row) => sum + row._count._all, 0),
      completed: byStatus.find((row) => row.status === 'COMPLETED')?._count._all ?? 0,
      pendingTasks,
      byStatus: byStatus.map((row) => ({ status: row.status, count: row._count._all })),
      requiredTasksByStatus: requiredTasksByStatus.map((row) => ({ status: row.status, count: row._count._all })),
      separationsByMonth: [...monthCounts].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, count })),
      separationRows: separationRows.map(({ user, department, designation, profileDetails, ...employee }) => ({ ...employee, firstName: user.firstName, lastName: user.lastName, department: department?.name ?? 'Unassigned', designation: designation?.name ?? 'Unassigned', exitDate: profileDetails?.exitDate ?? null })),
      rows,
      page: query.page,
      limit: query.limit,
      note: 'Separation counts use recorded employment end dates and offboarding case dates. An attrition rate is not calculated without a verified average-headcount denominator.',
    };
  }

  async engagement(actor: Actor, query: ReportQueryDto) {
    const { organizationId } = await this.authorize(actor, 'engagement');
    const { from, to } = await this.timestampRange(organizationId, query);
    const where: Prisma.EngagementPostWhereInput = {
      organizationId,
      deletedAt: null,
      createdAt: { gte: from, lte: to },
      ...(query.status ? { status: query.status as never } : {}),
    };
    const [byStatus, byType, byAudience, rows, createdByMonth] = await Promise.all([
      this.prisma.engagementPost.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.engagementPost.groupBy({ by: ['type'], where, _count: { _all: true } }),
      this.prisma.engagementPost.groupBy({ by: ['audienceType'], where, _count: { _all: true } }),
      this.prisma.engagementPost.findMany({ where, orderBy: [{ createdAt: 'desc' }], skip: (query.page - 1) * query.limit, take: query.limit, select: { title: true, type: true, status: true, audienceType: true, publishAt: true, expiresAt: true, createdAt: true, updatedAt: true, createdBy: { select: { firstName: true, lastName: true } } } }),
      this.prisma.$queryRaw<Array<{ month: string; count: bigint | number }>>(Prisma.sql`
        SELECT to_char(date_trunc('month', ep."createdAt"), 'YYYY-MM') AS month, COUNT(*)::bigint AS count
        FROM "EngagementPost" ep
        WHERE ep."organizationId" = ${organizationId} AND ep."deletedAt" IS NULL
          AND ep."createdAt" >= ${from} AND ep."createdAt" <= ${to}
          ${query.status ? Prisma.sql`AND ep."status"::text = ${query.status}` : Prisma.empty}
        GROUP BY date_trunc('month', ep."createdAt") ORDER BY date_trunc('month', ep."createdAt")`),
    ]);
    const total = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    return {
      total,
      byStatus: byStatus.map((row) => ({ status: row.status, count: row._count._all })),
      byType: byType.map((row) => ({ type: row.type, count: row._count._all })),
      byAudience: byAudience.map((row) => ({ audience: row.audienceType, count: row._count._all })),
      createdByMonth: createdByMonth.map((row) => ({ month: row.month, count: Number(row.count) })),
      rows: rows.map(({ createdBy, ...row }) => ({ ...row, createdByFirstName: createdBy.firstName, createdByLastName: createdBy.lastName })),
      page: query.page,
      limit: query.limit,
      note: 'Reports published engagement communication records only. The application does not store employee survey answers, satisfaction scores or recognition entries.',
    };
  }

  async personal(actor: Actor, query: ReportQueryDto) {
    const ctx = await this.context(actor); const { from, to } = this.range(query);
    const profile = await this.prisma.employeeProfile.findFirst({ where: { organizationId: ctx.organizationId, userId: actor.sub, deletedAt: null }, select: { id: true, departmentId: true, designationId: true, employmentType: true } });
    if (!profile) throw new ForbiddenException('Your active employee profile was not found');
    const requirementDimensions: Prisma.DocumentRequirementWhereInput[] = [
      { OR: profile.departmentId ? [{ departmentId: null }, { departmentId: profile.departmentId }] : [{ departmentId: null }] },
      { OR: profile.designationId ? [{ designationId: null }, { designationId: profile.designationId }] : [{ designationId: null }] },
      { OR: [{ employmentType: null }, { employmentType: profile.employmentType }] },
      { OR: [{ onboardingStage: null }, { onboardingStage: 'onboarding' }] },
    ];
    const [attendance, leaveCounts, leaves, balances, docs, payroll, requiredTypes, personalAttendance, personalDailySummaries] = await Promise.all([
      this.prisma.attendanceRecord.groupBy({ by: ['status'], where: { organizationId: ctx.organizationId, employeeProfileId: profile.id, date: { gte: from, lte: to } }, _count: { _all: true } }),
      this.prisma.leaveApplication.groupBy({ by: ['status'], where: { organizationId: ctx.organizationId, employeeProfileId: profile.id, startDate: { gte: from, lte: to } }, _count: { _all: true } }),
      this.prisma.leaveApplication.findMany({ where: { organizationId: ctx.organizationId, employeeProfileId: profile.id, startDate: { gte: from, lte: to } }, orderBy: { startDate: 'desc' }, skip: ((query.page ?? 1) - 1) * Math.min(query.limit ?? 25, 100), take: Math.min(query.limit ?? 25, 100), select: { startDate: true, endDate: true, status: true, daysRequested: true, leaveType: { select: { name: true } } } }),
      this.leaveService ? this.leaveService.calculateBalanceSummaryForReport(ctx.organizationId, { employeeProfileId: profile.id }) : this.prisma.leaveBalance.findMany({ where: { organizationId: ctx.organizationId, employeeProfileId: profile.id, periodStart: { lte: to }, periodEnd: { gte: from } }, select: { availableDays: true, usedDays: true, leaveType: { select: { name: true } } } }),
      this.prisma.employeeDocument.findMany({ where: { organizationId: ctx.organizationId, employeeProfileId: profile.id }, select: { documentTypeId: true, documentType: { select: { name: true } }, currentVersionNumber: true, versions: { orderBy: { version: 'desc' }, take: 1, select: { version: true, status: true, expiryDate: true } } } }),
      ctx.permissions.includes('payroll.view') || ctx.roleKey === 'org_admin' ? this.prisma.payrollRecord.findMany({ where: { organizationId: ctx.organizationId, employeeProfileId: profile.id, payrollPeriod: { startDate: { gte: from, lte: to }, status: 'FINALIZED' } }, orderBy: { payrollPeriod: { startDate: 'desc' } }, skip: ((query.page ?? 1) - 1) * Math.min(query.limit ?? 25, 100), take: Math.min(query.limit ?? 25, 100), select: { currency: true, grossEarnings: true, netPay: true, payrollPeriod: { select: { startDate: true, endDate: true } } } }) : Promise.resolve(null),
      this.prisma.documentRequirement.findMany({ where: { organizationId: ctx.organizationId, isRequired: true, documentType: { isActive: true }, AND: requirementDimensions }, select: { documentTypeId: true } }),
      this.prisma.attendanceRecord.findMany({ where: { organizationId: ctx.organizationId, employeeProfileId: profile.id, date: { gte: from, lte: to } }, orderBy: { date: 'desc' }, skip: ((query.page ?? 1) - 1) * Math.min(query.limit ?? 25, 100), take: Math.min(query.limit ?? 25, 100), select: { date: true, status: true, lateMinutes: true, checkInAt: true, checkOutAt: true, actualWorkMinutes: true, breaks: { select: { startedAt: true, endedAt: true, durationMinutes: true } } } }),
      this.attendanceSummary?.summarizeRange(ctx.organizationId, from.toISOString().slice(0, 10), to.toISOString().slice(0, 10), { employeeProfileId: profile.id }) ?? Promise.resolve([]),
    ]);
    const attendanceCounts = Object.fromEntries(attendance.map((r) => [r.status, r._count._all]));
    const requiredTypeIds = new Set(requiredTypes.map((r) => r.documentTypeId));
    const requiredDocs = docs.filter((d) => requiredTypeIds.has(d.documentTypeId));
    const approvedDocs = requiredDocs.filter((d) => d.versions[0]?.status === 'APPROVED' && (!d.versions[0].expiryDate || d.versions[0].expiryDate >= new Date())).length;
    const present = personalDailySummaries.length
      ? personalDailySummaries.reduce((sum, item) => sum + item.summary.present, 0)
      : (attendanceCounts.PRESENT ?? 0) + (attendanceCounts.LATE ?? 0) + (attendanceCounts.HALF_DAY ?? 0) + (attendanceCounts.EARLY_LEAVE ?? 0);
    const dailyLate = personalDailySummaries.reduce((sum, item) => sum + item.summary.late, 0);
    const dailyAbsent = personalDailySummaries.length ? personalDailySummaries.reduce((sum, item) => sum + item.summary.absent, 0) : (attendanceCounts.ABSENT ?? 0);
    const dailyTotal = personalDailySummaries.length ? personalDailySummaries.reduce((sum, item) => sum + item.summary.totalEmployees, 0) : attendance.reduce((sum, row) => sum + row._count._all, 0);
    const attendanceHistory = personalAttendance.map((row) => {
      let actualWorkMinutes: number | null = null; let invalidRecord = false;
      if (row.checkInAt && row.checkOutAt) {
        try { actualWorkMinutes = calculateProductiveMinutes(row.checkInAt, row.checkOutAt, row.breaks); }
        catch { invalidRecord = true; }
      }
      return {
        date: row.date,
        status: row.status,
        lateMinutes: row.lateMinutes,
        checkInAt: row.checkInAt,
        checkOutAt: row.checkOutAt,
        actualWorkMinutes,
        invalidRecord,
      };
    });
    const personalBalances = Array.isArray(balances) ? balances.map((r) => ({ type: r.leaveType.name, availableDays: r.availableDays, usedDays: r.usedDays })) : (balances as { byLeaveType: Array<{ type: string; availableDays: number; usedDays: number }> }).byLeaveType;
    return { attendance: { total: dailyTotal, present, absent: dailyAbsent, late: personalDailySummaries.length ? dailyLate : attendanceCounts.LATE ?? 0, percent: dailyTotal ? Math.round(((present + (personalDailySummaries.length ? dailyLate : attendanceCounts.LATE ?? 0)) / dailyTotal) * 100) : 0, history: attendanceHistory }, leave: { byStatus: leaveCounts.map((r) => ({ status: r.status, count: r._count._all })), requests: leaves.map((r) => ({ startDate: r.startDate, endDate: r.endDate, status: r.status, days: r.daysRequested, type: r.leaveType.name })), balances: personalBalances }, documents: { hasRequirements: requiredTypeIds.size > 0, required: requiredTypeIds.size, approved: approvedDocs, percent: requiredTypeIds.size ? Math.floor((approvedDocs / requiredTypeIds.size) * 100) : 0, statuses: [...requiredTypeIds].map((typeId) => { const doc = docs.find((row) => row.documentTypeId === typeId); return { type: doc?.documentType.name ?? 'Required document', status: doc?.versions[0]?.status ?? 'NOT_UPLOADED' }; }) }, payroll: payroll?.map((r) => ({ currency: r.currency, grossEarnings: r.grossEarnings, netPay: r.netPay, period: r.payrollPeriod })) ?? null, range: { from, to } };
  }

  async platform(actor: Actor, query: ReportQueryDto) {
    if (actor.role !== 'platform_admin' || actor.orgId) throw new ForbiddenException('Platform administrator access required');
    const { from, to } = this.range(query);
    if (query.status && !['ACTIVE', 'SUSPENDED', 'CLOSED'].includes(query.status)) throw new BadRequestException('Invalid organization status filter');
    const where: Prisma.OrganizationWhereInput = { deletedAt: null, ...(query.organizationId ? { id: query.organizationId } : {}), ...(query.status ? { status: query.status as Prisma.EnumOrganizationStatusFilter['equals'] } : {}), ...(query.planId ? { tenantSubscription: { planId: query.planId } } : {}) };
    const [organizations, users, employees, orgStatuses, subscriptionPlans, distribution, orgGrowth, organizationsForFilter, platformAttendance, platformLeave, platformRecruitment, platformPayroll] = await Promise.all([
      this.prisma.organization.count({ where }),
      this.prisma.user.count({ where: { memberships: { some: { isActive: true, organization: { is: where } } } } }),
      this.prisma.employeeProfile.count({ where: { organization: { is: where }, deletedAt: null } }),
      this.prisma.organization.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.tenantSubscription.groupBy({ by: ['planId', 'status'], where: { organization: { is: where } }, _count: { _all: true } }),
      this.prisma.employeeProfile.groupBy({ by: ['organizationId'], where: { organization: { is: where }, deletedAt: null }, _count: { _all: true }, orderBy: { organizationId: 'asc' }, take: 100 }),
      this.prisma.organization.groupBy({ by: ['createdAt'], where: { ...where, createdAt: { gte: from, lte: to } }, _count: { _all: true }, orderBy: { createdAt: 'asc' } }),
      this.prisma.organization.findMany({ where: { deletedAt: null }, select: { id: true, name: true, status: true }, orderBy: { name: 'asc' }, take: 500 }),
      this.prisma.attendanceRecord.groupBy({ by: ['status'], where: { organization: { is: where }, date: { gte: from, lte: to }, employeeProfile: { deletedAt: null } }, _count: { _all: true } }),
      this.prisma.leaveApplication.groupBy({ by: ['status'], where: { organization: { is: where }, startDate: { gte: from, lte: to }, employeeProfile: { deletedAt: null } }, _count: { _all: true } }),
      this.prisma.jobApplication.groupBy({ by: ['stage'], where: { organization: { is: where }, appliedAt: { gte: from, lte: to } }, _count: { _all: true } }),
      this.prisma.payrollPeriod.groupBy({ by: ['status'], where: { organization: { is: where }, startDate: { gte: from, lte: to } }, _count: { _all: true } }),
    ]);
    const orgIds = distribution.map((r) => r.organizationId);
    const planIds = subscriptionPlans.map((r) => r.planId);
    const [orgNames, plans] = await Promise.all([
      this.prisma.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } }),
      this.prisma.subscriptionPlan.findMany({ where: { id: { in: planIds } }, select: { id: true, name: true } }),
    ]);
    const monthCounts = new Map<string, number>();
    for (const row of orgGrowth) { const month = row.createdAt.toISOString().slice(0, 7); monthCounts.set(month, (monthCounts.get(month) ?? 0) + row._count._all); }
    return { scope: 'platform', totals: { organizations, registeredUsers: users, employees }, organizationsByStatus: orgStatuses.map((r) => ({ status: r.status, count: r._count._all })), employeeDistribution: distribution.map((r) => ({ organizationId: r.organizationId, organization: orgNames.find((o) => o.id === r.organizationId)?.name ?? 'Organization', count: r._count._all })), organizationsForFilter, organizationGrowth: [...monthCounts].map(([month, count]) => ({ month, count })), subscriptionsByPlan: subscriptionPlans.map((r) => ({ planId: r.planId, plan: plans.find((p) => p.id === r.planId)?.name ?? 'Unknown plan', status: r.status, count: r._count._all })), attendanceByStatus: platformAttendance.map((r) => ({ status: r.status, count: r._count._all })), leaveByStatus: platformLeave.map((r) => ({ status: r.status, count: r._count._all })), recruitmentByStage: platformRecruitment.map((r) => ({ stage: r.stage, count: r._count._all })), payrollPeriodsByStatus: platformPayroll.map((r) => ({ status: r.status, count: r._count._all })), sensitivity: 'Aggregate organization data only; no employee personal, document, or salary records.' };
  }

  async exportReport(actor: Actor, section: string, query: ReportQueryDto, format: 'csv' | 'xlsx' | 'pdf' = 'csv') {
    const allowed = ['overview', 'personal', 'workforce', 'attendance', 'leave', 'payroll', 'recruitment', 'documents', 'vendors', 'projects', 'assets', 'helpdesk', 'training', 'onboarding', 'offboarding', 'engagement', 'platform'];
    if (!allowed.includes(section)) throw new BadRequestException('Unsupported report section');
    const reportFields = query.reportId ? REPORT_EXPORT_FIELDS[section]?.[query.reportId] : undefined;
    if (query.reportId && !reportFields) throw new BadRequestException('This report is not available for export');
    const exportQuery = { ...query, page: 1, limit: 10_000 };
    const data = section === 'platform' ? await this.platform(actor, query) : section === 'personal' ? await this.personal(actor, exportQuery) : section === 'overview' ? await this.overview(actor, query) : await this.section(actor, section, exportQuery);
    const reportData = reportFields
      ? Array.isArray(reportFields)
        ? Object.fromEntries(reportFields.map((field) => [field, (data as Record<string, unknown>)[field]]))
        : (data as Record<string, unknown>)[reportFields]
      : data;
    const exportRows = reportData && typeof reportData === 'object' && !Array.isArray(reportData) ? Object.values(reportData as Record<string, unknown>) : reportData;
    if (Array.isArray(exportRows) && exportRows.length >= 10_000) throw new BadRequestException('This report exceeds the 10,000-row export limit. Narrow the filters and try again.');
    const reportTitle = query.reportId ? query.reportId.replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()) : `${section} report`;
    const generatedAt = new Date();
    let organizationName = 'All organizations';
    let reportTimeZone = 'UTC';
    if (actor.orgId) {
      const organization = await this.prisma.organization.findFirst({ where: { id: actor.orgId, deletedAt: null }, select: { name: true, settings: true } });
      organizationName = organization?.name ?? 'Organization';
      const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
      const candidateTimeZone = typeof settings.timezone === 'string' ? settings.timezone : 'UTC';
      try { new Intl.DateTimeFormat('en', { timeZone: candidateTimeZone }); reportTimeZone = candidateTimeZone; } catch { reportTimeZone = 'UTC'; }
    } else if (section === 'platform' && query.organizationId) {
      const organization = await this.prisma.organization.findFirst({ where: { id: query.organizationId, deletedAt: null }, select: { name: true } });
      organizationName = organization?.name ?? 'Selected organization';
    }
    if (Array.isArray(reportData) && reportData.length === 0) throw new BadRequestException('No report records match the selected filters.');
    const dateOnlyFields = new Set(['date', 'hireDate', 'startDate', 'endDate', 'effectiveDate', 'lastWorkingDate', 'probationEndDate', 'confirmationDate', 'exitDate', 'periodStart', 'periodEnd']);
    const punchTimeFields = /(?:checkInAt|checkOutAt|punchIn|punchOut)$/i;
    const displayValue = (value: unknown, field = ''): string => {
      if (value == null) return '';
      const formatDateOnly = (date: Date) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
      const formatTimestamp = (date: Date) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: reportTimeZone }).format(date).replace(/\b(am|pm)\b/i, (meridiem) => meridiem.toUpperCase());
      const formatPunch = (date: Date) => new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: reportTimeZone }).format(date);
      const formatDuration = (minutes: number) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
      if (typeof value === 'number' && Number.isFinite(value) && field === 'actualWorkMinutes') return formatDuration(value);
      if (value instanceof Date) return Number.isFinite(value.getTime()) ? punchTimeFields.test(field) ? formatPunch(value) : dateOnlyFields.has(field) ? formatDateOnly(value) : formatTimestamp(value) : '';
      if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const date = new Date(`${value}T00:00:00.000Z`);
        return Number.isFinite(date.getTime()) ? formatDateOnly(date) : '';
      }
      if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) {
        const date = new Date(value);
        return Number.isFinite(date.getTime()) ? punchTimeFields.test(field) ? formatPunch(date) : dateOnlyFields.has(field) ? formatDateOnly(date) : formatTimestamp(date) : '';
      }
      if (Array.isArray(value)) return value.map((item) => displayValue(item, field)).join('; ');
      if (typeof value === 'object') return reportCell(value);
      return String(value);
    };
    const titleCase = (field: string) => field.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase());
    const recordRows = Array.isArray(reportData) && reportData.every((row) => row && typeof row === 'object' && !Array.isArray(row) && !(row instanceof Date)) ? (reportData as Record<string, unknown>[]).map((row) => {
      const normalized = { ...row };
      const employee = normalized.employeeProfile;
      if (employee && typeof employee === 'object' && !Array.isArray(employee)) {
        const profile = employee as Record<string, unknown>;
        const user = profile.user && typeof profile.user === 'object' && !Array.isArray(profile.user) ? profile.user as Record<string, unknown> : {};
        if (normalized.employeeId === undefined) normalized.employeeId = profile.employeeId;
        if (normalized.firstName === undefined) normalized.firstName = user.firstName;
        if (normalized.lastName === undefined) normalized.lastName = user.lastName;
        const department = profile.department && typeof profile.department === 'object' && !Array.isArray(profile.department) ? (profile.department as Record<string, unknown>).name : undefined;
        const designation = profile.designation && typeof profile.designation === 'object' && !Array.isArray(profile.designation) ? (profile.designation as Record<string, unknown>).name : undefined;
        if (normalized.department === undefined) normalized.department = department ?? 'Unassigned';
        if (normalized.designation === undefined) normalized.designation = designation ?? 'Unassigned';
        delete normalized.employeeProfile;
      }
      const creator = normalized.createdBy;
      if (creator && typeof creator === 'object' && !Array.isArray(creator)) {
        const user = creator as Record<string, unknown>;
        normalized.createdByFirstName ??= user.firstName;
        normalized.createdByLastName ??= user.lastName;
        delete normalized.createdBy;
      }
      return normalized;
    }) : null;
    const recordKeys = recordRows?.length ? [...new Set(recordRows.flatMap((row) => Object.keys(row)))] : [];
    const headers = ['Report', 'Organization', 'Generated at', 'Selected filters', ...(recordRows?.length ? recordKeys.map(titleCase) : ['Metric', 'Value'])];
    const rows = recordRows?.length
      ? recordRows.map((row) => recordKeys.map((key) => displayValue(row[key], key)))
      : (() => {
          const entries: string[][] = [];
          const flatten = (value: unknown, prefix = '') => {
            if (Array.isArray(value)) value.forEach((item, index) => flatten(item, `${prefix} ${index + 1}`.trim()));
            else if (value && typeof value === 'object' && !(value instanceof Date)) for (const [key, child] of Object.entries(value as Record<string, unknown>)) flatten(child, prefix ? `${prefix} ${titleCase(key)}` : titleCase(key));
            else entries.push([prefix, displayValue(value, prefix)]);
          };
          flatten(reportData);
          return entries.length ? entries : [['Result', '(no records)']];
        })();
    const filters = [query.reportId && `Report: ${reportTitle}`, query.from && `From: ${query.from}`, query.to && `To: ${query.to}`, query.departmentId && 'Department filter: applied', query.designationId && 'Designation filter: applied', query.employmentType && `Employment type: ${query.employmentType}`, query.status && `Status: ${query.status}`, query.priority && `Priority: ${query.priority}`, section === 'platform' && query.organizationId && 'Organization filter: applied', section === 'platform' && query.planId && 'Plan filter: applied'].filter(Boolean).join('; ') || 'None';
    const formattedGeneratedAt = displayValue(generatedAt, 'generatedAt');
    const table: Table = { headers, rows: rows.map((row) => [reportTitle, organizationName, formattedGeneratedAt, filters, ...row]) };
    const base = `${section}-${query.reportId ?? 'report'}-${generatedAt.toISOString().slice(0, 10)}`;
    if (format === 'xlsx') return { filename: `${base}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: renderXlsx(table, 'HRM Report') };
    if (format === 'pdf') {
      const brandingOrganizationId = actor.orgId ?? (section === 'platform' && actor.role === 'platform_admin' ? query.organizationId : undefined);
      const branding = brandingOrganizationId && this.organizationBranding ? await this.organizationBranding.resolve(brandingOrganizationId) : undefined;
      const pdfCell = reportCell;
      const pdfSections: Array<{ title: string; headers: string[]; rows: string[][] }> = [];
      const summaryRows: string[][] = [];
      const detailEntries: Array<[string, unknown[]]> = [];
      if (Array.isArray(reportData)) detailEntries.push([reportTitle, reportData]);
      else if (reportData && typeof reportData === 'object') {
        for (const [key, value] of Object.entries(reportData as Record<string, unknown>)) {
          if (Array.isArray(value)) detailEntries.push([key, value]);
          else if (value === null || typeof value !== 'object') summaryRows.push([key.replace(/([A-Z])/g, ' $1'), pdfCell(value)]);
          else if (key === 'totals' || key === 'balanceSummary') {
            for (const [metric, total] of Object.entries(value as Record<string, unknown>)) summaryRows.push([metric.replace(/([A-Z])/g, ' $1'), pdfCell(total)]);
          }
        }
      }
      if (summaryRows.length) pdfSections.push({ title: 'REPORT SUMMARY', headers: ['Metric', 'Value'], rows: summaryRows });
      for (const [title, values] of detailEntries) {
        const records = values.filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value));
        if (records.length) {
          const allKeys = [...new Set(records.flatMap((record) => Object.keys(record)))];
          const keys = allKeys.slice(0, 5);
          const headers = [...keys.map((key) => key.replace(/([A-Z])/g, ' $1')), ...(allKeys.length > 5 ? ['Additional details'] : [])];
          const detailRows = records.map((record) => [...keys.map((key) => displayValue(record[key], key)), ...(allKeys.length > 5 ? [allKeys.slice(5).filter((key) => record[key] !== undefined).map((key) => `${titleCase(key)}: ${displayValue(record[key], key)}`).join('; ')] : [])]);
          pdfSections.push({ title: title.replace(/([A-Z])/g, ' $1').toUpperCase(), headers, rows: detailRows });
        } else if (values.length) pdfSections.push({ title: title.toUpperCase(), headers: ['Value'], rows: values.map((value) => [pdfCell(value)]) });
      }
      if (!pdfSections.length) pdfSections.push({ title: 'REPORT DETAILS', headers: ['Metric / record', 'Value'], rows: [['Result', '(no records match the selected filters)']] });
      return {
        filename: `${base}.pdf`, contentType: 'application/pdf',
        body: renderBrandedDocumentPdf({
          title: reportTitle.toUpperCase(), branding,
          metadata: [
            ['Brand', 'People Pilot HRM'], ['Organization', branding?.name ?? organizationName],
            ...((branding?.addressLines ?? []).map((line, index) => [index === 0 ? 'Address' : 'Address (continued)', line] as [string, string])),
            ['Report category', section], ['Reporting period', `${query.from ?? 'Start of available records'} – ${query.to ?? 'Generated date'}`],
            ['Generated at', formattedGeneratedAt], ['Generated by', actor.role === 'org_admin' ? 'Organization administrator' : 'Authorized report user'], ['Selected filters', filters],
          ],
          sections: pdfSections,
        }),
      };
    }
    return { filename: `${base}.csv`, contentType: 'text/csv; charset=utf-8', body: renderCsv(table) };
  }
}
