import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { PolicyFieldType, PolicyStatus, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { JwtPayload } from "../auth/crypto";
import { PrismaService } from "../prisma/prisma.service";
import { DocumentStorage } from "../documents/document-storage";
import { NotificationsService } from "../notifications/notifications.service";
import { EmailService } from "../email/email.service";
import { UploadedFile } from "../common/uploaded-file";
import {
  PolicyAckQueryDto,
  PolicyCategoryDto,
  PolicyFieldDto,
  PolicyInputDto,
  PolicyListQueryDto,
} from "./policies.dto";

type Access = {
  organizationId: string;
  userId: string;
  employeeProfileId: string | null;
  departmentId: string | null;
  designationId: string | null;
  roleId: string | null;
  permissions: string[];
};
type Tx = Prisma.TransactionClient;
const DEFAULT_CATEGORIES = [
  [
    "General Policies",
    "Company-wide policies and standards.",
    "building-2",
    "slate",
  ],
  [
    "Attendance Policies",
    "Working hours, attendance, and timekeeping.",
    "clock-3",
    "orange",
  ],
  [
    "Leave Policies",
    "Leave entitlements, requests, and approvals.",
    "calendar-days",
    "yellow",
  ],
  [
    "Payroll Policies",
    "Compensation, payroll, and payslip guidance.",
    "wallet",
    "green",
  ],
  [
    "Employee Conduct",
    "Professional conduct, ethics, and workplace behavior.",
    "heart-handshake",
    "pink",
  ],
  [
    "Compliance Policies",
    "Regulatory, statutory, and audit requirements.",
    "shield-check",
    "red",
  ],
  [
    "IT & Security",
    "Information security and responsible technology use.",
    "laptop",
    "charcoal",
  ],
  [
    "Workplace Policies",
    "Health, safety, and workplace arrangements.",
    "house",
    "violet",
  ],
] as const;

@Injectable()
export class PoliciesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PoliciesService.name);
  private reminderTimer?: NodeJS.Timeout;
  private reminderFailures = 0;
  private lastReminderFailureLogAt = 0;
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorage,
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === "test") return;
    this.reminderTimer = setInterval(() => void this.sendDeadlineReminders(), 60 * 60 * 1000);
    this.reminderTimer.unref?.();
    void this.sendDeadlineReminders();
  }
  onModuleDestroy() { if (this.reminderTimer) clearInterval(this.reminderTimer); }

  private async sendDeadlineReminders() {
    try {
      const now = new Date();
      const soon = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
      const pending = await this.prisma.policyAcknowledgement.findMany({
        where: { acknowledgedAt: null, version: { is: { status: "PUBLISHED", acknowledgementRequired: true, acknowledgementDeadline: { not: null, lte: soon }, policy: { is: { archivedAt: null, deletedAt: null } } } } },
        include: { employeeProfile: { select: { userId: true, user: { select: { email: true, firstName: true, lastName: true } } } }, version: { select: { id: true, title: true, version: true, acknowledgementDeadline: true, policy: { select: { id: true, organizationId: true } } } } },
        take: 5000,
      });
      const noticeInputs = pending.flatMap((ack) => {
        const deadline = ack.version.acknowledgementDeadline;
        if (!deadline) return [];
        const overdue = deadline < now;
        const stage = overdue ? "overdue" : "deadline-soon";
        return [{ organizationId: ack.version.policy.organizationId, recipientUserId: ack.employeeProfile.userId, eventKey: `policy:${ack.version.id}:${ack.employeeProfile.userId}:${stage}`, eventType: overdue ? "POLICY_ACKNOWLEDGEMENT_OVERDUE" : "POLICY_ACKNOWLEDGEMENT_DUE", title: overdue ? `Policy acknowledgement overdue: ${ack.version.title}` : `Policy acknowledgement due soon: ${ack.version.title}`, message: overdue ? `Please acknowledge policy version ${ack.version.version} as soon as possible.` : `Please review and acknowledge policy version ${ack.version.version} within three days.`, relatedEntityType: "Policy", relatedEntityId: ack.version.policy.id }];
      });
      await this.notifications.createForRecipients(noticeInputs);
      await Promise.all(pending.map(async (ack) => {
        const deadline = ack.version.acknowledgementDeadline;
        if (!deadline) return;
        const overdue = deadline < now;
        try { await this.email.enqueue(this.prisma, { organizationId: ack.version.policy.organizationId, recipient: ack.employeeProfile.user.email, category: "POLICY_COMPLIANCE", templateKey: "policy_assignment", data: { employeeName: `${ack.employeeProfile.user.firstName} ${ack.employeeProfile.user.lastName}`, policyTitle: `${overdue ? "Overdue acknowledgement: " : "Due soon: "}${ack.version.title}`, version: String(ack.version.version) }, relatedEntityType: "Policy", relatedEntityId: ack.version.policy.id, idempotencyKey: `policy:${ack.version.id}:${ack.employeeProfile.userId}:${overdue ? "overdue" : "deadline-soon"}:email` }); }
        catch (error) { console.error("Policy reminder email could not be queued", { organizationId: ack.version.policy.organizationId, versionId: ack.version.id, errorName: error instanceof Error ? error.name : "UnknownError" }); }
      }));
      this.reminderFailures = 0;
    } catch (error) {
      this.reminderFailures += 1;
      const now = Date.now();
      if (this.reminderFailures === 1 || now - this.lastReminderFailureLogAt >= 5 * 60_000) {
        const known = error instanceof Prisma.PrismaClientKnownRequestError ? error : null;
        const meta = known?.meta as Record<string, unknown> | undefined;
        this.logger.error(JSON.stringify({
          event: 'policy.reminder.failed',
          errorType: error instanceof Error ? error.name : 'UnknownError',
          ...(known?.code ? { prismaCode: known.code } : {}),
          ...(typeof meta?.code === 'string' ? { sqlState: meta.code } : {}),
          ...(typeof meta?.modelName === 'string' ? { modelName: meta.modelName } : {}),
          failures: this.reminderFailures,
        }));
        this.lastReminderFailureLogAt = now;
      }
    }
  }

  private async access(user: JwtPayload): Promise<Access> {
    if (!user.orgId)
      throw new ForbiddenException("Organization membership is required.");
    const membership = await this.prisma.organizationMembership.findFirst({
      where: {
        userId: user.sub,
        organizationId: user.orgId,
        isActive: true,
        accountAccessStatus: "ACTIVE",
        organization: { deletedAt: null },
      },
      include: {
        role: {
          include: {
            permissions: { include: { permission: { select: { key: true } } } },
          },
        },
      },
    });
    if (!membership?.role)
      throw new ForbiddenException(
        "Active organization membership is required.",
      );
    const profile = await this.prisma.employeeProfile.findFirst({
      where: { organizationId: user.orgId, userId: user.sub, deletedAt: null },
      select: { id: true, departmentId: true, designationId: true },
    });
    return {
      organizationId: user.orgId,
      userId: user.sub,
      employeeProfileId: profile?.id ?? null,
      departmentId: profile?.departmentId ?? null,
      designationId: profile?.designationId ?? null,
      roleId: membership.roleId,
      permissions: membership.role.permissions.map(
        ({ permission }) => permission.key,
      ),
    };
  }
  private canManage(a: Access) {
    return a.permissions.includes("policies.manage");
  }
  private canViewAll(a: Access) {
    return this.canManage(a) || a.permissions.includes("policies.view");
  }
  private requireManage(a: Access) {
    if (!this.canManage(a))
      throw new ForbiddenException("Policy management permission is required.");
  }
  private requireRead(a: Access) {
    if (
      !this.canViewAll(a) &&
      !a.permissions.some((p) =>
        ["policies.employee.view", "policies.acknowledge"].includes(p),
      )
    )
      throw new ForbiddenException("Policy access permission is required.");
  }
  private async seedCategories(organizationId: string) {
    await this.prisma.$transaction(
      DEFAULT_CATEGORIES.map(([name, description, icon, color]) =>
        this.prisma.policyCategory.upsert({
          where: { organizationId_name: { organizationId, name } },
          create: {
            organizationId,
            name,
            description,
            icon,
            color,
            isSystem: true,
          },
          update: {},
        }),
      ),
    );
  }
  private async audit(
    tx: Tx,
    a: Access,
    action: string,
    type: string,
    id: string,
    oldValues?: Prisma.InputJsonValue,
    newValues?: Prisma.InputJsonValue,
  ) {
    await tx.auditLog.create({
      data: {
        organizationId: a.organizationId,
        userId: a.userId,
        action,
        entityType: type,
        entityId: id,
        oldValues,
        newValues,
      },
    });
  }
  private async validateCustomValues(
    a: Access,
    values: Record<string, unknown> = {},
  ) {
    const fields = await this.prisma.policyCustomField.findMany({
      where: { organizationId: a.organizationId, isActive: true },
      orderBy: { position: "asc" },
    });
    const allowed = new Set(fields.map(({ id }) => id));
    if (Object.keys(values).some((key) => !allowed.has(key)))
      throw new BadRequestException(
        "A custom field is no longer active or does not belong to this organization.",
      );
    for (const field of fields) {
      const value = values[field.id];
      if (
        (value === undefined || value === null || value === "") &&
        field.required
      )
        throw new BadRequestException(`${field.label} is required.`);
      if (value === undefined || value === null || value === "") continue;
      const options = Array.isArray(field.options)
        ? field.options.filter(
            (item): item is string => typeof item === "string",
          )
        : [];
      const invalid = () => {
        throw new BadRequestException(
          `The value for ${field.label} is invalid.`,
        );
      };
      switch (field.type) {
        case PolicyFieldType.SHORT_TEXT:
          if (typeof value !== "string" || value.length > 500) invalid();
          break;
        case PolicyFieldType.LONG_TEXT:
          if (typeof value !== "string" || value.length > 10000) invalid();
          break;
        case PolicyFieldType.NUMBER:
          if (typeof value !== "number" || !Number.isFinite(value)) invalid();
          break;
        case PolicyFieldType.DATE:
          if (typeof value !== "string" || Number.isNaN(Date.parse(value)))
            invalid();
          break;
        case PolicyFieldType.DROPDOWN:
          if (typeof value !== "string" || !options.includes(value)) invalid();
          break;
        case PolicyFieldType.MULTI_SELECT:
          if (
            !Array.isArray(value) ||
            value.some(
              (item) => typeof item !== "string" || !options.includes(item),
            )
          )
            invalid();
          break;
        case PolicyFieldType.CHECKBOX:
          if (typeof value !== "boolean") invalid();
          break;
        case PolicyFieldType.URL:
          if (
            typeof value !== "string" ||
            value.length > 2000 ||
            !/^https?:\/\//i.test(value)
          )
            invalid();
          break;
        case PolicyFieldType.ATTACHMENT:
          if (typeof value !== "string" || value.length > 2000) invalid();
          break;
      }
    }
    return values as Prisma.InputJsonValue;
  }
  private async validateAudience(a: Access, input: PolicyInputDto) {
    const [departments, designations, employees, roles] = await Promise.all([
      this.prisma.department.count({
        where: {
          organizationId: a.organizationId,
          id: { in: input.departmentIds ?? [] },
          deletedAt: null,
        },
      }),
      this.prisma.designation.count({
        where: {
          organizationId: a.organizationId,
          id: { in: input.designationIds ?? [] },
          deletedAt: null,
        },
      }),
      this.prisma.employeeProfile.count({
        where: {
          organizationId: a.organizationId,
          id: { in: input.employeeProfileIds ?? [] },
          deletedAt: null,
        },
      }),
      this.prisma.role.count({
        where: {
          organizationId: a.organizationId,
          id: { in: input.roleIds ?? [] },
          scope: "ORGANIZATION",
        },
      }),
    ]);
    if (
      departments !== (input.departmentIds ?? []).length ||
      designations !== (input.designationIds ?? []).length ||
      employees !== (input.employeeProfileIds ?? []).length ||
      roles !== (input.roleIds ?? []).length
    )
      throw new BadRequestException(
        "Every audience selection must belong to this organization and be active.",
      );
    if (
      !input.allEmployees &&
      !departments &&
      !designations &&
      !employees &&
      !roles
    )
      throw new BadRequestException(
        "Select all employees or at least one audience group.",
      );
  }
  private async writeAudience(
    tx: Tx,
    a: Access,
    versionId: string,
    input: PolicyInputDto,
  ) {
    await Promise.all([
      input.departmentIds?.length
        ? tx.policyAudienceDepartment.createMany({
            data: input.departmentIds.map((departmentId) => ({
              organizationId: a.organizationId,
              policyVersionId: versionId,
              departmentId,
            })),
            skipDuplicates: true,
          })
        : Promise.resolve(),
      input.designationIds?.length
        ? tx.policyAudienceDesignation.createMany({
            data: input.designationIds.map((designationId) => ({
              organizationId: a.organizationId,
              policyVersionId: versionId,
              designationId,
            })),
            skipDuplicates: true,
          })
        : Promise.resolve(),
      input.employeeProfileIds?.length
        ? tx.policyAudienceEmployee.createMany({
            data: input.employeeProfileIds.map((employeeProfileId) => ({
              organizationId: a.organizationId,
              policyVersionId: versionId,
              employeeProfileId,
            })),
            skipDuplicates: true,
          })
        : Promise.resolve(),
      input.roleIds?.length
        ? tx.policyAudienceRole.createMany({
            data: input.roleIds.map((roleId) => ({
              organizationId: a.organizationId,
              policyVersionId: versionId,
              roleId,
            })),
            skipDuplicates: true,
          })
        : Promise.resolve(),
    ]);
  }
  private async replaceAudience(
    tx: Tx,
    a: Access,
    versionId: string,
    input: PolicyInputDto,
  ) {
    await Promise.all([
      tx.policyAudienceDepartment.deleteMany({
        where: { organizationId: a.organizationId, policyVersionId: versionId },
      }),
      tx.policyAudienceDesignation.deleteMany({
        where: { organizationId: a.organizationId, policyVersionId: versionId },
      }),
      tx.policyAudienceEmployee.deleteMany({
        where: { organizationId: a.organizationId, policyVersionId: versionId },
      }),
      tx.policyAudienceRole.deleteMany({
        where: { organizationId: a.organizationId, policyVersionId: versionId },
      }),
    ]);
    await this.writeAudience(tx, a, versionId, input);
  }
  private audienceWhere(a: Access): Prisma.PolicyVersionWhereInput {
    if (!a.employeeProfileId) return { id: "__none__" };
    return {
      OR: [
        { allEmployees: true },
        {
          employees: {
            some: {
              employeeProfileId: a.employeeProfileId,
              organizationId: a.organizationId,
            },
          },
        },
        ...(a.departmentId
          ? [
              {
                departments: {
                  some: {
                    departmentId: a.departmentId,
                    organizationId: a.organizationId,
                  },
                },
              },
            ]
          : []),
        ...(a.designationId
          ? [
              {
                designations: {
                  some: {
                    designationId: a.designationId,
                    organizationId: a.organizationId,
                  },
                },
              },
            ]
          : []),
        ...(a.roleId
          ? [
              {
                roles: {
                  some: { roleId: a.roleId, organizationId: a.organizationId },
                },
              },
            ]
          : []),
      ],
    };
  }
  private async assignedEmployees(
    tx: Tx,
    organizationId: string,
    versionId: string,
  ) {
    const version = await tx.policyVersion.findFirst({
      where: { id: versionId, organizationId },
      include: {
        departments: true,
        designations: true,
        employees: true,
        roles: true,
      },
    });
    if (!version) throw new NotFoundException("Policy version not found.");
    const branches: Prisma.EmployeeProfileWhereInput[] = [];
    if (version.allEmployees)
      branches.push({
        organizationId,
        deletedAt: null,
        employmentStatus: {
          notIn: ["TERMINATED", "RESIGNED", "RETIRED", "INACTIVE"],
        },
      });
    if (version.employees.length)
      branches.push({
        id: {
          in: version.employees.map(
            ({ employeeProfileId }) => employeeProfileId,
          ),
        },
        organizationId,
        deletedAt: null,
      });
    if (version.departments.length)
      branches.push({
        departmentId: {
          in: version.departments.map(({ departmentId }) => departmentId),
        },
        organizationId,
        deletedAt: null,
      });
    if (version.designations.length)
      branches.push({
        designationId: {
          in: version.designations.map(({ designationId }) => designationId),
        },
        organizationId,
        deletedAt: null,
      });
    if (version.roles.length)
      branches.push({
        user: {
          is: {
            memberships: {
              some: {
                organizationId,
                isActive: true,
                roleId: { in: version.roles.map(({ roleId }) => roleId) },
              },
            },
          },
        },
        organizationId,
        deletedAt: null,
      });
    if (!branches.length) return [];
    return tx.employeeProfile.findMany({
      where: { OR: branches },
      select: {
        id: true,
        userId: true,
        user: { select: { firstName: true, lastName: true, email: true } },
      },
    });
  }
  private async createAcks(tx: Tx, organizationId: string, versionId: string) {
    const employees = await this.assignedEmployees(
      tx,
      organizationId,
      versionId,
    );
    if (!employees.length) return employees;
    const version = await tx.policyVersion.findFirstOrThrow({
      where: { id: versionId, organizationId },
      select: { acknowledgementRequired: true },
    });
    if (version.acknowledgementRequired)
      await tx.policyAcknowledgement.createMany({
        data: employees.map((e) => ({
          organizationId,
          policyVersionId: versionId,
          employeeProfileId: e.id,
          userId: e.userId,
        })),
        skipDuplicates: true,
      });
    return employees;
  }
  private async notificationInput(
    organizationId: string,
    versionId: string,
    policyId: string,
    employees: Array<{
      userId: string;
      user: { firstName: string; lastName: string; email: string | null };
    }>,
    title: string,
    version: number,
  ) {
    await this.notifications.createForRecipients(
      employees.map((e) => ({
        organizationId,
        recipientUserId: e.userId,
        eventKey: `policy:${versionId}:${e.userId}:published`,
        eventType: "POLICY_PUBLISHED",
        title: `Policy ${version === 1 ? "published" : "revised"}: ${title}`,
        message: `Please review ${title} (version ${version})${version === 1 ? " and acknowledge it if required." : " and acknowledge the revised version if required."}`,
        relatedEntityType: "Policy",
        relatedEntityId: policyId,
      })),
    );
    for (const e of employees) {
      // In-app notifications do not depend on an email address. Keep those
      // notifications for users without one, and let the email queue receive
      // only validated addresses.
      if (!e.user.email) continue;
      try {
        await this.email.enqueue(this.prisma, {
          organizationId,
          recipient: e.user.email,
          category: "POLICY_COMPLIANCE",
          templateKey: "policy_assignment",
          data: {
            employeeName: `${e.user.firstName} ${e.user.lastName}`,
            policyTitle: title,
            version: String(version),
          },
          relatedEntityType: "Policy",
          relatedEntityId: policyId,
          idempotencyKey: `policy:${versionId}:${e.userId}:email`,
        });
      } catch (error) {
        console.error("Policy assignment email could not be queued", {
          organizationId,
          policyId,
          versionId,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
      }
    }
  }

  async categories(user: JwtPayload) {
    const a = await this.access(user);
    this.requireRead(a);
    await this.seedCategories(a.organizationId);
    const categories = await this.prisma.policyCategory.findMany({
      where: { organizationId: a.organizationId },
      orderBy: [{ isSystem: "desc" }, { name: "asc" }],
    });
    const counts = await Promise.all(
      categories.map(async (c) => {
        const versions = await this.prisma.policyVersion.findMany({
          where: {
            organizationId: a.organizationId,
            categoryId: c.id,
            policy: {
              is: {
                organizationId: a.organizationId,
                archivedAt: null,
                deletedAt: null,
              },
            },
          },
          select: {
            id: true,
            status: true,
            policyId: true,
            version: true,
            policy: { select: { currentVersion: true } },
          },
        });
        const current = versions.filter(
          (v) => v.version === v.policy.currentVersion || v.status === "DRAFT",
        );
        const currentIds = current.map((v) => v.id);
        const [pending, totalAssigned] = currentIds.length
          ? await Promise.all([
              this.prisma.policyAcknowledgement.count({
                where: {
                  organizationId: a.organizationId,
                  policyVersionId: { in: currentIds },
                  acknowledgedAt: null,
                },
              }),
              this.prisma.policyAcknowledgement.count({
                where: {
                  organizationId: a.organizationId,
                  policyVersionId: { in: currentIds },
                },
              }),
            ])
          : [0, 0];
        return {
          ...c,
          policyCount: new Set(versions.map((v) => v.policyId)).size,
          publishedCount: current.filter((v) => v.status === "PUBLISHED")
            .length,
          pendingAcknowledgements: pending,
          totalAssigned,
        };
      }),
    );
    return counts;
  }
  async createCategory(user: JwtPayload, input: PolicyCategoryDto) {
    const a = await this.access(user);
    this.requireManage(a);
    try {
      const c = await this.prisma.policyCategory.create({
        data: {
          organizationId: a.organizationId,
          name: input.name.trim(),
          description: input.description?.trim() || null,
          icon: input.icon ?? "shield-check",
          color: input.color ?? "orange",
        },
      });
      await this.prisma.auditLog.create({
        data: {
          organizationId: a.organizationId,
          userId: a.userId,
          action: "policy.category.created",
          entityType: "PolicyCategory",
          entityId: c.id,
          newValues: { name: c.name, icon: c.icon, color: c.color },
        },
      });
      return c;
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002"
      )
        throw new ConflictException(
          "A category with that name already exists.",
        );
      throw e;
    }
  }
  async updateCategory(user: JwtPayload, id: string, input: PolicyCategoryDto) {
    const a = await this.access(user);
    this.requireManage(a);
    const prior = await this.prisma.policyCategory.findFirst({
      where: { id, organizationId: a.organizationId, archivedAt: null },
    });
    if (!prior) throw new NotFoundException("Policy category not found.");
    const result = await this.prisma.policyCategory.update({
      where: { id },
      data: {
        name: input.name.trim(),
        description: input.description?.trim() || null,
        icon: input.icon,
        color: input.color,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        organizationId: a.organizationId,
        userId: a.userId,
        action: "policy.category.updated",
        entityType: "PolicyCategory",
        entityId: id,
        oldValues: { name: prior.name },
        newValues: { name: result.name },
      },
    });
    return result;
  }
  async archiveCategory(user: JwtPayload, id: string) {
    const a = await this.access(user);
    this.requireManage(a);
    const category = await this.prisma.policyCategory.findFirst({
      where: { id, organizationId: a.organizationId, archivedAt: null },
    });
    if (!category) throw new NotFoundException("Policy category not found.");
    const used = await this.prisma.policyVersion.count({
      where: {
        organizationId: a.organizationId,
        categoryId: id,
        policy: { is: { deletedAt: null, archivedAt: null } },
      },
    });
    if (used)
      throw new BadRequestException(
        "Move or archive policies in this category before archiving it.",
      );
    const archivedAt = new Date();
    await this.prisma.policyCategory.update({
      where: { id },
      data: { archivedAt },
    });
    await this.prisma.auditLog.create({
      data: {
        organizationId: a.organizationId,
        userId: a.userId,
        action: "policy.category.archived",
        entityType: "PolicyCategory",
        entityId: id,
      },
    });
    return { archived: true, id };
  }
  async fields(user: JwtPayload) {
    const a = await this.access(user);
    this.requireRead(a);
    return this.prisma.policyCustomField.findMany({
      where: { organizationId: a.organizationId },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
  }

  async audienceOptions(user: JwtPayload) {
    const a = await this.access(user);
    this.requireManage(a);
    const [departments, designations, employees, roles] = await Promise.all([
      this.prisma.department.findMany({ where: { organizationId: a.organizationId, deletedAt: null, isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.designation.findMany({ where: { organizationId: a.organizationId, deletedAt: null, isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.employeeProfile.findMany({ where: { organizationId: a.organizationId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED','RESIGNED','RETIRED','INACTIVE'] } }, select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } }, orderBy: [{ user: { firstName: 'asc' } }, { user: { lastName: 'asc' } }], take: 2000 }),
      this.prisma.role.findMany({ where: { organizationId: a.organizationId, scope: 'ORGANIZATION' }, select: { id: true, name: true, key: true }, orderBy: { name: 'asc' } }),
    ]);
    return { departments, designations, employees, roles };
  }

  async auditHistory(user: JwtPayload, page = 1, limit = 50) {
    const a = await this.access(user);
    this.requireManage(a);
    const take = Math.min(Math.max(1, limit), 100);
    const where = { organizationId: a.organizationId, entityType: { in: ['Policy','PolicyVersion','PolicyCategory','PolicyCustomField'] } };
    const [data, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, include: { user: { select: { firstName: true, lastName: true } } }, orderBy: { createdAt: 'desc' }, skip: (Math.max(1,page)-1)*take, take }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { data, meta: { page: Math.max(1,page), limit: take, total, totalPages: Math.max(1,Math.ceil(total/take)) } };
  }
  async createField(user: JwtPayload, input: PolicyFieldDto) {
    const a = await this.access(user);
    this.requireManage(a);
    this.validateFieldOptions(input);
    return this.prisma.policyCustomField.create({
      data: {
        organizationId: a.organizationId,
        label: input.label.trim(),
        helpText: input.helpText?.trim() || null,
        type: input.type,
        required: input.required ?? false,
        options: input.options ?? [],
        position: input.position ?? 0,
        isActive: input.isActive ?? true,
      },
    });
  }
  private validateFieldOptions(input: PolicyFieldDto) {
    if (
      ["DROPDOWN", "MULTI_SELECT"].includes(input.type) &&
      (!input.options?.length || input.options.some((x) => !x.trim()))
    )
      throw new BadRequestException(
        "Dropdown and multi-select fields require one or more non-empty options.",
      );
    if (
      !["DROPDOWN", "MULTI_SELECT"].includes(input.type) &&
      input.options?.length
    )
      throw new BadRequestException(
        "Options are only supported for dropdown and multi-select fields.",
      );
  }
  async updateField(user: JwtPayload, id: string, input: PolicyFieldDto) {
    const a = await this.access(user);
    this.requireManage(a);
    this.validateFieldOptions(input);
    const prior = await this.prisma.policyCustomField.findFirst({
      where: { id, organizationId: a.organizationId },
    });
    if (!prior) throw new NotFoundException("Custom policy field not found.");
    const f = await this.prisma.policyCustomField.update({
      where: { id },
      data: {
        label: input.label.trim(),
        helpText: input.helpText?.trim() || null,
        type: input.type,
        required: input.required ?? false,
        options: input.options ?? [],
        position: input.position ?? prior.position,
        isActive: input.isActive ?? prior.isActive,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        organizationId: a.organizationId,
        userId: a.userId,
        action: "policy.custom_field.updated",
        entityType: "PolicyCustomField",
        entityId: id,
        oldValues: { label: prior.label, type: prior.type },
        newValues: { label: f.label, type: f.type, isActive: f.isActive },
      },
    });
    return f;
  }
  async list(user: JwtPayload, query: PolicyListQueryDto) {
    const a = await this.access(user);
    this.requireRead(a);
    await this.seedCategories(a.organizationId);
    const canViewAll = this.canViewAll(a);
    const where: Prisma.PolicyVersionWhereInput = {
      organizationId: a.organizationId,
      ...(canViewAll
        ? {}
        : {
            status: "PUBLISHED",
            policy: {
              is: {
                organizationId: a.organizationId,
                archivedAt: null,
                deletedAt: null,
              },
            },
            AND: [this.audienceWhere(a)],
          }),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.status && canViewAll ? { status: query.status } : {}),
      ...(query.effectiveFrom || query.effectiveTo
        ? {
            effectiveDate: {
              ...(query.effectiveFrom
                ? { gte: new Date(query.effectiveFrom) }
                : {}),
              ...(query.effectiveTo
                ? { lte: new Date(query.effectiveTo) }
                : {}),
            },
          }
        : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: "insensitive" } },
              { description: { contains: query.q, mode: "insensitive" } },
              {
                policy: {
                  is: { reference: { contains: query.q, mode: "insensitive" } },
                },
              },
            ],
          }
        : {}),
    };
    const rows = await this.prisma.policyVersion.findMany({
      where,
      include: {
        category: true,
        author: { select: { firstName: true, lastName: true } },
        policy: {
          select: {
            id: true,
            reference: true,
            currentVersion: true,
            archivedAt: true,
          },
        },
      },
      orderBy: [{ updatedAt: "desc" }],
    });
    const selected = rows
      .filter((v) =>
        canViewAll
          ? v.policy.currentVersion === v.version || v.status === "DRAFT"
          : v.version === v.policy.currentVersion,
      )
      .map((v) => ({
        ...v,
        displayStatus:
          v.status === "PUBLISHED" && v.reviewDate && v.reviewDate < new Date()
            ? "EXPIRED"
            : v.policy.archivedAt
              ? "ARCHIVED"
              : v.status,
      }));
    const total = selected.length;
    return {
      data: selected.slice(
        (query.page - 1) * query.limit,
        query.page * query.limit,
      ),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  private async createVersion(
    tx: Tx,
    a: Access,
    policyId: string,
    version: number,
    input: PolicyInputDto,
  ) {
    const category = await tx.policyCategory.findFirst({
      where: {
        id: input.categoryId,
        organizationId: a.organizationId,
        archivedAt: null,
      },
    });
    if (!category)
      throw new BadRequestException(
        "Select an active category from this organization.",
      );
    await this.validateAudience(a, input);
    const customValues = await this.validateCustomValues(a, input.customValues);
    const v = await tx.policyVersion.create({
      data: {
        organizationId: a.organizationId,
        policyId,
        version,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        content: input.content,
        categoryId: input.categoryId,
        status: "DRAFT",
        effectiveDate: input.effectiveDate
          ? new Date(input.effectiveDate)
          : null,
        reviewDate: input.reviewDate ? new Date(input.reviewDate) : null,
        acknowledgementRequired: input.acknowledgementRequired ?? true,
        acknowledgementDeadline: input.acknowledgementDeadline
          ? new Date(input.acknowledgementDeadline)
          : null,
        allEmployees: input.allEmployees ?? false,
        customValues,
        authorId: a.userId,
        renewAcknowledgement: input.renewAcknowledgement ?? false,
        revisionNotes: input.revisionNotes?.trim() || null,
      },
    });
    await this.writeAudience(tx, a, v.id, input);
    return v;
  }
  private async draftInput(
    a: Access,
    versionId: string,
  ) {
    const v = await this.prisma.policyVersion.findFirst({
      where: {
        id: versionId,
        organizationId: a.organizationId,
        status: "DRAFT",
      },
    });
    if (!v) throw new NotFoundException("Editable draft version not found.");
    return v;
  }
  async create(user: JwtPayload, input: PolicyInputDto) {
    const a = await this.access(user);
    this.requireManage(a);
    const reference =
      input.reference?.trim().toUpperCase() ||
      `POL-${new Date().getFullYear()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const p = await tx.policy.create({
          data: {
            organizationId: a.organizationId,
            reference,
            currentVersion: 1,
          },
        });
        const v = await this.createVersion(tx, a, p.id, 1, input);
        await this.audit(tx, a, "policy.created", "Policy", p.id, undefined, {
          reference,
          title: v.title,
          version: 1,
        });
        return { ...v, policy: p };
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002"
      )
        throw new ConflictException(
          "A policy with that reference already exists.",
        );
      throw e;
    }
  }
  async updateDraft(
    user: JwtPayload,
    policyId: string,
    versionId: string,
    input: PolicyInputDto,
  ) {
    const a = await this.access(user);
    this.requireManage(a);
    const prior = await this.draftInput(a, versionId);
    if (prior.policyId !== policyId)
      throw new NotFoundException("Policy version not found.");
    await this.validateAudience(a, input);
    const customValues = await this.validateCustomValues(a, input.customValues);
    await this.prisma.$transaction(async (tx) => {
      await tx.policyVersion.update({
        where: { id: versionId },
        data: {
          title: input.title.trim(),
          description: input.description?.trim() || null,
          content: input.content,
          categoryId: input.categoryId,
          effectiveDate: input.effectiveDate
            ? new Date(input.effectiveDate)
            : null,
          reviewDate: input.reviewDate ? new Date(input.reviewDate) : null,
          acknowledgementRequired: input.acknowledgementRequired ?? true,
          acknowledgementDeadline: input.acknowledgementDeadline
            ? new Date(input.acknowledgementDeadline)
            : null,
          allEmployees: input.allEmployees ?? false,
          customValues,
          renewAcknowledgement: input.renewAcknowledgement ?? false,
          revisionNotes: input.revisionNotes?.trim() || null,
        },
      });
      await this.replaceAudience(tx, a, versionId, input);
      await this.audit(
        tx,
        a,
        "policy.updated",
        "PolicyVersion",
        versionId,
        undefined,
        { changedFields: Object.keys(input) },
      );
    });
    return this.get(user, policyId, versionId);
  }
  async revise(user: JwtPayload, policyId: string, notes?: string) {
    const a = await this.access(user);
    this.requireManage(a);
    const policy = await this.prisma.policy.findFirst({
      where: {
        id: policyId,
        organizationId: a.organizationId,
        archivedAt: null,
        deletedAt: null,
      },
    });
    if (!policy) throw new NotFoundException("Policy not found.");
    const current = await this.prisma.policyVersion.findFirst({
      where: {
        policyId,
        organizationId: a.organizationId,
        version: policy.currentVersion,
        status: "PUBLISHED",
      },
      include: {
        departments: true,
        designations: true,
        employees: true,
        roles: true,
      },
    });
    if (!current)
      throw new BadRequestException("Only a published policy can be revised.");
    const next = policy.currentVersion + 1;
    return this.prisma.$transaction(async (tx) => {
      const v = await tx.policyVersion.create({
        data: {
          organizationId: a.organizationId,
          policyId,
          version: next,
          title: current.title,
          description: current.description,
          content: current.content,
          categoryId: current.categoryId,
          status: "DRAFT",
          storageKey: current.storageKey,
          documentName: current.documentName,
          documentMimeType: current.documentMimeType,
          documentSize: current.documentSize,
          effectiveDate: current.effectiveDate,
          reviewDate: current.reviewDate,
          acknowledgementRequired: current.acknowledgementRequired,
          acknowledgementDeadline: current.acknowledgementDeadline,
          allEmployees: current.allEmployees,
          customValues:
            current.customValues === null
              ? Prisma.JsonNull
              : current.customValues,
          authorId: a.userId,
          renewAcknowledgement: true,
          revisionNotes: notes?.trim() || null,
        },
      });
      await Promise.all([
        current.departments.length
          ? tx.policyAudienceDepartment.createMany({
              data: current.departments.map((x) => ({
                organizationId: a.organizationId,
                policyVersionId: v.id,
                departmentId: x.departmentId,
              })),
            })
          : Promise.resolve(),
        current.designations.length
          ? tx.policyAudienceDesignation.createMany({
              data: current.designations.map((x) => ({
                organizationId: a.organizationId,
                policyVersionId: v.id,
                designationId: x.designationId,
              })),
            })
          : Promise.resolve(),
        current.employees.length
          ? tx.policyAudienceEmployee.createMany({
              data: current.employees.map((x) => ({
                organizationId: a.organizationId,
                policyVersionId: v.id,
                employeeProfileId: x.employeeProfileId,
              })),
            })
          : Promise.resolve(),
        current.roles.length
          ? tx.policyAudienceRole.createMany({
              data: current.roles.map((x) => ({
                organizationId: a.organizationId,
                policyVersionId: v.id,
                roleId: x.roleId,
              })),
            })
          : Promise.resolve(),
      ]);
      await this.audit(
        tx,
        a,
        "policy.revision.draft_created",
        "PolicyVersion",
        v.id,
        undefined,
        {
          policyId,
          previousVersion: policy.currentVersion,
          newVersion: next,
          revisionNotes: notes ?? null,
          renewAcknowledgement: true,
        },
      );
      return v;
    });
  }
  async publish(user: JwtPayload, policyId: string, versionId: string) {
    const a = await this.access(user);
    this.requireManage(a);
    const v = await this.draftInput(a, versionId);
    if (v.policyId !== policyId)
      throw new NotFoundException("Policy version not found.");
    if (v.reviewDate && v.reviewDate < new Date())
      throw new BadRequestException(
        "The review date must be in the future before publishing.",
      );
    if (v.acknowledgementRequired && !v.acknowledgementDeadline)
      throw new BadRequestException(
        "Set an acknowledgement deadline before publishing a policy that requires acknowledgement.",
      );
    const saved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.policyVersion.update({
        where: { id: versionId },
        data: { status: "PUBLISHED", publishedAt: new Date() },
      });
      await tx.policy.update({
        where: { id: policyId, organizationId: a.organizationId },
        data: { currentVersion: v.version },
      });
      const employees = await this.createAcks(tx, a.organizationId, versionId);
      await this.audit(
        tx,
        a,
        "policy.published",
        "PolicyVersion",
        versionId,
        undefined,
        {
          policyId,
          version: v.version,
          assignedEmployees: employees.length,
          renewAcknowledgement: v.renewAcknowledgement,
        },
      );
      return { version: updated, employees };
    });
    await this.notificationInput(
      a.organizationId,
      versionId,
      policyId,
      saved.employees,
      v.title,
      v.version,
    );
    return { ...saved.version, assignedCount: saved.employees.length };
  }
  async archive(user: JwtPayload, id: string) {
    const a = await this.access(user);
    this.requireManage(a);
    const p = await this.prisma.policy.findFirst({
      where: { id, organizationId: a.organizationId, deletedAt: null },
    });
    if (!p) throw new NotFoundException("Policy not found.");
    const archivedAt = new Date();
    await this.prisma.policy.update({ where: { id }, data: { archivedAt } });
    await this.prisma.auditLog.create({
      data: {
        organizationId: a.organizationId,
        userId: a.userId,
        action: "policy.archived",
        entityType: "Policy",
        entityId: id,
      },
    });
    return { archived: true, id };
  }

  async removeDraft(user: JwtPayload, id: string) {
    const a=await this.access(user);this.requireManage(a);
    const p=await this.prisma.policy.findFirst({where:{id,organizationId:a.organizationId,deletedAt:null},include:{versions:{select:{status:true}}}});
    if(!p)throw new NotFoundException('Policy not found.');
    if(p.versions.some(v=>v.status==='PUBLISHED'))throw new BadRequestException('Published policies are retained for compliance. Archive them instead.');
    await this.prisma.$transaction(async tx=>{await tx.policy.update({where:{id},data:{deletedAt:new Date()}});await this.audit(tx,a,'policy.draft.deleted','Policy',id,undefined,{softDeleted:true});});
    return{deleted:true,id};
  }
  async get(user: JwtPayload, policyId: string, versionId?: string) {
    const a = await this.access(user);
    this.requireRead(a);
    const policy = await this.prisma.policy.findFirst({
      where: {
        id: policyId,
        organizationId: a.organizationId,
        deletedAt: null,
      },
      select: {
        id: true,
        reference: true,
        currentVersion: true,
        archivedAt: true,
      },
    });
    if (!policy) throw new NotFoundException("Policy not found.");
    const version = await this.prisma.policyVersion.findFirst({
      where: {
        ...(versionId
          ? { id: versionId }
          : { policyId, version: policy.currentVersion }),
        policyId,
        organizationId: a.organizationId,
      },
      include: {
        category: true,
        author: { select: { id: true, firstName: true, lastName: true } },
        departments: {
          include: { department: { select: { id: true, name: true } } },
        },
        designations: {
          include: { designation: { select: { id: true, name: true } } },
        },
        employees: {
          include: {
            employeeProfile: {
              select: {
                id: true,
                employeeId: true,
                user: { select: { firstName: true, lastName: true } },
              },
            },
          },
        },
        roles: {
          include: { role: { select: { id: true, name: true, key: true } } },
        },
      },
    });
    if (!version) throw new NotFoundException("Policy version not found.");
    if (!this.canViewAll(a)) {
      if (
        version.status !== "PUBLISHED" ||
        !(await this.matchesAudience(a, version.id))
      )
        throw new NotFoundException("Policy not found.");
      await this.prisma.policyAcknowledgement.updateMany({
        where: { organizationId: a.organizationId, policyVersionId: version.id, employeeProfileId: a.employeeProfileId!, readAt: null },
        data: { readAt: new Date() },
      });
    }
    return {
      ...version,
      policy,
      displayStatus: policy.archivedAt
        ? "ARCHIVED"
        : version.status === "PUBLISHED" &&
            version.reviewDate &&
            version.reviewDate < new Date()
          ? "EXPIRED"
          : version.status,
    };
  }
  async history(user: JwtPayload, policyId: string) {
    const a = await this.access(user);
    this.requireRead(a);
    const policy = await this.prisma.policy.findFirst({ where: { id: policyId, organizationId: a.organizationId, deletedAt: null }, select: { id: true } });
    if (!policy) throw new NotFoundException("Policy not found.");
    const rows = await this.prisma.policyVersion.findMany({
      where: { policyId, organizationId: a.organizationId, ...(this.canViewAll(a) ? {} : { status: "PUBLISHED" }) },
      include: { author: { select: { id: true, firstName: true, lastName: true } }, category: { select: { name: true } } },
      orderBy: { version: "desc" },
    });
    if (!this.canViewAll(a)) {
      const visible: typeof rows = [];
      for (const row of rows) if (await this.matchesAudience(a, row.id)) visible.push(row);
      return visible;
    }
    return rows;
  }
  private async matchesAudience(a: Access, versionId: string) {
    const v = await this.prisma.policyVersion.findFirst({
      where: {
        id: versionId,
        organizationId: a.organizationId,
        ...this.audienceWhere(a),
      },
      select: { id: true },
    });
    return Boolean(v);
  }
  async myPolicies(user: JwtPayload) {
    const a = await this.access(user);
    if (
      !a.employeeProfileId ||
      !a.permissions.some((p) =>
        ["policies.employee.view", "policies.acknowledge"].includes(p),
      )
    )
      throw new ForbiddenException("Employee policy access is required.");
    const rows = await this.prisma.policyVersion.findMany({
      where: {
        organizationId: a.organizationId,
        status: "PUBLISHED",
        policy: {
          is: {
            organizationId: a.organizationId,
            archivedAt: null,
            deletedAt: null,
          },
        },
        ...this.audienceWhere(a),
      },
      include: {
        category: true,
        policy: { select: { id: true, reference: true, currentVersion: true } },
        acknowledgements: {
          where: {
            organizationId: a.organizationId,
            employeeProfileId: a.employeeProfileId,
          },
          select: { id: true, readAt: true, acknowledgedAt: true },
        },
      },
      orderBy: [{ publishedAt: "desc" }],
    });
    const current = rows.filter((v) => v.version === v.policy.currentVersion);
    await this.prisma.$transaction(
      current
        .filter((v) => v.acknowledgementRequired)
        .map((v) =>
          this.prisma.policyAcknowledgement.upsert({
            where: {
              organizationId_policyVersionId_employeeProfileId: {
                organizationId: a.organizationId,
                policyVersionId: v.id,
                employeeProfileId: a.employeeProfileId!,
              },
            },
            create: {
              organizationId: a.organizationId,
              policyVersionId: v.id,
              employeeProfileId: a.employeeProfileId!,
              userId: a.userId,
            },
            update: {},
          }),
        ),
    );
    return current.map((v) => ({
      ...v,
      acknowledgementStatus: !v.acknowledgementRequired
        ? "NOT_REQUIRED"
        : v.acknowledgements[0]?.acknowledgedAt
          ? "ACCEPTED"
          : v.acknowledgementDeadline && v.acknowledgementDeadline < new Date()
            ? "OVERDUE"
            : "PENDING",
      displayStatus:
        v.reviewDate && v.reviewDate < new Date() ? "EXPIRED" : "PUBLISHED",
    }));
  }
  async acknowledge(user: JwtPayload, policyId: string, versionId: string) {
    const a = await this.access(user);
    if (!a.employeeProfileId || !a.permissions.includes("policies.acknowledge"))
      throw new ForbiddenException(
        "Policy acknowledgement permission is required.",
      );
    const v = await this.prisma.policyVersion.findFirst({
      where: {
        id: versionId,
        policyId,
        organizationId: a.organizationId,
        status: "PUBLISHED",
        policy: {
          is: {
            organizationId: a.organizationId,
            archivedAt: null,
            deletedAt: null,
          },
        },
      },
    });
    if (!v || !(await this.matchesAudience(a, versionId)))
      throw new NotFoundException("Policy not found.");
    const policy = await this.prisma.policy.findFirst({
      where: { id: policyId, organizationId: a.organizationId, archivedAt: null, deletedAt: null },
      select: { currentVersion: true },
    });
    if (!policy || policy.currentVersion !== v.version)
      throw new NotFoundException("Policy not found.");
    if (!v.acknowledgementRequired)
      throw new BadRequestException(
        "This policy does not require acknowledgement.",
      );
    const result = await this.prisma.$transaction(async (tx) => {
      const ack = await tx.policyAcknowledgement.upsert({
        where: {
          organizationId_policyVersionId_employeeProfileId: {
            organizationId: a.organizationId,
            policyVersionId: versionId,
            employeeProfileId: a.employeeProfileId!,
          },
        },
        create: {
          organizationId: a.organizationId,
          policyVersionId: versionId,
          employeeProfileId: a.employeeProfileId!,
          userId: a.userId,
          acknowledgedAt: new Date(),
        },
        update: { acknowledgedAt: new Date(), userId: a.userId },
      });
      await this.audit(
        tx,
        a,
        "policy.acknowledged",
        "PolicyVersion",
        versionId,
        undefined,
        {
          policyId,
          employeeProfileId: a.employeeProfileId,
          version: v.version,
          acknowledgedAt: ack.acknowledgedAt?.toISOString(),
        },
      );
      return ack;
    });
    return result;
  }
  async upload(
    user: JwtPayload,
    policyId: string,
    versionId: string,
    file?: UploadedFile,
  ) {
    const a = await this.access(user);
    this.requireManage(a);
    const v = await this.draftInput(a, versionId);
    if (v.policyId !== policyId)
      throw new NotFoundException("Policy version not found.");
    if (!file?.buffer?.length)
      throw new BadRequestException("Select a PDF or DOCX policy document.");
    if (
      ![
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ].includes(file.mimetype)
    )
      throw new BadRequestException(
        "Policy documents must be PDF or DOCX files.",
      );
    const saved = await this.storage.save(file, {
      organizationId: a.organizationId,
      ownerId: a.userId,
      category: "policies",
    });
    const old = v.storageKey;
    try {
      const result = await this.prisma.policyVersion.update({
        where: { id: versionId },
        data: {
          storageKey: saved.storageKey,
          documentName: saved.originalFilename,
          documentMimeType: saved.mimeType,
          documentSize: saved.fileSize,
        },
      });
      await this.prisma.auditLog.create({
        data: {
          organizationId: a.organizationId,
          userId: a.userId,
          action: "policy.document.uploaded",
          entityType: "PolicyVersion",
          entityId: versionId,
          newValues: {
            documentName: saved.originalFilename,
            mimeType: saved.mimeType,
            fileSize: saved.fileSize,
          },
        },
      });
      if (old) {
        const retained = await this.prisma.policyVersion.count({ where: { storageKey: old } });
        if (!retained) await this.storage.remove(old).catch(() => undefined);
      }
      return result;
    } catch (e) {
      await this.storage.remove(saved.storageKey).catch(() => undefined);
      throw e;
    }
  }
  async document(user: JwtPayload, policyId: string, versionId: string) {
    const a = await this.access(user);
    const v = await this.get(user, policyId, versionId);
    if (!v.storageKey)
      throw new NotFoundException("Policy document not found.");
    const data = await this.storage.read(v.storageKey);
    return {
      data,
      fileName: v.documentName ?? "policy-document",
      mimeType: v.documentMimeType ?? "application/octet-stream",
    };
  }
  async fieldsSavePosition(
    user: JwtPayload,
    positions: Array<{ id: string; position: number }>,
  ) {
    const a = await this.access(user);
    this.requireManage(a);
    if (
      positions.length > 200 ||
      positions.some((p) => !Number.isInteger(p.position) || p.position < 0)
    )
      throw new BadRequestException("Custom field ordering is invalid.");
    await this.prisma.$transaction(
      positions.map((p) =>
        this.prisma.policyCustomField.updateMany({
          where: { id: p.id, organizationId: a.organizationId },
          data: { position: p.position },
        }),
      ),
    );
    return this.fields(user);
  }
  async dashboard(user: JwtPayload) {
    const a = await this.access(user);
    this.requireRead(a);
    if (!this.canViewAll(a))
      return { employee: true, policies: await this.myPolicies(user) };
    await this.seedCategories(a.organizationId);
    const [
      totalPolicies,
      publishedPolicies,
      draftPolicies,
      archivedPolicies,
      versions,
      categories,
      departments,
    ] = await Promise.all([
      this.prisma.policy.count({
        where: { organizationId: a.organizationId, deletedAt: null },
      }),
      this.prisma.policy.count({
        where: {
          organizationId: a.organizationId,
          deletedAt: null,
          archivedAt: null,
          versions: { some: { status: "PUBLISHED" } },
        },
      }),
      this.prisma.policyVersion.count({
        where: { organizationId: a.organizationId, status: "DRAFT" },
      }),
      this.prisma.policy.count({
        where: {
          organizationId: a.organizationId,
          archivedAt: { not: null },
          deletedAt: null,
        },
      }),
      this.prisma.policyVersion.findMany({
        where: {
          organizationId: a.organizationId,
          status: "PUBLISHED",
          policy: {
            is: {
              organizationId: a.organizationId,
              archivedAt: null,
              deletedAt: null,
            },
          },
        },
        include: {
          category: true,
          policy: {
            select: { id: true, reference: true, currentVersion: true },
          },
          acknowledgements: {
            select: {
              id: true,
              acknowledgedAt: true,
              employeeProfile: {
                select: {
                  id: true,
                  employeeId: true,
                  department: { select: { id: true, name: true } },
                  user: {
                    select: { firstName: true, lastName: true, email: true },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.policyCategory.findMany({
        where: { organizationId: a.organizationId, archivedAt: null },
        orderBy: { name: "asc" },
      }),
      this.prisma.department.findMany({
        where: { organizationId: a.organizationId, deletedAt: null },
        select: { id: true, name: true },
      }),
    ]);
    const current = versions.filter(
      (v) => v.version === v.policy.currentVersion,
    );
    const acknowledgements = current.flatMap((v) =>
      v.acknowledgements.map((ack) => ({
        ack,
        ...v,
        acknowledgements: undefined,
      })),
    );
    const totalAssigned = acknowledgements.length;
    const accepted = acknowledgements.filter(
      (x) => x.ack.acknowledgedAt,
    ).length;
    const overdue = acknowledgements.filter(
      (x) =>
        !x.ack.acknowledgedAt &&
        x.acknowledgementDeadline &&
        x.acknowledgementDeadline < new Date(),
    ).length;
    const pending = totalAssigned - accepted;
    const categoryDistribution = categories.map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      count: current.filter((v) => v.categoryId === c.id).length,
      published: current.filter(
        (v) => v.categoryId === c.id && v.status === "PUBLISHED",
      ).length,
    }));
    const departmentCompletion = departments.map((d) => {
      const list = acknowledgements.filter(
        (x) => x.ack.employeeProfile.department?.id === d.id,
      );
      const yes = list.filter((x) => x.ack.acknowledgedAt).length;
      return {
        id: d.id,
        name: d.name,
        assigned: list.length,
        accepted: yes,
        completion: list.length ? Math.round((yes / list.length) * 100) : 0,
      };
    });
    const pendingEmployees = acknowledgements
      .filter((x) => !x.ack.acknowledgedAt)
      .map((x) => ({
        employee: x.ack.employeeProfile,
        policyTitle: x.title,
        reference: x.policy.reference,
        version: x.version,
        deadline: x.acknowledgementDeadline,
        status:
          x.acknowledgementDeadline && x.acknowledgementDeadline < new Date()
            ? "OVERDUE"
            : "PENDING",
      }))
      .slice(0, 30);
    return {
      stats: {
        totalPolicies,
        publishedPolicies,
        draftPolicies,
        archivedPolicies,
        totalAssigned,
        acceptedAcknowledgements: accepted,
        pendingAcknowledgements: pending,
        overdueAcknowledgements: overdue,
        completionPercent: totalAssigned
          ? Math.round((accepted / totalAssigned) * 100)
          : 0,
      },
      categoryDistribution,
      departmentCompletion,
      pendingEmployees,
      revisionHistory: current
        .filter((v) => v.version > 1)
        .map((v) => ({
          policyId: v.policy.id,
          reference: v.policy.reference,
          title: v.title,
          version: v.version,
          revisionNotes: v.revisionNotes,
          author: v.authorId,
          createdAt: v.updatedAt,
        })),
    };
  }
  async acknowledgements(user: JwtPayload, q: PolicyAckQueryDto) {
    const a = await this.access(user);
    this.requireManage(a);
    const now = new Date();
    const where: Prisma.PolicyAcknowledgementWhereInput = {
      organizationId: a.organizationId,
      version: {
        is: {
          status: "PUBLISHED",
          ...(q.categoryId ? { categoryId: q.categoryId } : {}),
          policy: {
            is: {
              organizationId: a.organizationId,
              archivedAt: null,
              deletedAt: null,
            },
          },
          ...(q.status === "overdue"
            ? { acknowledgementDeadline: { lt: now } }
            : {}),
        },
      },
      ...(q.departmentId
        ? { employeeProfile: { is: { departmentId: q.departmentId } } }
        : {}),
      ...(q.employeeProfileId
        ? { employeeProfileId: q.employeeProfileId }
        : {}),
      ...(q.status === "accepted"
        ? { acknowledgedAt: { not: null } }
        : q.status === "pending" || q.status === "overdue"
          ? { acknowledgedAt: null }
          : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.policyAcknowledgement.findMany({
        where,
        include: {
          employeeProfile: {
            select: {
              id: true,
              employeeId: true,
              department: { select: { name: true } },
              user: {
                select: { firstName: true, lastName: true, email: true },
              },
            },
          },
          version: {
            select: {
              id: true,
              version: true,
              title: true,
              acknowledgementDeadline: true,
              policy: { select: { id: true, reference: true } },
            },
          },
        },
        orderBy: [{ acknowledgedAt: "asc" }, { createdAt: "desc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.prisma.policyAcknowledgement.count({ where }),
    ]);
    return {
      data,
      meta: {
        page: q.page,
        limit: q.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / q.limit)),
      },
    };
  }
}
