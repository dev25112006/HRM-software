import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { signJwt } from './crypto';
import * as crypto from './crypto';

const JWT_SECRET = 'test-secret';

describe('AuthController (e2e)', () => {
  let app: INestApplication;
  let prisma: any;

  const baseUser = {
    id: 'user-1',
    email: 'jane@example.com',
    passwordHash: 'hashed',
    firstName: 'Jane',
    lastName: 'Doe',
    isActive: true,
  };
  const org = { id: 'org-1', name: 'Acme Corp', slug: 'acme', status: 'ACTIVE' };
  const membership = {
    id: 'mem-1',
    userId: 'user-1',
    organizationId: 'org-1',
    isActive: true,
    role: { id: 'role-1', key: 'admin', scope: 'ORGANIZATION', permissions: [{ permission: { key: 'employees.view' } }] },
    organization: org,
  };

  beforeEach(async () => {
    process.env.JWT_SECRET = JWT_SECRET;
    prisma = {
      user: { findUnique: jest.fn() },
      organizationMembership: { findFirst: jest.fn() },
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue(null) },
      session: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      $transaction: jest.fn(async (callback: (tx: any) => unknown) => callback(prisma)),
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma.user.findUnique.mockResolvedValue(baseUser);
    prisma.organizationMembership.findFirst.mockResolvedValue(membership);
    prisma.session.findFirst.mockResolvedValue({ id: 'session-1' });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [AuthService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  function bearerToken(): string {
    return signJwt(
      { sub: 'user-1', email: 'jane@example.com', orgId: 'org-1', role: 'admin', permissions: ['employees.view'], sid: 'session-1' },
      JWT_SECRET,
      60,
    );
  }

  describe('GET /auth/me (protected)', () => {
    it('returns 401 when no access token is provided', () => {
      return request(app.getHttpServer()).get('/auth/me').expect(401);
    });

    it('returns 401 for an invalid token', () => {
      return request(app.getHttpServer())
        .get('/auth/me')
        .set('Cookie', ['access_token=not-a-valid-token'])
        .expect(401);
    });

    it('returns the user, organization and permissions for a valid token', () => {
      return request(app.getHttpServer())
        .get('/auth/me')
        .set('Cookie', [`access_token=${encodeURIComponent(bearerToken())}`])
        .expect(200)
        .then((res) => {
          expect(res.body.user.email).toBe(baseUser.email);
          expect(res.body.organization.id).toBe(org.id);
          expect(res.body.role).toBe('admin');
          expect(res.body.permissions).toEqual(['employees.view']);
        });
    });

    it('rejects /me when the token session has been revoked', async () => {
      prisma.session.findFirst.mockResolvedValueOnce(null);
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Cookie', [`access_token=${encodeURIComponent(bearerToken())}`])
        .expect(401);
    });

    it('rejects a signed legacy token without a session id', async () => {
      const sessionlessToken = signJwt(
        { sub: 'user-1', email: 'jane@example.com', orgId: 'org-1', role: 'admin', permissions: ['employees.view'] },
        JWT_SECRET,
        60,
      );
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Cookie', [`access_token=${encodeURIComponent(sessionlessToken)}`])
        .expect(401);
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('POST /auth/login validation', () => {
    it('rejects a request missing the password', () => {
      return request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'jane@example.com' })
        .expect(400);
    });

    it('rejects an invalid email', () => {
      return request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'not-an-email', password: 'secret' })
        .expect(400);
    });

    it('rejects a non-string password before calling authentication', async () => {
      const login = jest.spyOn(app.get(AuthService), 'login');
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'jane@example.com', password: { value: 'not-a-password' } })
        .expect(400);
      expect(login).not.toHaveBeenCalled();
    });

    it('rejects oversized passwords before password hashing', async () => {
      const auth = app.get(AuthService);
      const login = jest.spyOn(auth, 'login');
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'jane@example.com', password: 'x'.repeat(1025) })
        .expect(400);
      expect(login).not.toHaveBeenCalled();

      const reset = jest.spyOn(auth, 'resetPassword');
      await request(app.getHttpServer())
        .post('/auth/password/reset')
        .send({ token: 'a'.repeat(64), password: 'x'.repeat(1025), confirmPassword: 'x'.repeat(1025) })
        .expect(400);
      expect(reset).not.toHaveBeenCalled();
    });
  });

  describe('POST /auth/login Remember Me cookie persistence', () => {
    beforeEach(() => {
      jest.spyOn(app.get(AuthService), 'login').mockResolvedValue({
        accessToken: 'access-test-token', refreshToken: 'refresh-test-token',
        user: { id: 'user-1', email: 'jane@example.com', firstName: 'Jane', lastName: 'Doe' },
        organization: org, role: 'org_admin', permissions: [], mustChangePassword: false, sessionId: 'session-1',
      });
    });

    it('defaults to session cookies when Remember Me is omitted', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/login').send({ email: 'jane@example.com', password: 'test-password' }).expect(201);
      const cookies = (response.headers['set-cookie'] ?? []) as string[];
      const last = (name: string) => cookies.filter((cookie) => cookie.startsWith(`${name}=`)).at(-1)!;
      expect(last('access_token')).not.toContain('Max-Age=');
      expect(last('refresh_token')).not.toContain('Max-Age=');
      expect(last('remember_me')).toContain('remember_me=0;');
      expect(last('remember_me')).not.toContain('Max-Age=');
    });

    it('sets the documented 15-minute access and rolling 7-day refresh persistence when selected', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/login').send({ email: 'jane@example.com', password: 'test-password', rememberMe: true }).expect(201);
      const cookies = (response.headers['set-cookie'] ?? []) as string[];
      const last = (name: string) => cookies.filter((cookie) => cookie.startsWith(`${name}=`)).at(-1)!;
      expect(last('access_token')).toContain('Max-Age=900');
      expect(last('refresh_token')).toContain('Max-Age=604800');
      expect(last('remember_me')).toContain('remember_me=1;');
      expect(last('remember_me')).toContain('Max-Age=604800');
    });
  });

  describe('POST /auth/refresh Remember Me persistence', () => {
    beforeEach(() => {
      jest.spyOn(app.get(AuthService), 'refresh').mockResolvedValue({ accessToken: 'rotated-access', refreshToken: 'rotated-refresh' });
    });

    it('keeps rotated cookies session-only for a non-remembered login', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/refresh').set('Cookie', ['refresh_token=old-refresh', 'remember_me=0']).expect(201);
      const cookies = (response.headers['set-cookie'] ?? []) as string[];
      expect(cookies.find((cookie) => cookie.startsWith('access_token=rotated-access'))).not.toContain('Max-Age=');
      expect(cookies.find((cookie) => cookie.startsWith('refresh_token=rotated-refresh'))).not.toContain('Max-Age=');
    });

    it('keeps rotated cookies persistent for a remembered login', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/refresh').set('Cookie', ['refresh_token=old-refresh', 'remember_me=1']).expect(201);
      const cookies = (response.headers['set-cookie'] ?? []) as string[];
      expect(cookies.find((cookie) => cookie.startsWith('access_token=rotated-access'))).toContain('Max-Age=900');
      expect(cookies.find((cookie) => cookie.startsWith('refresh_token=rotated-refresh'))).toContain('Max-Age=604800');
    });
  });

  describe('unauthenticated sensitive-operation rate limits', () => {
    it('counts successful password-reset requests instead of only checking an empty counter', async () => {
      const requestReset = jest.spyOn(app.get(AuthService), 'requestPasswordReset').mockResolvedValue({ accepted: true });
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await request(app.getHttpServer()).post('/auth/password/forgot').send({ email: 'jane@example.com' }).expect(201);
      }
      await request(app.getHttpServer()).post('/auth/password/forgot').send({ email: 'jane@example.com' }).expect(429);
      expect(requestReset).toHaveBeenCalledTimes(10);
    });

    it('counts password-reset completions and invite activations', async () => {
      const auth = app.get(AuthService);
      const resetPassword = jest.spyOn(auth, 'resetPassword').mockResolvedValue({ reset: true });
      const activate = jest.spyOn(auth, 'activateOrganizationInvite').mockResolvedValue({
        activated: true,
        accessToken: 'access',
        refreshToken: 'refresh',
        user: { id: 'user-1', email: 'member@example.test', firstName: 'Member', lastName: 'User' },
        organization: { id: 'org-1', name: 'Acme', slug: 'acme' },
        role: 'employee',
        permissions: ['employees.self.view'],
        mustChangePassword: false,
        sessionId: 'session-1',
      } as never);
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await request(app.getHttpServer()).post('/auth/password/reset').send({ token: 'a'.repeat(64), password: 'a'.repeat(12), confirmPassword: 'a'.repeat(12) }).expect(201);
      }
      await request(app.getHttpServer()).post('/auth/password/reset').send({ token: 'a'.repeat(64), password: 'a'.repeat(12), confirmPassword: 'a'.repeat(12) }).expect(429);
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await request(app.getHttpServer()).post('/auth/activate').send({ token: 'b'.repeat(32), password: 'b'.repeat(12) }).expect(201);
      }
      await request(app.getHttpServer()).post('/auth/activate').send({ token: 'b'.repeat(32), password: 'b'.repeat(12) }).expect(429);
      expect(resetPassword).toHaveBeenCalledTimes(10);
      expect(activate).toHaveBeenCalledTimes(10);
    });

  it('sets HttpOnly auth cookies and returns an authenticated activation response', async () => {
    const auth = app.get(AuthService);
    jest.spyOn(auth, 'activateOrganizationInvite').mockResolvedValue({
      activated: true,
      accessToken: 'access-secret-test-value',
      refreshToken: 'refresh-secret-test-value',
      user: { id: 'user-1', email: 'member@example.test', firstName: 'Member', lastName: 'User' },
      organization: org,
      role: 'employee',
      permissions: ['employees.self.view'],
      mustChangePassword: false,
      sessionId: 'session-1',
    } as never);

    const response = await request(app.getHttpServer())
      .post('/auth/activate')
      .send({ token: 'b'.repeat(32), password: 'a-secure-password', confirmPassword: 'a-secure-password' })
      .expect(201);

    const cookies = (response.headers['set-cookie'] ?? []) as string[];
    expect(cookies.some((cookie) => cookie.startsWith('access_token=') && cookie.includes('HttpOnly') && cookie.includes('SameSite=Lax'))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith('refresh_token=') && cookie.includes('Path=/auth'))).toBe(true);
    expect(response.body).toMatchObject({ activated: true, role: 'employee', organization: { id: 'org-1' } });
    expect(JSON.stringify(response.body)).not.toContain('access-secret-test-value');
    expect(JSON.stringify(response.body)).not.toContain('refresh-secret-test-value');
  });
  });

  it('does not allow customer self-registration', () => {
    return request(app.getHttpServer()).post('/auth/register').send({ email: 'owner@example.com' }).expect(410);
  });

  describe('POST /auth/demo-login', () => {
    it('rejects role identifiers outside the allowlist', () => {
      return request(app.getHttpServer())
        .post('/auth/demo-login')
        .send({ role: 'customer_admin' })
        .expect(400);
    });

    it('rate limits demo login requests', async () => {
      const previousMode = process.env.DEMO_MODE_ENABLED;
      process.env.DEMO_MODE_ENABLED = 'false';
      try {
        for (let attempt = 0; attempt < 10; attempt += 1) {
          await request(app.getHttpServer())
            .post('/auth/demo-login')
            .send({ role: 'employee' })
            .expect(503);
        }

        await request(app.getHttpServer())
          .post('/auth/demo-login')
          .send({ role: 'employee' })
          .expect(429);
      } finally {
        if (previousMode === undefined) {
          delete process.env.DEMO_MODE_ENABLED;
        } else {
          process.env.DEMO_MODE_ENABLED = previousMode;
        }
      }
    });
  });

  it('rejects login with invalid credentials', async () => {
    // user exists but password verification fails
    jest.spyOn(crypto, 'verifyPassword').mockReturnValue(false);
    try {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'jane@example.com', password: 'wrong' })
        .expect(401);
      expect(prisma.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({
        action: 'auth.login.failed', entityType: 'AuthenticationAttempt',
        newValues: { reason: 'credentials_or_account_state' },
      }) });
      expect(JSON.stringify(prisma.auditLog.create.mock.calls)).not.toContain('wrong');
      expect(JSON.stringify(prisma.auditLog.create.mock.calls)).not.toContain('jane@example.com');
    } finally {
      jest.restoreAllMocks();
    }
  });
  describe('POST /auth/logout', () => {
    it('clears auth cookies with matching options', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', ['refresh_token=abc'])
        .expect(201);

      const cookies = (res.headers['set-cookie'] ?? []) as string[];
      expect(
        cookies.some(
          (cookie) =>
            cookie.startsWith('access_token=;') &&
            cookie.includes('Path=/') &&
            cookie.includes('HttpOnly') &&
            cookie.includes('SameSite=Lax'),
        ),
      ).toBe(true);
      expect(
        cookies.some(
          (cookie) =>
            cookie.startsWith('refresh_token=;') &&
            cookie.includes('Path=/auth') &&
            cookie.includes('HttpOnly') &&
            cookie.includes('SameSite=Lax'),
        ),
      ).toBe(true);
    });

    it('passes the access session id to logout so concurrent refresh rotation cannot preserve a session', async () => {
      const accessToken = signJwt(
        { sub: 'user-1', email: 'jane@example.com', orgId: 'org-1', role: 'admin', permissions: [], sid: 'session-1' },
        JWT_SECRET,
        60,
      );
      const res = await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', [`access_token=${encodeURIComponent(accessToken)}`, 'refresh_token=old-refresh-token'])
        .expect(201);

      expect(prisma.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'session-1', userId: 'user-1', revokedAt: null } }));
      expect(res.headers['set-cookie']).toEqual(expect.arrayContaining([expect.stringContaining('access_token=;'), expect.stringContaining('refresh_token=;')]));
    });
  });

  describe('production cookie settings', () => {
    it('sets host-only HttpOnly Secure SameSite=None cookies and never returns session tokens in JSON', async () => {
      const previousNodeEnv = process.env.NODE_ENV;
      const previousSameSite = process.env.AUTH_COOKIE_SAME_SITE;
      process.env.NODE_ENV = 'production';
      process.env.AUTH_COOKIE_SAME_SITE = 'none';
      const auth = app.get(AuthService);
      jest.spyOn(auth, 'login').mockResolvedValue({
        accessToken: 'access-secret-test-value', refreshToken: 'refresh-secret-test-value',
        user: { id: 'user-1', email: 'jane@example.com', firstName: 'Jane', lastName: 'Doe' },
        organization: org, role: 'org_admin', permissions: [], mustChangePassword: false, sessionId: 'session-1',
      });
      try {
        const response = await request(app.getHttpServer()).post('/auth/login').send({ email: 'jane@example.com', password: 'test-password', rememberMe: true }).expect(201);
        expect(auth.login).toHaveBeenCalledWith('jane@example.com', 'test-password', expect.objectContaining({ ipAddress: expect.any(String) }));
        const cookies = (response.headers['set-cookie'] ?? []) as string[];
        for (const name of ['access_token=', 'refresh_token=', 'remember_me=']) {
          const cookie = cookies.filter((value) => value.startsWith(name)).at(-1);
          expect(cookie).toBeDefined();
          expect(cookie).toContain('HttpOnly');
          expect(cookie).toContain('Secure');
          expect(cookie).toContain('SameSite=None');
        }
        expect(cookies.every((cookie) => !cookie.includes('Domain='))).toBe(true);
        expect(JSON.stringify(response.body)).not.toContain('access-secret-test-value');
        expect(JSON.stringify(response.body)).not.toContain('refresh-secret-test-value');
      } finally {
        jest.restoreAllMocks();
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
        if (previousSameSite === undefined) delete process.env.AUTH_COOKIE_SAME_SITE;
        else process.env.AUTH_COOKIE_SAME_SITE = previousSameSite;
      }
    });
  });

  describe('POST /auth/login rate limiting', () => {
    it('returns 429 after too many attempts from one IP', async () => {
      for (let i = 0; i < 10; i += 1) {
        await request(app.getHttpServer())
          .post('/auth/login')
          .send({ email: 'jane@example.com', password: 'wrong' });
      }

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'jane@example.com', password: 'wrong' })
        .expect(429);
    });

    it('does not count successful authentication and clears prior failed attempts', async () => {
      const controller = app.get(AuthController) as unknown as { attempts: Map<string, { count: number; resetAt: number }> };
      controller.attempts.set('login:127.0.0.1:jane@example.com', { count: 9, resetAt: Date.now() + 60_000 });
      jest.spyOn(app.get(AuthService), 'login').mockResolvedValue({
        user: { id: 'user-1', email: 'jane@example.com', firstName: 'Jane', lastName: 'Doe' },
        organization: org,
        role: 'admin',
        permissions: ['employees.view'],
        mustChangePassword: false,
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      } as never);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'jane@example.com', password: 'correct' })
        .expect(201);
      expect(controller.attempts.has('login:127.0.0.1:jane@example.com')).toBe(false);
    });

    it('clears only the caller loopback IP login bucket for an Enterprise Demo 2 identity in local demo development', async () => {
      const controller = app.get(AuthController) as unknown as { attempts: Map<string, unknown>; clearLocalDemoLoginLockout: (dto: { email: string }, req: unknown) => { cleared: boolean } };
      const oldNodeEnv = process.env.NODE_ENV; const oldSeedFlag = process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED; const oldDatabase = process.env.DATABASE_URL;
      process.env.NODE_ENV = 'development'; process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED = 'YES'; process.env.DATABASE_URL = 'postgresql://localhost:15432/hrm_demo_subscriptions';
      try {
        controller.attempts.set('login:127.0.0.1:enterprise2-admin@peoplepilot.local', { count: 10 });
        controller.attempts.set('login:192.0.2.9:enterprise2-admin@peoplepilot.local', { count: 10 });
        const result = controller.clearLocalDemoLoginLockout({ email: 'ENTERPRISE2-ADMIN@PEOPLEPILOT.LOCAL' }, { ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } });
        expect(result.cleared).toBe(true);
        expect(controller.attempts.has('login:127.0.0.1:enterprise2-admin@peoplepilot.local')).toBe(false);
        expect(controller.attempts.has('login:192.0.2.9:enterprise2-admin@peoplepilot.local')).toBe(true);
      } finally {
        if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
        if (oldSeedFlag === undefined) delete process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED; else process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED = oldSeedFlag;
        if (oldDatabase === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldDatabase;
      }
    });
  });

});
