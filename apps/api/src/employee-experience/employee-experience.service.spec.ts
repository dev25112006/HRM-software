import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentStorage } from '../documents/document-storage';
import { EmployeeExperienceService } from './employee-experience.service';

describe('EmployeeExperienceService authorization and tenant scope', () => {
  let prisma: { $queryRaw: jest.Mock; $executeRaw: jest.Mock; $transaction: jest.Mock };
  let service: EmployeeExperienceService;
  const employee = { sub: 'user-a', email: 'employee@example.test', orgId: 'org-a', role: 'employee', permissions: ['training.self', 'helpdesk.self', 'assets.self'], iat: 0, exp: 0 };

  beforeEach(() => {
    prisma = { $queryRaw: jest.fn().mockResolvedValue([]), $executeRaw: jest.fn().mockResolvedValue(0), $transaction: jest.fn((callback) => callback(prisma)) };
    service = new EmployeeExperienceService(prisma as unknown as PrismaService, {} as DocumentStorage);
  });

  it('denies employee access to HR asset inventory before querying data', async () => {
    await expect(service.manageAssets(employee)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('returns at most one inventory row per asset when assignment history has duplicate active rows', async () => {
    const manager = { ...employee, role: 'org_admin', permissions: ['assets.manage'] };
    await expect(service.manageAssets(manager)).resolves.toEqual([]);
    const query = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.sql).toContain('LEFT JOIN LATERAL');
    expect(query.sql).toContain('ORDER BY assignment."assignedAt" DESC, assignment."id" DESC LIMIT 1');
    expect(query.sql).toContain('a."organizationId"');
  });

  it('scopes employee assets and requests to the authenticated profile and organization', async () => {
    prisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'profile-a' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await expect(service.myAssets(employee)).resolves.toEqual({ assets: [], requests: [] });

    const assetQuery = prisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    const requestQuery = prisma.$queryRaw.mock.calls[2][0] as Prisma.Sql;
    for (const query of [assetQuery, requestQuery]) {
      expect(query.values).toEqual(expect.arrayContaining(['org-a', 'profile-a']));
      expect(query.sql).toContain('"organizationId"');
      expect(query.sql).toContain('"employeeProfileId"');
    }
  });

  it('does not return asset history from another organization', async () => {
    const manager = { ...employee, role: 'hr_manager', permissions: ['assets.self', 'assets.manage'] };
    await expect(service.assetHistory(manager, 'foreign-asset')).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    const query = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.values).toEqual(expect.arrayContaining(['foreign-asset', 'org-a']));
    expect(query.sql).toContain('"organizationId"');
  });

  it('rejects duplicate assets in a bulk assignment before opening a transaction', async () => {
    const manager = { ...employee, permissions: ['assets.manage'] };
    await expect(service.bulkAssignAssets(manager, { assignments: [
      { assetId: 'asset-a', employeeProfileId: 'profile-a' },
      { assetId: 'asset-a', employeeProfileId: 'profile-b' },
    ] } as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('bulk assigns tenant-owned assets and records assignment history transactionally', async () => {
    const manager = { ...employee, permissions: ['assets.manage'] };
    prisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'profile-a' }])
      .mockResolvedValueOnce([{ id: 'asset-a', condition: 'GOOD' }])
      .mockResolvedValueOnce([{ id: 'assignment-a', assetId: 'asset-a', employeeProfileId: 'profile-a', status: 'ASSIGNED' }]);

    await expect(service.bulkAssignAssets(manager, { assignments: [{ assetId: 'asset-a', employeeProfileId: 'profile-a' }] } as any))
      .resolves.toMatchObject({ assignedCount: 1, assignments: [{ id: 'assignment-a' }] });
    const employeeQuery = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    const assetQuery = prisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    const historyQuery = prisma.$queryRaw.mock.calls[2][0] as Prisma.Sql;
    expect(employeeQuery.values).toContain('org-a');
    expect(employeeQuery.sql).toContain('"organizationId"');
    expect(assetQuery.values).toEqual(expect.arrayContaining(['asset-a', 'org-a']));
    expect(assetQuery.sql).toContain('"status" = \'AVAILABLE\'');
    expect(historyQuery.values).toEqual(expect.arrayContaining(['org-a', 'asset-a', 'profile-a', 'user-a']));
    expect(historyQuery.sql).toContain('"HrAssetAssignment"');
    const audit = prisma.$executeRaw.mock.calls.map(([query]) => query as Prisma.Sql).find((query) => query.sql.includes('"AuditLog"'));
    expect(audit?.values).toEqual(expect.arrayContaining(['org-a', 'user-a', 'asset.bulk_assign', 'HrAssetAssignment']));
  });

  it('audits asset creation with authenticated actor and tenant while excluding the serial number', async () => {
    const manager = { ...employee, role: 'org_admin', permissions: ['assets.manage'] };
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'asset-a', category: 'IT', condition: 'GOOD', status: 'AVAILABLE' }]);
    await expect(service.createAsset(manager, { name: 'Laptop', category: 'IT', tagNumber: 'TAG-1', serialNumber: 'SERIAL-PRIVATE' } as any)).resolves.toMatchObject({ id: 'asset-a' });
    const audit = prisma.$executeRaw.mock.calls[0][0] as Prisma.Sql;
    expect(audit.sql).toContain('"AuditLog"');
    expect(audit.values).toEqual(expect.arrayContaining(['org-a', 'user-a', 'asset.create', 'HrAsset']));
    expect(JSON.stringify(audit.values)).not.toContain('SERIAL-PRIVATE');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rolls asset creation and its audit insert through the same transaction boundary', async () => {
    const manager = { ...employee, role: 'org_admin', permissions: ['assets.manage'] };
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'asset-a', category: 'IT', condition: 'GOOD', status: 'AVAILABLE' }]);
    prisma.$executeRaw.mockRejectedValueOnce(new Error('audit insert failed'));
    await expect(service.createAsset(manager, { name: 'Laptop', category: 'IT', tagNumber: 'TAG-1' } as any)).rejects.toThrow('audit insert failed');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('imports assets from CSV and assigns only employees in the authenticated organization', async () => {
    const manager = { ...employee, permissions: ['assets.manage'] };
    prisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'profile-a', employeeId: 'E001' }])
      .mockResolvedValueOnce([{ id: 'asset-a', condition: 'GOOD' }]);
    prisma.$executeRaw.mockResolvedValue(1);
    const file = { buffer: Buffer.from('name,category,tagNumber,employeeId\nLaptop,IT,ASSET-1,e001'), size: 52, originalname: 'assets.csv', mimetype: 'text/csv' };

    await expect(service.importAssetsCsv(manager, file)).resolves.toEqual({ createdCount: 1, assignedCount: 1 });
    const employeeQuery = prisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(employeeQuery.values).toEqual(expect.arrayContaining(['org-a', 'E001']));
    expect(employeeQuery.sql).toContain('upper("employeeId")');
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);
  });

  it('scopes employee training to its active profile and authenticated organization', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'profile-a' }]).mockResolvedValueOnce([]);
    await expect(service.myTraining(employee)).resolves.toEqual([]);
    const profileQuery = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    const trainingQuery = prisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(profileQuery.values).toEqual(expect.arrayContaining(['user-a', 'org-a']));
    expect(trainingQuery.values).toEqual(expect.arrayContaining(['org-a', 'profile-a']));
    expect(trainingQuery.sql).toContain('"organizationId"');
    expect(trainingQuery.sql).toContain('"employeeProfileId"');
  });

  it('records employee training start with authenticated actor and tenant in the same transaction', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'profile-a' }]).mockResolvedValueOnce([{ id: 'enrollment-a', status: 'ENROLLED', startedAt: new Date('2026-12-22T08:00:00Z') }]);
    await expect(service.startTraining(employee, 'enrollment-a')).resolves.toMatchObject({ id: 'enrollment-a', status: 'ENROLLED' });
    const audit = prisma.$executeRaw.mock.calls.map(([query]) => query as Prisma.Sql).find((query) => query.sql.includes('"AuditLog"'));
    expect(audit?.values).toEqual(expect.arrayContaining(['org-a', 'user-a', 'training.enrollment.start', 'TrainingEnrollment', 'enrollment-a']));
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('accepts only provider URLs for training embeds', async () => {
    const manager = { ...employee, permissions: ['training.manage'] };
    await expect(service.createTraining(manager, { title: 'Safety', description: 'Required safety course', learningObjectives: [], videoUrl: 'https://evil.example/video' } as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects helpdesk department IDs that are not in the authenticated tenant', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'profile-a' }]).mockResolvedValueOnce([]);
    await expect(service.createTicket(employee, { category: 'HR', departmentId: 'foreign-department', subject: 'Need help', description: 'Please help me with this request.' } as any)).rejects.toBeInstanceOf(NotFoundException);
    const validationQuery = prisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(validationQuery.values).toEqual(expect.arrayContaining(['foreign-department', 'org-a']));
    expect(validationQuery.sql).toContain('"organizationId"');
  });

  it.each(['org_admin', 'hr_manager'])('%s can create a ticket for their own profile with a tenant department', async (role) => {
    const manager = { ...employee, role, permissions: ['helpdesk.manage'] };
    const notifications = { createForRecipients: jest.fn().mockResolvedValue(undefined) };
    service = new EmployeeExperienceService(prisma as unknown as PrismaService, {} as DocumentStorage, notifications as never);
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'profile-manager' }]).mockResolvedValueOnce([{ id: 'dept-a' }]).mockResolvedValueOnce([{ id: 'ticket-a', subject: 'Need support' }]).mockResolvedValueOnce([{ userId: 'other-manager' }]);
    await expect(service.createTicket(manager, { category: 'HR', departmentId: 'dept-a', subject: 'Need support', description: 'Please help with my request.' } as any)).resolves.toMatchObject({ id: 'ticket-a' });
    const insert = prisma.$queryRaw.mock.calls[2][0] as Prisma.Sql;
    expect(insert.values).toEqual(expect.arrayContaining(['org-a', 'profile-manager', 'dept-a']));
    const audit = prisma.$executeRaw.mock.calls.map(([query]) => query as Prisma.Sql).find((query) => query.sql.includes('"AuditLog"'));
    expect(audit?.values).toEqual(expect.arrayContaining(['org-a', 'user-a', 'helpdesk.ticket.create', 'SupportTicket']));
    expect(audit?.values[5]).toBe(insert.values[0]);
    expect(JSON.stringify(audit?.values)).not.toContain('Need support');
    expect(JSON.stringify(audit?.values)).not.toContain('Please help with my request.');
    expect(notifications.createForRecipients).toHaveBeenCalledWith([expect.objectContaining({ organizationId: 'org-a', recipientUserId: 'other-manager', eventType: 'HELPDESK_TICKET_CREATED', eventKey: expect.stringMatching(/^helpdesk:.+:created$/) })]);
  });

  it('returns not found when the authenticated employee has no active tenant profile', async () => {
    await expect(service.myTraining(employee)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('restricts HR helpdesk queues to the manager organization', async () => {
    const manager = { ...employee, role: 'hr_manager', permissions: ['helpdesk.manage'] };
    await expect(service.manageTickets(manager)).resolves.toEqual([]);
    const query = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.values).toContain('org-a');
    expect(query.sql).toContain('t."organizationId"');
  });

  it('lets a helpdesk manager open a ticket without granting ticket-owner permission', async () => {
    const manager = { ...employee, role: 'hr_manager', permissions: ['helpdesk.manage'] };
    prisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'ticket-a', employeeProfileId: 'profile-b', organizationId: 'org-a' }])
      .mockResolvedValueOnce([{ id: 'ticket-a', subject: 'Access issue' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await expect(service.ticketDetail(manager, 'ticket-a')).resolves.toMatchObject({ id: 'ticket-a', comments: [], attachments: [] });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(4);
    const ticketQuery = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(ticketQuery.values).toEqual(expect.arrayContaining(['ticket-a', 'org-a']));
  });

  it('allows helpdesk managers to reply without exposing internal notes', async () => {
    const manager = { ...employee, role: 'hr_manager', permissions: ['helpdesk.manage'] };
    prisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'ticket-a', employeeProfileId: 'profile-b', organizationId: 'org-a' }])
      .mockResolvedValueOnce([{ id: 'comment-a', body: 'We are looking into this.' }]);

    await expect(service.addTicketComment(manager, 'ticket-a', { body: 'We are looking into this.' } as any))
      .resolves.toMatchObject({ id: 'comment-a' });
    const insertQuery = prisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(insertQuery.values).toContain(false);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
  });
});
