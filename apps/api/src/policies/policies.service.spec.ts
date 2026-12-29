import { NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { JwtPayload } from "../auth/crypto";
import { PrismaService } from "../prisma/prisma.service";
import { DocumentStorage } from "../documents/document-storage";
import { NotificationsService } from "../notifications/notifications.service";
import { EmailService } from "../email/email.service";
import { PolicyInputDto } from "./policies.dto";
import { PoliciesService } from "./policies.service";

const actor: JwtPayload = {
  sub: "admin-user",
  email: "admin@example.test",
  orgId: "org-1",
  role: "org_admin",
  permissions: ["policies.manage"],
  iat: 1,
  exp: 9999999999,
};

const policyInput: PolicyInputDto = {
  title: "  Safety policy  ",
  content: "Policy content",
  categoryId: "category-1",
  allEmployees: true,
  acknowledgementRequired: false,
};

function setup() {
  const tx = {
    policy: { create: jest.fn(), update: jest.fn() },
    policyCategory: { findFirst: jest.fn(), upsert: jest.fn().mockResolvedValue({}) },
    policyVersion: {
      create: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn(),
      findFirstOrThrow: jest.fn(),
    },
    policyAudienceDepartment: { createMany: jest.fn(), deleteMany: jest.fn() },
    policyAudienceDesignation: { createMany: jest.fn(), deleteMany: jest.fn() },
    policyAudienceEmployee: { createMany: jest.fn(), deleteMany: jest.fn() },
    policyAudienceRole: { createMany: jest.fn(), deleteMany: jest.fn() },
    employeeProfile: { findMany: jest.fn() },
    policyAcknowledgement: { createMany: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const prisma = {
    organizationMembership: {
      findFirst: jest.fn().mockResolvedValue({
        roleId: "role-1",
        role: {
          permissions: [{ permission: { key: "policies.manage" } }],
        },
      }),
    },
    employeeProfile: {
      findFirst: jest.fn().mockResolvedValue({
        id: "profile-admin",
        departmentId: null,
        designationId: null,
      }),
      count: jest.fn().mockResolvedValue(0),
    },
    department: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn() },
    designation: { count: jest.fn().mockResolvedValue(0) },
    role: { count: jest.fn().mockResolvedValue(0) },
    policyCustomField: { findMany: jest.fn().mockResolvedValue([]) },
    policyAcknowledgement: { findMany: jest.fn() },
    policy: { findFirst: jest.fn(), count: jest.fn() },
    policyVersion: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    policyCategory: { findMany: jest.fn(), upsert: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (run: (client: typeof tx) => Promise<unknown>) => run(tx)),
  };
  const notifications = { createForRecipients: jest.fn().mockResolvedValue(undefined) };
  const email = { enqueue: jest.fn().mockResolvedValue(undefined) };
  const service = new PoliciesService(
    prisma as unknown as PrismaService,
    {} as DocumentStorage,
    notifications as unknown as NotificationsService,
    email as unknown as EmailService,
  );
  return { service, prisma, tx, notifications, email };
}

describe("PoliciesService policy workflows", () => {
  it("runs policy reminders successfully when the acknowledgement schema is available", async () => {
    const { service, prisma, notifications } = setup();
    prisma.policyAcknowledgement.findMany.mockResolvedValue([]);

    await expect((service as any).sendDeadlineReminders()).resolves.toBeUndefined();

    expect(prisma.policyAcknowledgement.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 5000 }));
    expect(notifications.createForRecipients).toHaveBeenCalledWith([]);
  });

  it("contains a missing policy table error in the background reminder", async () => {
    const { service, prisma } = setup();
    prisma.policyAcknowledgement.findMany.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("missing table", {
        code: "P2021",
        clientVersion: "6.19.3",
        meta: { modelName: "PolicyAcknowledgement" },
      }),
    );
    const error = jest.spyOn((service as any).logger, "error").mockImplementation(() => undefined);

    await expect((service as any).sendDeadlineReminders()).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(expect.stringContaining('"event":"policy.reminder.failed"'));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('P2021'));
    expect(error).not.toHaveBeenCalledWith(expect.stringContaining('missing table'));
  });

  it("hides archived policies from employee direct detail and history routes", async () => {
    const { service, prisma } = setup();
    prisma.organizationMembership.findFirst.mockResolvedValue({ roleId: "employee-role", role: { permissions: [{ permission: { key: "policies.employee.view" } }] } });
    prisma.employeeProfile.findFirst.mockResolvedValue({ id: "employee-profile", departmentId: "department-1", designationId: null });
    prisma.policy.findFirst.mockResolvedValue({ id: "policy-1", reference: "POL-1", currentVersion: 1, archivedAt: new Date() });

    await expect(service.get({ ...actor, sub: "employee-user", role: "employee", permissions: ["policies.employee.view"] }, "policy-1", "version-1")).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.history({ ...actor, sub: "employee-user", role: "employee", permissions: ["policies.employee.view"] }, "policy-1")).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.policyVersion.findFirst).not.toHaveBeenCalled();
    expect(prisma.policyVersion.findMany).not.toHaveBeenCalled();
  });

  it("supports role-targeted policy visibility for active members without an employee profile", async () => {
    const { service } = setup();
    const audienceWhere = (service as unknown as { audienceWhere: (access: object) => unknown }).audienceWhere.bind(service);

    expect(audienceWhere({ organizationId: "org-1", userId: "hr-user", employeeProfileId: null, departmentId: null, designationId: null, roleId: "hr-role", permissions: ["policies.view"] })).toEqual({
      OR: [{ roles: { some: { roleId: "hr-role", organizationId: "org-1" } } }],
    });
    expect(audienceWhere({ organizationId: "org-1", userId: "unassigned-user", employeeProfileId: null, departmentId: null, designationId: null, roleId: null, permissions: ["policies.view"] })).toEqual({ id: "__none__" });
  });

  it("counts only current published policy versions as published policies", async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([]);
    prisma.policy.count.mockResolvedValueOnce(4).mockResolvedValueOnce(1);
    prisma.policyVersion.count.mockResolvedValue(2);
    prisma.policyVersion.findMany.mockResolvedValue([{
      id: "old-published-version", policyId: "policy-1", version: 1, status: "PUBLISHED", categoryId: "category-1",
      policy: { id: "policy-1", reference: "POL-1", currentVersion: 2 }, acknowledgements: [], title: "Old version", revisionNotes: null, authorId: "admin-user", updatedAt: new Date(),
    }]);
    prisma.policyCategory.findMany.mockResolvedValue([]);
    prisma.department.findMany.mockResolvedValue([]);

    const result = await service.dashboard(actor);

    expect(result.stats).toEqual(expect.objectContaining({ totalPolicies: 4, publishedPolicies: 0, draftPolicies: 2, archivedPolicies: 1 }));
  });

  it("creates a tenant-scoped draft and its first version transactionally", async () => {
    const { service, prisma, tx } = setup();
    tx.policy.create.mockResolvedValue({ id: "policy-1" });
    tx.policyCategory.findFirst.mockResolvedValue({ id: "category-1" });
    tx.policyVersion.create.mockResolvedValue({
      id: "version-1",
      title: "Safety policy",
      version: 1,
    });
    tx.auditLog.create.mockResolvedValue({ id: "audit-1" });

    await service.create(actor, policyInput);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.policy.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ organizationId: "org-1", currentVersion: 1 }),
    });
    expect(tx.policyVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: "org-1",
        title: "Safety policy",
        status: "DRAFT",
      }),
    });
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it("updates an editable draft from the supplied policy input", async () => {
    const { service, prisma, tx } = setup();
    prisma.policyVersion.findFirst.mockResolvedValue({
      id: "version-1",
      policyId: "policy-1",
    });
    tx.policyVersion.update.mockResolvedValue({ id: "version-1" });
    tx.auditLog.create.mockResolvedValue({ id: "audit-1" });
    jest.spyOn(service, "get").mockResolvedValue({ id: "version-1" } as never);

    await service.updateDraft(actor, "policy-1", "version-1", {
      ...policyInput,
      title: "Updated safety policy",
    });

    expect(tx.policyVersion.update).toHaveBeenCalledWith({
      where: { id: "version-1" },
      data: expect.objectContaining({ title: "Updated safety policy" }),
    });
    expect(tx.policyAudienceDepartment.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: "org-1", policyVersionId: "version-1" },
    });
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it("copies JSON null as Prisma JSON null when creating a revision draft", async () => {
    const { service, prisma, tx } = setup();
    prisma.policy.findFirst.mockResolvedValue({ currentVersion: 3 });
    prisma.policyVersion.findFirst.mockResolvedValue({
      policyId: "policy-1",
      version: 3,
      title: "Safety policy",
      description: null,
      content: "Policy content",
      categoryId: "category-1",
      storageKey: null,
      documentName: null,
      documentMimeType: null,
      documentSize: null,
      effectiveDate: null,
      reviewDate: null,
      acknowledgementRequired: false,
      acknowledgementDeadline: null,
      allEmployees: true,
      customValues: null,
      departments: [],
      designations: [],
      employees: [],
      roles: [],
    });
    tx.policyVersion.create.mockResolvedValue({ id: "version-4" });
    tx.auditLog.create.mockResolvedValue({ id: "audit-1" });

    await service.revise(actor, "policy-1", "Annual review");

    expect(tx.policyVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        policyId: "policy-1",
        version: 4,
        customValues: Prisma.JsonNull,
        revisionNotes: "Annual review",
      }),
    });
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it("preserves object and array custom values when creating a revision draft", async () => {
    const { service, prisma, tx } = setup();
    const customValues = { summary: "retain", choices: ["one", null, 2] };
    prisma.policy.findFirst.mockResolvedValue({ currentVersion: 1 });
    prisma.policyVersion.findFirst.mockResolvedValue({
      policyId: "policy-1",
      version: 1,
      title: "Safety policy",
      description: null,
      content: "Policy content",
      categoryId: "category-1",
      storageKey: null,
      documentName: null,
      documentMimeType: null,
      documentSize: null,
      effectiveDate: null,
      reviewDate: null,
      acknowledgementRequired: false,
      acknowledgementDeadline: null,
      allEmployees: true,
      customValues,
      departments: [],
      designations: [],
      employees: [],
      roles: [],
    });
    tx.policyVersion.create.mockResolvedValue({ id: "version-2" });
    tx.auditLog.create.mockResolvedValue({ id: "audit-1" });

    await service.revise(actor, "policy-1");

    expect(tx.policyVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ customValues }),
    });
  });

  it("publishes in-app notices for all assigned users and queues email only for valid recipients", async () => {
    const { service, prisma, tx, notifications, email } = setup();
    const deadline = new Date(Date.now() + 24 * 60 * 60 * 1000);
    prisma.policyVersion.findFirst.mockResolvedValue({
      id: "version-1",
      policyId: "policy-1",
      version: 1,
      title: "Safety policy",
      reviewDate: null,
      acknowledgementRequired: true,
      acknowledgementDeadline: deadline,
      renewAcknowledgement: false,
    });
    tx.policyVersion.update.mockResolvedValue({ id: "version-1", status: "PUBLISHED" });
    tx.policy.update.mockResolvedValue({ id: "policy-1" });
    tx.policyVersion.findFirst.mockResolvedValue({
      allEmployees: true,
      departments: [],
      designations: [],
      employees: [],
      roles: [],
    });
    tx.policyVersion.findFirstOrThrow.mockResolvedValue({ acknowledgementRequired: true });
    tx.employeeProfile.findMany.mockResolvedValue([
      { id: "profile-1", userId: "user-1", user: { firstName: "A", lastName: "One", email: "one@example.test" } },
      { id: "profile-2", userId: "user-2", user: { firstName: "B", lastName: "Two", email: null } },
    ]);
    tx.policyAcknowledgement.createMany.mockResolvedValue({ count: 2 });
    tx.auditLog.create.mockResolvedValue({ id: "audit-1" });

    const result = await service.publish(actor, "policy-1", "version-1");

    expect(result.assignedCount).toBe(2);
    expect(notifications.createForRecipients).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ recipientUserId: "user-1" }),
        expect.objectContaining({ recipientUserId: "user-2" }),
      ]),
    );
    expect(email.enqueue).toHaveBeenCalledTimes(1);
    expect(email.enqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ recipient: "one@example.test" }),
    );
    expect(tx.employeeProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          user: { select: { firstName: true, lastName: true, email: true } },
        }),
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalled();
  });
});
