import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AccountAccessAction, AccountAccessStatus } from '@prisma/client';
import { AccountAccessService } from './account-access.service';
import { EmailService } from '../email/email.service';

describe('AccountAccessService', () => {
  let service: AccountAccessService;
  let prisma: any;
  let notifications: any;
  let gateway: any;
  let auth: any;
  let email: any;
  let tx: any;
  const actor = { sub: 'admin-1', orgId: 'org-1', role: 'org_admin' };
  const target = { id: 'membership-1', userId: 'emp-1', organizationId: 'org-1', isActive: true, accountAccessStatus: AccountAccessStatus.ACTIVE, role: { key: 'employee' }, user: { firstName: 'Jamie', lastName: 'Lee' } };

  beforeEach(() => {
    tx = {
      employeeLifecycleCase: { findFirst: jest.fn().mockResolvedValue(null) },
      organizationMembership: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn().mockResolvedValue({}) },
      organizationInvitation: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), create: jest.fn().mockResolvedValue({ id: 'invite-2', expiresAt: new Date(Date.now() + 1000) }) },
      organization: { findUnique: jest.fn().mockResolvedValue({ name: 'Acme' }) },
      emailNotification: { create: jest.fn().mockResolvedValue({ id: 'email-1' }) },
      accountAccessHistory: { create: jest.fn().mockResolvedValue({ id: 'history-1' }) },
      auditLog: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
      session: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    prisma = {
      $transaction: jest.fn(async (work: any) => work(tx)),
      organizationMembership: { findFirst: jest.fn().mockResolvedValue(target), findMany: jest.fn().mockResolvedValue([{ userId: 'admin-2' }]), update: jest.fn().mockResolvedValue({}) },
      employeeProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'profile-1' }) },
      organizationInvitation: { findMany: jest.fn().mockResolvedValue([]) },
      emailNotification: { findMany: jest.fn().mockResolvedValue([]) },
      organization: { findUnique: jest.fn().mockResolvedValue({ name: 'Acme' }) },
      auditLog: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
    };
    notifications = { createForRecipients: jest.fn().mockResolvedValue(undefined) };
    gateway = { disconnectMembership: jest.fn() };
    auth = { requestPasswordReset: jest.fn().mockResolvedValue({ accepted: true }) };
    email = { enqueue: jest.fn().mockResolvedValue({ id: 'email-1', status: 'PENDING' }) };
    service = new AccountAccessService(prisma, notifications, gateway, auth, email);
  });

  it('allows an organization admin to block an employee, revoke sessions and retain history', async () => {
    await expect(service.setBlocked(actor, 'emp-1', AccountAccessAction.BLOCK, 'Policy review')).resolves.toMatchObject({ changed: true, status: 'BLOCKED' });
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(gateway.disconnectMembership).toHaveBeenCalledWith('org-1', 'emp-1');
    expect(notifications.createForRecipients).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ eventType: 'ACCOUNT_BLOCK' })]));
  });

  it('allows HR managers to block employees but not HR managers or admins', async () => {
    const hrActor = { ...actor, role: 'hr_manager' };
    await expect(service.setBlocked(hrActor, 'emp-1', AccountAccessAction.BLOCK, 'Policy review')).resolves.toMatchObject({ changed: true });
    prisma.organizationMembership.findFirst.mockResolvedValue({ ...target, role: { key: 'hr_manager' } });
    await expect(service.setBlocked(hrActor, 'hr-1', AccountAccessAction.BLOCK, 'Policy review')).rejects.toBeInstanceOf(ForbiddenException);
    prisma.organizationMembership.findFirst.mockResolvedValue({ ...target, role: { key: 'org_admin' } });
    await expect(service.setBlocked(hrActor, 'admin-2', AccountAccessAction.BLOCK, 'Policy review')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires offboarding approval and all other required clearances before account deactivation', async () => {
    const tx = {
      employeeLifecycleCase: { findFirst: jest.fn().mockResolvedValue({ status: 'PENDING_APPROVAL', stages: [] }) },
      organizationMembership: { updateMany: jest.fn() },
      accountAccessHistory: { create: jest.fn() },
      auditLog: { create: jest.fn() },
      session: { updateMany: jest.fn() },
    };
    prisma.$transaction.mockImplementation(async (work: any) => work(tx));
    await expect(service.setBlocked(actor, 'emp-1', AccountAccessAction.BLOCK, 'Exit')).rejects.toThrow('Offboarding approval must be completed');
    tx.employeeLifecycleCase.findFirst.mockResolvedValue({ status: 'IN_PROGRESS', stages: [{ tasks: [{ required: true, kind: 'PAYROLL', status: 'TODO' }, { required: true, kind: 'IT_ACCESS', status: 'TODO' }] }] });
    await expect(service.setBlocked(actor, 'emp-1', AccountAccessAction.BLOCK, 'Exit')).rejects.toThrow('Complete required offboarding clearance tasks');
    expect(tx.organizationMembership.updateMany).not.toHaveBeenCalled();
  });

  it('rejects self changes, employee administration, and cross-tenant target ids', async () => {
    await expect(service.setBlocked(actor, actor.sub, AccountAccessAction.BLOCK, 'Policy review')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.list({ ...actor, role: 'employee' })).rejects.toBeInstanceOf(ForbiddenException);
    prisma.organizationMembership.findFirst.mockResolvedValue(null);
    await expect(service.setBlocked(actor, 'foreign-user', AccountAccessAction.BLOCK, 'Policy review')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('resends a hashed, expiring invitation only for a pending employee in the active tenant', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ ...target, roleId: 'employee-role', user: { id: 'emp-1', email: 'jamie@acme.test', firstName: 'Jamie', lastName: 'Lee', isActive: false, emailVerified: false, passwordHash: null } });
    await expect(service.resendInvitation(actor, 'emp-1')).resolves.toMatchObject({ status: 'QUEUED', sent: false });
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith({ where: { userId: 'emp-1', organizationId: 'org-1', deletedAt: null }, select: { id: true } });
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(email.enqueue).toHaveBeenCalledWith(tx, expect.objectContaining({ organizationId: 'org-1', recipient: 'jamie@acme.test', templateKey: 'account_access', data: expect.objectContaining({ companyName: 'Acme', activationUrl: expect.stringContaining('#token=') }) }));
    const create = tx.organizationInvitation.create.mock.calls[0]?.[0];
    expect(create?.data.tokenHash).not.toBe(email.enqueue.mock.calls[0][1].data.activationUrl);
  });

  it('reports a disabled invitation category instead of claiming the email was queued', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ ...target, roleId: 'employee-role', user: { id: 'emp-1', email: 'jamie@acme.test', firstName: 'Jamie', lastName: 'Lee', isActive: false, emailVerified: false, passwordHash: null } });
    email.enqueue.mockResolvedValue(null);
    await expect(service.resendInvitation(actor, 'emp-1')).resolves.toMatchObject({ status: 'DISABLED', sent: false });
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'account.employee_invitation.delivery_disabled', newValues: expect.objectContaining({ delivery: 'DISABLED' }) }) }));
  });

  it('does not allow password resets for accounts outside the actor tenant', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue(null);
    await expect(service.requestPasswordReset(actor, 'foreign-user')).rejects.toBeInstanceOf(NotFoundException);
    expect(auth.requestPasswordReset).not.toHaveBeenCalled();
  });

  it('reports tenant-scoped invitation and account metadata without selecting token hashes', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    prisma.organizationMembership.findMany.mockResolvedValue([{ userId: 'emp-1', isActive: true, invitedAt: createdAt, accountAccessStatus: 'ACTIVE', blockedAt: null, blockingReason: null, blockedBy: null, role: { key: 'employee', name: 'Employee' }, user: { id: 'emp-1', firstName: 'Jamie', lastName: 'Lee', email: 'jamie@acme.test', isActive: false, emailVerified: false, lastLoginAt: null, createdAt, employeeProfiles: [{ id: 'profile-1', employeeId: 'EMP-01', department: { name: 'HR' }, employmentRecords: [{ employmentStatus: 'ACTIVE' }] }] } }]);
    prisma.organizationInvitation.findMany.mockResolvedValue([{ id: 'invite-1', email: 'jamie@acme.test', status: 'PENDING', expiresAt: new Date(Date.now() + 60_000), createdAt }]);
    prisma.emailNotification.findMany.mockResolvedValue([{ relatedEntityId: 'invite-1', category: 'ACCOUNT_ACCESS', status: 'FAILED', createdAt }, { relatedEntityId: 'invite-1', category: 'EMPLOYEE_WELCOME', status: 'SENT', createdAt }]);
    const result = await service.list(actor);
    expect(result[0]).toMatchObject({ employeeId: 'EMP-01', department: 'HR', accountStatus: 'PENDING', invitationStatus: 'PENDING', invitationDeliveryStatus: 'FAILED', welcomeDeliveryStatus: 'SENT' });
    expect(prisma.emailNotification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ category: { in: ['ACCOUNT_ACCESS', 'EMPLOYEE_WELCOME'] } }) }));
    expect(prisma.organizationInvitation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1' }), select: expect.not.objectContaining({ tokenHash: true }) }));
  });

  it('deactivates only the organization membership, applies offboarding checks, and revokes its sessions', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ ...target, isActive: true, role: { key: 'employee' }, user: { id: 'emp-1', email: 'jamie@acme.test', firstName: 'Jamie', lastName: 'Lee', isActive: true, emailVerified: true, passwordHash: 'hash' } });
    await expect(service.setMembershipActive(actor, 'emp-1', false, 'Offboarding approved')).resolves.toEqual({ changed: true, active: false });
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(gateway.disconnectMembership).toHaveBeenCalledWith('org-1', 'emp-1');
    expect(tx.organizationMembership.updateMany).toHaveBeenCalledWith({ where: { id: 'membership-1', isActive: true }, data: { isActive: false } });
    expect(tx.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'emp-1', organizationId: 'org-1', revokedAt: null } }));
    expect(tx.organizationInvitation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1', email: 'jamie@acme.test', status: 'PENDING' }, data: expect.objectContaining({ status: 'REVOKED' }) }));
  });
});
