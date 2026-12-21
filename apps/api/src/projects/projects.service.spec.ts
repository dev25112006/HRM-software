import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ProjectsService } from './projects.service';

describe('ProjectsService tenancy and access', () => {
  const actor = { sub: 'member-a', email: 'a@example.test', orgId: 'org-a', role: 'employee', permissions: ['projects.view'], iat: 1, exp: 9999999999 };
  it('limits project list queries to the active organization and membership', async () => {
    const prisma = {
      organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'employee' } }) },
      $transaction: jest.fn().mockResolvedValue([[], 0]),
      project: { findMany: jest.fn(), count: jest.fn() },
    };
    const service = new ProjectsService(prisma as never);
    await service.list(actor, { page: 1, limit: 10 });
    expect(prisma.project.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', OR: [{ members: { some: { userId: 'member-a' } } }, { managerId: 'member-a' }] }) }));
  });

  it('returns only the scoped project count for the dashboard summary', async () => {
    const prisma = {
      organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'employee' } }) },
      project: { count: jest.fn().mockResolvedValue(3) },
    };
    const service = new ProjectsService(prisma as never);

    await expect(service.statsSummary(actor)).resolves.toEqual({ projects: 3 });
    expect(prisma.project.count).toHaveBeenCalledWith({ where: expect.objectContaining({
      organizationId: 'org-a',
      archivedAt: null,
      OR: [{ members: { some: { userId: 'member-a' } } }, { managerId: 'member-a' }],
    }) });
  });

  it('rejects a user without an active organization membership', async () => {
    const prisma = { organizationMembership: { findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new ProjectsService(prisma as never);
    await expect(service.list(actor, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps Tasks listing scoped to the current organization and employee assignments', async () => {
    const prisma = {
      organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'employee' } }) },
      projectTask: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new ProjectsService(prisma as never);
    await service.tasks(actor, {});
    expect(prisma.projectTask.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-a', assignees: { some: { userId: 'member-a' } } }),
    }));
  });

  it('does not resolve a project outside the current organization', async () => {
    const prisma = {
      organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'employee' } }) },
      project: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new ProjectsService(prisma as never);
    await expect(service.get(actor, 'project-from-another-tenant')).rejects.toMatchObject({ message: 'Project not found' });
    expect(prisma.project.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'project-from-another-tenant', organizationId: 'org-a' }) }));
  });

  it('rejects assigning a manager who has no active membership in the organization', async () => {
    const prisma: any = {
      organizationMembership: {
        findFirst: jest.fn().mockResolvedValue({ role: { key: 'org_admin' } }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn((run: (tx: any) => unknown) => run({ project: { create: jest.fn() }, auditLog: { create: jest.fn() }, organizationMembership: prisma.organizationMembership })),
    };
    const service = new ProjectsService(prisma, {} as never);
    const manager = { ...actor, role: 'org_admin', permissions: ['projects.manage'] };

    await expect(service.create(manager, { name: 'Tenant project', managerId: 'user-from-org-b' })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.organizationMembership.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-a', userId: { in: ['user-from-org-b'] }, accountAccessStatus: 'ACTIVE' }),
    }));
  });

  it('rejects whitespace-only project names at the service boundary', async () => {
    const prisma = { organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'org_admin' } }) } };
    const service = new ProjectsService(prisma as never, {} as never);
    await expect(service.create({ ...actor, role: 'org_admin', permissions: ['projects.manage'] }, { name: '   ' })).rejects.toMatchObject({ message: expect.stringContaining('Project name') });
  });

  it('rejects assigning a manager outside the tenant when updating a project', async () => {
    const project = { id: 'project-a', organizationId: 'org-a', managerId: 'former-manager', members: [{ userId: 'member-a' }], startDate: null, deadline: null };
    const prisma: any = {
      organizationMembership: {
        findFirst: jest.fn().mockResolvedValue({ role: { key: 'org_admin' } }),
        findMany: jest.fn().mockResolvedValue([{ userId: 'member-a' }]),
      },
      project: { findFirst: jest.fn().mockResolvedValueOnce({ ...project, members: project.members }).mockResolvedValueOnce(project) },
      $transaction: jest.fn((run: (tx: any) => unknown) => run({
        organizationMembership: { findMany: jest.fn().mockResolvedValue([{ userId: 'member-a' }]) },
        project: { update: jest.fn() }, auditLog: { create: jest.fn() },
      })),
    };
    const service = new ProjectsService(prisma, {} as never);
    const manager = { ...actor, role: 'org_admin', permissions: ['projects.manage'] };

    await expect(service.update(manager, 'project-a', { managerId: 'user-from-org-b' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects task assignees who are not active members of the tenant and project team', async () => {
    const project = { id: 'project-a', organizationId: 'org-a', managerId: 'admin-a', members: [{ userId: 'user-from-org-b' }] };
    const memberships = { findFirst: jest.fn().mockResolvedValue({ role: { key: 'org_admin' } }), findMany: jest.fn().mockResolvedValue([]) };
    const prisma: any = {
      organizationMembership: memberships,
      project: { findFirst: jest.fn().mockResolvedValue(project) },
      $transaction: jest.fn((run: (tx: any) => unknown) => run({
        organizationMembership: { findMany: jest.fn().mockResolvedValue([]) },
        projectTask: { create: jest.fn() }, auditLog: { create: jest.fn() },
      })),
    };
    const service = new ProjectsService(prisma, {} as never);
    const manager = { ...actor, role: 'org_admin', permissions: ['projects.manage'] };

    await expect(service.createTask(manager, { projectId: 'project-a', title: 'Cross-tenant assignment', assigneeIds: ['user-from-org-b'] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('commits attachment-row deletion before attempting external storage cleanup', async () => {
    const deleteAttachment = jest.fn().mockResolvedValue({});
    const createAudit = jest.fn().mockResolvedValue({});
    const storage = { remove: jest.fn().mockResolvedValue(undefined) };
    const prisma: any = {
      organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'org_admin' } }) },
      projectTaskAttachment: { findFirst: jest.fn().mockResolvedValue({ id: 'attachment-a', storageKey: 'c3fbd000-0000-4000-8000-000000000001.enc', uploadedById: 'member-a', task: { project: { managerId: 'manager-a' } } }) },
      $transaction: jest.fn((run: (tx: any) => unknown) => run({ projectTaskAttachment: { delete: deleteAttachment }, auditLog: { create: createAudit } })),
    };
    const service = new ProjectsService(prisma, storage as never);

    await expect(service.removeAttachment(actor, 'task-a', 'attachment-a')).resolves.toEqual({ removed: true });

    expect(deleteAttachment).toHaveBeenCalledWith({ where: { id: 'attachment-a' } });
    expect(createAudit).toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('keeps failed external attachment cleanup queued with bounded backoff', async () => {
    const oldEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    const storage = { remove: jest.fn().mockRejectedValue(new Error('sensitive provider detail')) };
    const prisma: any = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValueOnce([{ storageKey: 'c3fbd000-0000-4000-8000-000000000001.enc', attempts: 2 }]).mockResolvedValueOnce([]),
      projectTaskAttachmentCleanup: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const service = new ProjectsService(prisma, storage as never);
    const warning = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    try {
      await (service as any).processAttachmentCleanup();
    } finally {
      if (oldEnvironment === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldEnvironment;
    }

    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(prisma.projectTaskAttachmentCleanup.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { storageKey: 'c3fbd000-0000-4000-8000-000000000001.enc' },
      data: expect.objectContaining({ lockedAt: null, lastErrorCode: 'STORAGE_CLEANUP_FAILED' }),
    }));
    expect(warning).not.toHaveBeenCalledWith(expect.stringContaining('sensitive provider detail'));
  });
});
