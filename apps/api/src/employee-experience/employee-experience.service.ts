import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { JwtPayload } from '../auth/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentStorage } from '../documents/document-storage';
import { NotificationsService } from '../notifications/notifications.service';
import { AssetRequestDto, AssignAssetDto, BulkAssetAssignmentDto, CreateAssetDto, CreateSupportTicketDto, ResolveAssetRequestDto, ReturnAssetDto, TicketCommentDto, TicketManagementDto, TrainingAssignmentDto, TrainingProgramDto, UpdateAssetDto, UpdateTrainingProgramDto } from './employee-experience.dto';
import { UploadedFile } from '../common/uploaded-file';
import { parseCsv } from '../common/tabular-files';

type Db = PrismaService | Prisma.TransactionClient;

@Injectable()
export class EmployeeExperienceService {
  private readonly logger = new Logger(EmployeeExperienceService.name);
  constructor(private readonly prisma: PrismaService, private readonly storage: DocumentStorage, @Optional() private readonly notifications?: NotificationsService) {}

  private query<T>(db: Db, sql: Prisma.Sql) { return db.$queryRaw<T[]>(sql); }
  private execute(db: Db, sql: Prisma.Sql) { return db.$executeRaw(sql); }
  private async audit(db: Db, user: JwtPayload, action: string, entityType: string, entityId: string, newValues: Record<string, unknown>) {
    const organizationId = this.organization(user);
    await this.execute(db, Prisma.sql`INSERT INTO "AuditLog" ("id", "userId", "organizationId", "action", "entityType", "entityId", "newValues", "createdAt") VALUES (${randomUUID()}, ${user.sub}, ${organizationId}, ${action}, ${entityType}, ${entityId}, ${JSON.stringify(newValues)}::jsonb, NOW())`);
  }
  private organization(user: JwtPayload) {
    if (!user.orgId) throw new ForbiddenException('Organization context is required');
    return user.orgId;
  }
  private permission(user: JwtPayload, key: string) {
    if (!Array.isArray(user.permissions) || !user.permissions.includes(key)) throw new ForbiddenException(`Missing ${key} permission`);
  }
  private validateTrainingVideoUrl(value?: string) {
    if (!value?.trim()) return null;
    let url: URL;
    try { url = new URL(value.trim()); } catch { throw new BadRequestException('Enter a valid YouTube or Google Drive URL'); }
    if (url.protocol !== 'https:') throw new BadRequestException('Training video links must use HTTPS');
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const youtube = ['youtube.com', 'm.youtube.com', 'youtu.be'].includes(host);
    const drive = ['drive.google.com', 'docs.google.com'].includes(host);
    if (!youtube && !drive) throw new BadRequestException('Only YouTube and Google Drive training links are supported');
    if (youtube) {
      const id = host === 'youtu.be' ? url.pathname.split('/').filter(Boolean)[0] : url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.startsWith('/embed/') ? url.pathname.split('/')[2] : null;
      if (!id || !/^[A-Za-z0-9_-]{6,20}$/.test(id)) throw new BadRequestException('The YouTube link does not contain a valid video ID');
    } else if (!url.pathname.match(/\/(file\/d|document\/d|spreadsheets\/d|presentation\/d)\/[^/]+/) && !url.searchParams.has('id')) {
      throw new BadRequestException('The Google Drive link does not identify a shared file');
    }
    return url.toString();
  }
  private ticketAccessPermission(user: JwtPayload) {
    if (!Array.isArray(user.permissions) || !user.permissions.some((permission) => permission === 'helpdesk.self' || permission === 'helpdesk.manage')) {
      throw new ForbiddenException('Missing helpdesk.self or helpdesk.manage permission');
    }
  }
  private async employeeProfile(user: JwtPayload) {
    const orgId = this.organization(user);
    const rows = await this.query<{ id: string }>(this.prisma, Prisma.sql`SELECT ep."id" FROM "EmployeeProfile" ep JOIN "OrganizationMembership" m ON m."userId" = ep."userId" AND m."organizationId" = ep."organizationId" AND m."isActive" = TRUE JOIN "Organization" o ON o."id" = ep."organizationId" AND o."deletedAt" IS NULL WHERE ep."userId" = ${user.sub} AND ep."organizationId" = ${orgId} AND ep."deletedAt" IS NULL LIMIT 1`);
    if (!rows[0]) throw new NotFoundException('Your employee profile was not found');
    return rows[0].id;
  }

  async myTraining(user: JwtPayload) {
    this.permission(user, 'training.self'); const orgId = this.organization(user); const employeeId = await this.employeeProfile(user);
    return this.query(this.prisma, Prisma.sql`SELECT e."id" AS "enrollmentId", e."status", e."startedAt", e."completedAt", e."createdAt" AS "assignedAt", p."id" AS "programId", p."title", p."description", p."learningObjectives", p."provider", p."instructor", p."category", p."videoUrl", p."startsAt", p."endsAt" FROM "TrainingEnrollment" e JOIN "TrainingProgram" p ON p."id" = e."programId" AND p."organizationId" = e."organizationId" WHERE e."organizationId" = ${orgId} AND e."employeeProfileId" = ${employeeId} AND e."status" <> 'CANCELLED' AND p."archivedAt" IS NULL ORDER BY COALESCE(p."startsAt", e."createdAt") DESC`);
  }

  async trainingCatalog(user: JwtPayload) {
    this.permission(user, 'training.self'); const orgId = this.organization(user); const employeeId = await this.employeeProfile(user);
    return this.query(this.prisma, Prisma.sql`SELECT p."id", p."title", p."description", p."learningObjectives", p."provider", p."instructor", p."category", p."videoUrl", p."startsAt", p."endsAt", e."id" AS "enrollmentId", e."status" AS "enrollmentStatus" FROM "TrainingProgram" p LEFT JOIN "TrainingEnrollment" e ON e."programId" = p."id" AND e."organizationId" = p."organizationId" AND e."employeeProfileId" = ${employeeId} AND e."status" <> 'CANCELLED' WHERE p."organizationId" = ${orgId} AND p."isPublished" = TRUE AND p."archivedAt" IS NULL ORDER BY p."createdAt" DESC`);
  }

  async enrollSelfTraining(user: JwtPayload, programId: string) {
    this.permission(user, 'training.self'); const orgId = this.organization(user); const employeeId = await this.employeeProfile(user);
    const program = await this.query<{ id: string }>(this.prisma, Prisma.sql`SELECT "id" FROM "TrainingProgram" WHERE "id" = ${programId} AND "organizationId" = ${orgId} AND "isPublished" = TRUE AND "archivedAt" IS NULL`);
    if (!program[0]) throw new NotFoundException('Published training program not found');
    const rows = await this.query(this.prisma, Prisma.sql`INSERT INTO "TrainingEnrollment" ("id", "organizationId", "programId", "employeeProfileId", "status", "assignedById", "createdAt", "updatedAt") VALUES (${randomUUID()}, ${orgId}, ${programId}, ${employeeId}, 'ENROLLED', ${user.sub}, NOW(), NOW()) ON CONFLICT ("organizationId", "programId", "employeeProfileId") DO UPDATE SET "status" = CASE WHEN "TrainingEnrollment"."status" = 'CANCELLED' THEN 'ENROLLED' ELSE "TrainingEnrollment"."status" END, "updatedAt" = NOW() RETURNING "id", "status"`);
    return rows[0];
  }

