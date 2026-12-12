import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { sanitizedDatabaseTarget } from './database-target';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    const retryDelays = [1_000, 2_000, 4_000, 8_000];
    for (let attempt = 1; attempt <= retryDelays.length + 1; attempt += 1) {
      try {
        await this.$connect();
        const target = sanitizedDatabaseTarget(process.env.DATABASE_URL);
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
        if (attempt > retryDelays.length) {
          this.logger.error(`Database startup failed after ${attempt} attempts (Prisma ${code}). API startup is aborting; check PostgreSQL availability and DATABASE_URL host/port/database.`);
          throw error;
        }
        const delayMs = retryDelays[attempt - 1];
        this.logger.warn(`Database is not ready (Prisma ${code}); retry ${attempt}/${retryDelays.length} in ${delayMs}ms. API readiness remains unavailable until PostgreSQL responds.`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
}
