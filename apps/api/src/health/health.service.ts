import { Injectable, Optional } from '@nestjs/common';
import { HealthResponse } from '@hrm/shared';
import { PrismaService } from '../prisma/prisma.service';
import { CloudinaryStorageProvider } from '../documents/cloudinary-storage.provider';

@Injectable()
export class HealthService {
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
    let databaseConnected = false;
    let authenticationSchemaReady = false;
    let commerceSchemaReady = false;
    let subscriptionPriceSchemaReady = false;
    let cloudinaryStorageReady: boolean | null = null;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      databaseConnected = true;
      const authenticationSchema = await this.prisma.$queryRaw<Array<{ ready: boolean }>>`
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
              ('OrganizationMembership', 'isActive'),
              ('OrganizationMembership', 'accountAccessStatus'),
              ('Session', 'id'),
              ('Session', 'userId'),
              ('Session', 'refreshTokenHash'),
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
          ) AS ready`;
      authenticationSchemaReady = Boolean(authenticationSchema[0]?.ready);
      const result = await this.prisma.$queryRaw<Array<{ ready: boolean }>>`SELECT to_regclass('"CommerceOutbox"') IS NOT NULL AS ready`;
      commerceSchemaReady = Boolean(result[0]?.ready);
      const subscriptionPriceColumn = await this.prisma.$queryRaw<Array<{ ready: boolean }>>`
        SELECT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'TenantSubscription'
            AND column_name = 'priceId'
        ) AS ready`;
      subscriptionPriceSchemaReady = Boolean(subscriptionPriceColumn[0]?.ready);
    } catch {
      // Keep readiness details limited to capability status; never expose connection errors.
    }
    if ((process.env.STORAGE_PROVIDER ?? 'postgres') === 'cloudinary') {
      cloudinaryStorageReady = this.cloudinary ? await this.cloudinary.healthCheck() : false;
    }
    return {
      ready: databaseConnected && authenticationSchemaReady && commerceSchemaReady && subscriptionPriceSchemaReady && cloudinaryStorageReady !== false,
      databaseConnected,
      authenticationSchemaReady,
      commerceSchemaReady,
      subscriptionPriceSchemaReady,
      cloudinaryStorageReady,
      timestamp: new Date().toISOString(),
    };
  }
}
