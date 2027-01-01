import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, RoleScope } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { createOtpAuthUri, createTotpSecret, decryptTotpSecret, encryptTotpSecret, recoveryCode, recoveryCodeHash, verifyTotp } from './mfa-crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { getSubscriptionLifecycle } from './subscription-lifecycle';
import {
  verifyPassword,
  hashPassword,
  signJwt,
  verifyJwt,
  randomToken,
  randomTokenBase64Url,
  sha256,
  JwtPayload,
} from './crypto';

const ACCESS_TTL = 15 * 60;
const REFRESH_TTL = 7 * 24 * 60 * 60;
const DEMO_ORGANIZATION_SLUG = 'hrm-demo';

const DEMO_ROLE_EMAIL_ENV: Record<string, string> = {
  platform_admin: 'DEMO_PLATFORM_ADMIN_EMAIL',
  org_admin: 'DEMO_ORG_ADMIN_EMAIL',
  hr_manager: 'DEMO_HR_MANAGER_EMAIL',
  employee: 'DEMO_EMPLOYEE_EMAIL',
};
// Keep missing-account login failures on the same expensive password-hash
// path as ordinary failures so email existence is harder to infer by timing.
const DUMMY_PASSWORD_HASH = hashPassword(randomToken(32));

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(private readonly prisma: PrismaService, @Optional() private readonly email?: EmailService) {}

  async requestPasswordReset(email: string, meta: { ipAddress?: string; userAgent?: string } = {}) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email: normalizedEmail }, select: { id: true, email: true, isActive: true, deletedAt: true, passwordHash: true, memberships: { where: { isActive: true, accountAccessStatus: 'ACTIVE', organization: { is: { status: 'ACTIVE', deletedAt: null } } }, select: { organizationId: true }, take: 2 } } });
    if (!user || !user.isActive || user.deletedAt || !user.passwordHash) {
      return { accepted: true };
    }

    const rawToken = randomToken(32);
    const tokenHash = sha256(rawToken);
    const tokenId = randomUUID();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`UPDATE "PasswordResetToken" SET "usedAt" = NOW() WHERE "userId" = ${user.id} AND "usedAt" IS NULL`);
      await tx.$executeRaw(Prisma.sql`INSERT INTO "PasswordResetToken" ("id", "userId", "tokenHash", "expiresAt") VALUES (${tokenId}, ${user.id}, ${tokenHash}, ${expiresAt})`);
      await tx.auditLog.create({ data: { userId: user.id, action: 'auth.password_reset.requested', entityType: 'User', entityId: user.id, ipAddress: meta.ipAddress, userAgent: meta.userAgent } });
      if (this.email) {
        const resetUrl = `${this.appUrl('/reset-password')}#token=${encodeURIComponent(rawToken)}`;
        const organizationId = user.memberships?.length === 1 ? user.memberships[0]!.organizationId : undefined;
        try {
          await this.email.enqueue(tx, { organizationId, recipient: user.email, category: 'ACCOUNT_ACCESS', templateKey: 'password_reset', idempotencyKey: `password-reset:${tokenId}`, data: { employeeName: user.email, loginEmail: user.email, resetUrl } });
        } catch (error) {
          const code = error && typeof error === 'object' && 'response' in error && (error as { response?: { code?: string } }).response?.code
            ? (error as { response: { code: string } }).response.code : 'EMAIL_DISPATCH_BLOCKED';
          this.logger.warn(JSON.stringify({ event: 'auth.password_reset.email_blocked', organizationId: organizationId ?? null, code }));
        }
      }
    });
    return { accepted: true };
  }

  private appUrl(path: string) {
    const base = process.env.APP_URL?.trim() || process.env.PUBLIC_APP_URL?.trim() || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000');
    if (!base) throw new ServiceUnavailableException('APP_URL is not configured');
    const parsed = new URL(base);
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw new ServiceUnavailableException('APP_URL must use HTTPS in production');
    return new URL(path, parsed).toString();
  }

  async resetPassword(token: string, password: string, confirmPassword: string, meta: { ipAddress?: string; userAgent?: string } = {}) {
    if (password.length < 12) throw new BadRequestException('PASSWORD_TOO_SHORT');
    if (password !== confirmPassword) throw new BadRequestException('PASSWORDS_DO_NOT_MATCH');
    if (!/^[a-f0-9]{64}$/i.test(token)) throw new BadRequestException('RESET_TOKEN_INVALID_OR_EXPIRED');
    const tokenHash = sha256(token);
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; userId: string }>>(Prisma.sql`UPDATE "PasswordResetToken" SET "usedAt" = NOW() WHERE "tokenHash" = ${tokenHash} AND "usedAt" IS NULL AND "expiresAt" > NOW() RETURNING "id", "userId"`);
      const reset = rows[0];
      if (!reset) throw new BadRequestException('RESET_TOKEN_INVALID_OR_EXPIRED');
      const activeUser = await tx.user.findFirst({ where: { id: reset.userId, isActive: true, deletedAt: null }, select: { id: true, email: true, firstName: true, lastName: true, memberships: { where: { isActive: true, accountAccessStatus: 'ACTIVE', organization: { is: { status: 'ACTIVE', deletedAt: null } } }, select: { organizationId: true }, take: 2 } } });
      if (!activeUser) throw new BadRequestException('RESET_TOKEN_INVALID_OR_EXPIRED');
      await tx.user.update({ where: { id: reset.userId }, data: { passwordHash: hashPassword(password) } });
      await tx.session.updateMany({ where: { userId: reset.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.$executeRaw(Prisma.sql`UPDATE "PasswordResetToken" SET "usedAt" = NOW() WHERE "userId" = ${reset.userId} AND "usedAt" IS NULL`);
      await tx.auditLog.create({ data: { userId: reset.userId, action: 'auth.password_reset.completed', entityType: 'User', entityId: reset.userId, ipAddress: meta.ipAddress, userAgent: meta.userAgent } });
      if (this.email) {
        const organizationId = activeUser.memberships?.length === 1 ? activeUser.memberships[0]!.organizationId : undefined;
        await this.email.enqueue(tx, { organizationId, recipient: activeUser.email, category: 'ACCOUNT_ACCESS', templateKey: 'password_reset_confirmation', idempotencyKey: `password-reset-confirmed:${reset.id}`, data: { employeeName: `${activeUser.firstName} ${activeUser.lastName}`, loginEmail: activeUser.email } });
      }
    });
    return { reset: true };
  }

  private get jwtSecret(): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET environment variable is not set');
    return secret;
  }

  async validateCredentials(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        platformRole: {
          include: { permissions: { include: { permission: true } } },
        },
        memberships: { where: { isActive: true } },
      },
    });
    if (!user || !user.passwordHash || !user.isActive || user.deletedAt) {
      verifyPassword(password, DUMMY_PASSWORD_HASH);
      throw new UnauthorizedException('Invalid credentials');
    }
    const legacyHash = /^[a-f0-9]{64}$/i.test(user.passwordHash);
    const usesScryptHash = /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/i.test(user.passwordHash);
    const passwordMatches = verifyPassword(password, user.passwordHash);
    if (!usesScryptHash) verifyPassword(password, DUMMY_PASSWORD_HASH);
    if (!passwordMatches) throw new UnauthorizedException('Invalid credentials');
    if (user.mustChangePassword && (!user.temporaryPasswordExpiresAt || user.temporaryPasswordExpiresAt <= new Date())) throw new UnauthorizedException('TEMPORARY_CREDENTIAL_EXPIRED');
    // Upgrade legacy unsalted SHA-256 password hashes after a successful login.
    if (legacyHash) {
      await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: hashPassword(password) } });
    }
    return user;
  }

  private async activeMembership(userId: string, organizationId?: string) {
    const where: any = { userId, isActive: true, accountAccessStatus: 'ACTIVE' };
    if (organizationId) {
      where.organizationId = organizationId;
    }
    const membership = await this.prisma.organizationMembership.findFirst({
      where,
      include: { role: { include: { permissions: { include: { permission: true } } } }, organization: true },
      orderBy: { joinedAt: 'asc' },
    });
    if (!membership) {
      const blocked = await this.prisma.organizationMembership.findFirst({ where: { userId, isActive: true, accountAccessStatus: 'BLOCKED', ...(organizationId ? { organizationId } : {}) }, select: { id: true } });
      if (blocked) throw new UnauthorizedException('ACCOUNT_BLOCKED');
      throw new UnauthorizedException('No active organization membership');
    }
    if (!membership.organization || membership.organization.status !== 'ACTIVE') throw new UnauthorizedException('No active organization membership');
    if (membership.role && membership.role.scope !== RoleScope.ORGANIZATION) throw new UnauthorizedException('Invalid organization role');
    const permissions = membership.role?.permissions.map((rp) => rp.permission.key).filter((key) => !key.startsWith('platform.')) ?? [];
    return { membership, permissions };
  }

  async login(email: string, password: string, meta: { ipAddress?: string; userAgent?: string; previousRefreshTokens?: string[]; previousAccessTokens?: string[]; rememberMe?: boolean }) {
    const user = await this.validateCredentials(email, password);
    if (user.mfaEnabledAt && user.mfaSecretEncrypted) {
      const challengeToken = randomToken(32);
      await this.prisma.mfaLoginChallenge.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date() } }, { consumedAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } }] } });
      await this.prisma.mfaLoginChallenge.create({ data: { userId: user.id, tokenHash: sha256(challengeToken), expiresAt: new Date(Date.now() + 5 * 60 * 1000), rememberMe: meta.rememberMe ?? false } });
      return { mfaRequired: true as const, challengeToken };
    }
    return this.issueLoginSession(user, meta);
  }

  private async issueLoginSession(user: Awaited<ReturnType<AuthService['validateCredentials']>>, meta: { ipAddress?: string; userAgent?: string; previousRefreshTokens?: string[]; previousAccessTokens?: string[] }) {
    let result: Awaited<ReturnType<AuthService['issueSession']>>;
    if (user.platformRole) {
      if (user.platformRole.scope !== RoleScope.PLATFORM) {
        throw new UnauthorizedException('Invalid credentials');
      }

      // Platform identity is an explicitly separate authority scope. Do not
      // silently downgrade it to whichever tenant membership happens to sort first.
      const permissions = user.platformRole.permissions.map(({ permission }) => permission.key);
      result = await this.issueSession(user, null, user.platformRole.key, permissions, meta);
    } else {
      // No platformRole: user relies on organization membership.
      const { membership, permissions } = await this.activeMembership(user.id);
      result = await this.issueSession(user, membership, membership.role?.key ?? null, permissions, meta);
    }

    // Password and role were validated before revoking the prior browser
    // session. Account switching cannot leave the old platform JWT usable.
    for (const token of new Set(meta.previousAccessTokens ?? [])) {
      try {
        await this.logout(undefined, token);
      } catch (error) {
        this.logger.warn(JSON.stringify({
          event: 'auth.login.previous_session_revocation_failed',
          sessionKind: 'access',
          errorType: error instanceof Error ? error.name : 'Error',
        }));
      }
    }
    for (const token of new Set(meta.previousRefreshTokens ?? [])) {
      try {
        await this.logout(token);
      } catch (error) {
        this.logger.warn(JSON.stringify({
          event: 'auth.login.previous_session_revocation_failed',
          sessionKind: 'refresh',
          errorType: error instanceof Error ? error.name : 'Error',
        }));
      }
    }
    return result;
  }

  async mfaStatus(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { mfaEnabledAt: true, mfaSecretEncrypted: true, mfaRecoveryCodeHashes: true } });
    if (!user) throw new UnauthorizedException('Account unavailable');
    return { enabled: Boolean(user.mfaEnabledAt && user.mfaSecretEncrypted), recoveryCodesRemaining: user.mfaEnabledAt ? user.mfaRecoveryCodeHashes.length : 0 };
  }

  async beginMfaEnrollment(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, mfaEnabledAt: true } });
    if (!user) throw new UnauthorizedException('Account unavailable');
    if (user.mfaEnabledAt) throw new BadRequestException('Multi-factor authentication is already enabled');
    const secret = createTotpSecret();
    await this.prisma.user.update({ where: { id: userId }, data: { mfaSecretEncrypted: encryptTotpSecret(secret) } });
    return { secret, otpauthUrl: createOtpAuthUri(secret, user.email) };
  }

  async confirmMfaEnrollment(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { mfaEnabledAt: true, mfaSecretEncrypted: true } });
    if (!user?.mfaSecretEncrypted || user.mfaEnabledAt) throw new BadRequestException('Start a new multi-factor enrollment first');
    if (!verifyTotp(decryptTotpSecret(user.mfaSecretEncrypted), code)) throw new UnauthorizedException('Verification code is invalid');
    const codes = Array.from({ length: 10 }, () => recoveryCode());
    const result = await this.prisma.user.updateMany({ where: { id: userId, mfaEnabledAt: null, mfaSecretEncrypted: user.mfaSecretEncrypted }, data: { mfaEnabledAt: new Date(), mfaRecoveryCodeHashes: codes.map(recoveryCodeHash) } });
    if (result.count !== 1) throw new BadRequestException('Multi-factor enrollment changed; start again');
    await this.prisma.auditLog.create({ data: { userId, action: 'auth.mfa.enabled', entityType: 'User', entityId: userId } });
    return { enabled: true, recoveryCodes: codes };
  }

  async disableMfa(userId: string, code: string, currentSessionId?: string) {
    if (!await this.verifyAndConsumeMfaCode(userId, code)) throw new UnauthorizedException('Verification code is invalid');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { mfaSecretEncrypted: null, mfaEnabledAt: null, mfaRecoveryCodeHashes: [] } });
      await tx.session.updateMany({ where: { userId, revokedAt: null, ...(currentSessionId ? { id: { not: currentSessionId } } : {}) }, data: { revokedAt: new Date() } });
      await tx.mfaLoginChallenge.updateMany({ where: { userId, consumedAt: null }, data: { consumedAt: new Date() } });
      await tx.auditLog.create({ data: { userId, action: 'auth.mfa.disabled', entityType: 'User', entityId: userId } });
    });
    return { enabled: false };
  }

  private async verifyAndConsumeMfaCode(userId: string, code: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { mfaEnabledAt: true, mfaSecretEncrypted: true, mfaRecoveryCodeHashes: true } });
    if (!user?.mfaEnabledAt || !user.mfaSecretEncrypted) return false;
    if (/^\d{6}$/.test(code) && verifyTotp(decryptTotpSecret(user.mfaSecretEncrypted), code)) return true;
    const hash = recoveryCodeHash(code);
    if (!user.mfaRecoveryCodeHashes.includes(hash)) return false;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`);
      const current = await tx.user.findUnique({ where: { id: userId }, select: { mfaRecoveryCodeHashes: true, mfaEnabledAt: true } });
      if (!current?.mfaEnabledAt || !current.mfaRecoveryCodeHashes.includes(hash)) return false;
      await tx.user.update({ where: { id: userId }, data: { mfaRecoveryCodeHashes: current.mfaRecoveryCodeHashes.filter((item) => item !== hash) } });
      await tx.auditLog.create({ data: { userId, action: 'auth.mfa.recovery_code.used', entityType: 'User', entityId: userId } });
      return true;
    });
  }

  async verifyMfaChallenge(token: string, code: string, meta: { ipAddress?: string; userAgent?: string; previousRefreshTokens?: string[]; previousAccessTokens?: string[] }) {
    const tokenHash = sha256(token);
    const challenge = await this.prisma.mfaLoginChallenge.findFirst({ where: { tokenHash, consumedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: 5 } }, select: { id: true, userId: true, rememberMe: true } });
    if (!challenge) throw new UnauthorizedException('MFA challenge is invalid or expired');
    const attempt = await this.prisma.mfaLoginChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: 5 } }, data: { attempts: { increment: 1 } } });
    if (attempt.count !== 1 || !await this.verifyAndConsumeMfaCode(challenge.userId, code)) throw new UnauthorizedException('Verification code is invalid');
    const consumed = await this.prisma.mfaLoginChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, attempts: { lte: 5 } }, data: { consumedAt: new Date() } });
    if (consumed.count !== 1) throw new UnauthorizedException('MFA challenge has already been used');
    const user = await this.prisma.user.findUnique({ where: { id: challenge.userId }, include: { platformRole: { include: { permissions: { include: { permission: true } } } }, memberships: { where: { isActive: true } } } });
    if (!user || !user.isActive || user.deletedAt || !user.mfaEnabledAt) throw new UnauthorizedException('Account unavailable');
    return { ...(await this.issueLoginSession(user, meta)), rememberMe: challenge.rememberMe };
  }

  async recordFailedLoginAttempt(meta: { ipAddress?: string; userAgent?: string }) {
    try {
      await this.prisma.auditLog.create({
        data: {
          action: 'auth.login.failed',
          entityType: 'AuthenticationAttempt',
          entityId: randomUUID(),
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          newValues: { reason: 'credentials_or_account_state' },
        },
      });
    } catch {
      // Keep the same generic authentication response when audit storage is
      // unavailable; do not log the submitted identity or credential.
      this.logger.error('Failed to persist authentication failure audit event');
    }
  }

  private async issueSessionWithClient(
    tx: Prisma.TransactionClient,
    user: {
      id: string;
      email: string;
      firstName: string;
      lastName: string;
      mustChangePassword: boolean;
    },
    membership: {
      organizationId: string;
      organization: { id: string; name: string; slug: string };
    } | null,
    role: string | null,
    permissions: string[],
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const refreshToken = randomToken(48);
    const created = await tx.session.create({
      data: {
        userId: user.id,
        organizationId: membership?.organizationId ?? null,
        refreshTokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + REFRESH_TTL * 1000),
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
    });
    await tx.user.updateMany({ where: { id: user.id, isActive: true, deletedAt: null }, data: { lastLoginAt: new Date() } });
    await tx.auditLog.create({ data: { userId: user.id, organizationId: membership?.organizationId ?? null, action: 'auth.login', entityType: 'Session', entityId: created.id, ipAddress: meta.ipAddress, userAgent: meta.userAgent } });
    const accessToken = signJwt(
      { sub: user.id, email: user.email, orgId: membership?.organizationId ?? null, role, permissions, sid: created.id, mustChangePassword: user.mustChangePassword },
      this.jwtSecret,
      ACCESS_TTL,
    );

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
      },
      organization: membership
        ? {
            id: membership.organization.id,
            name: membership.organization.name,
            slug: membership.organization.slug,
          }
        : null,
      role,
      permissions,
      mustChangePassword: user.mustChangePassword,
      sessionId: created.id,
    };
  }

  private async issueSession(
    user: {
      id: string;
      email: string;
      firstName: string;
      lastName: string;
      mustChangePassword: boolean;
    },
    membership: {
      organizationId: string;
      organization: { id: string; name: string; slug: string };
    } | null,
    role: string | null,
    permissions: string[],
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    return this.prisma.$transaction((tx) =>
      this.issueSessionWithClient(tx, user, membership, role, permissions, meta),
    );
  }

  async demoLogin(
    roleKey: string,
    meta: {
      ipAddress?: string;
      userAgent?: string;
      previousRefreshToken?: string;
    },
  ) {
    const emailEnv = DEMO_ROLE_EMAIL_ENV[roleKey];
    if (!emailEnv) throw new UnauthorizedException('Invalid demo role');
    if (
      process.env.DEMO_MODE_ENABLED !== 'true' ||
      (process.env.NODE_ENV === 'production' &&
        process.env.DEMO_MODE_ALLOW_PRODUCTION !== 'true')
    ) {
      throw new ServiceUnavailableException('Demo login is disabled');
    }

    const email = process.env[emailEnv]?.trim().toLowerCase();
    if (!email) {
      throw new ServiceUnavailableException(
        `Demo login is enabled but ${emailEnv} is not configured`,
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { email },
      include: {
        platformRole: {
          include: { permissions: { include: { permission: true } } },
        },
        memberships: {
          where: { isActive: true },
          include: {
            role: {
              include: { permissions: { include: { permission: true } } },
            },
            organization: true,
          },
        },
      },
    });

    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException('Configured demo account is unavailable');
    }

    let membership: (typeof user.memberships)[number] | null = null;
    let role: string;
    let permissions: string[];

    if (roleKey === 'platform_admin') {
      if (
        user.platformRole?.scope !== RoleScope.PLATFORM ||
        user.platformRole.key !== roleKey ||
        (user.memberships?.length ?? 0) !== 0
      ) {
        throw new ForbiddenException('Configured platform demo account has an invalid role');
      }
      role = user.platformRole.key;
      permissions = user.platformRole.permissions.map(({ permission }) => permission.key);
    } else {
      membership = user.memberships?.[0] ?? null;
      if (
        user.platformRoleId ||
        user.platformRole ||
        user.memberships?.length !== 1 ||
        !membership?.organization ||
        membership.organization.slug !== DEMO_ORGANIZATION_SLUG ||
        membership.organization.status !== 'ACTIVE' ||
        membership.role?.scope !== RoleScope.ORGANIZATION ||
        membership.role.key !== roleKey
      ) {
        throw new ForbiddenException('Configured tenant demo account has an invalid role or membership');
      }
      role = membership.role.key;
      permissions =
        membership.role.permissions?.map((rp) => rp.permission.key).filter((key) => !key.startsWith('platform.')) ?? [];
    }

    const result = await this.issueSession(
      user,
      membership,
      role,
      permissions,
      meta,
    );

    if (meta.previousRefreshToken) {
      await this.logout(meta.previousRefreshToken);
    }

    return result;
  }

  async refresh(refreshToken: string) {
    const hash = sha256(refreshToken);
    const session = await this.prisma.session.findFirst({
      where: { refreshTokenHash: hash, revokedAt: null },
      include: {
        user: {
          include: {
            platformRole: {
              include: { permissions: { include: { permission: true } } },
            },
          },
        },
      },
    });
    if (!session || session.expiresAt < new Date() || !session.user.isActive || session.user.deletedAt) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    let membership: Awaited<ReturnType<AuthService['activeMembership']>>['membership'] | null =
      null;
    let role: string | null = null;
    let permissions: string[] = [];

    if (session.organizationId) {
      const activeMembership = await this.prisma.organizationMembership.findFirst({
        where: {
          userId: session.userId,
          organizationId: session.organizationId,
          isActive: true,
          accountAccessStatus: 'ACTIVE',
        },
        include: {
          role: { include: { permissions: { include: { permission: true } } } },
          organization: true,
        },
      });
      if (!activeMembership) {
        const blocked = await this.prisma.organizationMembership.findFirst({ where: { userId: session.userId, organizationId: session.organizationId, accountAccessStatus: 'BLOCKED' }, select: { id: true } });
        if (blocked) throw new UnauthorizedException('ACCOUNT_BLOCKED');
        throw new UnauthorizedException('No active membership');
      }
      if (!activeMembership.organization || activeMembership.organization.status !== 'ACTIVE') {
        throw new UnauthorizedException('No active membership');
      }
      membership = activeMembership;
      role = membership.role?.key ?? null;
      permissions = membership.role?.permissions.map((rp) => rp.permission.key).filter((key) => !key.startsWith('platform.')) ?? [];
    } else {
      const platformRole = session.user.platformRole;
      if (!platformRole || platformRole.scope !== RoleScope.PLATFORM) {
        throw new UnauthorizedException('No active platform role');
      }
      role = platformRole.key;
      permissions = platformRole.permissions.map(({ permission }) => permission.key);
    }

    // rotate refresh token
    const newRefresh = randomToken(48);
    const rotated = await this.prisma.session.updateMany({
      where: { id: session.id, refreshTokenHash: hash, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { refreshTokenHash: sha256(newRefresh), expiresAt: new Date(Date.now() + REFRESH_TTL * 1000) },
    });
    if (rotated.count !== 1) throw new UnauthorizedException('Invalid refresh token');

    const accessToken = signJwt(
      {
        sub: session.userId,
        email: session.user.email,
        orgId: membership?.organizationId ?? null,
        role,
        permissions,
        sid: session.id,
      },
      this.jwtSecret,
      ACCESS_TTL,
    );

    return { accessToken, refreshToken: newRefresh };
  }

  async logout(refreshToken: string | undefined, accessToken?: string) {
    // Logout may arrive concurrently with refresh after the access JWT expires.
    // Its signature still safely identifies the session to revoke; this token
    // is never accepted for authentication when expired.
    const payload = accessToken ? verifyJwt(accessToken, this.jwtSecret, { allowExpired: true }) : null;
    if (!payload?.sid && !refreshToken) return;
    await this.prisma.$transaction(async (tx) => {
      if (payload?.sid) {
        const revoked = await tx.session.updateMany({
          where: { id: payload.sid, userId: payload.sub, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        if (revoked.count > 0) await tx.auditLog.create({ data: { userId: payload.sub, organizationId: payload.orgId, action: 'auth.logout', entityType: 'Session', entityId: payload.sid } });
      }
      if (refreshToken) {
        const tokenHash = sha256(refreshToken);
        const session = await tx.session.findFirst({ where: { refreshTokenHash: tokenHash, revokedAt: null }, select: { id: true, userId: true, organizationId: true } });
        if (!session) return;
        const revoked = await tx.session.updateMany({
          where: { id: session.id, userId: session.userId, refreshTokenHash: tokenHash, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        if (revoked.count > 0) await tx.auditLog.create({ data: { userId: session.userId, organizationId: session.organizationId, action: 'auth.logout', entityType: 'Session', entityId: session.id } });
      }
    });
  }

  async me(payload: JwtPayload) {
    if (!payload.sid) throw new UnauthorizedException('Invalid session token');
    const session = await this.prisma.session.findFirst({
      where: { id: payload.sid, userId: payload.sub, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (!session) throw new UnauthorizedException('Session revoked or expired');

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        platformRole: {
          include: { permissions: { include: { permission: true } } },
        },
      },
    });
    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException('User not active');
    }

    if (payload.orgId === null) {
      if (
        !user.platformRole ||
        user.platformRole.scope !== RoleScope.PLATFORM
      ) {
        throw new UnauthorizedException('No active platform role');
      }
      return {
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          avatarUrl: user.avatarUrl,
          locale: user.locale,
        },
        organization: null,
        role: user.platformRole.key,
        permissions: user.platformRole.permissions.map(({ permission }) => permission.key),
        mustChangePassword: user.mustChangePassword,
      };
    }

    const { membership, permissions } = await this.activeMembership(
      user.id,
      payload.orgId,
    );
    const subscription = await this.prisma.tenantSubscription.findUnique({
      where: { organizationId: membership.organizationId },
      include: { plan: { select: { entitlements: true, key: true } } },
    });
    const subscriptionLifecycle = subscription ? getSubscriptionLifecycle(subscription) : null;
    const snapshotValues = subscription?.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
      ? subscription.entitlements as Record<string, unknown> : null;
    const catalogValues = subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements)
      ? subscription.plan.entitlements as Record<string, unknown> : null;
    const entitlementValues = snapshotValues || catalogValues ? { ...(catalogValues ?? {}), ...(snapshotValues ?? {}) } : null;
    const configuredModules = Array.isArray(snapshotValues?.modules) ? snapshotValues.modules : catalogValues?.modules;
    const moduleKeys = Array.isArray(configuredModules) && configuredModules.every((module) => typeof module === 'string')
      ? [...configuredModules] as string[]
      : entitlementValues ? [] : undefined;
    if (moduleKeys && entitlementValues) {
      const booleanModules: Array<[string, string]> = [
        ['aiChatbot', 'ai-reporting'], ['assetManagement', 'asset-management'],
        ['employeeHelpdesk', 'employee-helpdesk'], ['trainingDevelopment', 'training-development'],
      ];
      for (const [flag, key] of booleanModules) if (entitlementValues[flag] === true && !moduleKeys.includes(key)) moduleKeys.push(key);
    }
    const planModules = moduleKeys;

    return {
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        avatarUrl: user.avatarUrl,
        locale: user.locale,
      },
      organization: {
        id: membership.organization.id,
        name: membership.organization.name,
        slug: membership.organization.slug,
      },
      role: membership.role?.key ?? null,
      permissions,
      planModules: Array.isArray(planModules) && planModules.every((module) => typeof module === 'string') ? planModules : null,
      subscriptionPlanKey: subscription?.plan.key ?? null,
      subscriptionStatus: subscriptionLifecycle?.effectiveStatus ?? null,
      subscriptionAccessRestricted: subscriptionLifecycle?.accessRestricted ?? true,
      mustChangePassword: user.mustChangePassword,
    };
  }

  async changeInitialPassword(accessToken: string, currentPassword: string, password: string, confirmPassword: string, meta: { ipAddress?: string; userAgent?: string } = {}) {
    if (password.length < 12) throw new BadRequestException('PASSWORD_TOO_SHORT');
    if (password !== confirmPassword) throw new BadRequestException('PASSWORDS_DO_NOT_MATCH');
    const payload = this.verifyAccessToken(accessToken);
    if (!payload?.sid) throw new UnauthorizedException('Unauthenticated');
    await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findFirst({ where: { id: payload.sid, userId: payload.sub, revokedAt: null, expiresAt: { gt: new Date() } } });
      const account = await tx.user.findFirst({ where: { id: payload.sub, isActive: true, deletedAt: null }, select: { id: true, passwordHash: true, mustChangePassword: true, temporaryPasswordExpiresAt: true } });
      if (!session || !account?.passwordHash || !account.mustChangePassword) throw new UnauthorizedException('FIRST_LOGIN_PASSWORD_CHANGE_NOT_REQUIRED');
      if (!account.temporaryPasswordExpiresAt || account.temporaryPasswordExpiresAt <= new Date()) throw new UnauthorizedException('TEMPORARY_CREDENTIAL_EXPIRED');
      if (!verifyPassword(currentPassword, account.passwordHash)) throw new UnauthorizedException('Invalid credentials');
      await tx.user.update({ where: { id: account.id }, data: { passwordHash: hashPassword(password), mustChangePassword: false, temporaryPasswordExpiresAt: null } });
      await tx.session.updateMany({ where: { userId: account.id, id: { not: session.id }, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.$executeRaw(Prisma.sql`UPDATE "PasswordResetToken" SET "usedAt" = NOW() WHERE "userId" = ${account.id} AND "usedAt" IS NULL`);
      await tx.auditLog.create({ data: { userId: account.id, organizationId: payload.orgId, action: 'auth.first_login_password_change', entityType: 'User', entityId: account.id, ipAddress: meta.ipAddress, userAgent: meta.userAgent, newValues: { completed: true } as Prisma.InputJsonValue } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { changed: true };
  }

  verifyAccessToken(token: string): JwtPayload | null {
    return verifyJwt(token, this.jwtSecret);
  }

  async register(_dto: { companyName: string; officialEmail: string; phone: string; country: string; industry: string; employeeCount: number; adminName: string; adminEmail: string; password: string; planKey: string }) {
    throw new GoneException('PAID_CHECKOUT_REQUIRED');
  }

  async verifyEmail(token: string) {
    const tokenHash = sha256(token);

    // Look up the invitation by hashed token
    const invitation = await this.prisma.organizationInvitation.findUnique({
      where: { tokenHash },
      include: { organization: true, role: true },
    });

    if (!invitation) throw new BadRequestException('Invalid verification token');
    if (invitation.role?.key === 'org_admin') throw new BadRequestException('PRIMARY_ADMIN_REQUIRES_MANUAL_PROVISIONING');
    if (invitation.status !== 'PENDING') throw new BadRequestException('Verification token is no longer valid');
    if (invitation.revokedAt) throw new BadRequestException('Verification token has been revoked');
    if (invitation.expiresAt < new Date()) throw new BadRequestException('Verification token has expired');

    // Verify the organization membership is still active
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { organizationId: invitation.organizationId, isActive: true },
      include: { role: true },
    });
    if (!membership) throw new BadRequestException('No active organization membership');

    // Activate the user if they already exist; otherwise generate a password setup token
    let user = await this.prisma.user.findUnique({ where: { email: invitation.email } });

    if (user) {
      // User exists - just activate them
      await this.prisma.user.update({
        where: { id: user.id },
        data: { isActive: true },
      });
    } else {
      // User doesn't exist - create a password setup token
      const setupToken = randomToken(48);
      const setupTokenHash = sha256(setupToken);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

      // Create user without password hash initially; they'll set password via setup endpoint
      user = await this.prisma.user.create({
        data: {
          email: invitation.email,
          passwordHash: null, // No password yet; will be set via setup token
          firstName: invitation.role?.name || 'New',
          lastName: 'Employee',
          isActive: false,
        },
      });

      // Record the setup token for audit
      await this.prisma.auditLog.create({
        data: {
          userId: invitation.invitedById,
          organizationId: invitation.organizationId,
          action: 'account.pending.creation',
          entityType: 'User',
          entityId: user.id,
          newValues: { email: invitation.email, status: 'pending_password_setup' } as Prisma.InputJsonValue,
        },
      });
    }

    // Revoke the used invitation token
    await this.prisma.organizationInvitation.update({
      where: { id: invitation.id },
      data: { status: 'REDEEMED', redeemedAt: new Date() },
    });

    return { verified: true, userId: user!.id, organizationId: invitation.organizationId };
  }

  async activateOrganizationInvite(token: string, password: string, confirmPassword?: string, meta: { ipAddress?: string; userAgent?: string } = {}) {
    if (password.length < 12) throw new BadRequestException('PASSWORD_TOO_SHORT');
    if (confirmPassword !== undefined && password !== confirmPassword) throw new BadRequestException('Passwords do not match');
    const tokenHash = sha256(token);
    const invitation = await this.prisma.organizationInvitation.findUnique({ where: { tokenHash }, include: { role: true, organization: { include: { provisioningRequest: true } } } });
    if (!invitation || invitation.status !== 'PENDING' || invitation.revokedAt || invitation.expiresAt <= new Date()) {
      throw new BadRequestException('ACTIVATION_TOKEN_INVALID_OR_EXPIRED');
    }
    if (invitation.role?.key === 'org_admin' && invitation.organization?.provisioningRequest) throw new BadRequestException('PRIMARY_ADMIN_REQUIRES_MANUAL_PROVISIONING');
    if (!invitation.organization || invitation.organization.status !== 'ACTIVE') throw new BadRequestException('ORGANIZATION_NOT_ACTIVE');
    if (!invitation.roleId || !invitation.role) throw new BadRequestException('INVITATION_ROLE_UNAVAILABLE');
    const normalizedEmail = invitation.email.trim().toLowerCase();
    const existingUser = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existingUser && (existingUser.passwordHash || existingUser.isActive)) throw new BadRequestException('ACCOUNT_NOT_AWAITING_ACTIVATION');
    const session = await this.prisma.$transaction(async (tx) => {
      const current = await tx.organizationInvitation.findUnique({ where: { id: invitation.id } });
      if (!current || current.status !== 'PENDING' || current.revokedAt || current.expiresAt <= new Date()) throw new BadRequestException('ACTIVATION_TOKEN_INVALID_OR_EXPIRED');
      const consumed = await tx.organizationInvitation.updateMany({ where: { id: current.id, status: 'PENDING', redeemedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, data: { status: 'REDEEMED', redeemedAt: new Date() } });
      if (consumed.count !== 1) throw new BadRequestException('ACTIVATION_TOKEN_INVALID_OR_EXPIRED');
      const passwordHash = hashPassword(password);
      const user = existingUser
        ? await tx.user.update({ where: { id: existingUser.id }, data: { passwordHash, isActive: true, emailVerified: true } })
        : await tx.user.create({ data: { email: normalizedEmail, passwordHash, firstName: 'New', lastName: 'Member', isActive: true, emailVerified: true } });
      if (invitation.role?.key === 'org_admin') {
        const membership = await tx.organizationMembership.updateMany({ where: { userId: user.id, organizationId: current.organizationId, roleId: current.roleId, isActive: false }, data: { isActive: true } });
        if (existingUser && membership.count !== 1) throw new BadRequestException('MANUAL_ADMIN_MEMBERSHIP_NOT_FOUND');
        if (!existingUser) await tx.organizationMembership.upsert({ where: { userId_organizationId: { userId: user.id, organizationId: current.organizationId } }, update: { roleId: current.roleId, isActive: true }, create: { userId: user.id, organizationId: current.organizationId, roleId: current.roleId, isActive: true } });
      } else {
        await tx.organizationMembership.upsert({ where: { userId_organizationId: { userId: user.id, organizationId: current.organizationId } }, update: { roleId: current.roleId, isActive: true, accountAccessStatus: 'ACTIVE' }, create: { userId: user.id, organizationId: current.organizationId, roleId: current.roleId, isActive: true, accountAccessStatus: 'ACTIVE' } });
      }
      await tx.auditLog.create({ data: { userId: user.id, organizationId: current.organizationId, action: 'account.activated', entityType: 'User', entityId: user.id, newValues: { method: 'paid_onboarding_invitation' } as Prisma.InputJsonValue } });
      const membership = await tx.organizationMembership.findUnique({
        where: { userId_organizationId: { userId: user.id, organizationId: current.organizationId } },
        include: {
          organization: { select: { id: true, name: true, slug: true } },
          role: { include: { permissions: { include: { permission: true } } } },
        },
      });
      if (!membership?.organization || !membership.role) throw new BadRequestException('INVITATION_MEMBERSHIP_UNAVAILABLE');
      const permissions = membership.role.permissions.map(({ permission }) => permission.key).filter((key) => !key.startsWith('platform.'));
      const loginSession = await this.issueSessionWithClient(
        tx,
        {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          mustChangePassword: false,
        },
        { organizationId: membership.organizationId, organization: membership.organization },
        membership.role.key,
        permissions,
        meta,
      );
      if (this.email) {
        const organization = await tx.organization.findUnique({ where: { id: current.organizationId }, select: { name: true } });
        try {
          await this.email.enqueue(tx, { organizationId: current.organizationId, recipient: invitation.email, category: 'ACCOUNT_ACCESS', templateKey: 'account_activated', idempotencyKey: `account-activated:${current.id}`, data: { companyName: organization?.name ?? 'your workspace', employeeName: `${user.firstName} ${user.lastName}`, loginEmail: user.email, loginUrl: this.appUrl('/login') }, relatedEntityType: 'OrganizationInvitation', relatedEntityId: current.id });
        } catch (error) {
          this.logger.warn(JSON.stringify({
            event: 'auth.activation.email_queue_failed',
            organizationId: current.organizationId,
            errorType: error instanceof Error ? error.name : 'Error',
          }));
        }
      }
      return loginSession;
    });
    return { activated: true, ...session };
  }
}
