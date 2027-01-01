import { BadRequestException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { sha256, verifyPassword } from './crypto';

describe('organization staff invitation activation', () => {
  const token = 'activation-token-value-that-is-long-enough-to-be-random';
  const invitation = { id: 'invite-1', organizationId: 'org-1', roleId: 'role-admin-1', email: 'owner@example.com', organization: { id: 'org-1', status: 'ACTIVE', provisioningRequest: null }, role: { key: 'employee' }, status: 'PENDING', revokedAt: null, redeemedAt: null, expiresAt: new Date(Date.now() + 60_000) };
  let service: AuthService;
  let prisma: any;
  let tx: any;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret';
    tx = {
      organizationInvitation: { findUnique: jest.fn().mockResolvedValue(invitation), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      user: {
        update: jest.fn().mockResolvedValue({ id: 'user-1', email: 'owner@example.com', firstName: 'Owner', lastName: 'Admin', mustChangePassword: false }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      organizationMembership: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue({ organizationId: 'org-1', organization: { id: 'org-1', name: 'Acme', slug: 'acme' }, role: { key: 'employee', permissions: [{ permission: { key: 'employees.self.view' } }] } }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      session: { create: jest.fn().mockResolvedValue({ id: 'session-1' }) },
    };
    prisma = {
      organizationInvitation: { findUnique: jest.fn().mockResolvedValue(invitation) },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1', passwordHash: null, isActive: false }) },
      $transaction: jest.fn((callback: (arg: unknown) => unknown) => callback(tx)),
    };
    service = new AuthService(prisma);
  });

  it('sets a password and consumes the expiring invitation once', async () => {
    await expect(service.activateOrganizationInvite(token, 'a-secure-password-123')).resolves.toMatchObject({ activated: true, sessionId: 'session-1' });
    expect(prisma.organizationInvitation.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: sha256(token) },
      include: { role: true, organization: { include: { provisioningRequest: true } } },
    });
    expect(tx.organizationInvitation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: 'PENDING', redeemedAt: null, revokedAt: null }), data: expect.objectContaining({ status: 'REDEEMED' }) }));
    const update = tx.user.update.mock.calls[0][0];
    expect(verifyPassword('a-secure-password-123', update.data.passwordHash)).toBe(true);
    expect(update.data).toMatchObject({ isActive: true, emailVerified: true });
  });

  it('rejects expired, revoked or consumed invitation tokens', async () => {
    prisma.organizationInvitation.findUnique.mockResolvedValue({ ...invitation, expiresAt: new Date(Date.now() - 1) });
    await expect(service.activateOrganizationInvite(token, 'a-secure-password-123')).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects mismatched or weak confirmation passwords before consuming the invitation', async () => {
    await expect(service.activateOrganizationInvite(token, 'a-secure-password-123', 'different-password')).rejects.toThrow('Passwords do not match');
    await expect(service.activateOrganizationInvite(token, 'short', 'short')).rejects.toThrow('PASSWORD_TOO_SHORT');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not reset a password on an already active account', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', passwordHash: 'existing', isActive: true });
    await expect(service.activateOrganizationInvite(token, 'a-secure-password-123')).rejects.toThrow('ACCOUNT_NOT_AWAITING_ACTIVATION');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('activates an admin account created by manual workspace provisioning', async () => {
    prisma.organizationInvitation.findUnique.mockResolvedValue({ ...invitation, role: { key: 'org_admin' }, organization: { ...invitation.organization, provisioningRequest: null } });
    await expect(service.activateOrganizationInvite(token, 'a-secure-password-123')).resolves.toMatchObject({ activated: true, sessionId: 'session-1' });
    expect(tx.organizationMembership.updateMany).toHaveBeenCalledWith({ where: { userId: 'user-1', organizationId: 'org-1', roleId: 'role-admin-1', isActive: false }, data: { isActive: true } });
  });

  it('does not accept an organization admin invitation for paid customer provisioning', async () => {
    prisma.organizationInvitation.findUnique.mockResolvedValue({ ...invitation, role: { key: 'org_admin' }, organization: { ...invitation.organization, provisioningRequest: { id: 'paid-request' } } });
    await expect(service.activateOrganizationInvite(token, 'a-secure-password-123')).rejects.toThrow('PRIMARY_ADMIN_REQUIRES_MANUAL_PROVISIONING');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('creates a user and assigns only the invited organization role when no account exists', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.organizationInvitation.findUnique.mockResolvedValue({ ...invitation, email: 'Owner@Example.COM' });
    tx.user.create = jest.fn().mockResolvedValue({ id: 'new-user', email: invitation.email, firstName: 'New', lastName: 'Member' });
    await expect(service.activateOrganizationInvite(token, 'a-secure-password-123')).resolves.toMatchObject({ activated: true, sessionId: 'session-1' });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'owner@example.com' } });
    expect(tx.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ email: 'owner@example.com', isActive: true, emailVerified: true }) }));
    expect(tx.organizationMembership.upsert).toHaveBeenCalledWith({ where: { userId_organizationId: { userId: 'new-user', organizationId: 'org-1' } }, update: { roleId: 'role-admin-1', isActive: true, accountAccessStatus: 'ACTIVE' }, create: { userId: 'new-user', organizationId: 'org-1', roleId: 'role-admin-1', isActive: true, accountAccessStatus: 'ACTIVE' } });
  });
});