  async manageTraining(user: JwtPayload) {
    this.permission(user, 'training.manage'); const orgId = this.organization(user);
    return this.query(this.prisma, Prisma.sql`SELECT p."id", p."title", p."description", p."learningObjectives", p."provider", p."instructor", p."category", p."videoUrl", p."startsAt", p."endsAt", p."isPublished", COUNT(e."id") FILTER (WHERE e."status" <> 'CANCELLED')::int AS "assignedCount", COUNT(e."id") FILTER (WHERE e."status" = 'COMPLETED')::int AS "completedCount" FROM "TrainingProgram" p LEFT JOIN "TrainingEnrollment" e ON e."programId" = p."id" AND e."organizationId" = p."organizationId" WHERE p."organizationId" = ${orgId} AND p."archivedAt" IS NULL GROUP BY p."id" ORDER BY p."createdAt" DESC`);
  }

  async trainingManagementOptions(user: JwtPayload) {
    this.permission(user, 'training.manage'); const orgId = this.organization(user);
    const [departments, employees] = await Promise.all([
      this.query(this.prisma, Prisma.sql`SELECT "id", "name" FROM "Department" WHERE "organizationId" = ${orgId} ORDER BY "name"`),
      this.query(this.prisma, Prisma.sql`SELECT ep."id", ep."employeeId", u."firstName", u."lastName" FROM "EmployeeProfile" ep JOIN "User" u ON u."id" = ep."userId" WHERE ep."organizationId" = ${orgId} AND ep."deletedAt" IS NULL ORDER BY u."lastName", u."firstName"`),
    ]);
    return { departments, employees };
  }

  async trainingEnrollments(user: JwtPayload) {
    this.permission(user, 'training.manage'); const orgId = this.organization(user);
    return this.query(this.prisma, Prisma.sql`SELECT e."id", e."status", e."startedAt", e."completedAt", e."createdAt" AS "assignedAt", p."title", ep."id" AS "employeeProfileId", ep."employeeId", u."firstName", u."lastName", u."email" FROM "TrainingEnrollment" e JOIN "TrainingProgram" p ON p."id" = e."programId" AND p."organizationId" = e."organizationId" JOIN "EmployeeProfile" ep ON ep."id" = e."employeeProfileId" AND ep."organizationId" = e."organizationId" JOIN "User" u ON u."id" = ep."userId" WHERE e."organizationId" = ${orgId} AND e."status" <> 'CANCELLED' ORDER BY CASE e."status" WHEN 'COMPLETION_PENDING' THEN 0 ELSE 1 END, e."updatedAt" DESC`);
  }

