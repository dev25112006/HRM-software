import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { EmployeeLifecycleTaskStatus } from "@prisma/client";
import { DocumentStorage } from "../documents/document-storage";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  EmployeeLifecycleService,
  calculateProgress,
} from "./employee-lifecycle.service";

const user = {
  sub: "user-current",
  email: "current@example.test",
  orgId: "org-current",
  role: "employee",
  permissions: [],
  iat: 0,
  exp: 0,
};

describe("EmployeeLifecycleService", () => {
  describe("calculateProgress", () => {
    it("counts completed required tasks and ignores optional tasks", () => {
      expect(
        calculateProgress([
          { required: true, status: EmployeeLifecycleTaskStatus.COMPLETED },
          { required: true, status: EmployeeLifecycleTaskStatus.TODO },
          { required: false, status: EmployeeLifecycleTaskStatus.TODO },
        ]),
      ).toBe(50);
    });

    it("does not report progress for an empty active workflow", () => {
      expect(calculateProgress([])).toBe(0);
      expect(calculateProgress([], true)).toBe(100);
    });

    it("uses optional tasks to track progress when there are no required tasks", () => {
      expect(
        calculateProgress([
          { required: false, status: EmployeeLifecycleTaskStatus.COMPLETED },
          { required: false, status: EmployeeLifecycleTaskStatus.TODO },
        ]),
      ).toBe(50);
    });
  });

  describe("tenant-scoped case access", () => {
    it("does not reveal a case from another organization", async () => {
      const findFirst = jest.fn().mockResolvedValue(null);
      const prisma = {
        employeeLifecycleCase: { findFirst },
      } as unknown as PrismaService;
      const service = new EmployeeLifecycleService(
        prisma,
        {} as DocumentStorage,
        {} as NotificationsService,
      );

      await expect(
        service.getCase(user, "foreign-case"),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "foreign-case", organizationId: "org-current" },
        }),
      );
    });

    it("denies a user who is neither the employee nor an assigned manager", async () => {
      const findFirst = jest.fn().mockResolvedValue({
        id: "case-id",
        initiatedById: "someone-else",
        managerApproverId: "manager-else",
        employeeProfile: { userId: "employee-else" },
      });
      const prisma = {
        employeeLifecycleCase: { findFirst },
      } as unknown as PrismaService;
      const service = new EmployeeLifecycleService(
        prisma,
        {} as DocumentStorage,
        {} as NotificationsService,
      );

      await expect(service.getCase(user, "case-id")).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(findFirst).toHaveBeenCalledTimes(1);
    });

    it("does not grant access based only on having initiated a case", async () => {
      const findFirst = jest.fn().mockResolvedValue({
        id: "case-id",
        initiatedById: user.sub,
        managerApproverId: "manager-else",
        employeeProfile: { userId: "employee-else" },
      });
      const prisma = {
        employeeLifecycleCase: { findFirst },
      } as unknown as PrismaService;
      const service = new EmployeeLifecycleService(
        prisma,
        {} as DocumentStorage,
        {} as NotificationsService,
      );

      await expect(service.getCase(user, "case-id")).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it("redacts offboarding reason and separation type from employee responses", async () => {
      const findFirst = jest
        .fn()
        .mockResolvedValueOnce({
          id: "case-id",
          managerApproverId: null,
          employeeProfile: { userId: user.sub },
        })
        .mockResolvedValueOnce({
          id: "case-id",
          type: "OFFBOARDING",
          reason: "Private reason",
          separationType: "TERMINATION",
          status: "IN_PROGRESS",
          stages: [
            {
              id: "stage-id",
              tasks: [
                {
                  id: "own-task",
                  assignedToId: user.sub,
                  status: "TODO",
                  required: true,
                },
                {
                  id: "other-task",
                  assignedToId: "another-user",
                  status: "COMPLETED",
                  required: true,
                },
              ],
            },
          ],
        });
      const prisma = {
        employeeLifecycleCase: { findFirst },
      } as unknown as PrismaService;
      const service = new EmployeeLifecycleService(
        prisma,
        {} as DocumentStorage,
        {} as NotificationsService,
      );

      const result = await service.getCase(
        { ...user, permissions: ["lifecycle.self"] },
        "case-id",
      );

      expect(result.reason).toBeNull();
      expect(result.separationType).toBeNull();
      expect(result.progress).toBe(50);
      expect(result.stages[0].tasks.map((task) => task.id)).toEqual([
        "own-task",
      ]);
    });
  });

  describe("role-scoped lifecycle lists", () => {
    const listCasesFor = async (role: string, permissions: string[]) => {
      const findMany = jest.fn().mockResolvedValue([]);
      const count = jest.fn().mockResolvedValue(0);
      const transaction = jest.fn(
        (operations: Array<Promise<unknown>>) => Promise.all(operations),
      );
      const prisma = {
        employeeLifecycleCase: { findMany, count },
        $transaction: transaction,
      } as unknown as PrismaService;
      const service = new EmployeeLifecycleService(
        prisma,
        {} as DocumentStorage,
        {} as NotificationsService,
      );

      await service.listCases({ ...user, role, permissions }, {});
      return findMany;
    };

    it("limits employee lists to cases mapped to the authenticated user", async () => {
      const findMany = await listCasesFor("employee", ["lifecycle.self"]);

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: user.orgId,
            employeeProfile: { userId: user.sub },
          }),
        }),
      );
    });

    it.each(["org_admin", "hr_manager"])(
      "%s can list cases across their own organization",
      async (role) => {
        const findMany = await listCasesFor(role, [
          "lifecycle.view",
          "lifecycle.manage",
        ]);
        const query = findMany.mock.calls[0][0];

        expect(query.where).toEqual({ organizationId: user.orgId });
      },
    );
  });

  describe("employee task ownership", () => {
    it("does not let employees update another assignee's task in their own case", async () => {
      const taskFindFirst = jest.fn().mockResolvedValue({
        id: "task-id",
        caseId: "case-id",
        assignedToId: "another-user",
        status: "TODO",
        lifecycleCase: {
          id: "case-id",
          employeeProfileId: "profile-id",
          status: "IN_PROGRESS",
          type: "ONBOARDING",
          employeeProfile: { userId: user.sub },
        },
      });
      const caseFindFirst = jest.fn().mockResolvedValue({
        id: "case-id",
        managerApproverId: null,
        employeeProfile: { userId: user.sub },
      });
      const prisma = {
        employeeLifecycleTask: { findFirst: taskFindFirst },
        employeeLifecycleCase: { findFirst: caseFindFirst },
      } as unknown as PrismaService;
      const service = new EmployeeLifecycleService(
        prisma,
        {} as DocumentStorage,
        {} as NotificationsService,
      );

      await expect(
        service.updateTask(
          { ...user, permissions: ["lifecycle.self"] },
          "task-id",
          { status: "IN_PROGRESS" },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(taskFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "task-id", organizationId: user.orgId },
        }),
      );
    });

    it("does not let employees comment on another assignee's task", async () => {
      const taskFindFirst = jest.fn().mockResolvedValue({
        id: "task-id",
        caseId: "case-id",
        assignedToId: "another-user",
      });
      const caseFindFirst = jest.fn().mockResolvedValue({
        id: "case-id",
        managerApproverId: null,
        employeeProfile: { userId: user.sub },
      });
      const prisma = {
        employeeLifecycleTask: { findFirst: taskFindFirst },
        employeeLifecycleCase: { findFirst: caseFindFirst },
      } as unknown as PrismaService;
      const service = new EmployeeLifecycleService(
        prisma,
        {} as DocumentStorage,
        {} as NotificationsService,
      );

      await expect(
        service.addTaskComment(
          { ...user, permissions: ["lifecycle.self"] },
          "task-id",
          { body: "Unauthorized task comment" },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('persists a comment only after tenant, case and task access checks pass', async () => {
      const taskFindFirst = jest.fn().mockResolvedValue({ id: 'task-id', caseId: 'case-id', assignedToId: user.sub });
      const caseFindFirst = jest.fn().mockResolvedValue({ id: 'case-id', managerApproverId: null, employeeProfile: { userId: user.sub } });
      const createdComment = { id: 'comment-id', organizationId: user.orgId, taskId: 'task-id', body: '  Employee-visible update  ', author: { id: user.sub, firstName: 'Test', lastName: 'Employee' } };
      const commentCreate = jest.fn().mockResolvedValue(createdComment);
      const prisma = {
        employeeLifecycleTask: { findFirst: taskFindFirst },
        employeeLifecycleCase: { findFirst: caseFindFirst },
        $transaction: jest.fn((callback: (tx: any) => unknown) => callback({ employeeLifecycleTaskComment: { create: commentCreate }, employeeLifecycleEvent: { create: jest.fn().mockResolvedValue({}) }, auditLog: { create: jest.fn().mockResolvedValue({}) } })),
      } as unknown as PrismaService;
      const service = new EmployeeLifecycleService(prisma, {} as DocumentStorage, {} as NotificationsService);

      await expect(service.addTaskComment({ ...user, permissions: ['lifecycle.self'] }, 'task-id', { body: '  Employee-visible update  ' })).resolves.toEqual(createdComment);
      expect(taskFindFirst).toHaveBeenCalledWith({ where: { id: 'task-id', organizationId: user.orgId }, select: { id: true, caseId: true, assignedToId: true } });
      expect(commentCreate).toHaveBeenCalledWith(expect.objectContaining({ data: { organizationId: user.orgId, taskId: 'task-id', authorId: user.sub, body: 'Employee-visible update' } }));
    });

    it('does not disclose task comments when the task belongs to another organization', async () => {
      const taskFindFirst = jest.fn().mockResolvedValue(null);
      const commentCreate = jest.fn();
      const prisma = {
        employeeLifecycleTask: { findFirst: taskFindFirst },
        $transaction: jest.fn(),
      } as unknown as PrismaService;
      const service = new EmployeeLifecycleService(prisma, {} as DocumentStorage, {} as NotificationsService);

      await expect(service.addTaskComment(user, 'foreign-task', { body: 'Private tenant data' })).rejects.toBeInstanceOf(NotFoundException);
      expect(taskFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'foreign-task', organizationId: user.orgId } }));
      expect(commentCreate).not.toHaveBeenCalled();
    });
  });
});
