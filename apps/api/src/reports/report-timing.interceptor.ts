import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { tap } from 'rxjs/operators';

type TimedResponse = { headersSent?: boolean; setHeader(name: string, value: string): void };

@Injectable()
export class ReportTimingInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const response = context.switchToHttp().getResponse<TimedResponse>();
    const startedAt = performance.now();
    let recorded = false;
    const record = () => {
      if (recorded) return;
      recorded = true;
      if (!response.headersSent) {
        const durationMs = Math.max(0, performance.now() - startedAt);
        response.setHeader('Server-Timing', `reports-api;dur=${durationMs.toFixed(1)}`);
      }
    };
    return next.handle().pipe(tap({ next: record, error: record }));
  }
}
