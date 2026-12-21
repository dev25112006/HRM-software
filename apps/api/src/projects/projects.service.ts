import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ProjectPriority, ProjectStatus, ProjectTaskPriority, ProjectTaskStatus, Prisma } from '@prisma/client';
import { AuthenticatedRequest } from '../auth/auth.types';
import { DocumentStorage } from '../documents/document-storage';
import { UploadedFile } from '../common/uploaded-file';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectInput, ProjectPatch, ProjectQuery, TaskInput, TaskPatch, TaskQuery } from './projects.dto';

type Actor = NonNullable<AuthenticatedRequest['user']>;
type Access = { organizationId: string; manageAll: boolean };
const TASK_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg', 'image/png', 'image/webp', 'video/mp4',
]);

@Injectable()
export class ProjectsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProjectsService.name);
  private cleanupTimer?: NodeJS.Timeout;
  private processingCleanup = false;
  private cleanupFailures = 0;
  private lastCleanupFailureLogAt = 0;

  constructor(private readonly prisma: PrismaService, private readonly storage: DocumentStorage) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    void this.processAttachmentCleanup();
    this.cleanupTimer = setInterval(() => void this.processAttachmentCleanup(), 30_000);
    this.cleanupTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  private async access(actor: Actor): Promise<Access> {
    if (!actor.orgId) throw new ForbiddenException('Organization context is required');
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { organizationId: actor.orgId, userId: actor.sub, isActive: true, accountAccessStatus: 'ACTIVE', user: { isActive: true, deletedAt: null }, organization: { deletedAt: null } },
      include: { role: { select: { key: true } } },
    });
    if (!membership) throw new ForbiddenException('Active organization membership required');
    const manageAll = membership.role?.key === 'org_admin' || actor.permissions?.includes('projects.manage') === true;
    if (!manageAll && !actor.permissions?.includes('projects.view')) throw new ForbiddenException('Project view permission required');
    return { organizationId: actor.orgId, manageAll };
  }

  private async validateUsers(
    organizationId: string,
    ids: string[],
    client: Pick<Prisma.TransactionClient, 'organizationMembership'> | Pick<PrismaService, 'organizationMembership'> = this.prisma,
  ) {
    const uniqueIds = [...new Set(ids.filter(Boolean))];
    if (!uniqueIds.length) return;
    const memberships = await client.organizationMembership.findMany({
      where: { organizationId, userId: { in: uniqueIds }, isActive: true, accountAccessStatus: 'ACTIVE', user: { isActive: true, deletedAt: null } },
      select: { userId: true },
    });
    if (memberships.length !== uniqueIds.length) {
      throw new BadRequestException('Every project manager, member, and assignee must be an active user in this organization');
    }
  }

  private async projectFor(actor: Actor, id: string, write = false) {
    const access = await this.access(actor);
    const project = await this.prisma.project.findFirst({
      where: { id, organizationId: access.organizationId, archivedAt: null },
      select: { id: true, organizationId: true, managerId: true, members: { select: { userId: true } } },
    });
    if (!project) throw new NotFoundException('Project not found');
    const projectManager = project.managerId === actor.sub;
    const projectMember = project.members.some((member) => member.userId === actor.sub);
    if (!access.manageAll && !projectManager && !projectMember) throw new NotFoundException('Project not found');
    if (write && !access.manageAll && !projectManager) throw new ForbiddenException('Only project managers can manage this project');
    return { ...access, project, projectManager, projectMember };
  }

  async members(actor: Actor) {
    const { organizationId } = await this.access(actor);
    return this.prisma.organizationMembership.findMany({
      where: { organizationId, isActive: true, user: { isActive: true, deletedAt: null } },
      select: { user: { select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true } } },
      orderBy: { user: { firstName: 'asc' } },
    });
  }

  async list(actor: Actor, query: ProjectQuery) {
    const { organizationId, manageAll } = await this.access(actor);
    const page = query.page || 1;
    const limit = query.limit || 20;
    const where: Prisma.ProjectWhereInput = {
      organizationId,
      archivedAt: null,
      ...(query.status ? { status: query.status as ProjectStatus } : {}),
      ...(query.priority ? { priority: query.priority as ProjectPriority } : {}),
      ...(query.search ? { OR: [
        { name: { contains: query.search.trim(), mode: 'insensitive' } },
        { code: { contains: query.search.trim(), mode: 'insensitive' } },
        { description: { contains: query.search.trim(), mode: 'insensitive' } },
      ] } : {}),
      ...(!manageAll ? { OR: [
        ...(query.search ? [{ name: { contains: query.search.trim(), mode: 'insensitive' as const } }, { code: { contains: query.search.trim(), mode: 'insensitive' as const } }, { description: { contains: query.search.trim(), mode: 'insensitive' as const } }] : []),
      ] } : {}),
    };
    // Put visibility and search predicates in a single OR so non-managers never
    // broaden access by supplying a search term.
    if (!manageAll) {
      const searchTerms: Prisma.ProjectWhereInput[] = query.search ? [
        { name: { contains: query.search.trim(), mode: 'insensitive' } },
        { code: { contains: query.search.trim(), mode: 'insensitive' } },
        { description: { contains: query.search.trim(), mode: 'insensitive' } },
      ] : [];
      where.OR = [
        { members: { some: { userId: actor.sub } } },
        { managerId: actor.sub },
      ];
      if (searchTerms.length) where.AND = [{ OR: searchTerms }];
    }
    const sortBy = query.sortBy ?? 'updatedAt';
    const sortOrder = query.sortOrder ?? 'desc';
    const [projects, total] = await this.prisma.$transaction([
      this.prisma.project.findMany({
        where,
        include: {
          manager: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
          members: { include: { user: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } } },
          tasks: { where: { archivedAt: null }, select: { status: true, estimatedHours: true } },
        },
        orderBy: { [sortBy]: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.project.count({ where }),
    ]);
    return {
      items: projects.map((project) => ({
        ...project,
        taskCount: project.tasks.length,
        completedCount: project.tasks.filter((task) => task.status === 'COMPLETED').length,
        estimatedHours: project.tasks.reduce((total, task) => total + Number(task.estimatedHours ?? 0), 0),
        progress: project.tasks.length ? Math.round(project.tasks.filter((task) => task.status === 'COMPLETED').length * 100 / project.tasks.length) : 0,
      })),
      total, page, limit,
    };
  }

  async stats(actor: Actor) {
    const { organizationId, manageAll } = await this.access(actor);
    const projectVisibility: Prisma.ProjectWhereInput = manageAll ? {} : { OR: [{ members: { some: { userId: actor.sub } } }, { managerId: actor.sub }] };
    const projectWhere: Prisma.ProjectWhereInput = { organizationId, archivedAt: null, ...projectVisibility };
    const taskVisibility: Prisma.ProjectTaskWhereInput = manageAll
      ? {}
      : { OR: [{ assignees: { some: { userId: actor.sub } } }, { project: { is: { OR: [{ members: { some: { userId: actor.sub } } }, { managerId: actor.sub }] } } }] };
    const taskWhere: Prisma.ProjectTaskWhereInput = { organizationId, archivedAt: null, project: { is: { organizationId, archivedAt: null } }, ...taskVisibility };
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const end = new Date(today.getTime() + 30 * 86400000);
    const [projects, activeProjects, completedProjects, overdueProjects, totalTasks, completedTasks, inProgressTasks, overdueTasks, assignedTasks, progressProjects, upcomingProjects, upcomingTasks] = await Promise.all([
      this.prisma.project.count({ where: projectWhere }),
      this.prisma.project.count({ where: { ...projectWhere, status: 'ACTIVE' } }),
      this.prisma.project.count({ where: { ...projectWhere, status: 'COMPLETED' } }),
      this.prisma.project.count({ where: { ...projectWhere, deadline: { lt: today }, status: { notIn: ['COMPLETED', 'CANCELLED'] } } }),
      this.prisma.projectTask.count({ where: taskWhere }),
      this.prisma.projectTask.count({ where: { ...taskWhere, status: 'COMPLETED' } }),
      this.prisma.projectTask.count({ where: { ...taskWhere, status: 'IN_PROGRESS' } }),
      this.prisma.projectTask.count({ where: { ...taskWhere, dueDate: { lt: today }, status: { not: 'COMPLETED' } } }),
      this.prisma.projectTask.count({ where: { ...taskWhere, assignees: { some: { userId: actor.sub } } } }),
      this.prisma.project.findMany({ where: projectWhere, take: 8, orderBy: { updatedAt: 'desc' }, select: { id: true, name: true, code: true, status: true, deadline: true, tasks: { where: { archivedAt: null }, select: { id: true, status: true } } } }),
      this.prisma.project.findMany({ where: { ...projectWhere, deadline: { gte: today, lte: end }, status: { notIn: ['COMPLETED', 'CANCELLED'] } }, take: 8, orderBy: { deadline: 'asc' }, select: { id: true, name: true, deadline: true, status: true } }),
      this.prisma.projectTask.findMany({ where: { ...taskWhere, dueDate: { gte: today, lte: end }, status: { not: 'COMPLETED' } }, take: 8, orderBy: { dueDate: 'asc' }, select: { id: true, title: true, dueDate: true, project: { select: { id: true, name: true } } } }),
    ]);
    const visibleIds = progressProjects.map((project) => project.id);
    const recentActivity = visibleIds.length ? await this.prisma.auditLog.findMany({
      where: { organizationId, entityType: { in: ['Project', 'ProjectTask'] }, entityId: { in: [...visibleIds, ...progressProjects.flatMap((project) => project.tasks.map((task) => task.id))] }, action: { startsWith: 'project.' } },
      orderBy: { createdAt: 'desc' }, take: 8,
      select: { id: true, action: true, entityType: true, createdAt: true, user: { select: { firstName: true, lastName: true } } },
    }) : [];
    return {
      projects, activeProjects, completedProjects, overdueProjects, totalTasks, completedTasks, inProgressTasks, overdueTasks,
      assignedTasks,
      projectProgress: progressProjects.map((project) => {
        const completed = project.tasks.filter((task) => task.status === 'COMPLETED').length;
        return { id: project.id, name: project.name, code: project.code, status: project.status, deadline: project.deadline, totalTasks: project.tasks.length, completedTasks: completed, progress: project.tasks.length ? Math.round(completed * 100 / project.tasks.length) : 0 };
      }),
      upcomingDeadlines: [
        ...upcomingProjects.map((project) => ({ kind: 'project' as const, id: project.id, title: project.name, dueDate: project.deadline, status: project.status })),
        ...upcomingTasks.map((task) => ({ kind: 'task' as const, id: task.id, title: task.title, dueDate: task.dueDate, project: task.project })),
      ].sort((a, b) => new Date(a.dueDate ?? 0).getTime() - new Date(b.dueDate ?? 0).getTime()).slice(0, 10),
      recentActivity,
    };
  }

  async statsSummary(actor: Actor) {
    const { organizationId, manageAll } = await this.access(actor);
    const projectVisibility: Prisma.ProjectWhereInput = manageAll ? {} : { OR: [{ members: { some: { userId: actor.sub } } }, { managerId: actor.sub }] };
    const projects = await this.prisma.project.count({ where: { organizationId, archivedAt: null, ...projectVisibility } });
    return { projects };
  }

  async get(actor: Actor, id: string) {
    const access = await this.projectFor(actor, id);
    const project = await this.prisma.project.findFirst({
      where: { id, organizationId: access.organizationId, archivedAt: null },
      include: {
        manager: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        members: { include: { user: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } } },
        tasks: {
          where: { archivedAt: null },
          include: {
            assignees: { include: { user: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } } },
            comments: { include: { author: { select: { id: true, firstName: true, lastName: true } } }, orderBy: { createdAt: 'asc' } },
            attachments: { orderBy: { createdAt: 'desc' }, select: { id: true, fileName: true, mimeType: true, fileSize: true, uploadedById: true, createdAt: true } },
          },
          orderBy: { dueDate: 'asc' },
        },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    const activity = await this.prisma.auditLog.findMany({
      where: { organizationId: access.organizationId, entityType: { in: ['Project', 'ProjectTask'] }, entityId: { in: [id, ...project.tasks.map((task) => task.id)] }, action: { startsWith: 'project.' } },
      orderBy: { createdAt: 'desc' }, take: 50,
      select: { id: true, action: true, entityType: true, entityId: true, createdAt: true, user: { select: { firstName: true, lastName: true } } },
    });
    return { ...project, activity };
  }

  async create(actor: Actor, dto: ProjectInput) {
    const access = await this.access(actor);
    const { organizationId } = access;
    if (!access.manageAll) throw new ForbiddenException('Project management permission required');
    const name = dto.name.trim();
    if (name.length < 2) throw new BadRequestException('Project name must contain at least 2 non-space characters');
    const code = (dto.code?.trim() || name.replace(/[^a-z0-9]/gi, '').slice(0, 8)).toUpperCase();
    if (!code) throw new BadRequestException('Project code is required');
    this.validateDateOrder(dto.startDate, dto.deadline, 'Project start date must be on or before its deadline');
    const members = [...new Set([...(dto.memberIds ?? []), ...(dto.managerId ? [dto.managerId] : [])])];
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.validateUsers(organizationId, members, tx);
        const project = await tx.project.create({
          data: {
            organizationId, code, name, description: dto.description?.trim() || null,
            managerId: dto.managerId ?? null, startDate: this.date(dto.startDate), deadline: this.date(dto.deadline),
            priority: dto.priority as ProjectPriority | undefined, status: dto.status as ProjectStatus | undefined,
            category: dto.category?.trim() || null, tags: dto.tags?.map((tag) => tag.trim()).filter(Boolean) ?? [], color: dto.color,
            createdById: actor.sub, members: { create: members.map((userId) => ({ organizationId, userId })) },
          },
        });
        await tx.auditLog.create({ data: { organizationId, userId: actor.sub, action: 'project.create', entityType: 'Project', entityId: project.id, newValues: { code, name: project.name } } });
        return project;
      });
    } catch (error) { this.handleUniqueCode(error); }
  }

  async update(actor: Actor, id: string, dto: ProjectPatch) {
    const access = await this.projectFor(actor, id, true);
    const current = await this.prisma.project.findFirst({ where: { id, organizationId: access.organizationId, archivedAt: null }, include: { members: { select: { userId: true } } } });
    if (!current) throw new NotFoundException('Project not found');
    this.validateDateOrder(
      dto.startDate === undefined ? current.startDate?.toISOString() : dto.startDate ?? undefined,
      dto.deadline === undefined ? current.deadline?.toISOString() : dto.deadline ?? undefined,
      'Project start date must be on or before its deadline',
    );
    const managerId = dto.managerId === undefined ? current.managerId : dto.managerId;
    const members = dto.memberIds === undefined ? current.members.map((member) => member.userId) : dto.memberIds;
    const nextMembers = [...new Set([...members, ...(managerId ? [managerId] : [])])];
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.memberIds !== undefined || dto.managerId !== undefined) {
          await this.validateUsers(access.organizationId, nextMembers, tx);
        }
        const updated = await tx.project.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
            ...(dto.code !== undefined ? { code: dto.code.trim().toUpperCase() } : {}),
            ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
            ...(dto.managerId !== undefined ? { managerId: dto.managerId } : {}),
            ...(dto.startDate !== undefined ? { startDate: this.date(dto.startDate) } : {}),
            ...(dto.deadline !== undefined ? { deadline: this.date(dto.deadline) } : {}),
            ...(dto.priority !== undefined ? { priority: dto.priority as ProjectPriority } : {}),
            ...(dto.status !== undefined ? { status: dto.status as ProjectStatus } : {}),
            ...(dto.category !== undefined ? { category: dto.category.trim() || null } : {}),
            ...(dto.tags !== undefined ? { tags: dto.tags.map((tag) => tag.trim()).filter(Boolean) } : {}),
            ...(dto.color !== undefined ? { color: dto.color } : {}),
            ...(dto.memberIds !== undefined || dto.managerId !== undefined ? { members: { deleteMany: {}, create: nextMembers.map((userId) => ({ organizationId: access.organizationId, userId })) } } : {}),
          },
        });
        await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: actor.sub, action: 'project.update', entityType: 'Project', entityId: id, oldValues: { status: current.status, name: current.name }, newValues: { changedFields: Object.keys(dto) } } });
        return updated;
      });
    } catch (error) { this.handleUniqueCode(error); }
  }

  async archive(actor: Actor, id: string) {
    const access = await this.projectFor(actor, id, true);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.project.updateMany({ where: { id, organizationId: access.organizationId, archivedAt: null }, data: { archivedAt: new Date() } });
      if (!result.count) throw new NotFoundException('Project not found');
      await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: actor.sub, action: 'project.archive', entityType: 'Project', entityId: id } });
    });
    return { archived: true };
  }

  async tasks(actor: Actor, query: TaskQuery) {
    const { organizationId, manageAll } = await this.access(actor);
    const from = query.dueFrom ? this.date(query.dueFrom)! : undefined;
    const to = query.dueTo ? this.date(query.dueTo)! : undefined;
    if (from && to && from > to) throw new BadRequestException('Due date range start must be on or before its end');
    if (from && to && to.getTime() - from.getTime() > 366 * 3 * 86400000) throw new BadRequestException('Task due date range cannot exceed three years');
    const where: Prisma.ProjectTaskWhereInput = {
      organizationId, archivedAt: null,
      project: { is: { organizationId, archivedAt: null } },
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.status ? { status: query.status as ProjectTaskStatus } : {}),
      ...(query.priority ? { priority: query.priority as ProjectTaskPriority } : {}),
      ...(query.search ? { OR: [ { title: { contains: query.search.trim(), mode: 'insensitive' } }, { description: { contains: query.search.trim(), mode: 'insensitive' } }, { project: { name: { contains: query.search.trim(), mode: 'insensitive' } } } ] } : {}),
      ...(from || to ? { dueDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    };
    if (!manageAll) where.assignees = { some: { userId: actor.sub } };
    else if (query.assigneeId) where.assignees = { some: { userId: query.assigneeId } };
    return this.prisma.projectTask.findMany({
      where,
      include: {
        project: { select: { id: true, name: true, code: true } },
        assignees: { include: { user: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } } },
        comments: { include: { author: { select: { id: true, firstName: true, lastName: true } } }, orderBy: { createdAt: 'asc' } },
        attachments: { orderBy: { createdAt: 'desc' }, select: { id: true, fileName: true, mimeType: true, fileSize: true, uploadedById: true, createdAt: true } },
      },
      orderBy: { [query.sortBy ?? 'updatedAt']: query.sortOrder ?? 'desc' },
      take: 500,
    });
  }

  async createTask(actor: Actor, dto: TaskInput) {
    const access = await this.projectFor(actor, dto.projectId, true);
    this.validateDateOrder(dto.startDate, dto.dueDate, 'Task start date must be on or before its due date');
    const ids = [...new Set(dto.assigneeIds ?? [])];
    if (ids.some((userId) => !access.project.members.some((member) => member.userId === userId) && userId !== access.project.managerId)) {
      throw new BadRequestException('Task assignees must belong to the project team');
    }
    return this.prisma.$transaction(async (tx) => {
      await this.validateUsers(access.organizationId, ids, tx);
      const task = await tx.projectTask.create({
        data: {
          organizationId: access.organizationId, projectId: dto.projectId, title: dto.title.trim(), description: dto.description?.trim() || null,
          priority: dto.priority as ProjectTaskPriority | undefined, status: dto.status as ProjectTaskStatus | undefined,
          startDate: this.date(dto.startDate), dueDate: this.date(dto.dueDate), estimatedHours: dto.estimatedHours,
          labels: dto.labels?.map((label) => label.trim()).filter(Boolean) ?? [], createdById: actor.sub,
          assignees: { create: ids.map((userId) => ({ organizationId: access.organizationId, userId })) },
        },
      });
      await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: actor.sub, action: 'project.task.create', entityType: 'ProjectTask', entityId: task.id, newValues: { projectId: dto.projectId, title: task.title } } });
      return task;
    });
  }

  async patchTask(actor: Actor, id: string, dto: TaskPatch) {
    const access = await this.access(actor);
    const task = await this.prisma.projectTask.findFirst({
      where: { id, organizationId: access.organizationId, archivedAt: null, project: { archivedAt: null } },
      include: { assignees: true, project: { include: { members: true } } },
    });
    if (!task) throw new NotFoundException('Task not found');
    const projectManager = access.manageAll || task.project.managerId === actor.sub;
    const assigned = task.assignees.some((assignee) => assignee.userId === actor.sub);
    if (!projectManager && !assigned) throw new ForbiddenException('You must be assigned to this task to update it');
    if (!projectManager && Object.keys(dto).some((key) => key !== 'status')) throw new ForbiddenException('Only project managers can change task details');
    this.validateDateOrder(dto.startDate === undefined ? task.startDate?.toISOString() : dto.startDate ?? undefined, dto.dueDate === undefined ? task.dueDate?.toISOString() : dto.dueDate ?? undefined, 'Task start date must be on or before its due date');
    const ids = dto.assigneeIds === undefined ? undefined : [...new Set(dto.assigneeIds)];
    if (ids) {
      if (ids.some((userId) => !task.project.members.some((member) => member.userId === userId) && userId !== task.project.managerId)) throw new BadRequestException('Task assignees must belong to the project team');
    }
    return this.prisma.$transaction(async (tx) => {
      if (ids) await this.validateUsers(access.organizationId, ids, tx);
      const updated = await tx.projectTask.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority as ProjectTaskPriority } : {}),
          ...(dto.status !== undefined ? { status: dto.status as ProjectTaskStatus } : {}),
          ...(dto.startDate !== undefined ? { startDate: this.date(dto.startDate) } : {}),
          ...(dto.dueDate !== undefined ? { dueDate: this.date(dto.dueDate) } : {}),
          ...(dto.estimatedHours !== undefined ? { estimatedHours: dto.estimatedHours } : {}),
          ...(dto.labels !== undefined ? { labels: dto.labels.map((label) => label.trim()).filter(Boolean) } : {}),
          ...(ids !== undefined ? { assignees: { deleteMany: {}, create: ids.map((userId) => ({ organizationId: access.organizationId, userId })) } } : {}),
        },
      });
      await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: actor.sub, action: 'project.task.update', entityType: 'ProjectTask', entityId: id, newValues: { changedFields: Object.keys(dto) } } });
      return updated;
    });
  }

  async archiveTask(actor: Actor, id: string) {
    const access = await this.access(actor);
    const task = await this.prisma.projectTask.findFirst({ where: { id, organizationId: access.organizationId, archivedAt: null }, select: { id: true, projectId: true, project: { select: { managerId: true } } } });
    if (!task) throw new NotFoundException('Task not found');
    if (!access.manageAll && task.project.managerId !== actor.sub) throw new ForbiddenException('Only project managers can archive tasks');
    await this.prisma.$transaction(async (tx) => {
      await tx.projectTask.update({ where: { id }, data: { archivedAt: new Date() } });
      await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: actor.sub, action: 'project.task.archive', entityType: 'ProjectTask', entityId: id, newValues: { projectId: task.projectId } } });
    });
    return { archived: true };
  }

  async comment(actor: Actor, id: string, body: string) {
    const access = await this.access(actor);
    if (!body?.trim() || body.trim().length > 5000) throw new BadRequestException('Comment must be 1 to 5000 characters');
    const task = await this.prisma.projectTask.findFirst({
      where: { id, organizationId: access.organizationId, archivedAt: null, project: { archivedAt: null } },
      include: { assignees: { select: { userId: true } }, project: { select: { managerId: true, members: { select: { userId: true } } } } },
    });
    if (!task) throw new NotFoundException('Task not found');
    const canComment = access.manageAll || task.project.managerId === actor.sub || task.assignees.some((item) => item.userId === actor.sub) || task.project.members.some((item) => item.userId === actor.sub);
    if (!canComment) throw new NotFoundException('Task not found');
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.projectTaskComment.create({ data: { organizationId: access.organizationId, taskId: id, authorId: actor.sub, body: body.trim() }, include: { author: { select: { id: true, firstName: true, lastName: true } } } });
      await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: actor.sub, action: 'project.task.comment', entityType: 'ProjectTask', entityId: id, newValues: { commentId: created.id } } });
      return created;
    });
  }

  async uploadAttachment(actor: Actor, taskId: string, file?: UploadedFile) {
    const access = await this.access(actor);
    if (!file?.buffer?.length) throw new BadRequestException('Choose an attachment to upload');
    if (!TASK_ATTACHMENT_MIMES.has(file.mimetype)) throw new BadRequestException('Supported task attachments are PDF, DOC, DOCX, JPG, PNG, WebP, and MP4');
    const task = await this.prisma.projectTask.findFirst({
      where: { id: taskId, organizationId: access.organizationId, archivedAt: null, project: { archivedAt: null } },
      include: { assignees: { select: { userId: true } }, project: { select: { managerId: true, members: { select: { userId: true } } } } },
    });
    if (!task) throw new NotFoundException('Task not found');
    const canAccess = access.manageAll || task.project.managerId === actor.sub || task.assignees.some((item) => item.userId === actor.sub) || task.project.members.some((item) => item.userId === actor.sub);
    if (!canAccess) throw new NotFoundException('Task not found');
    const stored = await this.storage.save(file, { organizationId: access.organizationId, ownerId: actor.sub, category: 'project-task-attachments' });
    try {
      return await this.prisma.$transaction(async (tx) => {
        const currentTask = await tx.projectTask.findFirst({
          where: { id: taskId, organizationId: access.organizationId, archivedAt: null, project: { archivedAt: null } },
          include: { assignees: { select: { userId: true } }, project: { select: { managerId: true, members: { select: { userId: true } } } } },
        });
        if (!currentTask) throw new NotFoundException('Task not found');
        const stillAuthorized = access.manageAll || currentTask.project.managerId === actor.sub || currentTask.assignees.some((item) => item.userId === actor.sub) || currentTask.project.members.some((item) => item.userId === actor.sub);
        if (!stillAuthorized) throw new NotFoundException('Task not found');
        const activeMembership = await tx.organizationMembership.findFirst({ where: { organizationId: access.organizationId, userId: actor.sub, isActive: true, accountAccessStatus: 'ACTIVE' }, select: { id: true } });
        if (!activeMembership) throw new ForbiddenException('Active organization membership required');
        const attachment = await tx.projectTaskAttachment.create({
          data: { organizationId: access.organizationId, taskId, storageKey: stored.storageKey, fileName: stored.originalFilename, mimeType: stored.mimeType, fileSize: stored.fileSize, uploadedById: actor.sub },
        });
        await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: actor.sub, action: 'project.task.attachment.upload', entityType: 'ProjectTask', entityId: taskId, newValues: { attachmentId: attachment.id, fileName: attachment.fileName } } });
        return attachment;
      });
    } catch (error) {
      try {
        await this.prisma.projectTaskAttachmentCleanup.upsert({
          where: { storageKey: stored.storageKey },
          create: { storageKey: stored.storageKey },
          update: {},
        });
        await this.processAttachmentCleanup();
      } catch {
        this.logger.warn(JSON.stringify({ event: 'project.attachment.cleanup_enqueue_failed', storageKey: stored.storageKey }));
      }
      throw error;
    }
  }

  async attachment(actor: Actor, taskId: string, attachmentId: string) {
    const access = await this.access(actor);
    const attachment = await this.prisma.projectTaskAttachment.findFirst({
      where: { id: attachmentId, taskId, organizationId: access.organizationId, task: { archivedAt: null, project: { archivedAt: null } } },
      include: { task: { include: { assignees: { select: { userId: true } }, project: { select: { managerId: true, members: { select: { userId: true } } } } } } },
    });
    if (!attachment) throw new NotFoundException('Task attachment not found');
    const canAccess = access.manageAll || attachment.task.project.managerId === actor.sub || attachment.task.assignees.some((item) => item.userId === actor.sub) || attachment.task.project.members.some((item) => item.userId === actor.sub);
    if (!canAccess) throw new NotFoundException('Task attachment not found');
    return { data: await this.storage.read(attachment.storageKey), fileName: attachment.fileName, mimeType: attachment.mimeType };
  }

  async removeAttachment(actor: Actor, taskId: string, attachmentId: string) {
    const access = await this.access(actor);
    const attachment = await this.prisma.projectTaskAttachment.findFirst({
      where: { id: attachmentId, taskId, organizationId: access.organizationId },
      select: {
        id: true, storageKey: true, uploadedById: true,
        task: { select: { assignees: { select: { userId: true } }, project: { select: { managerId: true, members: { select: { userId: true } } } } } },
      },
    });
    if (!attachment) throw new NotFoundException('Task attachment not found');
    const canAccess = access.manageAll || attachment.task.project.managerId === actor.sub || attachment.task.assignees.some((item) => item.userId === actor.sub) || attachment.task.project.members.some((item) => item.userId === actor.sub);
    if (!canAccess) throw new NotFoundException('Task attachment not found');
    if (!access.manageAll && attachment.task.project.managerId !== actor.sub && attachment.uploadedById !== actor.sub) throw new ForbiddenException('You cannot remove this attachment');
    await this.prisma.$transaction(async (tx) => {
      await tx.projectTaskAttachment.delete({ where: { id: attachment.id } });
      await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: actor.sub, action: 'project.task.attachment.remove', entityType: 'ProjectTask', entityId: taskId, newValues: { attachmentId } } });
    });
    await this.processAttachmentCleanup();
    return { removed: true };
  }

  private async processAttachmentCleanup() {
    if (this.processingCleanup || this.stopped()) return;
    this.processingCleanup = true;
    try {
      // A failed upload transaction cannot fire the attachment delete trigger.
      // Queue old, unreferenced files as a fallback after allowing the upload
      // transaction time to finish.
      await this.prisma.$executeRaw`
        INSERT INTO "ProjectTaskAttachmentCleanup" ("storageKey")
        SELECT file."storageKey" FROM "StoredFile" file
        WHERE file."category" = 'project-task-attachments'
          AND file."createdAt" < CURRENT_TIMESTAMP - INTERVAL '5 minutes'
          AND NOT EXISTS (SELECT 1 FROM "ProjectTaskAttachment" attachment WHERE attachment."storageKey" = file."storageKey")
        ON CONFLICT ("storageKey") DO NOTHING`;

      for (let count = 0; count < 20; count += 1) {
        const [job] = await this.prisma.$queryRaw<Array<{ storageKey: string; attempts: number }>>`
          UPDATE "ProjectTaskAttachmentCleanup" cleanup
          SET "lockedAt" = CURRENT_TIMESTAMP, "attempts" = cleanup."attempts" + 1
          WHERE cleanup."storageKey" = (
            SELECT candidate."storageKey" FROM "ProjectTaskAttachmentCleanup" candidate
            WHERE candidate."nextAttemptAt" <= CURRENT_TIMESTAMP
              AND (candidate."lockedAt" IS NULL OR candidate."lockedAt" < CURRENT_TIMESTAMP - INTERVAL '5 minutes')
            ORDER BY candidate."nextAttemptAt", candidate."createdAt"
            FOR UPDATE SKIP LOCKED LIMIT 1
          )
          RETURNING cleanup."storageKey", cleanup."attempts"`;
        if (!job) break;
        try {
          await this.storage.remove(job.storageKey);
          await this.prisma.projectTaskAttachmentCleanup.deleteMany({ where: { storageKey: job.storageKey } });
        } catch {
          const delaySeconds = Math.min(21_600, 30 * (2 ** Math.min(job.attempts - 1, 10)));
          await this.prisma.projectTaskAttachmentCleanup.updateMany({
            where: { storageKey: job.storageKey },
            data: { lockedAt: null, nextAttemptAt: new Date(Date.now() + delaySeconds * 1000), lastErrorCode: 'STORAGE_CLEANUP_FAILED' },
          });
          this.logger.warn(JSON.stringify({ event: 'project.attachment.cleanup_retry_scheduled', attempts: job.attempts, delaySeconds }));
        }
      }
      this.cleanupFailures = 0;
    } catch (error) {
      const errorType = error instanceof Error ? error.name : 'UnknownError';
      this.cleanupFailures += 1;
      const now = Date.now();
      if (this.cleanupFailures === 1 || now - this.lastCleanupFailureLogAt >= 5 * 60_000) {
        this.logger.warn(JSON.stringify({ event: 'project.attachment.cleanup_worker_failed', errorType, failures: this.cleanupFailures }));
        this.lastCleanupFailureLogAt = now;
      }
    } finally {
      this.processingCleanup = false;
    }
  }

  private stopped() { return process.env.NODE_ENV === 'test'; }

  private validateDateOrder(start?: string, end?: string, message = 'Start date must be on or before end date') {
    if (start && end && new Date(start).getTime() > new Date(end).getTime()) throw new BadRequestException(message);
  }

  private date(value?: string | null): Date | null | undefined {
    return value === undefined ? undefined : value === null || value === '' ? null : new Date(value);
  }

  private handleUniqueCode(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new BadRequestException('That project code is already in use in this organization');
    throw error;
  }
}
