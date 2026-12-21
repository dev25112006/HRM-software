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
        const connected = await this.$queryRaw<Array<{ database: string; schema: string }>>`
          SELECT current_database() AS database, current_schema() AS schema
        `;
        this.logger.log(JSON.stringify({
          event: 'prisma.database.connected',
          host: target.host,
          port: target.port,
          database: connected[0]?.database ?? target.database,
          schema: connected[0]?.schema ?? target.schema,
          configuredDatabase: target.database,
        }));
        const schema = await this.$queryRaw<Array<{ ready: boolean }>>`SELECT to_regclass('"CommerceOutbox"') IS NOT NULL AS ready`;
        if (!schema[0]?.ready) {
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
