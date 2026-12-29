import { createPlatformAdmin } from './create-platform-admin';

function setup() {
  const tx = {
    user: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'admin-id' }) },
    role: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'role-id' }) },
    permission: { upsert: jest.fn().mockImplementation(({ where }) => Promise.resolve({ id: `permission-${where.key}` })) },
    rolePermission: { createMany: jest.fn().mockResolvedValue({}) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  return { tx, prisma: { $transaction: jest.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)) } as never };
}

const password = 'a-long-enough-password';

describe('createPlatformAdmin', () => {
  it('creates a verified platform administrator without storing or logging the password', async () => {
    const { tx, prisma } = setup();
    await expect(createPlatformAdmin(prisma, { email: ' Owner@Example.test ', password })).resolves.toBe('owner@example.test');
    const data = tx.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ email: 'owner@example.test', platformRoleId: 'role-id', isActive: true, emailVerified: true });
    expect(data.passwordHash).not.toContain(password);
    expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain(password);
  });

  it('refuses when a platform administrator already exists', async () => {
    const { tx, prisma } = setup();
    tx.user.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(createPlatformAdmin(prisma, { email: 'owner@example.test', password })).rejects.toThrow('already exists');
    expect(tx.user.create).not.toHaveBeenCalled();
  });

  it('rejects a short password and an invalid email', async () => {
    const { prisma } = setup();
    await expect(createPlatformAdmin(prisma, { email: 'owner@example.test', password: 'short' })).rejects.toThrow('16');
    await expect(createPlatformAdmin(prisma, { email: 'owner', password })).rejects.toThrow('valid email');
  });
});
