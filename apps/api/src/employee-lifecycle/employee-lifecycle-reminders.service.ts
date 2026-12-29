import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import {
  EmployeeLifecycleCaseStatus,
  EmployeeLifecycleTaskStatus,
} from "@prisma/client";
import { NotificationsService } from "../notifications/notifications.service";
import type { NotificationInput } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class EmployeeLifecycleRemindersService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(EmployeeLifecycleRemindersService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === "test") return;
    void this.runWithLogging();
    this.timer = setInterval(
      () => {
        void this.runWithLogging();
      },
      24 * 60 * 60 * 1000,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async runWithLogging() {
    if (this.running) return;
    this.running = true;
    try {
      await this.sendDueReminders();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Employee lifecycle reminder run failed: ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
    } finally {
      this.running = false;
    }
  }

  private async sendDueReminders() {
    const now = new Date();
    const cutoff = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const dateStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const dateCutoff = new Date(dateStart.getTime() + 24 * 60 * 60 * 1000);
    const dateKey = now.toISOString().slice(0, 10);
    const tasks = await this.prisma.employeeLifecycleTask.findMany({
      where: {
        status: {
          in: [
            EmployeeLifecycleTaskStatus.TODO,
            EmployeeLifecycleTaskStatus.IN_PROGRESS,
            EmployeeLifecycleTaskStatus.BLOCKED,
          ],
        },
        dueAt: { not: null, lte: cutoff },
        lifecycleCase: {
          status: {
            in: [
              EmployeeLifecycleCaseStatus.IN_PROGRESS,
              EmployeeLifecycleCaseStatus.PENDING_APPROVAL,
            ],
          },
        },
      },
      select: {
        id: true,
        organizationId: true,
        title: true,
        dueAt: true,
        assignedToId: true,
        lifecycleCase: {
          select: {
            id: true,
            managerApproverId: true,
            employeeProfile: {
              select: {
                userId: true,
                user: { select: { firstName: true, lastName: true } },
              },
            },
          },
        },
      },
    });
    const caseDates = await this.prisma.employeeLifecycleCase.findMany({
      where: {
        status: EmployeeLifecycleCaseStatus.IN_PROGRESS,
        OR: [
          {
            type: "ONBOARDING",
            effectiveDate: { gte: dateStart, lte: dateCutoff },
          },
          {
            type: "OFFBOARDING",
            lastWorkingDate: { gte: dateStart, lte: dateCutoff },
          },
        ],
      },
      select: {
        id: true,
        organizationId: true,
        type: true,
        employeeProfile: {
          select: {
            userId: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
        managerApproverId: true,
      },
    });
    const organizationIds = [
      ...new Set([
        ...tasks.map((task) => task.organizationId),
        ...caseDates.map((item) => item.organizationId),
      ]),
    ];
    if (!organizationIds.length) return;
    const hrMemberships = await this.prisma.organizationMembership.findMany({
      where: {
        organizationId: { in: organizationIds },
        isActive: true,
        accountAccessStatus: "ACTIVE",
        role: { key: { in: ["org_admin", "hr_manager"] } },
      },
      select: { organizationId: true, userId: true },
    });
    const hrByOrganization = new Map<string, string[]>();
    for (const membership of hrMemberships) {
      const users = hrByOrganization.get(membership.organizationId) ?? [];
      users.push(membership.userId);
      hrByOrganization.set(membership.organizationId, users);
    }

    const inputs: NotificationInput[] = [];
    for (const task of tasks) {
      const overdue = Boolean(task.dueAt && task.dueAt < now);
      const recipients = [
        ...new Set(
          [
            task.assignedToId,
            task.lifecycleCase.employeeProfile.userId,
            task.lifecycleCase.managerApproverId,
            ...(hrByOrganization.get(task.organizationId) ?? []),
          ].filter((id): id is string => Boolean(id)),
        ),
      ];
      for (const recipientUserId of recipients) {
        inputs.push({
          organizationId: task.organizationId,
          recipientUserId,
          eventKey: `lifecycle:${task.id}:${overdue ? "overdue" : "due"}:${dateKey}`,
          eventType: overdue
            ? "LIFECYCLE_TASK_OVERDUE"
            : "LIFECYCLE_TASK_DUE_SOON",
          title: overdue
            ? "Lifecycle task is overdue"
            : "Lifecycle task due soon",
          message: `${task.title} for ${task.lifecycleCase.employeeProfile.user.firstName} ${task.lifecycleCase.employeeProfile.user.lastName} is ${overdue ? "overdue" : "due within 24 hours"}.`,
          relatedEntityType: "EmployeeLifecycleCase",
          relatedEntityId: task.lifecycleCase.id,
        });
      }
    }
    for (const lifecycleCase of caseDates) {
      const label =
        lifecycleCase.type === "ONBOARDING"
          ? "joining date"
          : "last working day";
      const recipients = [
        ...new Set(
          [
            lifecycleCase.employeeProfile.userId,
            lifecycleCase.managerApproverId,
            ...(hrByOrganization.get(lifecycleCase.organizationId) ?? []),
          ].filter((userId): userId is string => Boolean(userId)),
        ),
      ];
      for (const recipientUserId of recipients) {
        inputs.push({
          organizationId: lifecycleCase.organizationId,
          recipientUserId,
          eventKey: `lifecycle:${lifecycleCase.id}:${label.replaceAll(" ", "-")}:${dateKey}`,
          eventType: "LIFECYCLE_DATE_APPROACHING",
          title: `Employee ${label} approaching`,
          message: `${lifecycleCase.employeeProfile.user.firstName} ${lifecycleCase.employeeProfile.user.lastName}'s ${label} is within 24 hours.`,
          relatedEntityType: "EmployeeLifecycleCase",
          relatedEntityId: lifecycleCase.id,
        });
      }
    }
    await this.notifications.createForRecipients(inputs);
  }
}
