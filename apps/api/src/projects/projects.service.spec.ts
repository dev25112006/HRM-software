import { ForbiddenException } from '@nestjs/common';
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
});
