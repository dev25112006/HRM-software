import { randomBytes } from 'node:crypto';
import { bootstrapPlatformAdmin } from './bootstrap-platform-admin';
import { hashBootstrapSecret, PLATFORM_BOOTSTRAP_MARKER } from './staging-safety';
import { makeStagingTestEnvironment } from './staging-test-config';

const permissionKeys = [
  'platform.tenants.view', 'platform.tenants.manage', 'platform.plans.manage',
  'platform.users.view', 'platform.users.manage', 'platform.documents.view',
];
let cleanupTestEnvironment: (() => void) | undefined;

function setup() {
  const tx = {
    platformSetting: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
    user: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'admin-id' }) },
    organization: { findFirst: jest.fn().mockResolvedValue(null) },
    role: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'role-id' }) },
    permission: { upsert: jest.fn().mockImplementation(({ where }) => Promise.resolve({ id: `permission-${where.key}`, key: where.key })) },
    rolePermission: { createMany: jest.fn().mockResolvedValue({ count: permissionKeys.length }) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = { $transaction: jest.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)) };
  const secret = randomBytes(48).toString('base64url');
  const password = randomBytes(36).toString('base64url');
  const staging = makeStagingTestEnvironment();
  cleanupTestEnvironment = staging.cleanup;
  const env = {
    ...staging.env,
    STAGING_ADMIN_BOOTSTRAP_SECRET: secret, STAGING_ADMIN_BOOTSTRAP_SECRET_SHA256: hashBootstrapSecret(secret),
    STAGING_ADMIN_EMAIL: 'owner@example.test', STAGING_ADMIN_PASSWORD: password,
  };
  return { tx, prisma, env };
}

describe('staging Platform Super Admin bootstrap', () => {
  afterEach(() => cleanupTestEnvironment?.());
  it('creates a platform-scoped user with only the approved platform permissions and consumes the marker', async () => {
    const { tx, prisma, env } = setup();
    await expect(bootstrapPlatformAdmin(prisma as never, env)).resolves.toBe('owner@example.test');
    expect(tx.role.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ scope: 'PLATFORM', organizationId: null, key: 'platform_admin' }) }));
    expect(tx.permission.upsert).toHaveBeenCalledTimes(permissionKeys.length);
    expect(tx.rolePermission.createMany).toHaveBeenCalledWith({
      data: permissionKeys.map((key) => ({ roleId: 'role-id', permissionId: `permission-${key}` })),
    });
    expect(tx.platformSetting.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ key: PLATFORM_BOOTSTRAP_MARKER }) }));
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
      maxWait: 10000,
      timeout: 30000,
    });
    expect(tx.user.create.mock.calls[0][0].data.passwordHash).not.toBe(env.STAGING_ADMIN_PASSWORD);
    expect(env.STAGING_ADMIN_PASSWORD).toBeUndefined();
    expect(env.STAGING_ADMIN_BOOTSTRAP_SECRET).toBeUndefined();
  });

  it('refuses to modify an existing platform identity', async () => {
    const { tx, prisma, env } = setup();
    tx.user.findFirst.mockResolvedValue({ id: 'existing-platform-user' });
    await expect(bootstrapPlatformAdmin(prisma as never, env)).rejects.toThrow('A platform account already exists');
    expect(tx.role.create).not.toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled();
  });

  it('refuses replay when the one-time marker already exists', async () => {
    const { tx, prisma, env } = setup();
    tx.platformSetting.findUnique.mockResolvedValue({ key: PLATFORM_BOOTSTRAP_MARKER });
    await expect(bootstrapPlatformAdmin(prisma as never, env)).rejects.toThrow('already been consumed');
    expect(tx.permission.upsert).not.toHaveBeenCalled();
    expect(tx.role.create).not.toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled();
  });
});
