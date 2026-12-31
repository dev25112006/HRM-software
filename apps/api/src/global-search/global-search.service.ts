import { ForbiddenException, Injectable } from '@nestjs/common';
import { JwtPayload } from '../auth/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { GlobalSearchQueryDto, SearchCategory } from './global-search.dto';
import { interpretGlobalSearch, keywordMatchScore } from './global-search-query';

export type GlobalSearchResult = { id: string; category: SearchCategory; title: string; description: string; href: string; date?: string; status?: string };
type Adapter = (take: number) => Promise<GlobalSearchResult[]>;

@Injectable()
export class GlobalSearchService {
  constructor(private readonly prisma: PrismaService) {}

  async searchPlatform(actor: JwtPayload, query: GlobalSearchQueryDto) {
    if (actor.role !== 'platform_admin' || actor.orgId !== null) throw new ForbiddenException('Platform administration access is required');
    const q = query.q.trim();
    if (q.length < 3) return { items: [], total: 0, page: query.page, limit: query.limit, hasMore: false };
    const allowed = new Set(actor.permissions ?? []);
    const categories = query.category ? [query.category] : ['organizations', 'platform_users', 'audit_logs'];
    const jobs: Array<Promise<GlobalSearchResult[]>> = [];
    if (categories.includes('organizations') && allowed.has('platform.tenants.view')) {
      const where = { deletedAt: null, OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { slug: { contains: q, mode: 'insensitive' as const } }, { email: { contains: q, mode: 'insensitive' as const } }] };
      jobs.push(this.prisma.organization.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50, select: { id: true, name: true, slug: true, email: true, status: true, createdAt: true } }).then((rows) => rows.map((organization) => ({ id: organization.id, category: 'organizations' as const, title: organization.name, description: [organization.slug, organization.email].filter(Boolean).join(' · '), href: `/platform/organizations/${organization.id}`, date: organization.createdAt.toISOString(), status: String(organization.status) }))));
    }
    if (categories.includes('platform_users') && allowed.has('platform.users.view')) {
      jobs.push(this.prisma.user.findMany({ where: { deletedAt: null, platformRoleId: { not: null }, OR: [{ email: { contains: q, mode: 'insensitive' } }, { firstName: { contains: q, mode: 'insensitive' } }, { lastName: { contains: q, mode: 'insensitive' } }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50, select: { id: true, email: true, firstName: true, lastName: true, isActive: true, createdAt: true, platformRole: { select: { name: true } } } }).then((rows) => rows.map((u) => ({ id: u.id, category: 'platform_users' as const, title: `${u.firstName} ${u.lastName}`.trim() || u.email, description: `${u.email} · ${u.platformRole?.name ?? 'Platform user'}`, href: `/platform/users?search=${encodeURIComponent(u.email)}`, date: u.createdAt.toISOString(), status: u.isActive ? 'Active' : 'Inactive' }))));
    }
    if (categories.includes('audit_logs') && allowed.has('platform.tenants.view')) {
      jobs.push(this.prisma.auditLog.findMany({ where: { OR: [{ action: { contains: q, mode: 'insensitive' } }, { entityType: { contains: q, mode: 'insensitive' } }, { entityId: { contains: q, mode: 'insensitive' } }] }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, action: true, entityType: true, entityId: true, createdAt: true } }).then((rows) => rows.map((log) => ({ id: log.id, category: 'audit_logs' as const, title: log.action, description: `${log.entityType} · ${log.entityId}`, href: `/platform/audit-logs?search=${encodeURIComponent(log.action)}`, date: log.createdAt.toISOString() }))));
    }
    const groups = await Promise.all(jobs);
    const all = groups.flat().sort((a, b) => b.date!.localeCompare(a.date!) || a.title.localeCompare(b.title));
    const page = query.page;
    const limit = Math.min(query.limit, 50);
    return { items: all.slice((page - 1) * limit, page * limit), total: all.length, page, limit, hasMore: page * limit < all.length };
  }

  async search(actor: JwtPayload, query: GlobalSearchQueryDto) {
    if (!actor.orgId || !actor.role) throw new ForbiddenException('Organization membership is required');
    const rawQuery = query.q.trim();
    if (rawQuery.length < 3) return { items: [], total: 0, page: 1, limit: query.limit, hasMore: false };
    const interpreted = interpretGlobalSearch(rawQuery);
    const q = interpreted.terms.join(' ');
    const match = (fields: Array<(term: string) => Record<string, unknown>>): any => q ? { AND: q.split(/\s+/).filter(Boolean).map((term) => ({ OR: fields.map((field) => field(term)) })) } : {};
    const statuses = (category: SearchCategory): any => interpreted.statuses[category]?.length ? { status: { in: interpreted.statuses[category] } } : {};
    const dateBounds = (): any => {
      if (!interpreted.date) return {};
      const day = new Date();
      day.setUTCHours(0, 0, 0, 0);
      if (interpreted.date === 'yesterday') day.setUTCDate(day.getUTCDate() - 1);
      const end = new Date(day); end.setUTCDate(end.getUTCDate() + 1);
      return { gte: day, lt: end };
    };
    const org = actor.orgId;
    const ownOnly = actor.role === 'employee';
    const ownProfile = await this.prisma.employeeProfile.findFirst({ where: { organizationId: org, userId: actor.sub, deletedAt: null }, select: { id: true, departmentId: true } });
    const profileId = ownProfile?.id;
    const can = (permission: string) => actor.role === 'org_admin' || actor.permissions.includes(permission);
    const selected = query.category;
    const plan = await this.prisma.tenantSubscription.findUnique({ where: { organizationId: org }, include: { plan: { select: { entitlements: true } } } });
    const planEntitlements = plan?.plan.entitlements && typeof plan.plan.entitlements === 'object' ? plan.plan.entitlements as Record<string, unknown> : {};
    const snapshot = plan?.entitlements && typeof plan.entitlements === 'object' ? plan.entitlements as Record<string, unknown> : {};
    const availableModules = Array.isArray(snapshot.modules) ? snapshot.modules : Array.isArray(planEntitlements.modules) ? planEntitlements.modules : undefined;
    const moduleAliases: Record<string, string[]> = { employees: ['employees'], attendance: ['attendance'], leave: ['leave'], payroll: ['payroll'], recruitment: ['recruitment'], documents: ['documents'], projects: ['projects'], vendors: ['vendors'], assets: ['asset-management', 'assets'], helpdesk: ['employee-helpdesk', 'helpdesk'], training: ['training-development', 'training'], lifecycle: ['onboarding-offboarding', 'employee-lifecycle', 'lifecycle'] };
    const flagByCategory: Partial<Record<SearchCategory, string>> = { assets: 'assetManagement', helpdesk: 'employeeHelpdesk', training: 'trainingDevelopment' };
    const moduleEnabled = (category: SearchCategory) => {
      if (category === 'lifecycle' && (!plan || !availableModules)) return false;
      const flag = flagByCategory[category];
      if (flag && (snapshot[flag] === false || planEntitlements[flag] === false)) return false;
      if (flag && (snapshot[flag] === true || planEntitlements[flag] === true)) return true;
      return !availableModules || moduleAliases[category]?.some((alias) => availableModules.includes(alias)) !== false;
    };
    const result = (item: GlobalSearchResult) => item;
    const adapters: Partial<Record<SearchCategory, Adapter>> = {};
    if (can('employees.view') || profileId) adapters.employees = async (take) => {
      const rows = await this.prisma.employeeProfile.findMany({ where: { organizationId: org, deletedAt: null, ...(interpreted.statuses.employees ? { employmentStatus: { in: interpreted.statuses.employees as any } } : {}), ...(ownOnly && profileId ? { id: profileId } : ownOnly ? { id: '__none__' } : {}), ...match([(term) => ({ employeeId: { contains: term, mode: 'insensitive' } }), (term) => ({ user: { firstName: { contains: term, mode: 'insensitive' } } }), (term) => ({ user: { lastName: { contains: term, mode: 'insensitive' } } }), (term) => ({ user: { email: { contains: term, mode: 'insensitive' } } })]) }, select: { id: true, employeeId: true, employmentStatus: true, user: { select: { firstName: true, lastName: true, email: true } }, department: { select: { name: true } }, designation: { select: { name: true } } }, take });
      return rows.map((x) => result({ id: x.id, category: 'employees', title: `${x.user.firstName} ${x.user.lastName}`, description: [x.designation?.name, x.department?.name, x.employeeId, x.user.email].filter(Boolean).join(' · '), href: `/employees/${x.id}`, status: String(x.employmentStatus) }));
    };
    if (can('employees.view')) {
      adapters.departments = async (take) => (await this.prisma.department.findMany({ where: { organizationId: org, deletedAt: null, ...match([(term) => ({ name: { contains: term, mode: 'insensitive' } })]) }, select: { id: true, name: true, isActive: true }, take })).map((x) => ({ id: x.id, category: 'departments', title: x.name, description: 'Department', href: `/employees?department=${encodeURIComponent(x.id)}`, status: x.isActive ? 'Active' : 'Inactive' }));
      adapters.designations = async (take) => (await this.prisma.designation.findMany({ where: { organizationId: org, deletedAt: null, ...match([(term) => ({ name: { contains: term, mode: 'insensitive' } })]) }, select: { id: true, name: true, isActive: true }, take })).map((x) => ({ id: x.id, category: 'designations', title: x.name, description: 'Designation', href: `/employees?designation=${encodeURIComponent(x.id)}`, status: x.isActive ? 'Active' : 'Inactive' }));
    }
    if (can('attendance.view') || (profileId && can('attendance.checkin'))) adapters.attendance = async (take) => {
      const rows = await this.prisma.attendanceRecord.findMany({ where: { organizationId: org, ...(ownOnly && profileId ? { employeeProfileId: profileId } : ownOnly ? { id: '__none__' } : {}), ...statuses('attendance'), ...(interpreted.date ? { date: dateBounds() } : {}), ...match([(term) => ({ notes: { contains: term, mode: 'insensitive' } }), (term) => ({ employeeProfile: { employeeId: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { user: { firstName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { lastName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { email: { contains: term, mode: 'insensitive' } } } })]) }, select: { id: true, date: true, status: true, employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } }, organizationId: true }, orderBy: { date: 'desc' }, take });
      const shifts = interpreted.shiftRequested ? await this.prisma.shift.findMany({ where: { organizationId: org, ...(!ownOnly ? {} : { assignments: { some: { OR: [{ employeeProfileId: profileId ?? '__none__' }, ...(profileId && ownProfile?.departmentId ? [{ departmentId: ownProfile.departmentId }] : [])] } } }), ...match([(term) => ({ name: { contains: term, mode: 'insensitive' } })]) }, select: { id: true, name: true, startTime: true, endTime: true, isActive: true }, take }) : [];
      return [
        ...rows.map((x) => ({ id: x.id, category: 'attendance' as const, title: `${x.employeeProfile.user.firstName} ${x.employeeProfile.user.lastName} · ${x.employeeProfile.employeeId}`, description: `Attendance · ${new Date(x.date).toLocaleDateString('en-CA')}`, href: `/attendance?employeeId=${encodeURIComponent(x.employeeProfile.id)}&date=${encodeURIComponent(x.date.toISOString().slice(0, 10))}`, date: x.date.toISOString(), status: String(x.status) })),
        ...shifts.map((x) => ({ id: x.id, category: 'attendance' as const, title: x.name, description: `Shift · ${x.startTime}–${x.endTime}`, href: `/attendance/shifts?shiftId=${encodeURIComponent(x.id)}`, status: x.isActive ? 'Active' : 'Inactive' })),
      ];
    };
    if (can('leave.view') || (profileId && can('leave.request'))) adapters.leave = async (take) => {
      const rows = await this.prisma.leaveApplication.findMany({ where: { organizationId: org, ...(ownOnly && profileId ? { employeeProfileId: profileId } : ownOnly ? { id: '__none__' } : {}), ...statuses('leave'), ...(interpreted.date ? { startDate: dateBounds() } : {}), ...match([(term) => ({ reason: { contains: term, mode: 'insensitive' } }), (term) => ({ leaveType: { name: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { employeeId: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { user: { firstName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { lastName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { email: { contains: term, mode: 'insensitive' } } } })]) }, select: { id: true, startDate: true, status: true, leaveType: { select: { name: true } }, employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } } }, orderBy: { submittedAt: 'desc' }, take });
      const items: GlobalSearchResult[] = rows.map((x) => ({ id: x.id, category: 'leave', title: `Leave request · ${x.employeeProfile.user.firstName} ${x.employeeProfile.user.lastName}`, description: `${x.leaveType.name} · ${x.employeeProfile.employeeId}`, href: `/leave?application=${encodeURIComponent(x.id)}`, date: x.startDate.toISOString(), status: String(x.status) }));
      if (can('leave.view') && items.length < take) {
        const balances = await this.prisma.leaveBalance.findMany({ where: { organizationId: org, ...(ownOnly && profileId ? { employeeProfileId: profileId } : ownOnly ? { id: '__none__' } : {}), ...match([(term) => ({ leaveType: { name: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { employeeId: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { user: { firstName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { lastName: { contains: term, mode: 'insensitive' } } } })]), leaveType: { deletedAt: null } }, select: { id: true, periodStart: true, employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } }, leaveType: { select: { name: true } } }, orderBy: { periodStart: 'desc' }, take: take - items.length });
        items.push(...balances.map((x) => ({ id: x.id, category: 'leave' as const, title: `Leave balance · ${x.employeeProfile.user.firstName} ${x.employeeProfile.user.lastName}`, description: `${x.leaveType.name} · ${x.employeeProfile.employeeId}`, href: `/leave/balances?employeeId=${encodeURIComponent(x.employeeProfile.id)}`, date: x.periodStart.toISOString() })));
      }
      return items;
    };
    if (can('payroll.view') || (profileId && actor.role === 'employee')) adapters.payroll = async (take) => {
      const rows = await this.prisma.payrollRecord.findMany({ where: { organizationId: org, ...(ownOnly && profileId ? { employeeProfileId: profileId } : ownOnly ? { id: '__none__' } : {}), payrollPeriod: { ...(ownOnly && profileId ? { status: 'FINALIZED' } : {}), ...(!ownOnly && interpreted.statuses.payroll ? { status: { in: interpreted.statuses.payroll as any } } : {}), ...(interpreted.date ? { startDate: dateBounds() } : {}) }, ...match([(term) => ({ employeeProfile: { employeeId: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { user: { firstName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { lastName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { email: { contains: term, mode: 'insensitive' } } } })]) }, select: { id: true, ...(can('payroll.manage.salary') ? { netPay: true, currency: true } : {}), payrollPeriod: { select: { id: true, startDate: true, endDate: true, status: true } }, employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } } }, orderBy: { createdAt: 'desc' }, take });
      return rows.map((x) => ({ id: x.id, category: 'payroll', title: `Payslip · ${x.employeeProfile.user.firstName} ${x.employeeProfile.user.lastName}`, description: `${x.employeeProfile.employeeId} · ${new Date(x.payrollPeriod.startDate).toLocaleDateString('en-CA')}${'netPay' in x ? ` · ${x.currency} ${Number(x.netPay).toFixed(2)}` : ''}`, href: `/payroll?employeeProfileId=${encodeURIComponent(x.employeeProfile.id)}&periodId=${encodeURIComponent(x.payrollPeriod.id)}`, date: x.payrollPeriod.startDate.toISOString(), status: String(x.payrollPeriod.status) }));
    };
    if (can('recruitment.view.candidates') && !can('recruitment.view.job-openings')) adapters.recruitment = async (take) => {
      const candidates = await this.prisma.candidate.findMany({ where: { organizationId: org, isActive: true, deletedAt: null, ...(interpreted.date ? { createdAt: dateBounds() } : {}), ...match([(term) => ({ firstName: { contains: term, mode: 'insensitive' } }), (term) => ({ lastName: { contains: term, mode: 'insensitive' } }), (term) => ({ email: { contains: term, mode: 'insensitive' } }), (term) => ({ currentTitle: { contains: term, mode: 'insensitive' } })]) }, select: { id: true, firstName: true, lastName: true, currentTitle: true, email: true, createdAt: true }, take });
      return candidates.map((x) => ({ id: x.id, category: 'recruitment' as const, title: `${x.firstName} ${x.lastName}`, description: [x.currentTitle, x.email].filter(Boolean).join(' · '), href: `/recruitment/candidates?candidate=${encodeURIComponent(x.id)}`, date: x.createdAt.toISOString() }));
    };
    if (can('recruitment.view.job-openings')) adapters.recruitment = async (take) => {
      const rows = await this.prisma.jobOpening.findMany({ where: { organizationId: org, isArchived: false, ...statuses('recruitment'), ...(interpreted.date ? { createdAt: dateBounds() } : {}), ...match([(term) => ({ title: { contains: term, mode: 'insensitive' } }), (term) => ({ location: { contains: term, mode: 'insensitive' } }), (term) => ({ department: { name: { contains: term, mode: 'insensitive' } } })]) }, select: { id: true, title: true, status: true, createdAt: true, department: { select: { name: true } } }, orderBy: { updatedAt: 'desc' }, take });
      const items: GlobalSearchResult[] = rows.map((x) => ({ id: x.id, category: 'recruitment', title: x.title, description: x.department?.name ?? 'Job opening', href: `/recruitment/jobs?opening=${encodeURIComponent(x.id)}`, date: x.createdAt.toISOString(), status: x.status }));
      if (can('recruitment.view.candidates') && items.length < take) {
        const candidates = await this.prisma.candidate.findMany({ where: { organizationId: org, isActive: true, deletedAt: null, ...match([(term) => ({ firstName: { contains: term, mode: 'insensitive' } }), (term) => ({ lastName: { contains: term, mode: 'insensitive' } }), (term) => ({ email: { contains: term, mode: 'insensitive' } }), (term) => ({ currentTitle: { contains: term, mode: 'insensitive' } })]) }, select: { id: true, firstName: true, lastName: true, currentTitle: true, email: true, createdAt: true }, take: take - items.length });
        items.push(...candidates.map((x) => ({ id: x.id, category: 'recruitment' as const, title: `${x.firstName} ${x.lastName}`, description: [x.currentTitle, x.email].filter(Boolean).join(' · '), href: `/recruitment/candidates?candidate=${encodeURIComponent(x.id)}`, date: x.createdAt.toISOString() })));
      }
      return items;
    };
    if (can('documents.view') || (profileId && can('documents.self'))) adapters.documents = async (take) => {
      const rows = await this.prisma.employeeDocument.findMany({ where: { organizationId: org, ...(ownOnly && profileId ? { employeeProfileId: profileId } : ownOnly ? { id: '__none__' } : {}), documentType: { isSensitive: can('documents.sensitive.view') || actor.role === 'org_admin' ? undefined : false, ...match([(term) => ({ name: { contains: term, mode: 'insensitive' } })]) }, ...match([(term) => ({ employeeProfile: { employeeId: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { user: { firstName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { lastName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ documentType: { name: { contains: term, mode: 'insensitive' } } })]) }, select: { id: true, employeeProfileId: true, updatedAt: true, documentType: { select: { name: true, isSensitive: true } }, employeeProfile: { select: { employeeId: true, user: { select: { firstName: true, lastName: true } } } } }, orderBy: { updatedAt: 'desc' }, take });
      return rows.map((x) => ({ id: x.id, category: 'documents', title: x.documentType.name, description: `Employee document · ${x.employeeProfile.user.firstName} ${x.employeeProfile.user.lastName} · ${x.employeeProfile.employeeId}`, href: ownOnly ? '/documents' : `/documents/employees/${x.employeeProfileId}`, date: x.updatedAt.toISOString() }));
    };
    if (can('projects.view') || can('projects.manage')) adapters.projects = async (take) => {
      const manager = can('projects.manage') || actor.role === 'org_admin';
      const projectWhere = { organizationId: org, archivedAt: null, ...statuses('projects'), ...(manager ? {} : { members: { some: { userId: actor.sub } } }), ...match([(term) => ({ name: { contains: term, mode: 'insensitive' } }), (term) => ({ code: { contains: term, mode: 'insensitive' } })]) };
      const [projects, tasks] = await Promise.all([this.prisma.project.findMany({ where: projectWhere, select: { id: true, name: true, code: true, status: true }, take }), this.prisma.projectTask.findMany({ where: { organizationId: org, ...statuses('projects'), ...(manager ? {} : { assignees: { some: { userId: actor.sub } } }), ...match([(term) => ({ title: { contains: term, mode: 'insensitive' } }), (term) => ({ project: { name: { contains: term, mode: 'insensitive' } } })]) }, select: { id: true, title: true, status: true, project: { select: { id: true, name: true } } }, take })]);
      return [...projects.map((x) => ({ id: x.id, category: 'projects' as const, title: x.name, description: `Project · ${x.code}`, href: `/projects/${x.id}`, status: String(x.status) })), ...tasks.map((x) => ({ id: x.id, category: 'projects' as const, title: x.title, description: `Task · ${x.project.name}`, href: `/projects/tasks?task=${encodeURIComponent(x.id)}`, status: String(x.status) }))].slice(0, take);
    };
    if (can('vendors.view')) adapters.vendors = async (take) => (await this.prisma.vendor.findMany({ where: { organizationId: org, archivedAt: null, ...statuses('vendors'), ...match([(term) => ({ vendorName: { contains: term, mode: 'insensitive' } }), (term) => ({ vendorCode: { contains: term, mode: 'insensitive' } }), (term) => ({ category: { contains: term, mode: 'insensitive' } })]) }, select: { id: true, vendorName: true, vendorCode: true, category: true, status: true, createdAt: true }, orderBy: { updatedAt: 'desc' }, take })).map((x) => ({ id: x.id, category: 'vendors', title: x.vendorName, description: [x.vendorCode, x.category].filter(Boolean).join(' · '), href: `/vendors?vendor=${encodeURIComponent(x.id)}`, date: x.createdAt.toISOString(), status: String(x.status) }));
    if (can('assets.manage') || (profileId && can('assets.self'))) adapters.assets = async (take) => (await this.prisma.hrAsset.findMany({ where: { organizationId: org, ...statuses('assets'), ...(ownOnly && profileId ? { assignments: { some: { employeeProfileId: profileId, returnedAt: null } } } : ownOnly ? { id: '__none__' } : {}), ...match([(term) => ({ name: { contains: term, mode: 'insensitive' } }), (term) => ({ tagNumber: { contains: term, mode: 'insensitive' } }), (term) => ({ category: { contains: term, mode: 'insensitive' } })]) }, select: { id: true, name: true, tagNumber: true, category: true, status: true }, take })).map((x) => ({ id: x.id, category: 'assets', title: x.name, description: [x.tagNumber, x.category].filter(Boolean).join(' · '), href: `/assets?asset=${encodeURIComponent(x.id)}`, status: String(x.status) }));
    if (can('helpdesk.manage') || (profileId && can('helpdesk.self'))) adapters.helpdesk = async (take) => (await this.prisma.supportTicket.findMany({ where: { organizationId: org, ...statuses('helpdesk'), ...(ownOnly && profileId ? { employeeProfileId: profileId } : ownOnly ? { id: '__none__' } : {}), ...(interpreted.date ? { createdAt: dateBounds() } : {}), ...match([(term) => ({ subject: { contains: term, mode: 'insensitive' } }), (term) => ({ category: { contains: term, mode: 'insensitive' } })]) }, select: { id: true, subject: true, category: true, status: true, createdAt: true }, orderBy: { updatedAt: 'desc' }, take })).map((x) => ({ id: x.id, category: 'helpdesk', title: x.subject, description: x.category, href: `/helpdesk?ticket=${encodeURIComponent(x.id)}`, status: x.status, date: x.createdAt.toISOString() }));
    if (can('training.manage') || (profileId && can('training.self'))) adapters.training = async (take) => {
      const programWhere = { organizationId: org, archivedAt: null, ...(ownOnly && profileId ? { enrollments: { some: { employeeProfileId: profileId } } } : ownOnly ? { id: '__none__' } : {}), ...match([(term) => ({ title: { contains: term, mode: 'insensitive' } }), (term) => ({ category: { contains: term, mode: 'insensitive' } })]) };
      const programs = await this.prisma.trainingProgram.findMany({ where: programWhere, select: { id: true, title: true, category: true, isPublished: true }, take });
      const enrollments = await this.prisma.trainingEnrollment.findMany({ where: { organizationId: org, ...statuses('training'), ...(ownOnly && profileId ? { employeeProfileId: profileId } : ownOnly ? { id: '__none__' } : {}), ...match([(term) => ({ program: { title: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { employeeId: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { user: { firstName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { lastName: { contains: term, mode: 'insensitive' } } } })]) }, select: { id: true, status: true, createdAt: true, program: { select: { id: true, title: true, category: true } }, employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } } }, take });
      return [
        ...programs.map((x) => ({ id: x.id, category: 'training' as const, title: x.title, description: x.category, href: `/training?program=${encodeURIComponent(x.id)}`, status: x.isPublished ? 'Published' : 'Draft' })),
        ...enrollments.map((x) => ({ id: x.id, category: 'training' as const, title: `${x.program.title} · ${x.employeeProfile.user.firstName} ${x.employeeProfile.user.lastName}`, description: `Enrollment · ${x.employeeProfile.employeeId}`, href: `/training?enrollment=${encodeURIComponent(x.id)}`, date: x.createdAt.toISOString(), status: x.status })),
      ].slice(0, take);
    };
    if (can('lifecycle.view') || can('lifecycle.manage') || can('lifecycle.tasks.manage') || can('lifecycle.approve.manager') || (profileId && can('lifecycle.self'))) adapters.lifecycle = async (take) => (await this.prisma.employeeLifecycleCase.findMany({ where: { organizationId: org, ...statuses('lifecycle'), ...((can('lifecycle.view') || can('lifecycle.manage') || can('lifecycle.tasks.manage')) ? {} : can('lifecycle.approve.manager') ? { managerApproverId: actor.sub } : profileId ? { employeeProfileId: profileId } : { id: '__none__' }), ...match([(term) => ({ title: { contains: term, mode: 'insensitive' } }), (term) => ({ employeeProfile: { employeeId: { contains: term, mode: 'insensitive' } } }), (term) => ({ employeeProfile: { user: { firstName: { contains: term, mode: 'insensitive' } } } }), (term) => ({ employeeProfile: { user: { lastName: { contains: term, mode: 'insensitive' } } } })]) }, select: { id: true, title: true, type: true, status: true, effectiveDate: true }, orderBy: { createdAt: 'desc' }, take })).map((x) => ({ id: x.id, category: 'lifecycle', title: x.title, description: `Onboarding & offboarding · ${String(x.type).toLowerCase()}`, href: `/lifecycle/cases/${x.id}`, date: x.effectiveDate.toISOString(), status: String(x.status) }));
    if (actor.role !== 'platform_admin') adapters.settings = async () => {
      const organization = await this.prisma.organization.findFirst({ where: { id: org, deletedAt: null, OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] }, select: { id: true, name: true, email: true, status: true } });
      return organization ? [{ id: organization.id, category: 'settings', title: organization.name, description: organization.email ?? 'Organization settings', href: '/settings', status: String(organization.status) }] : [];
    };
    if (can('subscriptions.view') && (actor.role === 'org_admin' || actor.role === 'hr_manager')) adapters.subscription = async () => {
      const subscription = await this.prisma.tenantSubscription.findFirst({ where: { organizationId: org, plan: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { key: { contains: q, mode: 'insensitive' } }] } }, select: { id: true, status: true, plan: { select: { name: true } } } });
      return subscription ? [{ id: subscription.id, category: 'subscription', title: `${subscription.plan.name} subscription`, description: 'Organization subscription', href: '/subscription', status: String(subscription.status) }] : [];
    };

    let categoryFilter = selected ? [selected] : interpreted.categories;
    if (!categoryFilter.length && Object.keys(interpreted.statuses).length) categoryFilter = Object.keys(interpreted.statuses) as SearchCategory[];
    else if (Object.keys(interpreted.statuses).length) categoryFilter = categoryFilter.filter((category) => Boolean(interpreted.statuses[category]));
    const categories = (Object.keys(adapters) as SearchCategory[]).filter((key) => moduleEnabled(key) && (!categoryFilter.length || categoryFilter.includes(key)));
    const limit = Math.min(50, Math.max(1, query.limit || 12));
    const take = Math.min(1000, query.page * limit + 1);
    const settled = await Promise.allSettled(categories.map(async (category) => ({ category, items: await adapters[category]!(take) })));
    const groups = settled.flatMap((entry) => entry.status === 'fulfilled' ? [entry.value] : []);
    if (categories.length > 0 && groups.length === 0) throw new Error('Global search data sources are unavailable');
    const all = groups.flatMap(({ items }) => items).sort((a, b) => keywordMatchScore(b.title, q) - keywordMatchScore(a.title, q) || (b.date ?? '').localeCompare(a.date ?? '') || a.title.localeCompare(b.title));
    const offset = (query.page - 1) * limit;
    return { items: all.slice(offset, offset + limit), total: all.length, page: query.page, limit, hasMore: all.length > offset + limit, partial: groups.length < categories.length };
  }
}
