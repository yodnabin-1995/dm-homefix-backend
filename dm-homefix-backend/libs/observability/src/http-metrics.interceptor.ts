import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { InjectMetric } from '@willsoto/nestjs-prometheus';
import { Counter, Histogram } from 'prom-client';

/**
 * HttpMetricsInterceptor
 * ──────────────────────
 * Records every HTTP request into Prometheus:
 *   http_requests_total{method, path, status_code, job}
 *   http_request_duration_seconds{method, path, status_code, job}
 *
 * Apply globally in main.ts:
 *   app.useGlobalInterceptors(app.get(HttpMetricsInterceptor));
 */
@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  constructor(
    @InjectMetric('http_requests_total')
    private readonly requestCounter: Counter<string>,

    @InjectMetric('http_request_duration_seconds')
    private readonly requestDuration: Histogram<string>,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const { method, path } = req;

    // Normalize path — strip UUIDs and numeric IDs to avoid cardinality explosion
    const normalizedPath = (path as string)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
      .replace(/\/\d+/g, '/:id');

    const end = this.requestDuration.startTimer();
    const startTime = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const res = context.switchToHttp().getResponse();
          const statusCode = String(res.statusCode ?? 200);
          const labels = { method, path: normalizedPath, status_code: statusCode };
          this.requestCounter.inc(labels);
          end(labels);
        },
        error: (err: { status?: number }) => {
          const statusCode = String(err?.status ?? 500);
          const labels = { method, path: normalizedPath, status_code: statusCode };
          this.requestCounter.inc(labels);
          end(labels);
          void startTime; // suppress unused warning
        },
      }),
    );
  }
}
