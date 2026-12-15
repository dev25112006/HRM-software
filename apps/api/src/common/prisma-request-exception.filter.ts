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
  method?: string;
  route?: { path?: string };
};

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
    const isPrisma = exception instanceof Prisma.PrismaClientKnownRequestError
      || exception instanceof Prisma.PrismaClientInitializationError;
    if (!isPrisma) {
      this.logger.error(JSON.stringify({
        event: 'api.request.unexpected_exception',
        errorType: error.name || 'Error',
        ...(request.method ? { method: request.method } : {}),
        ...(request.route?.path ? { route: request.route.path } : {}),
      }));
      response.status(500).json({ statusCode: 500, error: 'Internal Server Error', code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected server error occurred.' });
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
      code,
      ...(prismaCode ? { prismaCode } : {}),
      ...(sqlState ? { sqlState } : {}),
      ...(request.method ? { method: request.method } : {}),
      ...(request.route?.path ? { route: request.route.path } : {}),
    }));

    response.status(statusCode).json({
      statusCode,
      error: statusCode === 503 ? 'Service Unavailable' : 'Internal Server Error',
      code,
      message,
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
}
