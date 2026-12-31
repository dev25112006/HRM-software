import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { JwtPayload } from './crypto';

const DEMO_EMAILS = {
  platform_admin: 'platform-demo@example.test',
  org_admin: 'org-admin-demo@example.test',
  hr_manager: 'hr-demo@example.test',
  employee: 'employee-demo@example.test',
} as const;

describe('AuthService demo login', () => {
  let service: AuthService;
  let prisma: {
    user: { findUnique: jest.Mock; updateMany: jest.Mock };
    session: { create: jest.Mock; updateMany: jest.Mock };
    auditLog: { create: jest.Mock };
    $transaction: jest.Mock;
  };
  const originalEnvironment = {
    mode: process.env.DEMO_MODE_ENABLED,
    productionMode: process.env.DEMO_MODE_ALLOW_PRODUCTION,
    nodeEnv: process.env.NODE_ENV,
  };

  beforeEach(() => {
    process.env.JWT_SECRET = 'demo-test-secret-with-at-least-32-characters';
    process.env.NODE_ENV = 'test';
    process.env.DEMO_MODE_ENABLED = 'true';
    delete process.env.DEMO_MODE_ALLOW_PRODUCTION;
    for (const [role, email] of Object.entries(DEMO_EMAILS)) {
      process.env[`DEMO_${role.toUpperCase()}_EMAIL`] = email;
    }

    prisma = {
      user: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(async (callback: (tx: any) => any) => callback(prisma)),
      session: {
        create: jest.fn().mockResolvedValue({ id: 'session-id' }),
        findFirst: jest.fn().mockResolvedValue({ id: 'session-id', userId: 'user-id', organizationId: 'org-id' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    service = new AuthService(prisma as unknown as PrismaService);
  });

  afterAll(() => {
    process.env.DEMO_MODE_ENABLED = originalEnvironment.mode;
    process.env.DEMO_MODE_ALLOW_PRODUCTION = originalEnvironment.productionMode;
    process.env.NODE_ENV = originalEnvironment.nodeEnv;
    for (const role of Object.keys(DEMO_EMAILS)) {
      delete process.env[`DEMO_${role.toUpperCase()}_EMAIL`];
    }
  });

  function configuredAccount(role: keyof typeof DEMO_EMAILS) {
    const email = DEMO_EMAILS[role];
    const baseUser = {
      id: `${role}-user`,
      email,
      firstName: 'Demo',
      lastName: role,
      isActive: true,
      deletedAt: null,
      platformRoleId: null,
      platformRole: null,
      memberships: [],
    };

    if (role === 'platform_admin') {
      return {
        ...baseUser,
        platformRoleId: 'platform-role-id',
        platformRole: {
          key: 'platform_admin',
          scope: 'PLATFORM',
          permissions: [
            { permission: { key: 'platform.tenants.view' } },
            { permission: { key: 'platform.plans.manage' } },
          ],
        },
      };
    }

    return {
      ...baseUser,
      memberships: [
        {
          organizationId: 'demo-org-id',
          isActive: true,
          organization: {
            id: 'demo-org-id',
            name: 'HRM Demo Organization',
            slug: 'hrm-demo',
            status: 'ACTIVE',
          },
          role: {
            key: role,
            scope: 'ORGANIZATION',
            permissions: [{ permission: { key: 'employees.view' } }],
          },
        },
      ],
    };
  }

  it('rejects every allowlisted role when demo mode is disabled', async () => {
    process.env.DEMO_MODE_ENABLED = 'false';

    for (const role of Object.keys(DEMO_EMAILS)) {
      await expect(
        service.demoLogin(role, {}),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    }

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it.each(Object.keys(DEMO_EMAILS) as Array<keyof typeof DEMO_EMAILS>)(
    'issues the normal session for %s',
    async (role) => {
      prisma.user.findUnique.mockResolvedValue(configuredAccount(role));

      const result = await service.demoLogin(role, {
        ipAddress: '127.0.0.1',
        userAgent: 'demo-test',
      });
      const payload = service.verifyAccessToken(result.accessToken) as JwtPayload;

      expect(result.user.email).toBe(DEMO_EMAILS[role]);
      expect(result.role).toBe(role);
      expect(result.refreshToken).toBeTruthy();
      expect(payload.sub).toBe(`${role}-user`);
      expect(prisma.session.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: `${role}-user`,
            organizationId: role === 'platform_admin' ? null : 'demo-org-id',
          }),
        }),
      );
      if (role === 'platform_admin') {
        expect(payload.orgId).toBeNull();
        expect(result.organization).toBeNull();
        expect(result.permissions).toEqual(['platform.tenants.view', 'platform.plans.manage']);
        expect(payload.permissions).toEqual(['platform.tenants.view', 'platform.plans.manage']);
      } else {
        expect(payload.orgId).toBe('demo-org-id');
        expect(result.organization?.slug).toBe('hrm-demo');
      }
    },
  );

  it('rejects role keys outside the fixed allowlist', async () => {
    await expect(service.demoLogin('customer_admin', {})).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects inactive configured accounts', async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...configuredAccount('employee'),
      isActive: false,
    });

    await expect(service.demoLogin('employee', {})).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it('rejects an account whose actual role differs from the requested role', async () => {
    prisma.user.findUnique.mockResolvedValue(configuredAccount('employee'));

    await expect(service.demoLogin('hr_manager', {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it('revokes the previous browser session after switching demo roles', async () => {
    prisma.user.findUnique.mockResolvedValue(configuredAccount('employee'));

    await service.demoLogin('employee', { previousRefreshToken: 'previous-token' });

    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'session-id',
        userId: 'user-id',
        refreshTokenHash: expect.any(String),
        revokedAt: null,
      },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('keeps demo login disabled in production without the second opt-in', async () => {
    process.env.NODE_ENV = 'production';
    prisma.user.findUnique.mockResolvedValue(configuredAccount('platform_admin'));

    await expect(
      service.demoLogin('platform_admin', {}),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
