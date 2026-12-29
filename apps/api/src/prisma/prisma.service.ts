import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { sanitizedDatabaseTarget } from './database-target';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    const maxAttempts = Number(process.env.DATABASE_CONNECT_MAX_ATTEMPTS ?? 5);
    const retryBaseMs = Number(process.env.DATABASE_CONNECT_RETRY_BASE_MS ?? 1_000);
    const target = sanitizedDatabaseTarget(process.env.DATABASE_URL);
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await this.$connect();
        const connected = await this.$queryRaw<Array<{ database: string; schema: string; databaseUser: string }>>`
          SELECT current_database() AS database, current_schema() AS schema, current_user AS "databaseUser"
        `;
        const databaseUser = connected[0]?.databaseUser ?? '';
        const supabaseProjectRef = /^postgres\.([a-z0-9]{20})$/i.exec(databaseUser)?.[1] ?? null;
        this.logger.log(JSON.stringify({
          event: 'prisma.database.connected',
          host: target.host,
          port: target.port,
          database: connected[0]?.database ?? target.database,
          schema: connected[0]?.schema ?? target.schema,
          configuredDatabase: target.database,
          supabaseProjectRef,
        }));
        const [migrationDiagnostic, payrollDiagnostic, commerceDiagnostic] = await Promise.allSettled([
          this.$queryRaw<Array<{
            migrationName: string;
            started: boolean;
            finished: boolean;
            rolledBack: boolean;
          }>>`
            SELECT
              migration_name AS "migrationName",
              started_at IS NOT NULL AS started,
              finished_at IS NOT NULL AS finished,
              rolled_back_at IS NOT NULL AS "rolledBack"
            FROM "_prisma_migrations"
            ORDER BY started_at
          `,
          this.$queryRaw<Array<{
            overtimeTable: boolean;
            overtimeStatusEnum: boolean;
            overtimeConstraints: Array<{ name: string; type: string; validated: boolean }>;
            overtimeIndexes: string[];
            statutoryApplicabilityColumn: boolean;
            statutoryApplicabilityEnum: boolean;
          }>>`
            SELECT
              to_regclass('"OvertimeRequest"') IS NOT NULL AS "overtimeTable",
              to_regtype('"OvertimeRequestStatus"') IS NOT NULL AS "overtimeStatusEnum",
              COALESCE((
                SELECT json_agg(json_build_object('name', conname, 'type', contype, 'validated', convalidated))
                FROM pg_constraint
                WHERE conrelid = to_regclass('"OvertimeRequest"')
              ), '[]'::json) AS "overtimeConstraints",
              COALESCE((
                SELECT json_agg(indexname ORDER BY indexname)
                FROM pg_indexes
                WHERE schemaname = current_schema() AND tablename = 'OvertimeRequest'
              ), '[]'::json) AS "overtimeIndexes",
              EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = current_schema()
                  AND table_name = 'OrganizationPayrollStatutoryProfile'
                  AND column_name = 'pfApplicabilityStatus'
              ) AS "statutoryApplicabilityColumn",
              to_regtype('"PayrollApplicabilityStatus"') IS NOT NULL AS "statutoryApplicabilityEnum"
          `,
          this.$queryRaw<Array<{ ready: boolean }>>`SELECT to_regclass('"CommerceOutbox"') IS NOT NULL AS ready`,
        ]);
        if (migrationDiagnostic.status === 'fulfilled' && payrollDiagnostic.status === 'fulfilled') {
          const migrations = migrationDiagnostic.value;
          const payrollObjects = payrollDiagnostic.value;
          this.logger.log(JSON.stringify({
            event: 'prisma.database.schema_diagnostic',
            migrationLedger: migrations.map((migration) => ({
              name: migration.migrationName,
              status: migration.rolledBack || !migration.finished ? 'FAILED_OR_UNRESOLVED' : 'APPLIED',
              started: migration.started,
            })),
            payrollObjects: payrollObjects[0] ?? null,
          }));
        } else {
          const error = migrationDiagnostic.status === 'rejected' ? migrationDiagnostic.reason : payrollDiagnostic.status === 'rejected' ? payrollDiagnostic.reason : null;
          const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
            ? error.code
            : 'unknown';
          this.logger.error(JSON.stringify({ event: 'prisma.database.schema_diagnostic_failed', code }));
        }
        if (commerceDiagnostic.status === 'rejected') {
          const error = commerceDiagnostic.reason;
          const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'unknown';
          this.logger.error(JSON.stringify({ event: 'prisma.commerce_schema_diagnostic_failed', code }));
          throw error;
        } else if (!commerceDiagnostic.value[0]?.ready) {
          this.logger.error('Database is reachable, but required table "CommerceOutbox" is missing from the configured schema. Apply pending Prisma migrations before processing commerce events.');
        }
        return;
      } catch (error) {
        const code = error && typeof error === 'object' && 'errorCode' in error && typeof error.errorCode === 'string'
          ? error.errorCode
          : error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
            ? error.code
            : 'unknown';
        if (attempt >= maxAttempts) {
          this.logger.error(`Database startup failed after ${attempt} attempts (Prisma ${code}) for ${target.host}:${target.port}/${target.database}. API startup is aborting; verify the Render internal DATABASE_URL and PostgreSQL availability.`);
          throw error;
        }
        const delayMs = Math.min(retryBaseMs * 2 ** (attempt - 1), 30_000);
        this.logger.warn(`Database is not ready (Prisma ${code}) at ${target.host}:${target.port}/${target.database}; retry ${attempt}/${maxAttempts - 1} in ${delayMs}ms. API readiness remains unavailable until PostgreSQL responds.`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
}
