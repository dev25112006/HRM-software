import { Injectable, Optional } from '@nestjs/common';
import { HealthResponse } from '@hrm/shared';
import { PrismaService } from '../prisma/prisma.service';
import { CloudinaryStorageProvider } from '../documents/cloudinary-storage.provider';

@Injectable()
export class HealthService {
  private cachedReadiness?: { checkedAt: number; response: Awaited<ReturnType<HealthService['checkReadiness']>> };
  private readinessInFlight?: Promise<Awaited<ReturnType<HealthService['checkReadiness']>>>;

  constructor(private readonly prisma: PrismaService, @Optional() private readonly cloudinary?: CloudinaryStorageProvider) {}

  getStatus(): HealthResponse {
    return {
      status: 'ok',
      service: 'hrm-api',
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version ?? '0.1.0',
    };
  }

  async getReadiness() {
    const now = Date.now();
    const cacheTtlMs = Number(process.env.READINESS_CACHE_TTL_MS ?? 5000);
    if (this.cachedReadiness && now - this.cachedReadiness.checkedAt < cacheTtlMs) {
      return { ...this.cachedReadiness.response, timestamp: new Date(now).toISOString() };
    }
    if (this.readinessInFlight) return this.readinessInFlight;

    const readiness = this.checkReadiness();
    this.readinessInFlight = readiness;
    try {
      const response = await readiness;
      if (response.ready) this.cachedReadiness = { checkedAt: Date.now(), response };
      else this.cachedReadiness = undefined;
      return response;
    } finally {
      this.readinessInFlight = undefined;
    }
  }

  private async checkReadiness() {
    const timeoutMs = Number(process.env.READINESS_DEPENDENCY_TIMEOUT_MS ?? 1500);
    const transactionMaxWaitMs = Math.min(timeoutMs, 1000);
    const transactionTimeoutMs = timeoutMs + 500;
    const statementTimeout = `${timeoutMs}ms`;
    const databaseReadiness = this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw<Array<{ statementTimeout: string }>>`
        SELECT set_config('statement_timeout', ${statementTimeout}, true) AS "statementTimeout"
      `;
      return transaction.$queryRaw<Array<{
        authenticationSchemaReady: boolean;
        commerceSchemaReady: boolean;
        subscriptionPriceSchemaReady: boolean;
      }>>`
      SELECT
        to_regclass('"User"') IS NOT NULL
          AND to_regclass('"OrganizationMembership"') IS NOT NULL
          AND to_regclass('"Session"') IS NOT NULL
          AND to_regclass('"AuditLog"') IS NOT NULL
          AND NOT EXISTS (
            SELECT 1
            FROM (VALUES
              ('User', 'passwordHash'),
              ('User', 'isActive'),
              ('User', 'deletedAt'),
              ('User', 'mustChangePassword'),
              ('User', 'temporaryPasswordExpiresAt'),
              ('User', 'lastLoginAt'),
              ('User', 'mfaEnabledAt'),
              ('User', 'mfaSecretEncrypted'),
              ('User', 'mfaRecoveryCodeHashes'),
              ('OrganizationMembership', 'isActive'),
              ('OrganizationMembership', 'accountAccessStatus'),
              ('Session', 'id'),
              ('Session', 'userId'),
              ('Session', 'refreshTokenHash'),
              ('Session', 'expiresAt'),
              ('Session', 'revokedAt'),
              ('AuditLog', 'userId'),
              ('AuditLog', 'action'),
              ('AuditLog', 'entityType'),
              ('AuditLog', 'entityId')
            ) AS required(table_name, column_name)
            WHERE NOT EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema()
                AND table_name = required.table_name
                AND column_name = required.column_name
            )
          ) AS "authenticationSchemaReady",
        to_regclass('"CommerceOutbox"') IS NOT NULL AS "commerceSchemaReady",
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'TenantSubscription'
            AND column_name = 'priceId'
        ) AS "subscriptionPriceSchemaReady"`;
    }, { maxWait: transactionMaxWaitMs, timeout: transactionTimeoutMs });
    const databaseCheck = databaseReadiness.then((rows) => ({
      databaseConnected: true,
      authenticationSchemaReady: Boolean(rows[0]?.authenticationSchemaReady),
      commerceSchemaReady: Boolean(rows[0]?.commerceSchemaReady),
      subscriptionPriceSchemaReady: Boolean(rows[0]?.subscriptionPriceSchemaReady),
    })).catch(() => ({
      databaseConnected: false,
      authenticationSchemaReady: false,
      commerceSchemaReady: false,
      subscriptionPriceSchemaReady: false,
    }));
    const cloudinaryEnabled = (process.env.STORAGE_PROVIDER ?? 'postgres') === 'cloudinary';
    const cloudinaryCheck = cloudinaryEnabled
      ? Promise.resolve().then(() => this.cloudinary?.healthCheck(timeoutMs) ?? false).catch(() => false)
      : Promise.resolve(null);
    const [database, cloudinaryStorageReady] = await Promise.all([databaseCheck, cloudinaryCheck]);
    return {
      ready: database.databaseConnected && database.authenticationSchemaReady && database.commerceSchemaReady && database.subscriptionPriceSchemaReady && cloudinaryStorageReady !== false,
      ...database,
      cloudinaryStorageReady,
      timestamp: new Date().toISOString(),
    };
  }
}
