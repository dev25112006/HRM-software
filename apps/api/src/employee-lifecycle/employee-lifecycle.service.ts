import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  AccountAccessStatus,
  EmployeeLifecycleApprovalStatus,
  EmployeeLifecycleApprovalStep,
  EmployeeLifecycleCaseStatus,
  EmployeeLifecyclePriority,
  EmployeeLifecycleStageStatus,
  EmployeeLifecycleTaskKind,
  EmployeeLifecycleTaskStatus,
  EmployeeLifecycleType,
  EmploymentStatus,
  Prisma,
} from "@prisma/client";
import { JwtPayload } from "../auth/crypto";
import { getSubscriptionLifecycle } from "../auth/subscription-lifecycle";
import { DocumentStorage } from "../documents/document-storage";
import { UploadedFile } from "../common/uploaded-file";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  CreateLifecycleCaseDto,
  CreateLifecycleTaskDto,
  CreateLifecycleTemplateDto,
  LifecycleApprovalDto,
  LifecycleCaseQueryDto,
  LifecycleTaskCommentDto,
  ResignationRequestDto,
  UpdateLifecycleCaseDto,
  UpdateLifecycleTaskDto,
  UpdateLifecycleTemplateDto,
} from "./employee-lifecycle.dto";

type WorkflowTaskDefinition = {
  title: string;
  description?: string;
  kind: EmployeeLifecycleTaskKind;
  priority: EmployeeLifecyclePriority;
  required: boolean;
  dueDays?: number;
  assignee?: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
};

type WorkflowStageDefinition = {
  key: string;
  title: string;
  sortOrder: number;
  tasks: WorkflowTaskDefinition[];
};

