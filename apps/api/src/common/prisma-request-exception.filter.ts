import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

type HttpResponse = {
  status(code: number): HttpResponse;
  json(body: Record<string, unknown>): void;
};

type HttpRequest = {
  requestId?: string;
  method?: string;
  route?: { path?: string };
};

type TransactionFailure = 'acquisition_timeout' | 'transaction_expired' | 'transaction_closed' | 'unclassified';

@Catch()
export class PrismaRequestExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaRequestExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<HttpResponse>();
    const request = context.getRequest<HttpRequest>();
    if (exception instanceof HttpException) {
      response.status(exception.getStatus()).json(
        typeof exception.getResponse() === 'object'
          ? exception.getResponse() as Record<string, unknown>
          : { statusCode: exception.getStatus(), message: exception.getResponse() },
      );
      return;
    }

    const error = exception instanceof Error ? exception : new Error('Unknown exception');
    const prismaCode = this.getPrismaCode(error);
    const sqlState = this.getSqlState(error);
    const transactionFailure = prismaCode === 'P2028' ? this.getTransactionFailure(error) : undefined;
    const safeMeta = this.getSafeMeta(error);
    const isPrisma = exception instanceof Prisma.PrismaClientKnownRequestError
      || exception instanceof Prisma.PrismaClientInitializationError;
    if (!isPrisma) {
      this.logger.error(JSON.stringify({
        event: 'api.request.unexpected_exception',
        ...(request.requestId ? { requestId: request.requestId } : {}),
        errorType: error.name || 'Error',
        ...(request.method ? { method: request.method } : {}),
        ...(request.route?.path ? { route: request.route.path } : {}),
        ...(request.method && request.route?.path ? { operation: `${request.method} ${request.route.path}` } : {}),
      }));
      response.status(500).json({ statusCode: 500, error: 'Internal Server Error', code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected server error occurred.', ...(request.requestId ? { requestId: request.requestId } : {}) });
      return;
    }
    const schemaUnavailable =
      prismaCode === 'P2021' ||
      prismaCode === 'P2022' ||
      (prismaCode === 'P2010' && (sqlState === '42P01' || sqlState === '42703'));
    const databaseUnavailable = ['P1000', 'P1001', 'P1002', 'P1003', 'P1010', 'P2024'].includes(prismaCode ?? '');
    const statusCode = schemaUnavailable || databaseUnavailable ? 503 : 500;
    const code = schemaUnavailable
      ? 'DATABASE_SCHEMA_UNAVAILABLE'
      : databaseUnavailable
        ? 'DATABASE_UNAVAILABLE'
        : 'DATABASE_OPERATION_FAILED';
    const message = schemaUnavailable
      ? 'The database schema required by this operation is unavailable.'
      : databaseUnavailable
        ? 'The database is temporarily unavailable.'
        : 'The database operation failed.';

    this.logger.error(JSON.stringify({
      event: 'api.database.request_failed',
      ...(request.requestId ? { requestId: request.requestId } : {}),
      code,
      ...(prismaCode ? { prismaCode } : {}),
      ...(sqlState ? { sqlState } : {}),
      ...(safeMeta ? { prismaMeta: safeMeta } : {}),
      ...(transactionFailure ? { transactionFailure } : {}),
      ...(request.method ? { method: request.method } : {}),
      ...(request.route?.path ? { route: request.route.path } : {}),
      ...(request.method && request.route?.path ? { operation: `${request.method} ${request.route.path}` } : {}),
    }));

    response.status(statusCode).json({
      statusCode,
      error: statusCode === 503 ? 'Service Unavailable' : 'Internal Server Error',
      code,
      message,
      ...(request.requestId ? { requestId: request.requestId } : {}),
    });
  }

  private getPrismaCode(exception: Error): string | undefined {
    if (exception instanceof Prisma.PrismaClientKnownRequestError) return exception.code;
    const code = (exception as Error & { errorCode?: unknown }).errorCode;
    return typeof code === 'string' ? code : undefined;
  }

  private getSqlState(exception: Error): string | undefined {
    const meta = (exception as Error & { meta?: { code?: unknown } }).meta;
    return typeof meta?.code === 'string' ? meta.code : undefined;
  }

  private getTransactionFailure(exception: Error): TransactionFailure {
    const meta = (exception as Error & { meta?: unknown }).meta;
    const record = meta && typeof meta === 'object' && !Array.isArray(meta)
      ? meta as Record<string, unknown>
      : {};
    const description = [exception.message, record.error, record.cause]
      .filter((value): value is string => typeof value === 'string')
      .join(' ');
    // Check acquisition first, then expiry, because Prisma can describe an
    // expired transaction as already closed in the same error message.
    if (/(?:could not|unable to|failed to) start (?:an? )?(?:interactive )?transaction/i.test(description)
      && /(?:max.?wait|given time|waiting|timed out)/i.test(description)) return 'acquisition_timeout';
    if (/query cannot be executed on an expired transaction/i.test(description)
      || /expired transaction/i.test(description)
      || /transaction.{0,160}(?:timed out|expired)/i.test(description)) return 'transaction_expired';
    if (/transaction.{0,160}already closed|closed transaction/i.test(description)) return 'transaction_closed';
    return 'unclassified';
  }

  private getSafeMeta(exception: Error): Record<string, string | string[]> | undefined {
    const meta = (exception as Error & { meta?: unknown }).meta;
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return undefined;
    const record = meta as Record<string, unknown>;
    const safe: Record<string, string | string[]> = {};
    if (typeof record.modelName === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(record.modelName)) {
      safe.modelName = record.modelName;
    }
    // P2022's `column` field is useful for finding schema drift. Keep only a
    // plain SQL identifier (optionally qualified), never arbitrary metadata.
    if (typeof record.column === 'string' && /^(?:\"?[A-Za-z][A-Za-z0-9_]{0,79}\"?\.)?\"?[A-Za-z][A-Za-z0-9_]{0,79}\"?$/.test(record.column)) {
      safe.column = record.column.replaceAll('"', '');
    }
    if (Array.isArray(record.target)) {
      const target = record.target.filter((value): value is string => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(value));
      if (target.length) safe.target = target.slice(0, 10);
    }
    if (typeof record.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(record.code)) safe.code = record.code;
    return Object.keys(safe).length ? safe : undefined;
  }
}
