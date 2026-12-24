import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type INestApplication } from '@nestjs/common';
import { config as loadEnv } from 'dotenv';
import compression from 'compression';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { EnvValidationError, validateEnv } from './config/env.validation';
import { resolveHttpBinding } from './config/http-binding';
import { PrismaRequestExceptionFilter } from './common/prisma-request-exception.filter';

loadEnv({ path: resolve(process.cwd(), '..', '..', '.env') });

const bootstrapLogger = new Logger('Bootstrap');

function logStage(event: string, details: Record<string, unknown> = {}) {
  bootstrapLogger.log(JSON.stringify({ event, ...details }));
}

function safeErrorDetails(error: unknown) {
  if (!error || typeof error !== 'object') return { errorType: typeof error };
  const value = error as { name?: unknown; code?: unknown; errorCode?: unknown };
  const details = {
    errorType: typeof value.name === 'string' ? value.name : 'Error',
    ...(typeof value.errorCode === 'string'
      ? { errorCode: value.errorCode }
      : typeof value.code === 'string' ? { errorCode: value.code } : {}),
  };
  if (error instanceof EnvValidationError) {
    return {
      ...details,
      validationIssues: error.issues,
      // Stack frames are useful when locating the validator but omit the first
      // line, which contains arbitrary error text. Never log raw env values.
      stack: error.stack?.split('\n').slice(1),
    };
  }
  return details;
}

process.on('SIGTERM', () => logStage('api.process.signal_received', { signal: 'SIGTERM' }));
process.on('SIGINT', () => logStage('api.process.signal_received', { signal: 'SIGINT' }));
process.on('uncaughtExceptionMonitor', (error, origin) => {
  bootstrapLogger.error(JSON.stringify({
    event: 'api.process.uncaught_exception',
    origin,
    ...safeErrorDetails(error),
  }));
});

async function bootstrap() {
  let stage = 'environment_validation';
  let app: INestApplication | undefined;
  logStage('api.bootstrap.started');
  try {
    logStage('api.bootstrap.stage_started', { stage });
    validateEnv(process.env);
    logStage('api.bootstrap.stage_completed', { stage });

    // Load the module graph only after dotenv has populated process.env. Upload
    // interceptor limits and other module-level options read environment values
    // while their decorators are evaluated.
    stage = 'module_graph_loading';
    logStage('api.bootstrap.stage_started', { stage });
    const { AppModule } = await import('./app.module');
    logStage('api.bootstrap.stage_completed', { stage });

    stage = 'nest_application_creation';
    logStage('api.bootstrap.stage_started', { stage });
    app = await NestFactory.create(AppModule, { cors: false, rawBody: true, bodyParser: false });
    app.enableShutdownHooks(['SIGTERM', 'SIGINT']);
    logStage('api.bootstrap.stage_completed', { stage });

    stage = 'middleware_configuration';
    logStage('api.bootstrap.stage_started', { stage });
    const expressApp = app.getHttpAdapter().getInstance();
    expressApp.disable('x-powered-by');
    app.use((request: { requestId?: string; method?: string; route?: { path?: string } }, response: { setHeader(name: string, value: string): void; once(event: string, listener: () => void): void; statusCode?: number; getHeader(name: string): number | string | string[] | undefined }, next: () => void) => {
      const startedAt = performance.now();
      request.requestId = randomUUID();
      response.setHeader('X-Request-Id', request.requestId);
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('X-Frame-Options', 'DENY');
      response.setHeader('Referrer-Policy', 'no-referrer');
      response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
      response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
      if (process.env.NODE_ENV === 'production') {
        response.setHeader('Strict-Transport-Security', 'max-age=31536000');
      }
      response.once('finish', () => {
        bootstrapLogger.log(JSON.stringify({
          event: 'http.request.completed',
          requestId: request.requestId,
          method: request.method ?? 'UNKNOWN',
          route: request.route?.path ?? 'unmatched',
          statusCode: response.statusCode ?? 0,
          durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
          responseBytes: Number(response.getHeader('content-length') ?? 0) || null,
        }));
      });
      next();
    });
    app.use(compression({ threshold: 1024 }));

    // Keep the framework's raw-body capture for signed payment webhooks while
    // defining small, explicit limits for JSON and form requests.
    const expressAdapter = app.getHttpAdapter();
    if (typeof expressAdapter.useBodyParser !== 'function') {
      throw new Error('The configured HTTP adapter must support explicit body parser limits.');
    }
    expressAdapter.useBodyParser('json', true, { limit: '100kb' });
    expressAdapter.useBodyParser('urlencoded', true, { extended: true, limit: '100kb', parameterLimit: 1000 });

    // validateEnv rejects the development fallback and non-HTTPS origins in
    // production, so this is always an explicit allowlist there.
    const corsOrigin = process.env.CORS_ORIGIN ?? 'http://localhost:3000';
    const allowedOrigins = corsOrigin.split(',').map((o) => o.trim()).filter((o) => o.length > 0);
    const allowLocalDevelopmentOrigin = process.env.NODE_ENV !== 'production';

    app.enableCors({
      origin: (origin: string | undefined, callback: (err: any, allowed?: string | boolean) => void) => {
        // Requests without an Origin header (for example, server-to-server calls)
        // do not need CORS headers. Local origins are only trusted outside production.
        if (!origin) {
          callback(null, false);
        } else if (
          allowedOrigins.includes(origin) ||
          (allowLocalDevelopmentOrigin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
        ) {
          callback(null, origin);
        } else {
          callback(new Error('Not allowed by CORS'));
        }
      },
      credentials: true,
      exposedHeaders: ['X-Payslip-Success', 'X-Payslip-Failed', 'X-Request-Id'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Payment-Timestamp', 'X-Payment-Signature'],
    });

    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new PrismaRequestExceptionFilter());
    logStage('api.bootstrap.stage_completed', { stage });

    const { port, host } = resolveHttpBinding(process.env);
    stage = 'http_listen';
    logStage('api.bootstrap.listen_started', { port, host });
    await app.listen(port, host);
    const address = app.getHttpServer().address();
    logStage('api.bootstrap.listen_completed', {
      port: typeof address === 'object' && address ? address.port : port,
      host: typeof address === 'object' && address ? address.address : host,
    });
  } catch (error) {
    bootstrapLogger.error(JSON.stringify({
      event: 'api.bootstrap.failed',
      stage,
      ...safeErrorDetails(error),
    }));
    if (app) {
      try {
        await app.close();
        logStage('api.bootstrap.cleanup_completed', { stage });
      } catch (cleanupError) {
        bootstrapLogger.error(JSON.stringify({
          event: 'api.bootstrap.cleanup_failed',
          ...safeErrorDetails(cleanupError),
        }));
      }
    }
    throw error;
  }
}

void bootstrap().catch(() => {
  process.exitCode = 1;
});