  async createTraining(user: JwtPayload, input: TrainingProgramDto) {
    this.permission(user, 'training.manage'); const orgId = this.organization(user); const id = randomUUID();
    const objectives = input.learningObjectives.map((item) => Prisma.sql`${item.trim()}`);
    const objectivesSql = objectives.length ? Prisma.sql`ARRAY[${Prisma.join(objectives)}]::text[]` : Prisma.sql`ARRAY[]::text[]`;
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query(tx, Prisma.sql`INSERT INTO "TrainingProgram" ("id", "organizationId", "title", "description", "category", "videoUrl", "learningObjectives", "provider", "instructor", "startsAt", "endsAt", "isPublished", "createdById", "createdAt", "updatedAt") VALUES (${id}, ${orgId}, ${input.title.trim()}, ${input.description.trim()}, ${input.category?.trim() || 'General'}, ${this.validateTrainingVideoUrl(input.videoUrl)}, ${objectivesSql}, ${input.provider?.trim() ?? null}, ${input.instructor?.trim() ?? null}, ${input.startsAt ? new Date(input.startsAt) : null}, ${input.endsAt ? new Date(input.endsAt) : null}, ${input.isPublished ?? false}, ${user.sub}, NOW(), NOW()) RETURNING "id", "title", "isPublished"`);
      await this.audit(tx, user, 'training.program.create', 'TrainingProgram', id, { category: input.category?.trim() || 'General', isPublished: input.isPublished ?? false });
      return rows[0];
    });
  }

  async updateTraining(user: JwtPayload, programId: string, input: UpdateTrainingProgramDto) {
    this.permission(user, 'training.manage'); const orgId = this.organization(user);
    const objectives = input.learningObjectives?.map((item) => Prisma.sql`${item.trim()}`);
    const objectivesSql = objectives ? (objectives.length ? Prisma.sql`ARRAY[${Prisma.join(objectives)}]::text[]` : Prisma.sql`ARRAY[]::text[]`) : null;
    return this.prisma.$transaction(async (tx) => {
    const rows = await this.query<{ id: string; title: string; isPublished: boolean; archivedAt: Date | null }>(tx, Prisma.sql`UPDATE "TrainingProgram" SET
      "title" = CASE WHEN ${input.title !== undefined} THEN ${input.title?.trim() ?? null} ELSE "title" END,
      "description" = CASE WHEN ${input.description !== undefined} THEN ${input.description?.trim() ?? null} ELSE "description" END,
      "category" = CASE WHEN ${input.category !== undefined} THEN ${input.category?.trim() || 'General'} ELSE "category" END,
      "videoUrl" = CASE WHEN ${input.videoUrl !== undefined} THEN ${this.validateTrainingVideoUrl(input.videoUrl)} ELSE "videoUrl" END,
      "learningObjectives" = CASE WHEN ${objectivesSql !== null} THEN ${objectivesSql ?? Prisma.sql`ARRAY[]::text[]`} ELSE "learningObjectives" END,
      "provider" = CASE WHEN ${input.provider !== undefined} THEN ${input.provider?.trim() ?? null} ELSE "provider" END,
      "instructor" = CASE WHEN ${input.instructor !== undefined} THEN ${input.instructor?.trim() ?? null} ELSE "instructor" END,
      "startsAt" = CASE WHEN ${input.startsAt !== undefined} THEN ${input.startsAt ? new Date(input.startsAt) : null} ELSE "startsAt" END,
      "endsAt" = CASE WHEN ${input.endsAt !== undefined} THEN ${input.endsAt ? new Date(input.endsAt) : null} ELSE "endsAt" END,
      "isPublished" = CASE WHEN ${input.isPublished !== undefined} THEN ${input.isPublished ?? false} ELSE "isPublished" END,
      "archivedAt" = CASE WHEN ${input.archived === true} THEN NOW() WHEN ${input.archived === false} THEN NULL ELSE "archivedAt" END,
      "updatedAt" = NOW() WHERE "id" = ${programId} AND "organizationId" = ${orgId} RETURNING "id", "title", "isPublished", "archivedAt"`);
    if (!rows[0]) throw new NotFoundException('Training program not found');
    await this.audit(tx, user, 'training.program.update', 'TrainingProgram', programId, { changedFields: Object.keys(input).sort(), isPublished: rows[0].isPublished, archived: Boolean(rows[0].archivedAt) });
    return rows[0];
    });
  }

  async assignTraining(user: JwtPayload, programId: string, input: TrainingAssignmentDto) {
    this.permission(user, 'training.manage'); const orgId = this.organization(user);
    if (!input.employeeProfileIds?.length && !input.departmentId) throw new ConflictException('Choose employees or a department to assign training');
    const program = await this.query<{ id: string }>(this.prisma, Prisma.sql`SELECT "id" FROM "TrainingProgram" WHERE "id" = ${programId} AND "organizationId" = ${orgId} AND "archivedAt" IS NULL`);
    if (!program[0]) throw new NotFoundException('Training program not found');
    const employeeFilter = input.employeeProfileIds?.length ? Prisma.sql`"id" IN (${Prisma.join(input.employeeProfileIds.map((id) => Prisma.sql`${id}`))})` : Prisma.sql`FALSE`;
    const departmentFilter = input.departmentId ? Prisma.sql`"departmentId" = ${input.departmentId}` : Prisma.sql`FALSE`;
    const employees = await this.query<{ id: string }>(this.prisma, Prisma.sql`SELECT "id" FROM "EmployeeProfile" WHERE "organizationId" = ${orgId} AND "deletedAt" IS NULL AND (${employeeFilter} OR ${departmentFilter})`);
    if (!employees.length) throw new NotFoundException('No active employees matched this assignment');
    return this.prisma.$transaction(async (tx) => {
      let created = 0;
      for (const employee of employees) {
        const result = await this.execute(tx, Prisma.sql`INSERT INTO "TrainingEnrollment" ("id", "organizationId", "programId", "employeeProfileId", "status", "assignedById", "createdAt", "updatedAt") VALUES (${randomUUID()}, ${orgId}, ${programId}, ${employee.id}, 'ASSIGNED', ${user.sub}, NOW(), NOW()) ON CONFLICT ("organizationId", "programId", "employeeProfileId") DO NOTHING`);
        created += result;
      }
      await this.audit(tx, user, 'training.program.assign', 'TrainingProgram', programId, { matchedEmployees: employees.length, newEnrollments: created, departmentId: input.departmentId ?? null });
      return { matchedEmployees: employees.length, newEnrollments: created };
    });
  }

  async startTraining(user: JwtPayload, enrollmentId: string) {
    this.permission(user, 'training.self'); const orgId = this.organization(user); const employeeId = await this.employeeProfile(user);
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query<{ id: string; status: string; startedAt: Date | null }>(tx, Prisma.sql`UPDATE "TrainingEnrollment" SET "status" = CASE WHEN "status" = 'ASSIGNED' THEN 'ENROLLED' WHEN "status" = 'ENROLLED' THEN 'IN_PROGRESS' ELSE "status" END, "startedAt" = COALESCE("startedAt", NOW()), "updatedAt" = NOW() WHERE "id" = ${enrollmentId} AND "organizationId" = ${orgId} AND "employeeProfileId" = ${employeeId} AND "status" IN ('ASSIGNED','ENROLLED','IN_PROGRESS') RETURNING "id", "status", "startedAt"`);
      if (!rows[0]) throw new NotFoundException('Assigned training enrollment not found');
      await this.audit(tx, user, 'training.enrollment.start', 'TrainingEnrollment', enrollmentId, { status: rows[0].status });
      return rows[0];
    });
  }

  async requestTrainingCompletion(user: JwtPayload, enrollmentId: string) {
    this.permission(user, 'training.self'); const orgId = this.organization(user); const employeeId = await this.employeeProfile(user);
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query<{ id: string; status: string }>(tx, Prisma.sql`UPDATE "TrainingEnrollment" SET "status" = 'COMPLETION_PENDING', "updatedAt" = NOW() WHERE "id" = ${enrollmentId} AND "organizationId" = ${orgId} AND "employeeProfileId" = ${employeeId} AND "status" = 'IN_PROGRESS' RETURNING "id", "status"`);
      if (!rows[0]) throw new ConflictException('Only in-progress training can be submitted for completion review');
      await this.audit(tx, user, 'training.enrollment.completion_request', 'TrainingEnrollment', enrollmentId, { status: rows[0].status });
      return rows[0];
    });
  }

  async completeTraining(user: JwtPayload, enrollmentId: string) {
    this.permission(user, 'training.manage'); const orgId = this.organization(user);
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query<{ id: string; status: string; completedAt: Date | null }>(tx, Prisma.sql`UPDATE "TrainingEnrollment" SET "status" = 'COMPLETED', "completedAt" = NOW(), "updatedAt" = NOW() WHERE "id" = ${enrollmentId} AND "organizationId" = ${orgId} AND "status" = 'COMPLETION_PENDING' RETURNING "id", "status", "completedAt"`);
      if (!rows[0]) throw new NotFoundException('Completion request not found');
      await this.audit(tx, user, 'training.enrollment.complete', 'TrainingEnrollment', enrollmentId, { status: rows[0].status });
      return rows[0];
    });
  }

  async myTickets(user: JwtPayload) {
    this.permission(user, 'helpdesk.self'); const orgId = this.organization(user); const employeeId = await this.employeeProfile(user);
    return this.query(this.prisma, Prisma.sql`SELECT t."id", t."category", t."subject", t."description", t."priority", t."status", t."departmentId", d."name" AS "departmentName", t."createdAt", t."updatedAt", t."resolvedAt", (SELECT COUNT(*)::int FROM "SupportTicketComment" c WHERE c."ticketId" = t."id" AND c."organizationId" = t."organizationId" AND c."isInternal" = FALSE) AS "replyCount" FROM "SupportTicket" t LEFT JOIN "Department" d ON d."id" = t."departmentId" AND d."organizationId" = t."organizationId" WHERE t."organizationId" = ${orgId} AND t."employeeProfileId" = ${employeeId} ORDER BY t."updatedAt" DESC`);
  }

  async helpdeskDepartments(user: JwtPayload, management = false) {
    this.permission(user, management ? 'helpdesk.manage' : 'helpdesk.self'); const orgId = this.organization(user);
    return this.query(this.prisma, Prisma.sql`SELECT "id", "name" FROM "Department" WHERE "organizationId" = ${orgId} AND "deletedAt" IS NULL AND "isActive" = TRUE ORDER BY "name"`);
  }

  async manageTickets(user: JwtPayload) {
    this.permission(user, 'helpdesk.manage'); const orgId = this.organization(user);
    return this.query(this.prisma, Prisma.sql`SELECT t."id", t."employeeProfileId", u."firstName", u."lastName", ep."employeeId", t."category", t."subject", t."priority", t."status", t."assigneeId", t."departmentId", d."name" AS "departmentName", t."createdAt", t."updatedAt", t."resolvedAt" FROM "SupportTicket" t JOIN "EmployeeProfile" ep ON ep."id" = t."employeeProfileId" AND ep."organizationId" = t."organizationId" JOIN "User" u ON u."id" = ep."userId" LEFT JOIN "Department" d ON d."id" = t."departmentId" AND d."organizationId" = t."organizationId" WHERE t."organizationId" = ${orgId} ORDER BY CASE t."priority" WHEN 'HIGH' THEN 0 WHEN 'NORMAL' THEN 1 ELSE 2 END, t."updatedAt" DESC`);
  }

  async createTicket(user: JwtPayload, input: CreateSupportTicketDto) {
    this.ticketAccessPermission(user); const orgId = this.organization(user); const employeeId = await this.employeeProfile(user); const id = randomUUID();
    const department = await this.query<{ id: string }>(this.prisma, Prisma.sql`SELECT "id" FROM "Department" WHERE "id" = ${input.departmentId} AND "organizationId" = ${orgId} AND "deletedAt" IS NULL AND "isActive" = TRUE`);
    if (!department[0]) throw new NotFoundException('Department not found in this organization');
    const created = await this.prisma.$transaction(async (tx) => {
      const rows = await this.query<{ id: string; category: string; subject: string; departmentId: string; priority: string; status: string; createdAt: Date }>(tx, Prisma.sql`INSERT INTO "SupportTicket" ("id", "organizationId", "employeeProfileId", "departmentId", "category", "subject", "description", "priority", "status", "createdAt", "updatedAt") VALUES (${id}, ${orgId}, ${employeeId}, ${input.departmentId}, ${input.category}, ${input.subject.trim()}, ${input.description.trim()}, ${input.priority ?? 'NORMAL'}, 'OPEN', NOW(), NOW()) RETURNING "id", "category", "subject", "departmentId", "priority", "status", "createdAt"`);
      await this.audit(tx, user, 'helpdesk.ticket.create', 'SupportTicket', id, { category: rows[0]?.category, priority: rows[0]?.priority, status: rows[0]?.status, departmentId: rows[0]?.departmentId });
      return rows[0];
    });
    if (this.notifications) {
      try {
        const managers = await this.query<{ userId: string }>(this.prisma, Prisma.sql`SELECT DISTINCT m."userId" FROM "OrganizationMembership" m JOIN "User" u ON u."id" = m."userId" AND u."isActive" = TRUE AND u."deletedAt" IS NULL JOIN "Role" r ON r."id" = m."roleId" AND r."organizationId" = m."organizationId" JOIN "RolePermission" rp ON rp."roleId" = r."id" JOIN "Permission" p ON p."id" = rp."permissionId" WHERE m."organizationId" = ${orgId} AND m."isActive" = TRUE AND m."accountAccessStatus" = 'ACTIVE' AND p."key" = 'helpdesk.manage' AND m."userId" <> ${user.sub}`);
        await this.notifications.createForRecipients(managers.map(({ userId }) => ({ organizationId: orgId, recipientUserId: userId, eventKey: `helpdesk:${id}:created`, eventType: 'HELPDESK_TICKET_CREATED', title: 'New helpdesk ticket', message: `A new ${input.category.toLowerCase()} ticket was submitted.`, relatedEntityType: 'SupportTicket', relatedEntityId: id })));
      } catch (error) {
        this.logger.warn(`Helpdesk ticket notification failed (organizationId=${orgId}, ticketId=${id}, error=${error instanceof Error ? error.name : 'unknown'})`);
      }
    }
    return created;
  }

  private async authorizedTicket(user: JwtPayload, ticketId: string) {
    const orgId = this.organization(user); const manager = user.permissions.includes('helpdesk.manage');
    const employeeId = manager ? null : await this.employeeProfile(user);
    const rows = await this.query<{ id: string; employeeProfileId: string; organizationId: string }>(this.prisma, Prisma.sql`SELECT "id", "employeeProfileId", "organizationId" FROM "SupportTicket" WHERE "id" = ${ticketId} AND "organizationId" = ${orgId} AND (${employeeId ? Prisma.sql`"employeeProfileId" = ${employeeId}` : Prisma.sql`TRUE`})`);
    if (!rows[0]) throw new NotFoundException('Support ticket not found'); return rows[0];
  }

  async ticketDetail(user: JwtPayload, ticketId: string) {
    this.ticketAccessPermission(user); const ticket = await this.authorizedTicket(user, ticketId); const canSeeInternal = user.permissions.includes('helpdesk.internal');
    const [details, comments, attachments] = await Promise.all([
      this.query<Record<string, unknown>>(this.prisma, Prisma.sql`SELECT t."id", t."category", t."subject", t."description", t."priority", t."status", t."assigneeId", t."departmentId", d."name" AS "departmentName", t."createdAt", t."updatedAt", t."resolvedAt" FROM "SupportTicket" t LEFT JOIN "Department" d ON d."id" = t."departmentId" AND d."organizationId" = t."organizationId" WHERE t."id" = ${ticket.id} AND t."organizationId" = ${ticket.organizationId}`),
      this.query(this.prisma, Prisma.sql`SELECT c."id", c."body", c."isInternal", c."createdAt", u."firstName", u."lastName" FROM "SupportTicketComment" c JOIN "User" u ON u."id" = c."authorId" WHERE c."ticketId" = ${ticket.id} AND c."organizationId" = ${ticket.organizationId} AND (${canSeeInternal ? Prisma.sql`TRUE` : Prisma.sql`c."isInternal" = FALSE`}) ORDER BY c."createdAt"`),
      this.query(this.prisma, Prisma.sql`SELECT "id", "filename", "mimeType", "fileSize", "createdAt" FROM "SupportTicketAttachment" WHERE "ticketId" = ${ticket.id} AND "organizationId" = ${ticket.organizationId} ORDER BY "createdAt"`),
    ]);
    return { ...details[0], comments, attachments };
  }

  async addTicketComment(user: JwtPayload, ticketId: string, input: TicketCommentDto) {
    this.ticketAccessPermission(user); const ticket = await this.authorizedTicket(user, ticketId);
    const isInternal = input.isInternal === true;
    if (isInternal) this.permission(user, 'helpdesk.internal');
    const id = randomUUID();
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query(tx, Prisma.sql`INSERT INTO "SupportTicketComment" ("id", "organizationId", "ticketId", "authorId", "body", "isInternal", "createdAt") VALUES (${id}, ${ticket.organizationId}, ${ticket.id}, ${user.sub}, ${input.body.trim()}, ${isInternal}, NOW()) RETURNING "id", "body", "isInternal", "createdAt"`);
      await this.execute(tx, Prisma.sql`UPDATE "SupportTicket" SET "updatedAt" = NOW() WHERE "id" = ${ticket.id} AND "organizationId" = ${ticket.organizationId}`);
      await this.audit(tx, user, 'helpdesk.ticket.comment', 'SupportTicket', ticketId, { commentId: id, internal: isInternal });
      return rows[0];
    });
  }

  async updateTicket(user: JwtPayload, ticketId: string, input: TicketManagementDto) {
    this.permission(user, 'helpdesk.manage'); const ticket = await this.authorizedTicket(user, ticketId); let assignee = input.assigneeId ?? null;
    if (input.departmentId) {
      const department = await this.query(this.prisma, Prisma.sql`SELECT 1 FROM "Department" WHERE "id" = ${input.departmentId} AND "organizationId" = ${ticket.organizationId} AND "deletedAt" IS NULL AND "isActive" = TRUE`);
      if (!department.length) throw new NotFoundException('Department not found in this organization');
    }
    if (assignee) {
      const member = await this.query(this.prisma, Prisma.sql`SELECT 1 FROM "OrganizationMembership" m JOIN "Role" r ON r."id" = m."roleId" WHERE m."userId" = ${assignee} AND m."organizationId" = ${ticket.organizationId} AND m."isActive" = TRUE AND r."key" IN ('org_admin','hr_manager')`);
      if (!member.length) throw new NotFoundException('Active HR assignee not found in this organization');
    }
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query<{ id: string; status: string; assigneeId: string | null; departmentId: string; updatedAt: Date }>(tx, Prisma.sql`UPDATE "SupportTicket" SET "status" = COALESCE(${input.status ?? null}, "status"), "assigneeId" = CASE WHEN ${input.assigneeId !== undefined} THEN ${assignee} ELSE "assigneeId" END, "departmentId" = COALESCE(${input.departmentId ?? null}, "departmentId"), "resolvedAt" = CASE WHEN ${input.status === 'RESOLVED' || input.status === 'CLOSED'} THEN NOW() WHEN ${input.status ? true : false} THEN NULL ELSE "resolvedAt" END, "updatedAt" = NOW() WHERE "id" = ${ticket.id} AND "organizationId" = ${ticket.organizationId} RETURNING "id", "status", "assigneeId", "departmentId", "updatedAt"`);
      if (!rows[0]) throw new NotFoundException('Support ticket not found');
      await this.audit(tx, user, 'helpdesk.ticket.update', 'SupportTicket', ticketId, { changedFields: Object.keys(input).sort(), status: rows[0].status, assigneeId: rows[0].assigneeId, departmentId: rows[0].departmentId });
      return rows[0];
    });
  }

  async uploadTicketAttachment(user: JwtPayload, ticketId: string, file?: { buffer: Buffer; originalname: string; mimetype: string; size: number }) {
    this.ticketAccessPermission(user); const ticket = await this.authorizedTicket(user, ticketId); const stored = await this.storage.save(file, { organizationId: ticket.organizationId, ownerId: user.sub, category: 'helpdesk-attachments' });
    const id = randomUUID();
    try {
      const rows = await this.query(this.prisma, Prisma.sql`INSERT INTO "SupportTicketAttachment" ("id", "organizationId", "ticketId", "storageKey", "filename", "mimeType", "fileSize", "uploadedById", "createdAt") VALUES (${id}, ${ticket.organizationId}, ${ticket.id}, ${stored.storageKey}, ${stored.originalFilename}, ${stored.mimeType}, ${stored.fileSize}, ${user.sub}, NOW()) RETURNING "id", "filename", "mimeType", "fileSize", "createdAt"`);
      return rows[0];
    } catch (error) { await this.storage.remove(stored.storageKey); throw error; }
  }

  async ticketAttachment(user: JwtPayload, attachmentId: string) {
    this.ticketAccessPermission(user); const orgId = this.organization(user); const manager = user.permissions.includes('helpdesk.manage'); const employeeId = manager ? null : await this.employeeProfile(user);
    const rows = await this.query<{ storageKey: string; filename: string; mimeType: string }>(this.prisma, Prisma.sql`SELECT a."storageKey", a."filename", a."mimeType" FROM "SupportTicketAttachment" a JOIN "SupportTicket" t ON t."id" = a."ticketId" AND t."organizationId" = a."organizationId" WHERE a."id" = ${attachmentId} AND a."organizationId" = ${orgId} AND (${employeeId ? Prisma.sql`t."employeeProfileId" = ${employeeId}` : Prisma.sql`TRUE`})`);
    if (!rows[0]) throw new NotFoundException('Ticket attachment not found'); return { ...rows[0], data: await this.storage.read(rows[0].storageKey) };
  }

  async myAssets(user: JwtPayload) {
    this.permission(user, 'assets.self'); const orgId = this.organization(user); const employeeId = await this.employeeProfile(user);
    const [assets, requests] = await Promise.all([
      this.query(this.prisma, Prisma.sql`SELECT a."id", a."name", a."category", a."tagNumber", a."serialNumber", a."condition", a."status", x."id" AS "assignmentId", x."assignedAt", x."conditionAtAssignment" FROM "HrAssetAssignment" x JOIN "HrAsset" a ON a."id" = x."assetId" AND a."organizationId" = x."organizationId" WHERE x."organizationId" = ${orgId} AND x."employeeProfileId" = ${employeeId} AND x."status" = 'ASSIGNED' ORDER BY x."assignedAt" DESC`),
      this.query(this.prisma, Prisma.sql`SELECT r."id", r."assetId", a."name" AS "assetName", a."tagNumber", r."requestType", r."description", r."status", r."createdAt", r."updatedAt" FROM "AssetRequest" r JOIN "HrAsset" a ON a."id" = r."assetId" AND a."organizationId" = r."organizationId" WHERE r."organizationId" = ${orgId} AND r."employeeProfileId" = ${employeeId} ORDER BY r."createdAt" DESC`),
    ]); return { assets, requests };
  }

  async manageAssets(user: JwtPayload) {
    this.permission(user, 'assets.manage'); const orgId = this.organization(user);
    return this.query(this.prisma, Prisma.sql`SELECT a."id", a."name", a."category", a."tagNumber", a."serialNumber", a."condition", a."status", x."employeeProfileId", ep."employeeId", u."firstName", u."lastName", x."assignedAt" FROM "HrAsset" a LEFT JOIN LATERAL (SELECT assignment."employeeProfileId", assignment."assignedAt" FROM "HrAssetAssignment" assignment WHERE assignment."assetId" = a."id" AND assignment."organizationId" = a."organizationId" AND assignment."status" = 'ASSIGNED' ORDER BY assignment."assignedAt" DESC, assignment."id" DESC LIMIT 1) x ON TRUE LEFT JOIN "EmployeeProfile" ep ON ep."id" = x."employeeProfileId" AND ep."organizationId" = a."organizationId" LEFT JOIN "User" u ON u."id" = ep."userId" WHERE a."organizationId" = ${orgId} ORDER BY a."status", a."category", a."name"`);
  }

  async assetEmployeeOptions(user: JwtPayload) {
    this.permission(user, 'assets.manage'); const orgId = this.organization(user);
    return this.query(this.prisma, Prisma.sql`SELECT ep."id", ep."employeeId", u."firstName", u."lastName", u."email" FROM "EmployeeProfile" ep JOIN "User" u ON u."id" = ep."userId" WHERE ep."organizationId" = ${orgId} AND ep."deletedAt" IS NULL ORDER BY u."lastName", u."firstName"`);
  }

  async createAsset(user: JwtPayload, input: CreateAssetDto) {
    this.permission(user, 'assets.manage'); const orgId = this.organization(user); const id = randomUUID();
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query<{ id: string; name: string; category: string; tagNumber: string; condition: string; status: string }>(tx, Prisma.sql`INSERT INTO "HrAsset" ("id", "organizationId", "name", "category", "tagNumber", "serialNumber", "condition", "status", "createdById", "createdAt", "updatedAt") VALUES (${id}, ${orgId}, ${input.name.trim()}, ${input.category.trim()}, ${input.tagNumber.trim()}, ${input.serialNumber?.trim() ?? null}, ${input.condition ?? 'GOOD'}, 'AVAILABLE', ${user.sub}, NOW(), NOW()) RETURNING "id", "name", "category", "tagNumber", "condition", "status"`);
      await this.audit(tx, user, 'asset.create', 'HrAsset', id, { category: rows[0]?.category, condition: rows[0]?.condition, status: rows[0]?.status });
      return rows[0];
    });
  }

  async updateAsset(user: JwtPayload, assetId: string, input: UpdateAssetDto) {
    this.permission(user, 'assets.manage'); const orgId = this.organization(user);
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query<{ id: string; condition: string; status: string }>(tx, Prisma.sql`UPDATE "HrAsset" SET "condition" = COALESCE(${input.condition ?? null}, "condition"), "status" = CASE WHEN "status" = 'ASSIGNED' THEN 'ASSIGNED' ELSE COALESCE(${input.status ?? null}, "status") END, "updatedAt" = NOW() WHERE "id" = ${assetId} AND "organizationId" = ${orgId} RETURNING "id", "condition", "status"`);
      if (!rows[0]) throw new NotFoundException('Asset not found');
      await this.audit(tx, user, 'asset.update', 'HrAsset', assetId, { changedFields: Object.keys(input).sort(), condition: rows[0].condition, status: rows[0].status });
      return rows[0];
    });
  }

  async assignAsset(user: JwtPayload, assetId: string, input: AssignAssetDto) {
    this.permission(user, 'assets.manage'); const orgId = this.organization(user); const assignmentId = randomUUID();
    return this.prisma.$transaction(async (tx) => {
      const employee = await this.query<{ id: string }>(tx, Prisma.sql`SELECT "id" FROM "EmployeeProfile" WHERE "id" = ${input.employeeProfileId} AND "organizationId" = ${orgId} AND "deletedAt" IS NULL`);
      if (!employee[0]) throw new NotFoundException('Employee not found in this organization');
      const asset = await this.query<{ id: string; condition: string }>(tx, Prisma.sql`UPDATE "HrAsset" SET "status" = 'ASSIGNED', "updatedAt" = NOW() WHERE "id" = ${assetId} AND "organizationId" = ${orgId} AND "status" = 'AVAILABLE' RETURNING "id", "condition"`);
      if (!asset[0]) throw new ConflictException('Asset is not available for assignment');
      const rows = await this.query(tx, Prisma.sql`INSERT INTO "HrAssetAssignment" ("id", "organizationId", "assetId", "employeeProfileId", "assignedById", "assignedAt", "conditionAtAssignment", "status") VALUES (${assignmentId}, ${orgId}, ${assetId}, ${input.employeeProfileId}, ${user.sub}, NOW(), ${asset[0].condition}, 'ASSIGNED') RETURNING "id", "assetId", "employeeProfileId", "assignedAt", "status"`);
      await this.audit(tx, user, 'asset.assign', 'HrAssetAssignment', assignmentId, { assetId, employeeProfileId: input.employeeProfileId, status: 'ASSIGNED' });
      return rows[0];
    });
  }

  async bulkAssignAssets(user: JwtPayload, input: BulkAssetAssignmentDto) {
    this.permission(user, 'assets.manage');
    const orgId = this.organization(user);
    if (!input.assignments.length) throw new BadRequestException('Select at least one asset assignment');
    const assetIds = input.assignments.map(({ assetId }) => assetId);
    if (new Set(assetIds).size !== assetIds.length) throw new BadRequestException('Each asset may appear only once in a bulk assignment');

    return this.prisma.$transaction(async (tx) => {
      const employeeIds = [...new Set(input.assignments.map(({ employeeProfileId }) => employeeProfileId))];
      const employees = await this.query<{ id: string }>(tx, Prisma.sql`SELECT "id" FROM "EmployeeProfile" WHERE "organizationId" = ${orgId} AND "deletedAt" IS NULL AND "id" IN (${Prisma.join(employeeIds.map((id) => Prisma.sql`${id}`))})`);
      if (employees.length !== employeeIds.length) throw new NotFoundException('One or more employees were not found in this organization');

      const assigned: Array<{ id: string; assetId: string; employeeProfileId: string; assignedAt: Date; status: string }> = [];
      for (const { assetId, employeeProfileId } of input.assignments) {
        const asset = await this.query<{ id: string; condition: string }>(tx, Prisma.sql`UPDATE "HrAsset" SET "status" = 'ASSIGNED', "updatedAt" = NOW() WHERE "id" = ${assetId} AND "organizationId" = ${orgId} AND "status" = 'AVAILABLE' RETURNING "id", "condition"`);
        if (!asset[0]) throw new ConflictException(`Asset ${assetId} is unavailable or outside this organization`);
        const rows = await this.query<{ id: string; assetId: string; employeeProfileId: string; assignedAt: Date; status: string }>(tx, Prisma.sql`INSERT INTO "HrAssetAssignment" ("id", "organizationId", "assetId", "employeeProfileId", "assignedById", "assignedAt", "conditionAtAssignment", "status") VALUES (${randomUUID()}, ${orgId}, ${assetId}, ${employeeProfileId}, ${user.sub}, NOW(), ${asset[0].condition}, 'ASSIGNED') RETURNING "id", "assetId", "employeeProfileId", "assignedAt", "status"`);
        if (!rows[0]) throw new ConflictException('Asset assignment could not be created');
        assigned.push(rows[0]);
      }
      await this.audit(tx, user, 'asset.bulk_assign', 'HrAssetAssignment', randomUUID(), { assignedCount: assigned.length, assetIds: assigned.map((item) => item.assetId) });
      return { assignedCount: assigned.length, assignments: assigned };
    });
  }

  async importAssetsCsv(user: JwtPayload, file?: UploadedFile) {
    this.permission(user, 'assets.manage');
    const orgId = this.organization(user);
    if (!file || file.size === 0 || file.size > 5 * 1024 * 1024 || !/\.csv$/i.test(file.originalname)) {
      throw new BadRequestException('Choose a non-empty CSV file no larger than 5 MB');
    }

    const table = parseCsv(file.buffer.toString('utf8'));
    const normalizeHeader = (value: string) => value.trim().toLowerCase().replace(/[\s/-]+/g, '');
    const headers = table.headers.map(normalizeHeader);
    const allowed = new Set(['name', 'category', 'tagnumber', 'serialnumber', 'condition', 'employeeid']);
    if (new Set(headers).size !== headers.length || headers.some((header) => !allowed.has(header)) || !['name', 'category', 'tagnumber'].every((header) => headers.includes(header))) {
      throw new BadRequestException('CSV headers must include name, category, tagNumber and may include serialNumber, condition, employeeId');
    }
    if (table.rows.length > 500) throw new BadRequestException('Import no more than 500 assets at a time');

    const index = (name: string) => headers.indexOf(name);
    const values = table.rows.map((row, rowIndex) => {
      const value = (name: string) => index(name) === -1 ? '' : row[index(name)]?.trim() ?? '';
      const name = value('name');
      const category = value('category');
      const tagNumber = value('tagnumber');
      const serialNumber = value('serialnumber');
      const condition = value('condition').toUpperCase() || 'GOOD';
      const employeeId = value('employeeid');
      if (name.length < 2 || name.length > 160 || category.length < 2 || category.length > 80 || tagNumber.length < 2 || tagNumber.length > 100) {
        throw new BadRequestException(`CSV row ${rowIndex + 2} has an invalid asset name, category, or tag number`);
      }
      if (serialNumber.length > 160) throw new BadRequestException(`CSV row ${rowIndex + 2} has a serial number over 160 characters`);
      if (!['NEW', 'GOOD', 'FAIR', 'DAMAGED'].includes(condition)) throw new BadRequestException(`CSV row ${rowIndex + 2} has an invalid condition`);
      if (employeeId.length > 100) throw new BadRequestException(`CSV row ${rowIndex + 2} has an invalid employee ID`);
      return { name, category, tagNumber, serialNumber: serialNumber || null, condition, employeeId: employeeId || null };
    });
    const normalizedTags = values.map(({ tagNumber }) => tagNumber.toLowerCase());
    if (new Set(normalizedTags).size !== normalizedTags.length) throw new ConflictException('CSV contains duplicate asset tag numbers');

    return this.prisma.$transaction(async (tx) => {
      const duplicateTags = await this.query<{ tagNumber: string }>(tx, Prisma.sql`SELECT "tagNumber" FROM "HrAsset" WHERE "organizationId" = ${orgId} AND lower("tagNumber") IN (${Prisma.join(normalizedTags.map((tag) => Prisma.sql`${tag}`))})`);
      if (duplicateTags.length) throw new ConflictException(`Asset tag already exists: ${duplicateTags[0]?.tagNumber}`);

      const requestedEmployeeIds = [...new Set(values.flatMap((row) => row.employeeId ? [row.employeeId] : []))];
      const employeeRows = requestedEmployeeIds.length
        ? await this.query<{ id: string; employeeId: string }>(tx, Prisma.sql`SELECT "id", "employeeId" FROM "EmployeeProfile" WHERE "organizationId" = ${orgId} AND "deletedAt" IS NULL AND upper("employeeId") IN (${Prisma.join(requestedEmployeeIds.map((employeeId) => Prisma.sql`${employeeId.toUpperCase()}`))})`)
        : [];
      const employeeById = new Map(employeeRows.map((employee) => [employee.employeeId.toUpperCase(), employee.id]));
      const missingEmployee = requestedEmployeeIds.find((employeeId) => !employeeById.has(employeeId.toUpperCase()));
      if (missingEmployee) throw new NotFoundException(`Employee ${missingEmployee} was not found in this organization`);

      let assignedCount = 0;
      const created = [];
      for (const row of values) {
        const assetId = randomUUID();
        const asset = await this.query<{ id: string; condition: string }>(tx, Prisma.sql`INSERT INTO "HrAsset" ("id", "organizationId", "name", "category", "tagNumber", "serialNumber", "condition", "status", "createdById", "createdAt", "updatedAt") VALUES (${assetId}, ${orgId}, ${row.name}, ${row.category}, ${row.tagNumber}, ${row.serialNumber}, ${row.condition}, 'AVAILABLE', ${user.sub}, NOW(), NOW()) RETURNING "id", "condition"`);
        if (row.employeeId) {
          const employeeProfileId = employeeById.get(row.employeeId.toUpperCase())!;
          await this.execute(tx, Prisma.sql`UPDATE "HrAsset" SET "status" = 'ASSIGNED', "updatedAt" = NOW() WHERE "id" = ${assetId} AND "organizationId" = ${orgId} AND "status" = 'AVAILABLE'`);
          await this.execute(tx, Prisma.sql`INSERT INTO "HrAssetAssignment" ("id", "organizationId", "assetId", "employeeProfileId", "assignedById", "assignedAt", "conditionAtAssignment", "status") VALUES (${randomUUID()}, ${orgId}, ${assetId}, ${employeeProfileId}, ${user.sub}, NOW(), ${asset[0]!.condition}, 'ASSIGNED')`);
          assignedCount += 1;
        }
        created.push(assetId);
      }
      await this.audit(tx, user, 'asset.import', 'HrAsset', randomUUID(), { createdCount: created.length, assignedCount });
      return { createdCount: created.length, assignedCount };
    });
  }

  async returnAsset(user: JwtPayload, assignmentId: string, input: ReturnAssetDto) {
    this.permission(user, 'assets.manage'); const orgId = this.organization(user);
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query<{ assetId: string }>(tx, Prisma.sql`UPDATE "HrAssetAssignment" SET "status" = 'RETURNED', "returnedAt" = NOW(), "conditionAtReturn" = ${input.condition} WHERE "id" = ${assignmentId} AND "organizationId" = ${orgId} AND "status" = 'ASSIGNED' RETURNING "assetId"`);
      if (!rows[0]) throw new NotFoundException('Active assignment not found');
      await this.execute(tx, Prisma.sql`UPDATE "HrAsset" SET "status" = CASE WHEN ${input.condition} = 'DAMAGED' THEN 'MAINTENANCE' ELSE 'AVAILABLE' END, "condition" = ${input.condition}, "updatedAt" = NOW() WHERE "id" = ${rows[0].assetId} AND "organizationId" = ${orgId}`);
      await this.audit(tx, user, 'asset.return', 'HrAssetAssignment', assignmentId, { condition: input.condition, status: 'RETURNED' });
      return { assignmentId, returned: true, condition: input.condition };
    });
  }

  async assetHistory(user: JwtPayload, assetId: string) {
    this.permission(user, 'assets.manage'); const orgId = this.organization(user);
    const asset = await this.query(this.prisma, Prisma.sql`SELECT "id" FROM "HrAsset" WHERE "id" = ${assetId} AND "organizationId" = ${orgId}`);
    if (!asset[0]) throw new NotFoundException('Asset not found');
    return this.query(this.prisma, Prisma.sql`SELECT x."id", x."employeeProfileId", ep."employeeId", u."firstName", u."lastName", x."assignedAt", x."returnedAt", x."conditionAtAssignment", x."conditionAtReturn", x."status" FROM "HrAssetAssignment" x JOIN "EmployeeProfile" ep ON ep."id" = x."employeeProfileId" AND ep."organizationId" = x."organizationId" JOIN "User" u ON u."id" = ep."userId" WHERE x."assetId" = ${assetId} AND x."organizationId" = ${orgId} ORDER BY x."assignedAt" DESC`);
  }

  async createAssetRequest(user: JwtPayload, assetId: string, input: AssetRequestDto) {
    this.permission(user, 'assets.self'); const orgId = this.organization(user); const employeeId = await this.employeeProfile(user);
    const assignment = await this.query(this.prisma, Prisma.sql`SELECT "id" FROM "HrAssetAssignment" WHERE "assetId" = ${assetId} AND "organizationId" = ${orgId} AND "employeeProfileId" = ${employeeId} AND "status" = 'ASSIGNED'`);
    if (!assignment[0]) throw new NotFoundException('Assigned asset not found');
    const requestId = randomUUID();
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query(tx, Prisma.sql`INSERT INTO "AssetRequest" ("id", "organizationId", "assetId", "employeeProfileId", "requestType", "description", "returnCondition", "status", "createdAt", "updatedAt") VALUES (${requestId}, ${orgId}, ${assetId}, ${employeeId}, ${input.requestType}, ${input.description.trim()}, ${input.requestType === 'RETURN' ? input.returnCondition ?? null : null}, 'OPEN', NOW(), NOW()) RETURNING "id", "requestType", "status", "returnCondition", "createdAt"`);
      await this.audit(tx, user, 'asset.request.create', 'AssetRequest', requestId, { assetId, requestType: input.requestType, status: 'OPEN' });
      return rows[0];
    });
  }

  async assetRequests(user: JwtPayload, management = false) {
    const orgId = this.organization(user); const employeeId = management ? null : await this.employeeProfile(user);
    this.permission(user, management ? 'assets.manage' : 'assets.self');
    return this.query(this.prisma, Prisma.sql`SELECT r."id", r."employeeProfileId", ep."employeeId", u."firstName", u."lastName", r."assetId", a."name" AS "assetName", a."tagNumber", r."requestType", r."description", r."returnCondition", r."status", r."createdAt", r."updatedAt" FROM "AssetRequest" r JOIN "EmployeeProfile" ep ON ep."id" = r."employeeProfileId" AND ep."organizationId" = r."organizationId" JOIN "User" u ON u."id" = ep."userId" JOIN "HrAsset" a ON a."id" = r."assetId" AND a."organizationId" = r."organizationId" WHERE r."organizationId" = ${orgId} AND (${employeeId ? Prisma.sql`r."employeeProfileId" = ${employeeId}` : Prisma.sql`TRUE`}) ORDER BY r."createdAt" DESC`);
  }

  async resolveAssetRequest(user: JwtPayload, requestId: string, input: ResolveAssetRequestDto) {
    this.permission(user, 'assets.manage'); const orgId = this.organization(user);
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query<{ assetId: string; requestType: string; employeeProfileId: string; returnCondition: string | null }>(tx, Prisma.sql`UPDATE "AssetRequest" SET "status" = ${input.status}, "resolvedById" = ${user.sub}, "updatedAt" = NOW() WHERE "id" = ${requestId} AND "organizationId" = ${orgId} AND "status" IN ('OPEN','IN_PROGRESS') RETURNING "assetId", "requestType", "employeeProfileId", "returnCondition"`);
      if (!rows[0]) throw new NotFoundException('Open asset request not found');
      if (input.status === 'RESOLVED' && rows[0].requestType === 'RETURN') {
        const asset = await this.query<{ condition: string }>(tx, Prisma.sql`SELECT "condition" FROM "HrAsset" WHERE "id" = ${rows[0].assetId} AND "organizationId" = ${orgId}`);
        const condition = input.condition ?? rows[0].returnCondition ?? asset[0]?.condition ?? 'GOOD';
        const assignment = await this.query(tx, Prisma.sql`UPDATE "HrAssetAssignment" SET "status" = 'RETURNED', "returnedAt" = NOW(), "conditionAtReturn" = ${condition} WHERE "assetId" = ${rows[0].assetId} AND "organizationId" = ${orgId} AND "employeeProfileId" = ${rows[0].employeeProfileId} AND "status" = 'ASSIGNED' RETURNING "id"`);
        if (!assignment[0]) throw new NotFoundException('Active asset assignment not found');
        await this.execute(tx, Prisma.sql`UPDATE "HrAsset" SET "condition" = ${condition}, "status" = CASE WHEN ${condition} = 'DAMAGED' THEN 'MAINTENANCE' ELSE 'AVAILABLE' END, "updatedAt" = NOW() WHERE "id" = ${rows[0].assetId} AND "organizationId" = ${orgId}`);
      } else if (input.condition) {
        await this.execute(tx, Prisma.sql`UPDATE "HrAsset" SET "condition" = ${input.condition}, "status" = CASE WHEN ${input.condition} = 'DAMAGED' THEN 'MAINTENANCE' ELSE "status" END, "updatedAt" = NOW() WHERE "id" = ${rows[0].assetId} AND "organizationId" = ${orgId}`);
      }
      await this.audit(tx, user, 'asset.request.resolve', 'AssetRequest', requestId, { status: input.status, condition: input.condition ?? rows[0].returnCondition });
      return { requestId, status: input.status };
    });
  }
}