const CASE_INCLUDE = {
  employeeProfile: {
    select: {
      id: true,
      employeeId: true,
      userId: true,
      hireDate: true,
      employmentStatus: true,
      department: { select: { id: true, name: true } },
      designation: { select: { id: true, name: true } },
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
  approvals: {
    orderBy: { createdAt: "asc" as const },
    include: {
      assignedTo: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  stages: {
    orderBy: { sortOrder: "asc" as const },
    include: {
      tasks: {
        orderBy: { createdAt: "asc" as const },
        include: {
          assignedTo: { select: { id: true, firstName: true, lastName: true } },
          completedBy: {
            select: { id: true, firstName: true, lastName: true },
          },
          comments: {
            orderBy: { createdAt: "asc" as const },
            include: {
              author: { select: { id: true, firstName: true, lastName: true } },
            },
          },
          attachments: {
            orderBy: { createdAt: "asc" as const },
            include: {
              uploadedBy: {
                select: { id: true, firstName: true, lastName: true },
              },
            },
          },
        },
      },
    },
  },
  events: {
    orderBy: { createdAt: "desc" as const },
    take: 100,
    include: {
      actor: { select: { id: true, firstName: true, lastName: true } },
    },
  },
} satisfies Prisma.EmployeeLifecycleCaseInclude;

const LIST_INCLUDE = {
  employeeProfile: {
    select: {
      id: true,
      employeeId: true,
      userId: true,
      hireDate: true,
      employmentStatus: true,
      department: { select: { id: true, name: true } },
      designation: { select: { id: true, name: true } },
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
  approvals: {
    orderBy: { createdAt: "asc" as const },
    select: { id: true, step: true, status: true, assignedToId: true },
  },
  stages: {
    orderBy: { sortOrder: "asc" as const },
    select: {
      id: true,
      key: true,
      title: true,
      sortOrder: true,
      status: true,
      tasks: {
        select: { status: true, required: true, assignedToId: true },
      },
    },
  },
} satisfies Prisma.EmployeeLifecycleCaseInclude;

export function calculateProgress(
  tasks: Array<{ status: EmployeeLifecycleTaskStatus; required: boolean }>,
  completedCase = false,
) {
  const tasksToTrack = tasks.some((task) => task.required)
    ? tasks.filter((task) => task.required)
    : tasks;
  if (tasksToTrack.length === 0) return completedCase ? 100 : 0;
  const completed = tasksToTrack.filter(
    (task) =>
      task.status === EmployeeLifecycleTaskStatus.COMPLETED ||
      task.status === EmployeeLifecycleTaskStatus.NOT_APPLICABLE,
  ).length;
  return Math.round((completed / tasksToTrack.length) * 100);
}

function dateOnly(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

function addDays(date: Date, count: number) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + count);
  return result;
}

@Injectable()
export class EmployeeLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorage,
    private readonly notifications: NotificationsService,
  ) {}

  private organizationId(user: JwtPayload) {
    if (!user.orgId)
      throw new ForbiddenException("Organization membership required");
    return user.orgId;
  }

  private requirePermission(user: JwtPayload, ...permissions: string[]) {
    if (
      !permissions.some((permission) => user.permissions.includes(permission))
    ) {
      throw new ForbiddenException("Insufficient permissions");
    }
  }

  private canViewSensitiveExit(user: JwtPayload) {
    return (
      user.permissions.includes("lifecycle.manage") ||
      user.permissions.includes("lifecycle.approve.hr")
    );
  }

  private canManageLifecycleTasks(user: JwtPayload) {
    return (
      user.permissions.includes("lifecycle.tasks.manage") ||
      user.permissions.includes("lifecycle.manage")
    );
  }

  private canViewOrganizationCases(user: JwtPayload) {
    return user.permissions.some((permission) =>
      ["lifecycle.view", "lifecycle.manage", "lifecycle.tasks.manage"].includes(
        permission,
      ),
    );
  }

  private requireTaskAccess(user: JwtPayload, assignedToId: string | null) {
    if (
      this.canManageLifecycleTasks(user) ||
      (user.permissions.includes("lifecycle.self") && assignedToId === user.sub)
    ) {
      return;
    }
    throw new ForbiddenException("You cannot access this lifecycle task");
  }

  private caseForUser<
    T extends {
      type: EmployeeLifecycleType;
      reason: string | null;
      separationType: string | null;
      stages: Array<{ tasks: Array<{ assignedToId: string | null }> }>;
    },
  >(user: JwtPayload, lifecycleCase: T): T {
    const visibleCase =
      lifecycleCase.type === EmployeeLifecycleType.OFFBOARDING &&
      !this.canViewSensitiveExit(user)
        ? { ...lifecycleCase, reason: null, separationType: null }
        : lifecycleCase;
    if (
      !user.permissions.includes("lifecycle.self") ||
      this.canViewOrganizationCases(user)
    ) {
      return visibleCase;
    }
    return {
      ...visibleCase,
      stages: visibleCase.stages
        .map((stage) => ({
          ...stage,
          tasks: stage.tasks.filter((task) => task.assignedToId === user.sub),
        }))
        .filter((stage) => stage.tasks.length > 0),
    };
  }

  private async caseAccess(user: JwtPayload, caseId: string) {
    const organizationId = this.organizationId(user);
    const lifecycleCase = await this.prisma.employeeLifecycleCase.findFirst({
      where: { id: caseId, organizationId },
      select: {
        id: true,
        employeeProfileId: true,
        managerApproverId: true,
        status: true,
        type: true,
        employeeProfile: { select: { userId: true } },
      },
    });
    if (!lifecycleCase) throw new NotFoundException("Lifecycle case not found");
    const hasView = this.canViewOrganizationCases(user);
    const isAssignedManager =
      user.permissions.includes("lifecycle.approve.manager") &&
      lifecycleCase.managerApproverId === user.sub;
    const isEmployee =
      user.permissions.includes("lifecycle.self") &&
      lifecycleCase.employeeProfile.userId === user.sub;
    if (!hasView && !isAssignedManager && !isEmployee) {
      throw new ForbiddenException("You cannot access this lifecycle case");
    }
    return { organizationId, lifecycleCase };
  }

  private async writeEvent(
    tx: Prisma.TransactionClient,
    organizationId: string,
    caseId: string,
    actorId: string,
    action: string,
    message: string,
    metadata?: Prisma.InputJsonValue,
  ) {
    await tx.employeeLifecycleEvent.create({
      data: { organizationId, caseId, actorId, action, message, metadata },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId: actorId,
        action: `employee_lifecycle.${action}`,
        entityType: "EmployeeLifecycleCase",
        entityId: caseId,
        newValues: metadata ?? { message },
      },
    });
  }

  private async notifyCase(
    organizationId: string,
    caseId: string,
    employeeUserId: string,
    managerUserId: string | null,
    actorId: string,
    eventType: string,
    title: string,
    message: string,
  ) {
    const recipients = [
      ...new Set(
        [employeeUserId, managerUserId, actorId].filter((id): id is string =>
          Boolean(id),
        ),
      ),
    ];
    await this.notifications.createForRecipients(
      recipients.map((recipientUserId) => ({
        organizationId,
        recipientUserId,
        eventKey: `lifecycle:${caseId}:${eventType}:${recipientUserId}`,
        eventType,
        title,
        message,
        relatedEntityType: "EmployeeLifecycleCase",
        relatedEntityId: caseId,
      })),
    );
  }

  private async notifyAssignedTask(
    organizationId: string,
    caseId: string,
    taskId: string,
    recipientUserId: string | null | undefined,
    title: string,
    message: string,
  ) {
    if (!recipientUserId) return;
    await this.notifications.createForRecipients([
      {
        organizationId,
        recipientUserId,
        eventKey: `lifecycle:${taskId}:assigned:${recipientUserId}`,
        eventType: "LIFECYCLE_TASK_ASSIGNED",
        title,
        message,
        relatedEntityType: "EmployeeLifecycleCase",
        relatedEntityId: caseId,
      },
    ]);
  }

  async dashboard(user: JwtPayload) {
    const organizationId = this.organizationId(user);
    const hasAllCases = this.canViewOrganizationCases(user);
    const where: Prisma.EmployeeLifecycleCaseWhereInput = hasAllCases
      ? { organizationId }
      : user.permissions.includes("lifecycle.approve.manager")
        ? { organizationId, managerApproverId: user.sub }
        : user.permissions.includes("lifecycle.self")
          ? { organizationId, employeeProfile: { userId: user.sub } }
          : (() => {
              throw new ForbiddenException("Lifecycle access is not available");
            })();

    const [total, pendingApproval, inProgress, completed, overdueTasks, cases] =
      await this.prisma.$transaction([
        this.prisma.employeeLifecycleCase.count({ where }),
        this.prisma.employeeLifecycleCase.count({
          where: {
            ...where,
            status: EmployeeLifecycleCaseStatus.PENDING_APPROVAL,
          },
        }),
        this.prisma.employeeLifecycleCase.count({
          where: { ...where, status: EmployeeLifecycleCaseStatus.IN_PROGRESS },
        }),
        this.prisma.employeeLifecycleCase.count({
          where: { ...where, status: EmployeeLifecycleCaseStatus.COMPLETED },
        }),
        this.prisma.employeeLifecycleTask.count({
          where: {
            organizationId,
            status: {
              in: [
                EmployeeLifecycleTaskStatus.TODO,
                EmployeeLifecycleTaskStatus.IN_PROGRESS,
                EmployeeLifecycleTaskStatus.BLOCKED,
              ],
            },
            dueAt: { lt: new Date() },
            lifecycleCase: where,
          },
        }),
        this.prisma.employeeLifecycleCase.findMany({
          where,
          orderBy: [{ effectiveDate: "asc" }, { createdAt: "desc" }],
          take: 8,
          include: LIST_INCLUDE,
        }),
      ]);

    return {
      total,
      pendingApproval,
      inProgress,
      completed,
      overdueTasks,
      recentCases: cases.map((item) => ({
        ...this.caseForUser(user, item),
        progress: calculateProgress(
          item.stages.flatMap((stage) => stage.tasks),
          item.status === EmployeeLifecycleCaseStatus.COMPLETED,
        ),
      })),
    };
  }

  async listCases(user: JwtPayload, query: LifecycleCaseQueryDto) {
    const organizationId = this.organizationId(user);
    const permitted = user.permissions.some((permission) =>
      [
        "lifecycle.view",
        "lifecycle.manage",
        "lifecycle.tasks.manage",
        "lifecycle.approve.manager",
        "lifecycle.self",
      ].includes(permission),
    );
    if (!permitted)
      throw new ForbiddenException("Lifecycle access is not available");
    const hasAllCases = this.canViewOrganizationCases(user);
    const accessFilter: Prisma.EmployeeLifecycleCaseWhereInput = hasAllCases
      ? {}
      : user.permissions.includes("lifecycle.approve.manager")
        ? { managerApproverId: user.sub }
        : { employeeProfile: { userId: user.sub } };
    const search = query.search?.trim();
    const where: Prisma.EmployeeLifecycleCaseWhereInput = {
      organizationId,
      ...accessFilter,
      ...(query.type ? { type: query.type } : {}),
      ...(query.status === "ACTIVE"
        ? {
            status: {
              in: [
                EmployeeLifecycleCaseStatus.PENDING_APPROVAL,
                EmployeeLifecycleCaseStatus.IN_PROGRESS,
              ],
            },
          }
        : query.status
          ? { status: query.status as EmployeeLifecycleCaseStatus }
          : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              {
                employeeProfile: {
                  employeeId: { contains: search, mode: "insensitive" },
                },
              },
              {
                employeeProfile: {
                  user: {
                    firstName: { contains: search, mode: "insensitive" },
                  },
                },
              },
              {
                employeeProfile: {
                  user: { lastName: { contains: search, mode: "insensitive" } },
                },
              },
              {
                employeeProfile: {
                  user: { email: { contains: search, mode: "insensitive" } },
                },
              },
            ],
          }
        : {}),
    };
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await this.prisma.$transaction([
      this.prisma.employeeLifecycleCase.findMany({
        where,
        orderBy: [{ effectiveDate: "asc" }, { createdAt: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        include: LIST_INCLUDE,
      }),
      this.prisma.employeeLifecycleCase.count({ where }),
    ]);
    return {
      items: items.map((item) => ({
        ...this.caseForUser(user, item),
        progress: calculateProgress(
          item.stages.flatMap((stage) => stage.tasks),
          item.status === EmployeeLifecycleCaseStatus.COMPLETED,
        ),
      })),
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    };
  }

  async myCases(user: JwtPayload) {
    const organizationId = this.organizationId(user);
    this.requirePermission(user, "lifecycle.self");
    const profile = await this.prisma.employeeProfile.findFirst({
      where: { organizationId, userId: user.sub, deletedAt: null },
      select: { id: true },
    });
    if (!profile)
      throw new NotFoundException("Your employee profile was not found");
    const cases = await this.prisma.employeeLifecycleCase.findMany({
      where: { organizationId, employeeProfileId: profile.id },
      orderBy: { createdAt: "desc" },
      include: CASE_INCLUDE,
    });
    return cases.map((item) => ({
      ...this.caseForUser(user, item),
      progress: calculateProgress(
        item.stages.flatMap((stage) => stage.tasks),
        item.status === EmployeeLifecycleCaseStatus.COMPLETED,
      ),
    }));
  }

  async getCase(user: JwtPayload, caseId: string) {
    await this.caseAccess(user, caseId);
    const item = await this.prisma.employeeLifecycleCase.findFirst({
      where: { id: caseId, organizationId: this.organizationId(user) },
      include: CASE_INCLUDE,
    });
    if (!item) throw new NotFoundException("Lifecycle case not found");
    return {
      ...this.caseForUser(user, item),
      progress: calculateProgress(
        item.stages.flatMap((stage) => stage.tasks),
        item.status === EmployeeLifecycleCaseStatus.COMPLETED,
      ),
    };
  }

  async updateCase(
    user: JwtPayload,
    caseId: string,
    input: UpdateLifecycleCaseDto,
  ) {
    const organizationId = this.organizationId(user);
    await this.caseAccess(user, caseId);
    this.requirePermission(user, "lifecycle.manage");
    const current = await this.prisma.employeeLifecycleCase.findFirst({
      where: { id: caseId, organizationId },
      select: { id: true, type: true, status: true },
    });
    if (!current) throw new NotFoundException("Lifecycle case not found");
    if (
      current.status === EmployeeLifecycleCaseStatus.COMPLETED ||
      current.status === EmployeeLifecycleCaseStatus.CANCELLED
    ) {
      throw new ConflictException(
        "Completed or cancelled lifecycle cases cannot be edited",
      );
    }
    if (current.status !== EmployeeLifecycleCaseStatus.IN_PROGRESS) {
      throw new ConflictException(
        "Lifecycle case details cannot be edited while approvals are pending",
      );
    }
    if (!Object.keys(input).length)
      throw new BadRequestException(
        "Provide at least one case field to update",
      );
    const effectiveDate = input.lastWorkingDate
      ? dateOnly(input.lastWorkingDate)
      : input.effectiveDate
        ? dateOnly(input.effectiveDate)
        : undefined;
    if (effectiveDate && Number.isNaN(effectiveDate.getTime()))
      throw new BadRequestException("A valid effective date is required");
    const data: Prisma.EmployeeLifecycleCaseUpdateInput = {
      title: input.title?.trim(),
      reason:
        input.reason === undefined ? undefined : input.reason?.trim() || null,
      separationType: input.separationType,
      ...(current.type === EmployeeLifecycleType.OFFBOARDING && effectiveDate
        ? { effectiveDate, lastWorkingDate: effectiveDate }
        : {}),
      ...(current.type === EmployeeLifecycleType.ONBOARDING &&
      input.effectiveDate
        ? { effectiveDate }
        : {}),
    };
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.employeeLifecycleCase.update({
        where: { id: caseId },
        data,
      });
      await this.writeEvent(
        tx,
        organizationId,
        caseId,
        user.sub,
        "case_updated",
        "Lifecycle case details updated",
        {
          changedFields: Object.keys(input),
        },
      );
      return result;
    });
    return this.getCase(user, updated.id);
  }

  async employeeOptions(user: JwtPayload) {
    const organizationId = this.organizationId(user);
    this.requirePermission(user, "lifecycle.manage");
    return this.prisma.employeeProfile.findMany({
      where: {
        organizationId,
        deletedAt: null,
        employmentStatus: EmploymentStatus.ACTIVE,
      },
      orderBy: [{ user: { lastName: "asc" } }, { user: { firstName: "asc" } }],
      select: {
        id: true,
        employeeId: true,
        hireDate: true,
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        user: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
  }

  private async defaultWorkflow(
    tx: Prisma.TransactionClient,
    organizationId: string,
    employee: {
      id: string;
      userId: string;
      departmentId: string | null;
      designationId: string | null;
      employmentType: string;
    },
    type: EmployeeLifecycleType,
    managerUserId: string | null,
  ): Promise<WorkflowStageDefinition[]> {
    if (type === EmployeeLifecycleType.ONBOARDING) {
      const requirements = await tx.documentRequirement.findMany({
        where: { organizationId, isRequired: true },
        include: {
          documentType: { select: { id: true, name: true, isActive: true } },
        },
      });
      const applicable = requirements.filter(
        (requirement) =>
          requirement.documentType.isActive &&
          (requirement.onboardingStage === null ||
            requirement.onboardingStage.toLowerCase() === "onboarding") &&
          (!requirement.departmentId ||
            requirement.departmentId === employee.departmentId) &&
          (!requirement.designationId ||
            requirement.designationId === employee.designationId) &&
          (!requirement.employmentType ||
            requirement.employmentType === employee.employmentType),
      );
      const existing = await tx.employeeDocument.findMany({
        where: { organizationId, employeeProfileId: employee.id },
        include: { versions: true },
      });
      const approvedTypes = new Set(
        existing.flatMap((document) => {
          const current = document.versions.find(
            (version) => version.version === document.currentVersionNumber,
          );
          return current?.status === "APPROVED"
            ? [document.documentTypeId]
            : [];
        }),
      );
      const uniqueRequirements = new Map(
        applicable.map((requirement) => [
          requirement.documentTypeId,
          requirement,
        ]),
      );
      const missingDocumentTasks: WorkflowTaskDefinition[] = [
        ...uniqueRequirements.values(),
      ]
        .filter((requirement) => !approvedTypes.has(requirement.documentTypeId))
        .map((requirement) => ({
          title: `Submit ${requirement.documentType.name}`,
          description:
            "Upload this required document through the employee Documents area. HR review remains in the existing Documents workflow.",
          kind: EmployeeLifecycleTaskKind.DOCUMENT,
          priority: EmployeeLifecyclePriority.HIGH,
          required: true,
          dueDays: 7,
          assignee: "EMPLOYEE",
          relatedEntityType: "DOCUMENT_TYPE",
          relatedEntityId: requirement.documentTypeId,
        }));
      return [
        {
          key: "preboarding",
          title: "Preboarding",
          sortOrder: 0,
          tasks: [
            {
              title: "Confirm employee profile and reporting details",
              description:
                "Verify the employee profile, department, designation, and reporting manager.",
              kind: EmployeeLifecycleTaskKind.EMPLOYEE_PROFILE,
              priority: EmployeeLifecyclePriority.HIGH,
              required: true,
              assignee: "INITIATOR",
            },
            ...missingDocumentTasks,
          ],
        },
        {
          key: "first-day",
          title: "First day",
          sortOrder: 1,
          tasks: [
            {
              title: "Assign required company assets",
              description: "Use Asset Management to assign approved equipment to the employee. The asset assignment history remains the source of truth.",
              kind: EmployeeLifecycleTaskKind.GENERAL,
              priority: EmployeeLifecyclePriority.NORMAL,
              required: false,
              dueDays: 1,
              assignee: "INITIATOR",
              relatedEntityType: "ASSET_ASSIGNMENT",
            },
            {
              title: "Complete payroll setup",
              description:
                "Use the existing payroll workspace to complete employee payroll setup.",
              kind: EmployeeLifecycleTaskKind.PAYROLL,
              priority: EmployeeLifecyclePriority.NORMAL,
              required: true,
              dueDays: 5,
              assignee: "INITIATOR",
            },
          ],
        },
        {
          key: "first-month",
          title: "First month",
          sortOrder: 2,
          tasks: [
            {
              title: "Assign and complete onboarding training",
              description:
                "Use Training & Development to assign the organization’s applicable training.",
              kind: EmployeeLifecycleTaskKind.TRAINING,
              priority: EmployeeLifecyclePriority.NORMAL,
              required: true,
              dueDays: 30,
              assignee: "INITIATOR",
            },
          ],
        },
      ];
    }

    const activeAssignments = await tx.hrAssetAssignment.findMany({
      where: {
        organizationId,
        employeeProfileId: employee.id,
        status: "ASSIGNED",
        returnedAt: null,
      },
      include: { asset: { select: { name: true, tagNumber: true } } },
    });
    const openHelpdeskTickets = await tx.supportTicket.findMany({
      where: { organizationId, employeeProfileId: employee.id, status: { notIn: ['RESOLVED', 'CLOSED'] } },
      select: { id: true, subject: true },
      orderBy: { createdAt: 'asc' },
    });
    const exitRequirements = await tx.documentRequirement.findMany({
      where: { organizationId, isRequired: true },
      include: { documentType: { select: { id: true, name: true, isActive: true } } },
    });
    const exitRequirementTypes = new Map(exitRequirements.filter((requirement) =>
      requirement.documentType.isActive && requirement.onboardingStage?.toLowerCase() === 'offboarding' &&
      (!requirement.departmentId || requirement.departmentId === employee.departmentId) &&
      (!requirement.designationId || requirement.designationId === employee.designationId) &&
      (!requirement.employmentType || requirement.employmentType === employee.employmentType),
    ).map((requirement) => [requirement.documentTypeId, requirement.documentType]));
    const existingExitDocuments = await tx.employeeDocument.findMany({
      where: { organizationId, employeeProfileId: employee.id },
      include: { versions: true },
    });
    const approvedExitDocumentTypes = new Set(existingExitDocuments.flatMap((document) => {
      const current = document.versions.find((version) => version.version === document.currentVersionNumber);
      return current?.status === 'APPROVED' ? [document.documentTypeId] : [];
    }));
    const missingExitDocumentTasks: WorkflowTaskDefinition[] = [...exitRequirementTypes.entries()]
      .filter(([documentTypeId]) => !approvedExitDocumentTypes.has(documentTypeId))
      .map(([documentTypeId, documentType]) => ({
        title: `Submit exit document: ${documentType.name}`,
        description: 'Submit this required exit document through Documents. HR verification remains in the existing document review workflow.',
        kind: EmployeeLifecycleTaskKind.DOCUMENT,
        priority: EmployeeLifecyclePriority.HIGH,
        required: true,
        dueDays: 0,
        assignee: 'EMPLOYEE',
        relatedEntityType: 'DOCUMENT_TYPE',
        relatedEntityId: documentTypeId,
      }));
    return [
      {
        key: "handover",
        title: "Handover",
        sortOrder: 0,
        tasks: [
          {
            title: "Complete knowledge and responsibility handover",
            kind: EmployeeLifecycleTaskKind.GENERAL,
            priority: EmployeeLifecyclePriority.HIGH,
            required: true,
            dueDays: 0,
            assignee: managerUserId ? "MANAGER" : "INITIATOR",
          },
        ],
      },
      {
        key: "clearances",
        title: "Clearances",
        sortOrder: 1,
        tasks: [
          ...missingExitDocumentTasks,
          ...openHelpdeskTickets.map((ticket) => ({
            title: `Resolve helpdesk request: ${ticket.subject}`,
            description: "Resolve or close this employee request in Helpdesk before completing exit clearance.",
            kind: EmployeeLifecycleTaskKind.GENERAL,
            priority: EmployeeLifecyclePriority.HIGH,
            required: true,
            dueDays: 0,
            assignee: "INITIATOR",
            relatedEntityType: "SUPPORT_TICKET",
            relatedEntityId: ticket.id,
          })),
          ...(!openHelpdeskTickets.length ? [{
            title: "Confirm Helpdesk clearance",
            description: "Review the employee's Helpdesk requests and confirm all exit-related requests are resolved.",
            kind: EmployeeLifecycleTaskKind.GENERAL,
            priority: EmployeeLifecyclePriority.NORMAL,
            required: true,
            dueDays: 0,
            assignee: "INITIATOR",
          } satisfies WorkflowTaskDefinition] : []),
          ...activeAssignments.map((assignment) => ({
            title: `Return ${assignment.asset.name} (${assignment.asset.tagNumber})`,
            description:
              "Return the assigned asset through Asset Management. The task can be completed only after the assignment is recorded as returned.",
            kind: EmployeeLifecycleTaskKind.ASSET_RETURN,
            priority: EmployeeLifecyclePriority.HIGH,
            required: true,
            dueDays: 0,
            assignee: "INITIATOR",
            relatedEntityType: "ASSET_ASSIGNMENT",
            relatedEntityId: assignment.id,
          })),
          {
            title: "Complete final payroll settlement",
            description:
              "Use the existing payroll process. This workflow does not calculate settlement amounts.",
            kind: EmployeeLifecycleTaskKind.PAYROLL,
            priority: EmployeeLifecyclePriority.HIGH,
            required: true,
            dueDays: 0,
            assignee: "INITIATOR",
          },
          {
            title: "Disable organization account access",
            description:
              "Block access in Account Access settings. This task can be completed only after access is blocked.",
            kind: EmployeeLifecycleTaskKind.IT_ACCESS,
            priority: EmployeeLifecyclePriority.URGENT,
            required: true,
            dueDays: 0,
            assignee: "INITIATOR",
          },
        ],
      },
      {
        key: "exit",
        title: "Exit and records",
        sortOrder: 2,
        tasks: [
          {
            title: "Record exit interview or final employee handoff",
            kind: EmployeeLifecycleTaskKind.GENERAL,
            priority: EmployeeLifecyclePriority.LOW,
            required: false,
            dueDays: 0,
            assignee: "INITIATOR",
          },
        ],
      },
    ];
  }

  private async templateWorkflow(
    tx: Prisma.TransactionClient,
    organizationId: string,
    templateId: string,
    type: EmployeeLifecycleType,
  ): Promise<WorkflowStageDefinition[]> {
    const template = await tx.employeeLifecycleTemplate.findFirst({
      where: { id: templateId, organizationId, type, isActive: true },
      select: { definition: true },
    });
    if (
      !template ||
      typeof template.definition !== "object" ||
      template.definition === null ||
      Array.isArray(template.definition)
    ) {
      throw new NotFoundException("Active lifecycle template not found");
    }
    const stages = template.definition.stages;
    if (!Array.isArray(stages))
      throw new ConflictException("Lifecycle template definition is invalid");
    const parsed: WorkflowStageDefinition[] = [];
    for (const item of stages) {
      if (typeof item !== "object" || item === null || Array.isArray(item))
        throw new ConflictException("Lifecycle template stage is invalid");
      const stage = item as Prisma.JsonObject;
      if (
        typeof stage.key !== "string" ||
        typeof stage.title !== "string" ||
        typeof stage.sortOrder !== "number" ||
        !Array.isArray(stage.tasks)
      ) {
        throw new ConflictException("Lifecycle template stage is invalid");
      }
      const tasks: WorkflowTaskDefinition[] = [];
      for (const rawTask of stage.tasks) {
        if (
          typeof rawTask !== "object" ||
          rawTask === null ||
          Array.isArray(rawTask)
        )
          throw new ConflictException("Lifecycle template task is invalid");
        const task = rawTask as Prisma.JsonObject;
        const kinds = Object.values(EmployeeLifecycleTaskKind);
        const priorities = Object.values(EmployeeLifecyclePriority);
        if (
          typeof task.title !== "string" ||
          typeof task.kind !== "string" ||
          !kinds.includes(task.kind as EmployeeLifecycleTaskKind) ||
          typeof task.priority !== "string" ||
          !priorities.includes(task.priority as EmployeeLifecyclePriority) ||
          typeof task.required !== "boolean" ||
          (task.description !== undefined &&
            typeof task.description !== "string") ||
          (task.dueDays !== undefined && typeof task.dueDays !== "number") ||
          (task.assignee !== undefined && typeof task.assignee !== "string")
        ) {
          throw new ConflictException("Lifecycle template task is invalid");
        }
        tasks.push({
          title: task.title,
          description: task.description as string | undefined,
          kind: task.kind as EmployeeLifecycleTaskKind,
          priority: task.priority as EmployeeLifecyclePriority,
          required: task.required,
          dueDays: task.dueDays as number | undefined,
          assignee: task.assignee as string | undefined,
        });
      }
      parsed.push({
        key: stage.key,
        title: stage.title,
        sortOrder: stage.sortOrder,
        tasks,
      });
    }
    return parsed;
  }

  private async createCase(
    user: JwtPayload,
    type: EmployeeLifecycleType,
    input: CreateLifecycleCaseDto,
    options: { employeeProfileId?: string; selfInitiated?: boolean } = {},
  ) {
    const organizationId = this.organizationId(user);
    if (options.selfInitiated) this.requirePermission(user, "lifecycle.self");
    else if (type === EmployeeLifecycleType.OFFBOARDING)
      this.requirePermission(
        user,
        "lifecycle.offboarding.initiate",
        "lifecycle.manage",
      );
    else this.requirePermission(user, "lifecycle.manage");

    const employeeProfileId =
      options.employeeProfileId ?? input.employeeProfileId;
    const effectiveDate = dateOnly(
      type === EmployeeLifecycleType.OFFBOARDING
        ? (input.lastWorkingDate ?? input.effectiveDate)
        : input.effectiveDate,
    );
    const lastWorkingDate =
      type === EmployeeLifecycleType.OFFBOARDING
        ? dateOnly(input.lastWorkingDate ?? input.effectiveDate)
        : null;
    if (
      Number.isNaN(effectiveDate.getTime()) ||
      (lastWorkingDate && Number.isNaN(lastWorkingDate.getTime()))
    ) {
      throw new BadRequestException("A valid effective date is required");
    }
    if (type === EmployeeLifecycleType.OFFBOARDING && !input.reason?.trim()) {
      throw new BadRequestException(
        "A reason is required to start offboarding",
      );
    }

    let result: {
      id: string;
      employeeUserId: string;
      managerUserId: string | null;
      employeeName: string;
    };
    try {
      result = await this.prisma.$transaction(
        async (tx) => {
          const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "EmployeeProfile"
          WHERE "id" = ${employeeProfileId} AND "organizationId" = ${organizationId} AND "deletedAt" IS NULL
          FOR UPDATE
        `;
          if (!locked.length) throw new NotFoundException("Employee not found");
          const employee = await tx.employeeProfile.findFirst({
            where: { id: employeeProfileId, organizationId, deletedAt: null },
            include: {
              user: { select: { id: true, firstName: true, lastName: true } },
              manager: { select: { userId: true } },
            },
          });
          if (!employee) throw new NotFoundException("Employee not found");
          if (
            type === EmployeeLifecycleType.OFFBOARDING &&
            employee.employmentStatus !== EmploymentStatus.ACTIVE
          ) {
            throw new ConflictException(
              "Only active employees can start offboarding",
            );
          }
          if (
            type === EmployeeLifecycleType.ONBOARDING &&
            employee.employmentStatus !== EmploymentStatus.ACTIVE
          ) {
            throw new ConflictException(
              "Only active employees can start onboarding",
            );
          }
          const existing = await tx.employeeLifecycleCase.findFirst({
            where: {
              organizationId,
              employeeProfileId,
              type,
              status: {
                in: [
                  EmployeeLifecycleCaseStatus.PENDING_APPROVAL,
                  EmployeeLifecycleCaseStatus.IN_PROGRESS,
                ],
              },
            },
            select: { id: true },
          });
          if (existing)
            throw new ConflictException(
              "An active case of this type already exists for the employee",
            );

          const managerUserId = employee.manager?.userId ?? null;
          const caseStatus =
            type === EmployeeLifecycleType.OFFBOARDING
              ? EmployeeLifecycleCaseStatus.PENDING_APPROVAL
              : EmployeeLifecycleCaseStatus.IN_PROGRESS;
          const lifecycleCase = await tx.employeeLifecycleCase.create({
            data: {
              organizationId,
              employeeProfileId,
              type,
              status: caseStatus,
              title:
                input.title?.trim() ||
                (type === EmployeeLifecycleType.ONBOARDING
                  ? `Onboarding - ${employee.user.firstName} ${employee.user.lastName}`
                  : `Offboarding - ${employee.user.firstName} ${employee.user.lastName}`),
              separationType:
                type === EmployeeLifecycleType.OFFBOARDING
                  ? (input.separationType ??
                    (options.selfInitiated ? "RESIGNATION" : "OTHER"))
                  : null,
              reason:
                type === EmployeeLifecycleType.OFFBOARDING
                  ? input.reason?.trim()
                  : null,
              effectiveDate,
              lastWorkingDate,
              initiatedById: user.sub,
              managerApproverId:
                type === EmployeeLifecycleType.OFFBOARDING
                  ? managerUserId
                  : null,
            },
            select: { id: true },
          });

          let workflow = input.templateId
            ? await this.templateWorkflow(
                tx,
                organizationId,
                input.templateId,
                type,
              )
            : await this.defaultWorkflow(
                tx,
                organizationId,
                employee,
                type,
                managerUserId,
              );
          if (!workflow.length)
            throw new BadRequestException(
              "A lifecycle workflow must contain at least one stage",
            );
          if (input.templateId && type === EmployeeLifecycleType.ONBOARDING) {
            const defaults = await this.defaultWorkflow(
              tx,
              organizationId,
              employee,
              type,
              managerUserId,
            );
            const requiredDocumentTasks = defaults
              .flatMap((stage) => stage.tasks)
              .filter(
                (task) => task.kind === EmployeeLifecycleTaskKind.DOCUMENT,
              );
            if (requiredDocumentTasks.length) {
              const firstStage = [...workflow].sort(
                (left, right) => left.sortOrder - right.sortOrder,
              )[0]!;
              firstStage.tasks.push(...requiredDocumentTasks);
            }
          }
          for (const stageDefinition of workflow) {
            const stage = await tx.employeeLifecycleStage.create({
              data: {
                organizationId,
                caseId: lifecycleCase.id,
                key: stageDefinition.key,
                title: stageDefinition.title,
                sortOrder: stageDefinition.sortOrder,
              },
            });
            for (const task of stageDefinition.tasks ?? []) {
              const assignedToId =
                task.assignee === "EMPLOYEE"
                  ? employee.userId
                  : task.assignee === "MANAGER"
                    ? managerUserId
                    : task.assignee === "INITIATOR"
                      ? options.selfInitiated
                        ? null
                        : user.sub
                      : null;
              await tx.employeeLifecycleTask.create({
                data: {
                  organizationId,
                  caseId: lifecycleCase.id,
                  stageId: stage.id,
                  title: task.title,
                  description: task.description,
                  kind: task.kind ?? EmployeeLifecycleTaskKind.GENERAL,
                  priority: task.priority ?? EmployeeLifecyclePriority.NORMAL,
                  required: task.required ?? true,
                  dueAt:
                    task.dueDays === undefined
                      ? lastWorkingDate
                      : addDays(effectiveDate, task.dueDays),
                  assignedToId,
                  relatedEntityType: task.relatedEntityType,
                  relatedEntityId: task.relatedEntityId,
                },
              });
            }
          }
          if (type === EmployeeLifecycleType.OFFBOARDING) {
            if (managerUserId) {
              await tx.employeeLifecycleApproval.create({
                data: {
                  organizationId,
                  caseId: lifecycleCase.id,
                  step: EmployeeLifecycleApprovalStep.MANAGER,
                  assignedToId: managerUserId,
                },
              });
            }
            await tx.employeeLifecycleApproval.create({
              data: {
                organizationId,
                caseId: lifecycleCase.id,
                step: EmployeeLifecycleApprovalStep.HR,
              },
            });
          }
          await this.writeEvent(
            tx,
            organizationId,
            lifecycleCase.id,
            user.sub,
            "case_created",
            `${type === EmployeeLifecycleType.ONBOARDING ? "Onboarding" : "Offboarding"} case created`,
            {
              type,
              employeeProfileId,
              status: caseStatus,
              initiatedByEmployee: Boolean(options.selfInitiated),
            },
          );
          return {
            id: lifecycleCase.id,
            employeeUserId: employee.userId,
            managerUserId,
            employeeName: `${employee.user.firstName} ${employee.user.lastName}`,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException(
          "An active case of this type already exists for the employee",
        );
      }
      throw error;
    }

    await this.notifyCase(
      organizationId,
      result.id,
      result.employeeUserId,
      result.managerUserId,
      user.sub,
      type === EmployeeLifecycleType.ONBOARDING
        ? "LIFECYCLE_ONBOARDING_CREATED"
        : "LIFECYCLE_OFFBOARDING_REQUESTED",
      type === EmployeeLifecycleType.ONBOARDING
        ? "Onboarding started"
        : "Offboarding request submitted",
      `${type === EmployeeLifecycleType.ONBOARDING ? "Onboarding" : "Offboarding"} workflow started for ${result.employeeName}.`,
    );
    return this.getCase(user, result.id);
  }

  createOnboarding(user: JwtPayload, input: CreateLifecycleCaseDto) {
    return this.createCase(user, EmployeeLifecycleType.ONBOARDING, input);
  }

  async startOnboardingFromRecruitment(user: JwtPayload, employeeProfileId: string) {
    const organizationId = this.organizationId(user);
    const subscription = await this.prisma.tenantSubscription.findUnique({
      where: { organizationId },
      include: { plan: { select: { key: true, entitlements: true } } },
    });
    const snapshot = subscription?.entitlements;
    const catalog = subscription?.plan.entitlements;
    const entitlement = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown> : {};
    const modules = entitlement(snapshot).modules ?? entitlement(catalog).modules;
    if (!subscription || getSubscriptionLifecycle(subscription).accessRestricted || subscription.plan.key !== 'enterprise' || !Array.isArray(modules) || !modules.some((key) => ['onboarding-offboarding', 'employee-lifecycle', 'lifecycle'].includes(String(key)))) {
      return null;
    }
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { id: employeeProfileId, organizationId, deletedAt: null },
      select: { id: true, hireDate: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    const actor = { ...user, permissions: [...new Set([...(user.permissions ?? []), 'lifecycle.manage'])] };
    const existing = await this.prisma.employeeLifecycleCase.findFirst({
      where: { organizationId, employeeProfileId, type: EmployeeLifecycleType.ONBOARDING, status: { in: [EmployeeLifecycleCaseStatus.PENDING_APPROVAL, EmployeeLifecycleCaseStatus.IN_PROGRESS] } },
      select: { id: true },
    });
    if (existing) return this.getCase(actor, existing.id);
    return this.createCase(actor, EmployeeLifecycleType.ONBOARDING, {
      employeeProfileId,
      effectiveDate: (employee.hireDate ?? new Date()).toISOString().slice(0, 10),
    }, { employeeProfileId });
  }

  createOffboarding(user: JwtPayload, input: CreateLifecycleCaseDto) {
    return this.createCase(user, EmployeeLifecycleType.OFFBOARDING, input);
  }

  async requestResignation(user: JwtPayload, input: ResignationRequestDto) {
    const organizationId = this.organizationId(user);
    this.requirePermission(user, "lifecycle.self");
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { organizationId, userId: user.sub, deletedAt: null },
      select: { id: true },
    });
    if (!employee)
      throw new NotFoundException("Your employee profile was not found");
    return this.createCase(
      user,
      EmployeeLifecycleType.OFFBOARDING,
      {
        employeeProfileId: employee.id,
        effectiveDate: input.lastWorkingDate,
        lastWorkingDate: input.lastWorkingDate,
        reason: input.reason,
        separationType: "RESIGNATION",
      },
      { employeeProfileId: employee.id, selfInitiated: true },
    );
  }

  private async validateRelatedEntity(
    organizationId: string,
    employeeProfileId: string,
    kind: EmployeeLifecycleTaskKind,
    relatedEntityType?: string,
    relatedEntityId?: string,
  ) {
    if (
      kind === EmployeeLifecycleTaskKind.ASSET_RETURN &&
      relatedEntityType !== "ASSET_ASSIGNMENT"
    ) {
      throw new BadRequestException(
        "Asset return tasks must reference an asset assignment",
      );
    }
    if (!relatedEntityType && !relatedEntityId) return;
    if (!relatedEntityType || !relatedEntityId)
      throw new BadRequestException(
        "A linked workflow item requires both type and ID",
      );
    if (relatedEntityType === "ASSET_ASSIGNMENT") {
      const assignment = await this.prisma.hrAssetAssignment.findFirst({
        where: { id: relatedEntityId, organizationId, employeeProfileId },
        select: { id: true },
      });
      if (!assignment)
        throw new NotFoundException(
          "Asset assignment not found for this employee",
        );
      return;
    }
    if (relatedEntityType === "DOCUMENT_TYPE") {
      const type = await this.prisma.documentType.findFirst({
        where: { id: relatedEntityId, organizationId, isActive: true },
        select: { id: true },
      });
      if (!type) throw new NotFoundException("Document type not found");
      return;
    }
    if (relatedEntityType === "TRAINING_ENROLLMENT") {
      const enrollment = await this.prisma.trainingEnrollment.findFirst({
        where: { id: relatedEntityId, organizationId, employeeProfileId },
        select: { id: true },
      });
      if (!enrollment)
        throw new NotFoundException(
          "Training enrollment not found for this employee",
        );
      return;
    }
    throw new BadRequestException("Unsupported linked workflow item");
  }

  async createTask(
    user: JwtPayload,
    caseId: string,
    input: CreateLifecycleTaskDto,
  ) {
    const { organizationId, lifecycleCase } = await this.caseAccess(
      user,
      caseId,
    );
    this.requirePermission(user, "lifecycle.tasks.manage", "lifecycle.manage");
    if (
      lifecycleCase.status === EmployeeLifecycleCaseStatus.CANCELLED ||
      lifecycleCase.status === EmployeeLifecycleCaseStatus.COMPLETED
    ) {
      throw new ConflictException(
        "Tasks cannot be added to completed or cancelled cases",
      );
    }
    const stage = await this.prisma.employeeLifecycleStage.findFirst({
      where: { id: input.stageId, caseId, organizationId },
      select: { id: true },
    });
    if (!stage) throw new NotFoundException("Lifecycle stage not found");
    const kind = input.kind ?? EmployeeLifecycleTaskKind.GENERAL;
    await this.validateRelatedEntity(
      organizationId,
      lifecycleCase.employeeProfileId,
      kind,
      input.relatedEntityType,
      input.relatedEntityId,
    );
    if (input.assignedToId) {
      const membership = await this.prisma.organizationMembership.findFirst({
        where: {
          organizationId,
          userId: input.assignedToId,
          isActive: true,
          accountAccessStatus: AccountAccessStatus.ACTIVE,
        },
        select: { id: true },
      });
      if (!membership)
        throw new BadRequestException(
          "Task assignee must have active organization access",
        );
    }
    const task = await this.prisma.$transaction(async (tx) => {
      const created = await tx.employeeLifecycleTask.create({
        data: {
          organizationId,
          caseId,
          stageId: stage.id,
          title: input.title.trim(),
          description: input.description?.trim(),
          kind,
          priority: input.priority ?? EmployeeLifecyclePriority.NORMAL,
          required: input.required ?? true,
          dueAt: input.dueAt ? new Date(input.dueAt) : null,
          assignedToId: input.assignedToId ?? null,
          relatedEntityType: input.relatedEntityType,
          relatedEntityId: input.relatedEntityId,
        },
        select: { id: true, assignedToId: true, title: true },
      });
      await this.writeEvent(
        tx,
        organizationId,
        caseId,
        user.sub,
        "task_created",
        `Task added: ${created.title}`,
        {
          taskId: created.id,
          kind,
          required: input.required ?? true,
        },
      );
      return created;
    });
    await this.notifyAssignedTask(
      organizationId,
      caseId,
      task.id,
      task.assignedToId,
      "Lifecycle task assigned",
      task.title,
    );
    return this.getCase(user, caseId);
  }

  private async validateTaskCompletion(
    organizationId: string,
    task: {
      id: string;
      kind: EmployeeLifecycleTaskKind;
      relatedEntityType: string | null;
      relatedEntityId: string | null;
      lifecycleCase: { employeeProfileId: string; type: EmployeeLifecycleType };
    },
  ) {
    if (task.relatedEntityType === "SUPPORT_TICKET" && task.relatedEntityId) {
      const ticket = await this.prisma.supportTicket.findFirst({
        where: { id: task.relatedEntityId, organizationId, employeeProfileId: task.lifecycleCase.employeeProfileId },
        select: { status: true },
      });
      if (!ticket || !["RESOLVED", "CLOSED"].includes(ticket.status)) {
        throw new ConflictException("Resolve or close the linked Helpdesk request before completing this task");
      }
    }
    if (task.kind === EmployeeLifecycleTaskKind.DOCUMENT) {
      if (task.relatedEntityType !== "DOCUMENT_TYPE" || !task.relatedEntityId) {
        throw new ConflictException(
          "This document task is not linked to a document type",
        );
      }
      const document = await this.prisma.employeeDocument.findFirst({
        where: {
          organizationId,
          employeeProfileId: task.lifecycleCase.employeeProfileId,
          documentTypeId: task.relatedEntityId,
        },
        include: { versions: true },
      });
      const current = document?.versions.find(
        (version) => version.version === document.currentVersionNumber,
      );
      if (current?.status !== "APPROVED") {
        throw new ConflictException(
          "The required employee document must be uploaded and approved in Documents before this task can be completed",
        );
      }
    }
    if (task.kind === EmployeeLifecycleTaskKind.ASSET_RETURN) {
      if (
        task.relatedEntityType !== "ASSET_ASSIGNMENT" ||
        !task.relatedEntityId
      ) {
        throw new ConflictException(
          "This asset return task is not linked to an assignment",
        );
      }
      const assignment = await this.prisma.hrAssetAssignment.findFirst({
        where: {
          id: task.relatedEntityId,
          organizationId,
          employeeProfileId: task.lifecycleCase.employeeProfileId,
          status: "RETURNED",
          returnedAt: { not: null },
        },
        select: { id: true },
      });
      if (!assignment)
        throw new ConflictException(
          "Record the asset return in Asset Management before completing this task",
        );
    }
    if (task.relatedEntityType === "ASSET_ASSIGNMENT" && !task.relatedEntityId) {
      const assignment = await this.prisma.hrAssetAssignment.findFirst({
        where: { organizationId, employeeProfileId: task.lifecycleCase.employeeProfileId, status: "ASSIGNED", returnedAt: null },
        select: { id: true },
      });
      if (!assignment) throw new ConflictException("Assign the required company asset in Asset Management, or mark this optional task not applicable");
    }
    if (task.kind === EmployeeLifecycleTaskKind.TRAINING && !task.relatedEntityId) {
      const completedEnrollment = await this.prisma.trainingEnrollment.findFirst({
        where: { organizationId, employeeProfileId: task.lifecycleCase.employeeProfileId, status: "COMPLETED" },
        select: { id: true },
      });
      if (!completedEnrollment) throw new ConflictException("Assign and complete an onboarding course through Training before completing this task");
    }
    if (
      task.kind === EmployeeLifecycleTaskKind.TRAINING &&
      task.relatedEntityType === "TRAINING_ENROLLMENT" &&
      task.relatedEntityId
    ) {
      const enrollment = await this.prisma.trainingEnrollment.findFirst({
        where: {
          id: task.relatedEntityId,
          organizationId,
          employeeProfileId: task.lifecycleCase.employeeProfileId,
          status: "COMPLETED",
        },
        select: { id: true },
      });
      if (!enrollment)
        throw new ConflictException(
          "The linked training enrollment has not been completed",
        );
    }
    if (task.kind === EmployeeLifecycleTaskKind.IT_ACCESS) {
      const profile = await this.prisma.employeeProfile.findFirst({
        where: { id: task.lifecycleCase.employeeProfileId, organizationId },
        select: { userId: true },
      });
      const membership = profile
        ? await this.prisma.organizationMembership.findFirst({
            where: { organizationId, userId: profile.userId },
            select: { accountAccessStatus: true },
          })
        : null;
      if (membership?.accountAccessStatus !== AccountAccessStatus.BLOCKED) {
        throw new ConflictException(
          "Block the employee account through Account Access before completing this task",
        );
      }
    }
  }

  async updateTask(
    user: JwtPayload,
    taskId: string,
    input: UpdateLifecycleTaskDto,
  ) {
    const organizationId = this.organizationId(user);
    const task = await this.prisma.employeeLifecycleTask.findFirst({
      where: { id: taskId, organizationId },
      include: {
        lifecycleCase: {
          select: {
            id: true,
            employeeProfileId: true,
            status: true,
            type: true,
            employeeProfile: { select: { userId: true } },
          },
        },
      },
    });
    if (!task) throw new NotFoundException("Lifecycle task not found");
    await this.caseAccess(user, task.caseId);
    if (
      task.lifecycleCase.status === EmployeeLifecycleCaseStatus.CANCELLED ||
      task.lifecycleCase.status === EmployeeLifecycleCaseStatus.COMPLETED
    ) {
      throw new ConflictException(
        "Tasks cannot be updated in completed or cancelled cases",
      );
    }
    const canManage = this.canManageLifecycleTasks(user);
    const isSelf =
      user.permissions.includes("lifecycle.self") &&
      task.assignedToId === user.sub;
    if (!canManage && !isSelf)
      throw new ForbiddenException("You cannot update this lifecycle task");
    if (!canManage && Object.keys(input).some((key) => key !== "status")) {
      throw new ForbiddenException(
        "Employees can update only the status of their own lifecycle tasks",
      );
    }
    if (
      task.status === EmployeeLifecycleTaskStatus.COMPLETED &&
      input.status !== undefined &&
      input.status !== EmployeeLifecycleTaskStatus.COMPLETED &&
      !canManage
    ) {
      throw new ConflictException(
        "Only a lifecycle manager can reopen a completed task",
      );
    }
    if (
      input.status === EmployeeLifecycleTaskStatus.NOT_APPLICABLE &&
      !canManage
    ) {
      throw new ForbiddenException(
        "Only a lifecycle manager can mark a task not applicable",
      );
    }
    if (
      input.status === EmployeeLifecycleTaskStatus.NOT_APPLICABLE &&
      task.required &&
      (task.kind === EmployeeLifecycleTaskKind.DOCUMENT ||
        task.kind === EmployeeLifecycleTaskKind.ASSET_RETURN ||
        task.kind === EmployeeLifecycleTaskKind.IT_ACCESS ||
        task.kind === EmployeeLifecycleTaskKind.PAYROLL)
    ) {
      throw new ConflictException(
        "This required clearance task cannot be marked not applicable",
      );
    }
    if (input.status === EmployeeLifecycleTaskStatus.COMPLETED) {
      if (
        task.lifecycleCase.status !== EmployeeLifecycleCaseStatus.IN_PROGRESS
      ) {
        throw new ConflictException(
          "Tasks can be completed only after the offboarding approvals are complete",
        );
      }
      await this.validateTaskCompletion(organizationId, task);
    }
    if (input.assignedToId) {
      const membership = await this.prisma.organizationMembership.findFirst({
        where: {
          organizationId,
          userId: input.assignedToId,
          isActive: true,
          accountAccessStatus: AccountAccessStatus.ACTIVE,
        },
        select: { id: true },
      });
      if (!membership)
        throw new BadRequestException(
          "Task assignee must have active organization access",
        );
    }

    await this.prisma.$transaction(async (tx) => {
      const nextStatus = input.status ?? task.status;
      await tx.employeeLifecycleTask.update({
        where: { id: task.id },
        data: {
          title: input.title?.trim(),
          description:
            input.description === undefined
              ? undefined
              : input.description?.trim() || null,
          status: input.status,
          priority: input.priority,
          required: input.required,
          dueAt:
            input.dueAt === undefined
              ? undefined
              : input.dueAt
                ? new Date(input.dueAt)
                : null,
          assignedToId:
            input.assignedToId === undefined ? undefined : input.assignedToId,
          completedById:
            nextStatus === EmployeeLifecycleTaskStatus.COMPLETED ||
            nextStatus === EmployeeLifecycleTaskStatus.NOT_APPLICABLE
              ? user.sub
              : null,
          completedAt:
            nextStatus === EmployeeLifecycleTaskStatus.COMPLETED ||
            nextStatus === EmployeeLifecycleTaskStatus.NOT_APPLICABLE
              ? new Date()
              : null,
        },
      });
      const action =
        input.status === EmployeeLifecycleTaskStatus.COMPLETED
          ? "task_completed"
          : input.status === EmployeeLifecycleTaskStatus.NOT_APPLICABLE
            ? "task_not_applicable"
            : input.status
              ? "task_status_updated"
              : "task_updated";
      await this.writeEvent(
        tx,
        organizationId,
        task.caseId,
        user.sub,
        action,
        `Task updated: ${input.title?.trim() || task.title}`,
        {
          taskId: task.id,
          status: nextStatus,
          changedFields: Object.keys(input),
        },
      );
      await this.refreshStages(tx, task.caseId, organizationId);
    });
    if (input.assignedToId && input.assignedToId !== task.assignedToId) {
      await this.notifyAssignedTask(
        organizationId,
        task.caseId,
        task.id,
        input.assignedToId,
        "Lifecycle task assigned",
        input.title?.trim() || task.title,
      );
    }
    return this.getCase(user, task.caseId);
  }

  private async refreshStages(
    tx: Prisma.TransactionClient,
    caseId: string,
    organizationId: string,
  ) {
    const stages = await tx.employeeLifecycleStage.findMany({
      where: { caseId, organizationId },
      include: { tasks: { select: { status: true, required: true } } },
    });
    for (const stage of stages) {
      const tasksToComplete = stage.tasks.some((task) => task.required)
        ? stage.tasks.filter((task) => task.required)
        : stage.tasks;
      const allDone =
        tasksToComplete.length > 0 &&
        tasksToComplete.every(
          (task) =>
            task.status === EmployeeLifecycleTaskStatus.COMPLETED ||
            task.status === EmployeeLifecycleTaskStatus.NOT_APPLICABLE,
        );
      const anyStarted = stage.tasks.some(
        (task) => task.status !== EmployeeLifecycleTaskStatus.TODO,
      );
      const status = allDone
        ? EmployeeLifecycleStageStatus.COMPLETED
        : anyStarted
          ? EmployeeLifecycleStageStatus.IN_PROGRESS
          : EmployeeLifecycleStageStatus.NOT_STARTED;
      await tx.employeeLifecycleStage.update({
        where: { id: stage.id },
        data: { status, completedAt: allDone ? new Date() : null },
      });
    }
  }

  async addTaskComment(
    user: JwtPayload,
    taskId: string,
    input: LifecycleTaskCommentDto,
  ) {
    const organizationId = this.organizationId(user);
    const task = await this.prisma.employeeLifecycleTask.findFirst({
      where: { id: taskId, organizationId },
      select: { id: true, caseId: true, assignedToId: true },
    });
    if (!task) throw new NotFoundException("Lifecycle task not found");
    await this.caseAccess(user, task.caseId);
    this.requireTaskAccess(user, task.assignedToId);
    const comment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.employeeLifecycleTaskComment.create({
        data: {
          organizationId,
          taskId,
          authorId: user.sub,
          body: input.body.trim(),
        },
        include: {
          author: { select: { id: true, firstName: true, lastName: true } },
        },
      });
      await this.writeEvent(
        tx,
        organizationId,
        task.caseId,
        user.sub,
        "task_comment_added",
        "A task comment was added",
        { taskId },
      );
      return created;
    });
    return comment;
  }

  async uploadTaskAttachment(
    user: JwtPayload,
    taskId: string,
    file?: UploadedFile,
  ) {
    const organizationId = this.organizationId(user);
    const task = await this.prisma.employeeLifecycleTask.findFirst({
      where: { id: taskId, organizationId },
      select: { id: true, caseId: true, assignedToId: true },
    });
    if (!task) throw new NotFoundException("Lifecycle task not found");
    await this.caseAccess(user, task.caseId);
    this.requireTaskAccess(user, task.assignedToId);
    const stored = await this.storage.save(file, { organizationId, ownerId: user.sub, category: 'employee-lifecycle' });
    try {
      const attachment = await this.prisma.$transaction(async (tx) => {
        const created = await tx.employeeLifecycleAttachment.create({
          data: {
            organizationId,
            taskId,
            storageKey: stored.storageKey,
            filename: stored.originalFilename,
            mimeType: stored.mimeType,
            fileSize: stored.fileSize,
            uploadedById: user.sub,
          },
          include: {
            uploadedBy: {
              select: { id: true, firstName: true, lastName: true },
            },
          },
        });
        await this.writeEvent(
          tx,
          organizationId,
          task.caseId,
          user.sub,
          "task_attachment_added",
          "A private task attachment was uploaded",
          { taskId, attachmentId: created.id },
        );
        return created;
      });
      return attachment;
    } catch (error) {
      await this.storage.remove(stored.storageKey);
      throw error;
    }
  }

  async readTaskAttachment(user: JwtPayload, attachmentId: string) {
    const organizationId = this.organizationId(user);
    const attachment = await this.prisma.employeeLifecycleAttachment.findFirst({
      where: { id: attachmentId, organizationId },
      include: { task: { select: { caseId: true, assignedToId: true } } },
    });
    if (!attachment)
      throw new NotFoundException("Lifecycle attachment not found");
    await this.caseAccess(user, attachment.task.caseId);
    this.requireTaskAccess(user, attachment.task.assignedToId);
    return {
      data: await this.storage.read(attachment.storageKey),
      filename: attachment.filename,
      mimeType: attachment.mimeType,
    };
  }

  async decideApproval(
    user: JwtPayload,
    caseId: string,
    step: EmployeeLifecycleApprovalStep,
    input: LifecycleApprovalDto,
  ) {
    const organizationId = this.organizationId(user);
    const { lifecycleCase } = await this.caseAccess(user, caseId);
    if (
      lifecycleCase.type !== EmployeeLifecycleType.OFFBOARDING ||
      lifecycleCase.status !== EmployeeLifecycleCaseStatus.PENDING_APPROVAL
    ) {
      throw new ConflictException(
        "This offboarding case is not awaiting approval",
      );
    }
    if (
      input.status !== EmployeeLifecycleApprovalStatus.APPROVED &&
      input.status !== EmployeeLifecycleApprovalStatus.REJECTED
    ) {
      throw new BadRequestException(
        "Approval decision must be APPROVED or REJECTED",
      );
    }
    if (
      input.status === EmployeeLifecycleApprovalStatus.REJECTED &&
      !input.comment?.trim()
    ) {
      throw new BadRequestException(
        "A comment is required when rejecting an offboarding request",
      );
    }
    if (step === EmployeeLifecycleApprovalStep.MANAGER) {
      this.requirePermission(user, "lifecycle.approve.manager");
      if (lifecycleCase.managerApproverId !== user.sub)
        throw new ForbiddenException(
          "Only the assigned reporting manager can approve this step",
        );
    } else {
      this.requirePermission(user, "lifecycle.approve.hr", "lifecycle.manage");
      const managerApproval =
        await this.prisma.employeeLifecycleApproval.findFirst({
          where: {
            organizationId,
            caseId,
            step: EmployeeLifecycleApprovalStep.MANAGER,
          },
          select: { status: true },
        });
      if (
        managerApproval?.status !== undefined &&
        managerApproval.status !== EmployeeLifecycleApprovalStatus.APPROVED
      ) {
        throw new ConflictException(
          "Manager approval is required before HR approval",
        );
      }
    }
    const approval = await this.prisma.employeeLifecycleApproval.findFirst({
      where: { organizationId, caseId, step },
      select: { id: true, status: true, assignedToId: true },
    });
    if (!approval) throw new NotFoundException("Approval step not found");
    if (approval.status !== EmployeeLifecycleApprovalStatus.PENDING)
      throw new ConflictException("This approval has already been decided");
    if (
      approval.assignedToId &&
      approval.assignedToId !== user.sub &&
      step === EmployeeLifecycleApprovalStep.MANAGER
    ) {
      throw new ForbiddenException(
        "This approval is assigned to another manager",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const updatedApproval = await tx.employeeLifecycleApproval.updateMany({
        where: {
          id: approval.id,
          organizationId,
          status: EmployeeLifecycleApprovalStatus.PENDING,
        },
        data: {
          status: input.status,
          decidedById: user.sub,
          decidedAt: new Date(),
          comment: input.comment?.trim() || null,
        },
      });
      if (updatedApproval.count !== 1)
        throw new ConflictException("Approval was changed by another user");
      let nextStatus = lifecycleCase.status;
      if (input.status === EmployeeLifecycleApprovalStatus.REJECTED) {
        nextStatus = EmployeeLifecycleCaseStatus.CANCELLED;
        await tx.employeeLifecycleCase.update({
          where: { id: caseId },
          data: {
            status: nextStatus,
            cancelledAt: new Date(),
            cancelledById: user.sub,
          },
        });
      } else {
        const pending = await tx.employeeLifecycleApproval.count({
          where: {
            organizationId,
            caseId,
            status: EmployeeLifecycleApprovalStatus.PENDING,
          },
        });
        if (pending === 0) {
          nextStatus = EmployeeLifecycleCaseStatus.IN_PROGRESS;
          await tx.employeeLifecycleCase.update({
            where: { id: caseId },
            data: { status: nextStatus },
          });
        }
      }
      await this.writeEvent(
        tx,
        organizationId,
        caseId,
        user.sub,
        input.status === EmployeeLifecycleApprovalStatus.APPROVED
          ? "approval_approved"
          : "approval_rejected",
        `${step === EmployeeLifecycleApprovalStep.HR ? "HR" : "Manager"} ${input.status.toLowerCase()} the offboarding request`,
        {
          step,
          status: input.status,
          commentProvided: Boolean(input.comment?.trim()),
          caseStatus: nextStatus,
        },
      );
      return { nextStatus };
    });
    const details = await this.prisma.employeeLifecycleCase.findFirst({
      where: { id: caseId, organizationId },
      select: {
        employeeProfile: {
          select: {
            userId: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
        managerApproverId: true,
      },
    });
    if (details) {
      await this.notifyCase(
        organizationId,
        caseId,
        details.employeeProfile.userId,
        details.managerApproverId,
        user.sub,
        `LIFECYCLE_APPROVAL_${input.status}`,
        input.status === EmployeeLifecycleApprovalStatus.APPROVED
          ? "Offboarding approval updated"
          : "Offboarding request declined",
        `${details.employeeProfile.user.firstName} ${details.employeeProfile.user.lastName}'s offboarding request was ${input.status.toLowerCase()} by ${step.toLowerCase()}.`,
      );
    }
    return this.getCase(user, caseId);
  }

  async cancelCase(user: JwtPayload, caseId: string, reason?: string) {
    const organizationId = this.organizationId(user);
    await this.caseAccess(user, caseId);
    this.requirePermission(user, "lifecycle.manage");
    const existing = await this.prisma.employeeLifecycleCase.findFirst({
      where: { id: caseId, organizationId },
      select: { status: true },
    });
    if (!existing) throw new NotFoundException("Lifecycle case not found");
    if (
      existing.status === EmployeeLifecycleCaseStatus.CANCELLED ||
      existing.status === EmployeeLifecycleCaseStatus.COMPLETED
    ) {
      throw new ConflictException(
        "Completed or cancelled lifecycle cases cannot be changed",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeLifecycleCase.update({
        where: { id: caseId },
        data: {
          status: EmployeeLifecycleCaseStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelledById: user.sub,
        },
      });
      await this.writeEvent(
        tx,
        organizationId,
        caseId,
        user.sub,
        "case_cancelled",
        "Lifecycle case cancelled",
        {
          reasonProvided: Boolean(reason?.trim()),
        },
      );
    });
    return this.getCase(user, caseId);
  }

  async completeCase(user: JwtPayload, caseId: string) {
    const organizationId = this.organizationId(user);
    await this.caseAccess(user, caseId);
    this.requirePermission(user, "lifecycle.manage");
    const lifecycleCase = await this.prisma.employeeLifecycleCase.findFirst({
      where: { id: caseId, organizationId },
      include: {
        employeeProfile: {
          include: {
            employmentRecords: {
              where: { effectiveTo: null },
              orderBy: { effectiveFrom: "desc" },
              take: 1,
            },
          },
        },
      },
    });
    if (!lifecycleCase) throw new NotFoundException("Lifecycle case not found");
    if (lifecycleCase.status !== EmployeeLifecycleCaseStatus.IN_PROGRESS) {
      throw new ConflictException(
        "Only in-progress lifecycle cases can be completed",
      );
    }
    if (
      lifecycleCase.type === EmployeeLifecycleType.OFFBOARDING &&
      lifecycleCase.lastWorkingDate &&
      lifecycleCase.lastWorkingDate >
        new Date(new Date().toISOString().slice(0, 10))
    ) {
      throw new ConflictException(
        "Offboarding cannot be completed before the employee's last working day",
      );
    }
    const [pendingApprovals, tasks] = await this.prisma.$transaction([
      this.prisma.employeeLifecycleApproval.count({
        where: {
          organizationId,
          caseId,
          status: { not: EmployeeLifecycleApprovalStatus.APPROVED },
        },
      }),
      this.prisma.employeeLifecycleTask.findMany({
        where: { organizationId, caseId, required: true },
        select: { id: true, status: true, kind: true },
      }),
    ]);
    if (pendingApprovals > 0)
      throw new ConflictException(
        "All required approvals must be completed first",
      );
    const incompleteTasks = tasks.filter(
      (task) =>
        task.status !== EmployeeLifecycleTaskStatus.COMPLETED &&
        task.status !== EmployeeLifecycleTaskStatus.NOT_APPLICABLE &&
        !(lifecycleCase.type === EmployeeLifecycleType.OFFBOARDING && task.kind === EmployeeLifecycleTaskKind.IT_ACCESS),
    );
    if (incompleteTasks.length)
      throw new ConflictException(
        `${incompleteTasks.length} required lifecycle task(s) remain incomplete`,
      );
    await this.prisma.$transaction(async (tx) => {
      if (lifecycleCase.type === EmployeeLifecycleType.OFFBOARDING) {
        const accessReason = `Employee lifecycle offboarding: ${lifecycleCase.separationType ?? "OTHER"}`;
        const membership = await tx.organizationMembership.findFirst({ where: { organizationId, userId: lifecycleCase.employeeProfile.userId }, select: { id: true, accountAccessStatus: true } });
        if (!membership) throw new NotFoundException("Employee organization membership not found");
        if (membership.accountAccessStatus !== AccountAccessStatus.BLOCKED) {
          const updatedMembership = await tx.organizationMembership.updateMany({ where: { id: membership.id, accountAccessStatus: AccountAccessStatus.ACTIVE }, data: { accountAccessStatus: AccountAccessStatus.BLOCKED, blockedAt: new Date(), blockedById: user.sub, blockingReason: accessReason } });
          if (updatedMembership.count !== 1) throw new ConflictException("Employee account access changed concurrently. Refresh and retry.");
          await tx.accountAccessHistory.create({ data: { organizationId, targetUserId: lifecycleCase.employeeProfile.userId, actorUserId: user.sub, action: "BLOCK", reason: accessReason } });
          await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: "account_access.block", entityType: "OrganizationMembership", entityId: membership.id, newValues: { targetUserId: lifecycleCase.employeeProfile.userId, reason: accessReason } as Prisma.InputJsonValue } });
        }
        await tx.session.updateMany({ where: { userId: lifecycleCase.employeeProfile.userId, organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.employeeLifecycleTask.updateMany({ where: { organizationId, caseId, kind: EmployeeLifecycleTaskKind.IT_ACCESS, status: { notIn: [EmployeeLifecycleTaskStatus.COMPLETED, EmployeeLifecycleTaskStatus.NOT_APPLICABLE] } }, data: { status: EmployeeLifecycleTaskStatus.COMPLETED, completedAt: new Date(), completedById: user.sub } });
        const status =
          lifecycleCase.separationType === "RESIGNATION"
            ? EmploymentStatus.RESIGNED
            : lifecycleCase.separationType === "RETIREMENT"
              ? EmploymentStatus.RETIRED
              : EmploymentStatus.TERMINATED;
        const existingStatus = lifecycleCase.employeeProfile.employmentStatus;
        if (existingStatus === EmploymentStatus.ACTIVE) {
          const previous = lifecycleCase.employeeProfile.employmentRecords[0];
          const effectiveFrom = new Date();
          if (previous && effectiveFrom <= previous.effectiveFrom)
            effectiveFrom.setTime(previous.effectiveFrom.getTime() + 1);
          if (previous) {
            await tx.employmentRecord.update({
              where: { id: previous.id },
              data: { effectiveTo: effectiveFrom },
            });
          }
          await tx.employeeProfile.update({
            where: { id: lifecycleCase.employeeProfileId },
            data: { employmentStatus: status },
          });
          await tx.employmentRecord.create({
            data: {
              employeeProfileId: lifecycleCase.employeeProfileId,
              organizationId,
              effectiveFrom,
              departmentId: lifecycleCase.employeeProfile.departmentId,
              branchId: lifecycleCase.employeeProfile.branchId,
              designationId: lifecycleCase.employeeProfile.designationId,
              employmentType: lifecycleCase.employeeProfile.employmentType,
              employmentStatus: status,
              changedById: user.sub,
              reason: accessReason,
            },
          });
        }
      }
      await tx.employeeLifecycleCase.update({
        where: { id: caseId },
        data: {
          status: EmployeeLifecycleCaseStatus.COMPLETED,
          completedAt: new Date(),
          completedById: user.sub,
        },
      });
      await this.writeEvent(
        tx,
        organizationId,
        caseId,
        user.sub,
        "case_completed",
        "Lifecycle case completed",
        {
          type: lifecycleCase.type,
          employeeProfileId: lifecycleCase.employeeProfileId,
        },
      );
    });
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { id: lifecycleCase.employeeProfileId, organizationId },
      select: {
        userId: true,
        user: { select: { firstName: true, lastName: true } },
        manager: { select: { userId: true } },
      },
    });
    if (employee) {
      await this.notifyCase(
        organizationId,
        caseId,
        employee.userId,
        employee.manager?.userId ?? lifecycleCase.managerApproverId,
        user.sub,
        "LIFECYCLE_CASE_COMPLETED",
        "Lifecycle workflow completed",
        `The ${lifecycleCase.type.toLowerCase()} workflow for ${employee.user.firstName} ${employee.user.lastName} is complete.`,
      );
    }
    return this.getCase(user, caseId);
  }

  async remind(user: JwtPayload, caseId: string) {
    const organizationId = this.organizationId(user);
    const { lifecycleCase } = await this.caseAccess(user, caseId);
    this.requirePermission(user, "lifecycle.manage");
    const details = await this.prisma.employeeLifecycleCase.findFirst({
      where: { id: caseId, organizationId },
      include: {
        employeeProfile: {
          select: {
            userId: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
        tasks: {
          where: {
            status: {
              in: [
                EmployeeLifecycleTaskStatus.TODO,
                EmployeeLifecycleTaskStatus.IN_PROGRESS,
                EmployeeLifecycleTaskStatus.BLOCKED,
              ],
            },
          },
          select: { assignedToId: true },
        },
      },
    });
    if (!details) throw new NotFoundException("Lifecycle case not found");
    if (
      lifecycleCase.status !== EmployeeLifecycleCaseStatus.IN_PROGRESS &&
      lifecycleCase.status !== EmployeeLifecycleCaseStatus.PENDING_APPROVAL
    ) {
      throw new ConflictException(
        "Reminders are available only for active cases",
      );
    }
    const dateKey = new Date().toISOString().slice(0, 10);
    const recipients = [
      ...new Set(
        [
          details.employeeProfile.userId,
          lifecycleCase.managerApproverId,
          ...details.tasks.map((task) => task.assignedToId),
        ].filter((id): id is string => Boolean(id)),
      ),
    ];
    await this.notifications.createForRecipients(
      recipients.map((recipientUserId) => ({
        organizationId,
        recipientUserId,
        eventKey: `lifecycle:${caseId}:reminder:${dateKey}:${recipientUserId}`,
        eventType: "LIFECYCLE_REMINDER",
        title: "Employee lifecycle reminder",
        message: `Please review the open ${lifecycleCase.type.toLowerCase()} workflow for ${details.employeeProfile.user.firstName} ${details.employeeProfile.user.lastName}.`,
        relatedEntityType: "EmployeeLifecycleCase",
        relatedEntityId: caseId,
      })),
    );
    await this.prisma.employeeLifecycleEvent.create({
      data: {
        organizationId,
        caseId,
        actorId: user.sub,
        action: "reminder_sent",
        message: "A reminder was sent to lifecycle participants",
      },
    });
    return { sent: recipients.length };
  }

  async listTemplates(user: JwtPayload, type?: EmployeeLifecycleType) {
    const organizationId = this.organizationId(user);
    this.requirePermission(
      user,
      "lifecycle.manage",
      "lifecycle.templates.manage",
    );
    return this.prisma.employeeLifecycleTemplate.findMany({
      where: { organizationId, ...(type ? { type } : {}) },
      orderBy: [{ type: "asc" }, { name: "asc" }],
      include: {
        createdBy: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  private validateTemplateStages(stages: CreateLifecycleTemplateDto["stages"]) {
    const keys = new Set<string>();
    const orders = new Set<number>();
    for (const stage of stages) {
      if (keys.has(stage.key) || orders.has(stage.sortOrder)) {
        throw new BadRequestException(
          "Template stage keys and order values must be unique",
        );
      }
      keys.add(stage.key);
      orders.add(stage.sortOrder);
      if (!stage.tasks.length)
        throw new BadRequestException(
          "Each template stage must contain at least one task",
        );
      if (
        stage.tasks.some(
          (task) =>
            task.kind === EmployeeLifecycleTaskKind.DOCUMENT ||
            task.kind === EmployeeLifecycleTaskKind.ASSET_RETURN,
        )
      ) {
        throw new BadRequestException(
          "Document and asset-return tasks are generated from each employee's existing records",
        );
      }
    }
  }

  private templateDefinition(
    stages: CreateLifecycleTemplateDto["stages"],
  ): Prisma.InputJsonValue {
    return {
      stages: stages.map((stage) => ({
        key: stage.key.trim(),
        title: stage.title.trim(),
        sortOrder: stage.sortOrder,
        tasks: stage.tasks.map((task) => ({
          title: task.title.trim(),
          ...(task.description?.trim()
            ? { description: task.description.trim() }
            : {}),
          kind: task.kind,
          priority: task.priority,
          required: task.required,
          ...(task.dueDays === undefined ? {} : { dueDays: task.dueDays }),
          ...(task.assignee ? { assignee: task.assignee } : {}),
        })),
      })),
    };
  }

  async createTemplate(user: JwtPayload, input: CreateLifecycleTemplateDto) {
    const organizationId = this.organizationId(user);
    this.requirePermission(user, "lifecycle.templates.manage");
    this.validateTemplateStages(input.stages);
    const definition = this.templateDefinition(input.stages);
    const template = await this.prisma.employeeLifecycleTemplate.create({
      data: {
        organizationId,
        type: input.type,
        name: input.name.trim(),
        description: input.description?.trim(),
        definition,
        createdById: user.sub,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        organizationId,
        userId: user.sub,
        action: "employee_lifecycle.template_created",
        entityType: "EmployeeLifecycleTemplate",
        entityId: template.id,
        newValues: { type: template.type, name: template.name },
      },
    });
    return template;
  }

  async updateTemplate(
    user: JwtPayload,
    templateId: string,
    input: UpdateLifecycleTemplateDto,
  ) {
    const organizationId = this.organizationId(user);
    this.requirePermission(user, "lifecycle.templates.manage");
    const existing = await this.prisma.employeeLifecycleTemplate.findFirst({
      where: { id: templateId, organizationId },
      select: { id: true, name: true, type: true },
    });
    if (!existing) throw new NotFoundException("Lifecycle template not found");
    if (input.stages) this.validateTemplateStages(input.stages);
    const updated = await this.prisma.employeeLifecycleTemplate.update({
      where: { id: existing.id },
      data: {
        name: input.name?.trim(),
        description:
          input.description === undefined
            ? undefined
            : input.description?.trim() || null,
        isActive: input.isActive,
        definition: input.stages
          ? this.templateDefinition(input.stages)
          : undefined,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        organizationId,
        userId: user.sub,
        action: "employee_lifecycle.template_updated",
        entityType: "EmployeeLifecycleTemplate",
        entityId: templateId,
        oldValues: { type: existing.type, name: existing.name },
        newValues: {
          type: updated.type,
          name: updated.name,
          isActive: updated.isActive,
        },
      },
    });
    return updated;
  }
}
