import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { sha256, verifyPassword } from './crypto';
import { EmailService } from '../email/email.service';

describe('AuthService password reset', () => {
  let prisma: any;
  let service: AuthService;
  let email: { enqueue: jest.Mock };
  const previous = {
    emailUrl: process.env.EMAIL_PROVIDER_URL,
    emailKey: process.env.EMAIL_PROVIDER_API_KEY,
    appUrl: process.env.PUBLIC_APP_URL,
    nodeEnv: process.env.NODE_ENV,
  };
  const user = { id: 'user-1', email: 'jane@example.test', isActive: true, deletedAt: null, passwordHash: 'old-hash', memberships: [{ organizationId: 'org-1' }] };

  beforeEach(() => {
    prisma = { user: { findUnique: jest.fn(), update: jest.fn() }, session: { updateMany: jest.fn() }, auditLog: { create: jest.fn() }, $queryRaw: jest.fn(), $executeRaw: jest.fn(), $transaction: jest.fn() };
    email = { enqueue: jest.fn().mockResolvedValue({ id: 'email-1' }) };
    service = new AuthService(prisma as unknown as PrismaService, email as unknown as EmailService);
    process.env.EMAIL_PROVIDER_URL = 'https://mail.example.test/send';
    process.env.EMAIL_PROVIDER_API_KEY = 'test-api-key';
    process.env.PUBLIC_APP_URL = 'https://hrm.example.test';
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    if (previous.emailUrl === undefined) delete process.env.EMAIL_PROVIDER_URL; else process.env.EMAIL_PROVIDER_URL = previous.emailUrl;
    if (previous.emailKey === undefined) delete process.env.EMAIL_PROVIDER_API_KEY; else process.env.EMAIL_PROVIDER_API_KEY = previous.emailKey;
    if (previous.appUrl === undefined) delete process.env.PUBLIC_APP_URL; else process.env.PUBLIC_APP_URL = previous.appUrl;
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous.nodeEnv;
    jest.restoreAllMocks();
  });

  it('returns the same accepted response for unknown accounts without sending mail', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.requestPasswordReset('missing@example.test')).resolves.toEqual({ accepted: true });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('queues a one-time token while persisting only its hash', async () => {
    prisma.user.findUnique.mockResolvedValue(user);
    const tx = { $executeRaw: jest.fn(), auditLog: { create: jest.fn() } };
    prisma.$transaction.mockImplementation((work: (client: typeof tx) => Promise<unknown>) => work(tx));
    await expect(service.requestPasswordReset(' Jane@Example.Test ')).resolves.toEqual({ accepted: true });
    const message = email.enqueue.mock.calls[0][1] as { organizationId?: string; templateKey: string; idempotencyKey: string; data: { resetUrl: string } };
    const resetUrl = new URL(message.data.resetUrl);
    const token = new URLSearchParams(resetUrl.hash.slice(1)).get('token')!;
    expect(resetUrl.searchParams.has('token')).toBe(false);
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(message.templateKey).toBe('password_reset');
    expect(message.organizationId).toBe('org-1');
    expect(message.idempotencyKey).toMatch(/^password-reset:/);
    const insert = tx.$executeRaw.mock.calls[1][0] as { values: unknown[] };
    expect(insert.values).toContain(sha256(token));
    expect(insert.values).not.toContain(token);
  });

  it.each([
    ['one eligible organization', [{ organizationId: 'org-1' }], 'org-1'],
    ['multiple eligible organizations with potentially different senders', [{ organizationId: 'org-1' }, { organizationId: 'org-2' }], undefined],
    ['no eligible organization', [], undefined],
    ['only disabled or deleted organizations', [], undefined],
  ])('resolves the reset sender safely for %s', async (_caseName, memberships, expectedOrganizationId) => {
    prisma.user.findUnique.mockResolvedValue({ ...user, memberships });
    const tx = { $executeRaw: jest.fn(), auditLog: { create: jest.fn() } };
    prisma.$transaction.mockImplementation((work: (client: typeof tx) => Promise<unknown>) => work(tx));

    await expect(service.requestPasswordReset(user.email)).resolves.toEqual({ accepted: true });

    const query = prisma.user.findUnique.mock.calls[0][0];
    expect(query.select.memberships.where).toMatchObject({
      isActive: true,
      accountAccessStatus: 'ACTIVE',
      organization: { is: { status: 'ACTIVE', deletedAt: null } },
    });
    expect(email.enqueue.mock.calls[0][1].organizationId).toBe(expectedOrganizationId);
  });

  it('consumes a valid token, changes the password, and revokes sessions', async () => {
    const tx = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'reset-1', userId: user.id }]), $executeRaw: jest.fn(), user: { findFirst: jest.fn().mockResolvedValue({ id: user.id, email: user.email, firstName: 'Jane', lastName: 'Doe', memberships: [{ organizationId: 'org-1' }] }), update: jest.fn() }, session: { updateMany: jest.fn() }, auditLog: { create: jest.fn() } };
    prisma.$transaction.mockImplementation((work: (client: typeof tx) => Promise<unknown>) => work(tx));
    await expect(service.resetPassword('a'.repeat(64), 'a-long-secure-password', 'a-long-secure-password')).resolves.toEqual({ reset: true });
    expect(tx.$queryRaw.mock.calls[0][0].values).toContain(sha256('a'.repeat(64)));
    expect(tx.user.update.mock.calls[0][0].data.passwordHash).not.toBe('a-long-secure-password');
    expect(verifyPassword('a-long-secure-password', tx.user.update.mock.calls[0][0].data.passwordHash)).toBe(true);
    expect(tx.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: user.id, revokedAt: null } }));
    expect(email.enqueue).toHaveBeenCalledWith(tx, expect.objectContaining({ organizationId: 'org-1', templateKey: 'password_reset_confirmation' }));
    expect(tx.user.findFirst.mock.calls[0][0].select.memberships.where).toMatchObject({ isActive: true, accountAccessStatus: 'ACTIVE', organization: { is: { status: 'ACTIVE', deletedAt: null } } });
  });

  it('rejects reused, missing, and expired tokens without changing a password', async () => {
    const tx = { $queryRaw: jest.fn().mockResolvedValue([]), $executeRaw: jest.fn(), user: { findFirst: jest.fn(), update: jest.fn() }, session: { updateMany: jest.fn() }, auditLog: { create: jest.fn() } };
    prisma.$transaction.mockImplementation((work: (client: typeof tx) => Promise<unknown>) => work(tx));
    await expect(service.resetPassword('b'.repeat(64), 'a-long-secure-password', 'a-long-secure-password')).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.$queryRaw.mock.calls[0][0].sql).toContain('"expiresAt" > NOW()');
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('rejects short or mismatched passwords before touching reset tokens', async () => {
    await expect(service.resetPassword('c'.repeat(64), 'short', 'short')).rejects.toThrow('PASSWORD_TOO_SHORT');
    await expect(service.resetPassword('c'.repeat(64), 'a-long-secure-password', 'a-different-password')).rejects.toThrow('PASSWORDS_DO_NOT_MATCH');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
